/**
 * Official lceda-pro MCP stdio subprocess client (v4.1 route, spec §1/§5).
 *
 * The bridge is an MCP client of `lceda-pro --mcp stdio`: newline-delimited
 * JSON-RPC, initialize with 2024-11-05 (the server negotiates 2025-06-18).
 * Lazy start on the first call that needs it; a dead child is respawned once
 * on the next call. Shutdown kills ONLY this MCP client child — the official
 * `stop` command would stop the user's editor service and is never issued.
 */
import { spawn as nodeSpawn, execFileSync } from 'node:child_process'
import { statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeRegistryOutput, resolveExecutable, type LaunchProbe, type ResolvedLaunch } from './eda-launch.ts'

/** Minimal structural child so tests can inject a mock without real processes. */
export interface CliChild {
  stdin: { write(data: string): unknown }
  stdout: { on(event: 'data', listener: (chunk: Uint8Array | string) => void): unknown }
  on(event: 'exit', listener: (code: number | null, signal: string | null) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  kill(): unknown
  pid?: number | undefined
}

export type CliSpawn = (command: string, args: string[]) => CliChild

export interface OfficialCliOptions {
  executable?: string
  probe?: LaunchProbe
  spawnFn?: CliSpawn
  /** Per-request budget; the official invoke also carries its own timeout. */
  timeoutMs?: number
  onStderr?: (text: string) => void
}

/** The `lceda-pro.call` envelope: content[0].text = JSON { ok, path, data }. */
export interface CallEnvelope {
  ok: boolean
  path?: string
  data?: unknown
  error?: { code?: string; message?: string }
}

/** Parse the MCP tools/call result of lceda-pro.call into its business envelope. */
export function parseCallEnvelope(result: unknown): CallEnvelope {
  const content = (result as { content?: Array<{ type?: string; text?: string }> } | null)?.content
  const text = Array.isArray(content) ? content.find(item => item?.type === 'text')?.text : undefined
  if (typeof text !== 'string' || text === '') {
    throw new Error('official CLI returned no text content (unexpected tools/call result shape)')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('official CLI content is not JSON: ' + text.slice(0, 200))
  }
  if (parsed === null || typeof parsed !== 'object' || typeof (parsed as CallEnvelope).ok !== 'boolean') {
    throw new Error('official CLI envelope has no boolean ok: ' + text.slice(0, 200))
  }
  return parsed as CallEnvelope
}

/**
 * Double-layer check, outer half: ok only means the command/code ran. A snippet
 * must throw on business failure, which surfaces here as ok:false + error.
 */
export function assertEnvelopeOk(envelope: CallEnvelope): void {
  if (envelope.ok) return
  const code = envelope.error?.code ?? 'UNKNOWN'
  const message = envelope.error?.message ?? 'no error message'
  throw new Error('official CLI ' + (envelope.path ?? 'call') + ' failed [' + code + ']: ' + message)
}

/** Real probe for the executable resolver: filesystem + Windows registry. */
export function realLaunchProbe(): LaunchProbe {
  const cache = new Map<string, string | undefined>()
  return {
    platform: process.platform,
    env: process.env,
    exists(path: string): boolean {
      try { return statSync(path).isFile() } catch { return false }
    },
    registryQuery(key: string, valueName?: string): string | undefined {
      if (process.platform !== 'win32') return undefined
      const cacheKey = key + '|' + (valueName === undefined ? 'LIST' : (valueName === '' ? 'DEFAULT' : 'V:' + valueName))
      if (cache.has(cacheKey)) return cache.get(cacheKey)
      let output: string | undefined
      try {
        const extra = valueName === undefined ? ['/s'] : (valueName === '' ? ['/ve'] : ['/v', valueName])
        const raw = execFileSync('reg', ['query', key, ...extra], {
          timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
        })
        output = decodeRegistryOutput(raw)
      } catch {
        output = undefined
      }
      cache.set(cacheKey, output)
      return output
    },
  }
}

const defaultSpawn: CliSpawn = (command, args) =>
  nodeSpawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }) as unknown as CliChild

interface Pending {
  resolve: (message: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

/** OS command-line limit is ~32 KB on Windows; larger snippets go via codeFile. */
const CODE_INLINE_LIMIT = 30000

export class OfficialCli {
  private readonly options: OfficialCliOptions
  private readonly spawnFn: CliSpawn
  private readonly probe: LaunchProbe
  private readonly timeoutMs: number
  private child: CliChild | null = null
  private starting: Promise<void> | null = null
  private pending = new Map<number, Pending>()
  private nextId = 1
  private buffer = ''
  private resolvedCache: ResolvedLaunch | undefined | null = null
  private codeFileSeq = 0

  constructor(options: OfficialCliOptions = {}) {
    this.options = options
    this.spawnFn = options.spawnFn ?? defaultSpawn
    this.probe = options.probe ?? realLaunchProbe()
    this.timeoutMs = options.timeoutMs ?? 60000
  }

  resolve(): ResolvedLaunch | undefined {
    if (this.resolvedCache === null) {
      this.resolvedCache = resolveExecutable(this.probe, { executable: this.options.executable })
    }
    return this.resolvedCache ?? undefined
  }

  get running(): boolean { return this.child !== null }
  get pid(): number | null { return this.child?.pid ?? null }

  /** Spawn + initialize handshake; concurrent callers share one start. */
  private async ensureStarted(): Promise<void> {
    if (this.child !== null) return
    if (this.starting !== null) return this.starting
    this.starting = this.start().finally(() => { this.starting = null })
    return this.starting
  }

  private async start(): Promise<void> {
    const resolved = this.resolve()
    if (resolved === undefined) {
      throw new Error('lceda-pro executable not found. Set DSH_EDA_EXECUTABLE (or the edaExecutable setting) to the full path of lceda-pro.exe; JLCEDA Pro >= 4.1.70 desktop client is required.')
    }
    const child = this.spawnFn(resolved.executable, ['--mcp', 'stdio'])
    this.child = child
    this.buffer = ''
    child.stdout.on('data', (chunk) => {
      this.buffer += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
      let index: number
      while ((index = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, index).trim()
        this.buffer = this.buffer.slice(index + 1)
        if (line === '') continue
        this.handleLine(line)
      }
    })
    const stderr = (child as { stderr?: { on(event: 'data', listener: (chunk: Uint8Array | string) => void): unknown } }).stderr
    if (stderr !== undefined && this.options.onStderr !== undefined) {
      stderr.on('data', (chunk) => this.options.onStderr?.(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')))
    }
    child.on('exit', () => this.childDied('official CLI subprocess exited'))
    child.on('error', (error) => this.childDied('official CLI subprocess error: ' + error.message))
    try {
      await this.request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'dsh-eda-mcp', version: '4.1' },
      }, 20000)
      this.notify('notifications/initialized', {})
    } catch (error) {
      this.kill()
      throw error
    }
  }

  private handleLine(line: string): void {
    let message: { id?: number; result?: unknown; error?: { message?: string } }
    try {
      message = JSON.parse(line)
    } catch {
      return // the official server may log non-JSON lines; ignore them
    }
    if (typeof message.id !== 'number') return
    const entry = this.pending.get(message.id)
    if (entry === undefined) return
    this.pending.delete(message.id)
    clearTimeout(entry.timer)
    if (message.error !== undefined) entry.reject(new Error(message.error.message ?? 'official CLI JSON-RPC error'))
    else entry.resolve(message.result)
  }

  private childDied(reason: string): void {
    if (this.child === null) return
    this.child = null
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new Error(reason + ' (pending request dropped; the next call respawns it)'))
    }
    this.pending.clear()
  }

  private notify(method: string, params: unknown): void {
    this.child?.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
  }

  private request(method: string, params: unknown, timeoutMs?: number): Promise<unknown> {
    const child = this.child
    if (child === null) return Promise.reject(new Error('official CLI subprocess is not running'))
    const id = this.nextId++
    const budget = timeoutMs ?? this.timeoutMs
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('official CLI request timed out after ' + budget + 'ms: ' + method))
      }, budget)
      this.pending.set(id, { resolve, reject, timer })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }

  /** Raw tools/call passthrough (official help/discover/call keep their result shape). */
  async callToolRaw(name: string, args: Record<string, unknown>): Promise<unknown> {
    await this.ensureStarted()
    try {
      return await this.request('tools/call', { name, arguments: args })
    } catch (error) {
      // Death mid-flight: respawn once and retry (spec §5). Timeouts are not retried.
      const message = error instanceof Error ? error.message : String(error)
      if (!/subprocess (exited|error|is not running)|pending request dropped/.test(message)) throw error
      await this.ensureStarted()
      return await this.request('tools/call', { name, arguments: args })
    }
  }

  /** lceda-pro.call with the outer envelope check; returns the business data. */
  async call(path: string, input?: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    const args: Record<string, unknown> = input === undefined ? { path } : { path, input }
    const result = await this.callToolRaw('lceda-pro.call', args)
    const envelope = parseCallEnvelope(result)
    assertEnvelopeOk(envelope)
    void timeoutMs // per-call budget is carried by the command input (e.g. invoke.timeout)
    return envelope.data
  }

  /**
   * invoke: the snippet is an async function body reading __CLI__.args. Business
   * failure must throw inside the snippet; the outer ok check turns that into a
   * readable Error here (double-layer check, spec §1).
   */
  async invoke(session: string, code: string, args?: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    const budget = timeoutMs ?? this.timeoutMs
    const input: Record<string, unknown> = { session, timeout: budget }
    if (args !== undefined) input.args = args
    if (code.length > CODE_INLINE_LIMIT) {
      const file = join(tmpdir(), 'dsh-eda-snippet-' + process.pid + '-' + (this.codeFileSeq++) + '.js')
      writeFileSync(file, code, 'utf8')
      input.codeFile = file
    } else {
      input.code = code
    }
    return this.call('invoke', input, budget)
  }

  /** Kill the MCP client child only. NEVER the official `stop` command. */
  kill(): void {
    const child = this.child
    this.child = null
    if (child !== null) {
      try { child.kill() } catch { /* already gone */ }
    }
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer)
      entry.reject(new Error('official CLI client shut down'))
    }
    this.pending.clear()
  }
}

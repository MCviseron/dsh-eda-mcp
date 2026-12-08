import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { decodeRegistryOutput, resolveExecutable } from './bridge/eda-launch.ts'

/**
 * Runtime record of how the bridge child is doing, so a failure is readable
 * from the loopback routes instead of only from host logs that the desktop app
 * does not write to disk.
 */
export interface BridgeDiagnosticsSnapshot {
  /** Whether the `tools` service became visible (the 0.2 mcp-client requires it). */
  toolsServiceSeen: boolean
  /** How many times the MCP client mount was attempted in this process. */
  mountAttempts: number
  /** Last mount/inject error, if any. */
  mountError: string | null
  /** Cordis fiber state of the mounted client, read live when diagnostics are requested. */
  clientFiberState: number | null
  /** Whether the client fiber's startup promise already settled. */
  clientSettled: boolean
  /** Startup failure of the client fiber, with its cause chain. */
  clientStartupError: string | null
  /** Last MCP initialize observation of a freshly spawned bridge. */
  bridgeHealth: 'unknown' | 'ok' | 'unreachable'
  /** Error text of the last failed probe. */
  probeError: string | null
  /** When the last probe ran (epoch ms). */
  probedAt: number | null
}

/** Render an error together with its `cause` chain, which carries the real failure. */
export function describeError(error: unknown): string {
  const parts: string[] = []
  let current: unknown = error
  for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth += 1) {
    if (current instanceof Error) {
      parts.push(`${current.name}: ${current.message}`)
      current = (current as { cause?: unknown }).cause
      continue
    }
    parts.push(String(current))
    break
  }
  return parts.join(' <- ')
}

/** One spawn attempt of the bridge script from THIS process. */
export interface BridgeSelfTestResult {
  command: string
  args: string[]
  spawned: boolean
  exited: boolean
  exitCode: number | null
  exitSignal: string | null
  stderr: string
  stdout: string
  /** MCP initialize outcome: 'ok', or the failure text. */
  handshake: string
  spawnError: string | null
  pid: number | null
}

/** What one MCP stdio exchange with a freshly spawned bridge observed. */
interface BridgeMcpProbe {
  spawned: boolean
  pid: number | null
  spawnError: string | null
  exited: boolean
  exitCode: number | null
  exitSignal: string | null
  stdout: string
  stderr: string
  initialize: unknown | null
  /** Parsed JSON payload of the tool result's first text content, when it is JSON. */
  toolResult: unknown | null
  /** Raw text of the tool result's first content entry. */
  toolText: string | null
  toolIsError: boolean
  error: string | null
}

/**
 * Spawn the bridge, run initialize, optionally one tools/call, then close stdin.
 * The bridge contract (spec §5) exits within ~100ms of stdin end, so the kill
 * below is only a backstop for a wedged child.
 */
async function bridgeMcpExchange(
  command: string,
  args: string[],
  tool: { name: string; arguments: Record<string, unknown> } | null,
  timeoutMs: number,
): Promise<BridgeMcpProbe> {
  const result: BridgeMcpProbe = {
    spawned: false, pid: null, spawnError: null, exited: false, exitCode: null, exitSignal: null,
    stdout: '', stderr: '', initialize: null, toolResult: null, toolText: null, toolIsError: false, error: null,
  }
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  result.spawned = true
  result.pid = child.pid ?? null

  return await new Promise<BridgeMcpProbe>((resolve) => {
    let settled = false
    let buffer = ''
    const timer = setTimeout(() => { finish(`timeout after ${timeoutMs}ms`) }, timeoutMs)

    const write = (message: unknown): void => {
      try { child.stdin.write(JSON.stringify(message) + String.fromCharCode(10)) } catch { /* child already gone */ }
    }

    const finish = (error: string | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error !== null && result.error === null) result.error = error
      try { child.stdin.end() } catch { /* already closed */ }
      const killTimer = setTimeout(() => { try { child.kill() } catch { /* already gone */ } }, 1000)
      child.once('exit', () => { clearTimeout(killTimer) })
      // Resolve without waiting for the exit: the probe answer is what matters,
      // and a wedged child must not hold the HTTP route open.
      setTimeout(() => { clearTimeout(killTimer); resolve(result) }, 150)
    }

    child.once('error', (error) => {
      result.spawnError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
      finish(result.spawnError)
    })
    child.once('exit', (code, signal) => {
      result.exited = true
      result.exitCode = code
      result.exitSignal = signal ?? null
      if (!settled) finish(`bridge exited (code ${code ?? 'null'}) before answering`)
    })
    child.stderr?.on('data', (chunk) => { result.stderr = (result.stderr + String(chunk)).slice(-2000) })
    child.stdout?.on('data', (chunk) => {
      result.stdout = (result.stdout + String(chunk)).slice(-2000)
      buffer += String(chunk)
      let newline = buffer.indexOf(String.fromCharCode(10))
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf(String.fromCharCode(10))
        if (line === '') continue
        let message: { id?: unknown; result?: unknown; error?: { message?: string } }
        try { message = JSON.parse(line) } catch { continue }
        if (message.id === 1) {
          if (message.error !== undefined) { finish('initialize failed: ' + (message.error.message ?? 'unknown')); return }
          result.initialize = message.result ?? null
          write({ jsonrpc: '2.0', method: 'notifications/initialized' })
          if (tool === null) { finish(null); return }
          write({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool.name, arguments: tool.arguments } })
        } else if (message.id === 2) {
          if (message.error !== undefined) { finish('tools/call failed: ' + (message.error.message ?? 'unknown')); return }
          const envelope = message.result as { isError?: boolean; content?: Array<{ type?: string; text?: string }> } | undefined
          result.toolIsError = envelope?.isError === true
          const text = envelope?.content?.find(entry => typeof entry?.text === 'string')?.text ?? null
          result.toolText = text
          if (text !== null) {
            try { result.toolResult = JSON.parse(text) } catch { /* not JSON: keep the raw text */ }
          }
          finish(null)
        }
      }
    })

    write({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'dsh-eda-mcp-host', version: '0' } },
    })
  })
}

/** Outcome of asking the bridge for eda_status (CLI path/version + editor connection). */
export interface EdaStatusResult {
  ok: boolean
  /** Parsed eda_status payload (shape owned by the bridge; consumed tolerantly). */
  status: unknown
  raw: string | null
  error: string | null
}

/**
 * Resolve the CLI executable on the host side, reusing the bridge's pure
 * resolver (spec §5 keeps eda-launch.ts as a resolver). This is the fallback
 * answer when the bridge itself cannot be reached.
 */
export function resolveCliExecutable(override?: string): { executable: string; source: string } | null {
  const resolved = resolveExecutable({
    platform: process.platform,
    env: process.env,
    exists: existsSync,
    registryQuery: (key, valueName) => {
      const args = ['query', key]
      if (valueName === '') args.push('/ve')
      else if (valueName !== undefined) args.push('/v', valueName)
      const query = spawnSync('reg.exe', args, { encoding: 'buffer', windowsHide: true, timeout: 3000 })
      if (query.error !== undefined || query.status !== 0 || query.stdout === null) return undefined
      return decodeRegistryOutput(query.stdout)
    },
  }, { executable: override })
  return resolved === undefined ? null : { executable: resolved.executable, source: resolved.source }
}

export class BridgeDiagnostics {
  readonly snapshot: BridgeDiagnosticsSnapshot = {
    toolsServiceSeen: false,
    mountAttempts: 0,
    mountError: null,
    clientFiberState: null,
    clientSettled: false,
    clientStartupError: null,
    bridgeHealth: 'unknown',
    probeError: null,
    probedAt: null,
  }

  /** The mounted client fiber, so its state can be read live. */
  #clientFiber: { state?: number } | null = null

  /** Forget per-mount facts before a fresh mount attempt. */
  beginMount(): void {
    this.snapshot.toolsServiceSeen = false
    this.snapshot.mountError = null
    this.snapshot.clientSettled = false
    // A remount's outcome replaces the previous one, otherwise a startup remount
    // race leaves a stale error next to a healthy connection.
    this.snapshot.clientStartupError = null
    this.snapshot.mountAttempts += 1
  }

  recordToolsServiceSeen(): void {
    this.snapshot.toolsServiceSeen = true
  }

  recordError(error: unknown): void {
    this.snapshot.mountError = describeError(error)
  }

  /** Record the client fiber and observe its startup settlement (a failure carries `cause`). */
  observeClientFiber(fiber: unknown): void {
    const record = fiber as { state?: number; then?: unknown }
    this.#clientFiber = typeof record?.state === 'number' || record !== null ? record as { state?: number } : null
    this.snapshot.clientFiberState = typeof record?.state === 'number' ? record.state : null
    if (typeof record?.then !== 'function') return
    void Promise.resolve(fiber).then(() => {
      this.snapshot.clientSettled = true
    }).catch((error: unknown) => {
      this.snapshot.clientSettled = true
      this.snapshot.clientStartupError = describeError(error)
    })
  }

  /** Read the live fiber state now (mount-time snapshots are always "starting"). */
  liveSnapshot(): BridgeDiagnosticsSnapshot {
    const state = this.#clientFiber?.state
    return { ...this.snapshot, clientFiberState: typeof state === 'number' ? state : this.snapshot.clientFiberState }
  }

  /**
   * Health probe: spawn a throwaway bridge and complete the MCP initialize
   * handshake. The WebSocket health endpoint is gone with the extension route;
   * "the bridge answers initialize" is the new liveness signal.
   */
  async probe(command: string, args: string[]): Promise<'ok' | 'unreachable'> {
    this.snapshot.probedAt = Date.now()
    const exchange = await bridgeMcpExchange(command, args, null, 8000)
    if (exchange.error === null && exchange.initialize !== null) {
      this.snapshot.bridgeHealth = 'ok'
      this.snapshot.probeError = null
      return 'ok'
    }
    this.snapshot.bridgeHealth = 'unreachable'
    this.snapshot.probeError = exchange.error ?? 'no initialize result'
    return 'unreachable'
  }

  /** Ask the bridge for eda_status over a throwaway MCP stdio session. */
  async edaStatus(command: string, args: string[], timeoutMs = 25000): Promise<EdaStatusResult> {
    const exchange = await bridgeMcpExchange(command, args, { name: 'eda_status', arguments: {} }, timeoutMs)
    if (exchange.error !== null) {
      return { ok: false, status: null, raw: exchange.toolText, error: exchange.error }
    }
    if (exchange.toolIsError) {
      return { ok: false, status: exchange.toolResult, raw: exchange.toolText, error: exchange.toolText ?? 'eda_status returned isError' }
    }
    return { ok: true, status: exchange.toolResult ?? exchange.toolText, raw: exchange.toolText, error: null }
  }

  /**
   * Spawn the bridge straight from the plugin host process and report what
   * happened. This separates "the host cannot start the bridge executable"
   * from "the MCP client never got to start it".
   */
  async selfTest(command: string, args: string[], timeoutMs = 5000): Promise<BridgeSelfTestResult> {
    const exchange = await bridgeMcpExchange(command, args, null, timeoutMs)
    return {
      command, args,
      spawned: exchange.spawned,
      exited: exchange.exited,
      exitCode: exchange.exitCode,
      exitSignal: exchange.exitSignal,
      stderr: exchange.stderr,
      stdout: exchange.stdout,
      handshake: exchange.error === null && exchange.initialize !== null ? 'ok' : (exchange.error ?? 'no initialize result'),
      spawnError: exchange.spawnError,
      pid: exchange.pid,
    }
  }
}

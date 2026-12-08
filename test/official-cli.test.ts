/**
 * official-cli: executable resolution order, envelope double-layer check,
 * lazy start + death respawn — all with a mock subprocess, no real CLI.
 *
 * `node --experimental-strip-types test/official-cli.test.ts`
 */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { readFileSync, existsSync, unlinkSync } from 'node:fs'
import { OfficialCli, parseCallEnvelope, assertEnvelopeOk, type CliChild } from '../src/bridge/official-cli.ts'
import type { LaunchProbe } from '../src/bridge/eda-launch.ts'

let failures = 0
function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failures += 1
  console.log((ok ? 'PASS ' : 'FAIL ') + label)
  if (!ok) console.log('     got      ' + JSON.stringify(actual) + '\n     expected ' + JSON.stringify(expected))
}
function checkTrue(label: string, ok: boolean): void { check(label, ok, true) }

// --- executable resolution order (config -> env -> registry -> install-dir -> path) ---
function probe(files: string[], env: Record<string, string> = {}, registry?: (key: string) => string | undefined): LaunchProbe {
  const set = new Set(files)
  return { platform: 'win32', env, exists: p => set.has(p), registryQuery: registry ?? (() => undefined) }
}
const EXE = 'D:\\lceda-pro\\lceda-pro.exe'
check('config override wins', new OfficialCli({ executable: EXE, probe: probe([EXE]) }).resolve(), { executable: EXE, source: 'config' })
check('env beats registry/install-dir/path', new OfficialCli({ probe: probe([EXE, 'C:\\pf\\lceda-pro\\lceda-pro.exe'], { DSH_EDA_EXECUTABLE: EXE, ProgramFiles: 'C:\\pf' }) }).resolve(), { executable: EXE, source: 'env' })
const regQuery = (key: string) => key.endsWith('JlcProEdaFile\\shell\\open\\command')
  ? '    (默认)    REG_SZ    "' + EXE + '" "%1"\r\n'
  : (key.endsWith('.eprj2\\OpenWithProgids') ? '    JlcProEdaFile    REG_NONE\r\n' : undefined)
check('registry beats install-dir', new OfficialCli({ probe: probe([EXE, 'C:\\pf\\lceda-pro\\lceda-pro.exe'], { ProgramFiles: 'C:\\pf' }, regQuery) }).resolve(), { executable: EXE, source: 'registry' })
check('install-dir beats path', new OfficialCli({ probe: probe(['C:\\pf\\lceda-pro\\lceda-pro.exe', 'C:\\tools\\lceda-pro.exe'], { ProgramFiles: 'C:\\pf', PATH: 'C:\\tools' }) }).resolve(), { executable: 'C:\\pf\\lceda-pro\\lceda-pro.exe', source: 'install-dir' })
check('path last', new OfficialCli({ probe: probe(['C:\\tools\\lceda-pro.exe'], { PATH: 'C:\\tools' }) }).resolve(), { executable: 'C:\\tools\\lceda-pro.exe', source: 'path' })
check('nothing found -> undefined', new OfficialCli({ probe: probe([]) }).resolve(), undefined)

// --- envelope parsing + double-layer ok ---
const mcpResult = (payload: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(payload) }] })
check('envelope parsed', parseCallEnvelope(mcpResult({ ok: true, path: 'doctor', data: { connected: true } })), { ok: true, path: 'doctor', data: { connected: true } })
let threw = ''
try { parseCallEnvelope({ content: [] }) } catch (e) { threw = (e as Error).message }
checkTrue('missing text content throws', threw.includes('no text content'))
threw = ''
try { parseCallEnvelope({ content: [{ type: 'text', text: 'not json' }] }) } catch (e) { threw = (e as Error).message }
checkTrue('non-JSON content throws', threw.includes('not JSON'))
threw = ''
try { parseCallEnvelope(mcpResult({ path: 'doctor' })) } catch (e) { threw = (e as Error).message }
checkTrue('missing ok throws', threw.includes('no boolean ok'))
assertEnvelopeOk({ ok: true })
checkTrue('outer ok:true passes', true)
threw = ''
try { assertEnvelopeOk({ ok: false, path: 'invoke', error: { code: 'EXECUTION_ERROR', message: 'netlist: no file' } }) } catch (e) { threw = (e as Error).message }
checkTrue('outer ok:false (snippet business throw) surfaces code+message', threw.includes('EXECUTION_ERROR') && threw.includes('netlist: no file'))

// --- mock subprocess ---
interface Mock extends CliChild { emitter: EventEmitter; killed: number; lines: string[] }
function mockChild(respond: (msg: { id?: number; method?: string; params?: any }, out: (line: string) => void) => void): Mock {
  const stdout = new PassThrough()
  const emitter = new EventEmitter()
  const lines: string[] = []
  let buf = ''
  const mock: Mock = {
    emitter, killed: 0, lines, pid: 4242,
    stdout,
    stdin: {
      write(data: string) {
        lines.push(data)
        buf += data
        let i: number
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
          if (line === '') continue
          const msg = JSON.parse(line)
          if (msg.method === 'initialize') {
            stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'JLCEDA Pro', version: '4.1.126' } } }) + '\n')
          } else if (msg.method !== undefined && msg.id !== undefined) {
            respond(msg, (line2) => stdout.write(line2 + '\n'))
          }
        }
        return true
      },
    },
    on(event: string, listener: (...args: any[]) => void) { emitter.on(event, listener); return mock },
    kill() { mock.killed += 1; emitter.emit('exit', 0, null) },
  } as unknown as Mock
  return mock
}
const doctorResponder = (msg: any, out: (line: string) => void) => {
  const path = msg.params?.arguments?.path
  out(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: mcpResult({ ok: true, path, data: path === 'doctor' ? { connected: true, bridgeVersion: '4.1.126' } : [] }) }))
}

async function main(): Promise<void> {
  // lazy start: nothing spawned until the first call
  const spawned: Mock[] = []
  const cli = new OfficialCli({
    probe: probe([EXE], { DSH_EDA_EXECUTABLE: EXE }),
    spawnFn: () => { const m = mockChild(doctorResponder); spawned.push(m); return m },
    timeoutMs: 5000,
  })
  check('no spawn before first call', spawned.length, 0)
  const data = await cli.call('doctor')
  check('lazy spawn on first call', spawned.length, 1)
  check('call returns business data', data, { connected: true, bridgeVersion: '4.1.126' })
  const init = JSON.parse(spawned[0].lines[0])
  check('initialize handshake sent with 2024-11-05', init.method === 'initialize' && init.params.protocolVersion === '2024-11-05', true)
  checkTrue('initialized notification sent', spawned[0].lines.some(l => l.includes('notifications/initialized')))
  await cli.call('doctor')
  check('second call reuses child', spawned.length, 1)

  // death between calls -> respawn on next call
  spawned[0].emitter.emit('exit', 1, null)
  check('running=false after death', cli.running, false)
  await cli.call('doctor')
  check('respawn after death', spawned.length, 2)

  // death mid-flight -> one retry on a fresh child
  let slowSpawns = 0
  const slowCli = new OfficialCli({
    probe: probe([EXE], { DSH_EDA_EXECUTABLE: EXE }),
    spawnFn: () => {
      const index = slowSpawns++
      const m = mockChild((msg, out) => { if (index >= 1) doctorResponder(msg, out) })
      spawned.push(m)
      return m
    },
    timeoutMs: 5000,
  })
  const pending = slowCli.call('doctor')
  await new Promise(r => setTimeout(r, 20))
  spawned[2].emitter.emit('exit', 1, null) // kill while request in flight
  const retried = await pending
  check('mid-flight death retried once on fresh child', spawned.length, 4)
  check('retry returned data', retried, { connected: true, bridgeVersion: '4.1.126' })

  // invoke: args forwarded, business throw surfaces as readable error
  const invokeCli = new OfficialCli({
    probe: probe([EXE], { DSH_EDA_EXECUTABLE: EXE }),
    spawnFn: () => mockChild((msg, out) => {
      const input = msg.params?.arguments?.input ?? {}
      if (input.code === 'boom') {
        out(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: mcpResult({ ok: false, path: 'invoke', error: { code: 'EXECUTION_ERROR', message: 'business failed' } }) }))
      } else {
        out(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: mcpResult({ ok: true, path: 'invoke', data: { echoed: input.args ?? null } }) }))
      }
    }),
    timeoutMs: 5000,
  })
  check('invoke passes args through', await invokeCli.invoke('sess-1', 'return __CLI__.args', { a: 1 }), { echoed: { a: 1 } })
  threw = ''
  try { await invokeCli.invoke('sess-1', 'boom') } catch (e) { threw = (e as Error).message }
  checkTrue('invoke business failure throws readable error', threw.includes('EXECUTION_ERROR') && threw.includes('business failed'))

  // oversized code goes through codeFile
  const big = 'x'.repeat(31000)
  let seenInput: any = null
  const bigCli = new OfficialCli({
    probe: probe([EXE], { DSH_EDA_EXECUTABLE: EXE }),
    spawnFn: () => mockChild((msg, out) => {
      seenInput = msg.params?.arguments?.input
      out(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: mcpResult({ ok: true, path: 'invoke', data: null }) }))
    }),
    timeoutMs: 5000,
  })
  await bigCli.invoke('sess-1', big)
  checkTrue('oversized code uses codeFile', typeof seenInput?.codeFile === 'string' && seenInput.code === undefined)
  check('codeFile content matches', readFileSync(seenInput.codeFile, 'utf8'), big)
  if (existsSync(seenInput.codeFile)) unlinkSync(seenInput.codeFile)

  // kill: child killed, no official stop command ever issued
  const killCli = new OfficialCli({ probe: probe([EXE], { DSH_EDA_EXECUTABLE: EXE }), spawnFn: () => { const m = mockChild(doctorResponder); spawned.push(m); return m }, timeoutMs: 5000 })
  await killCli.call('doctor')
  const last = spawned[spawned.length - 1]
  killCli.kill()
  check('kill kills the child', last.killed, 1)
  check('running=false after kill', killCli.running, false)
  checkTrue('no stop command ever sent', spawned.every(m => m.lines.every(l => !l.includes('"stop"'))))

  // missing executable -> readable error, no spawn
  const missing = new OfficialCli({ probe: probe([]), spawnFn: () => { throw new Error('must not spawn') } })
  threw = ''
  try { await missing.call('doctor') } catch (e) { threw = (e as Error).message }
  checkTrue('missing executable gives readable hint', threw.includes('DSH_EDA_EXECUTABLE'))

  console.log(failures === 0 ? '\nALL PASS' : '\n' + failures + ' FAILED')
  process.exit(failures === 0 ? 0 : 1)
}
void main()

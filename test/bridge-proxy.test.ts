/**
 * bridge-proxy: tool merge, official passthrough, session resolution,
 * value-tool orchestration and shutdown timing — with a mock official client.
 *
 * `node --experimental-strip-types test/bridge-proxy.test.ts`
 */
import {
  TOOLS, OFFICIAL_TOOLS, OFFICIAL_TOOL_NAMES, VALUE_TOOLS,
  pickSessionId, filterSheetPrimitives, auditPcbData,
  executeValueTool, handleMethod, createShutdown, createBridgeState,
} from '../src/bridge/index.ts'

let failures = 0
function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failures += 1
  console.log((ok ? 'PASS ' : 'FAIL ') + label)
  if (!ok) console.log('     got      ' + JSON.stringify(actual) + '\n     expected ' + JSON.stringify(expected))
}
function checkTrue(label: string, ok: boolean): void { check(label, ok, true) }

// --- tool merge (spec §2: 3 official + 8 value-added) ---
check('11 tools total', TOOLS.length, 11)
check('official names', OFFICIAL_TOOLS.map(t => t.name), ['lceda-pro.help', 'lceda-pro.discover', 'lceda-pro.call'])
check('value names', VALUE_TOOLS.map(t => t.name), ['eda_status', 'eda_netlist_erc', 'eda_schematic_audit', 'eda_design_audit', 'eda_delivery_checklist', 'eda_design_intake', 'eda_workflow_guide', 'eda_capture'])
check('discover requires query', (OFFICIAL_TOOLS[1].inputSchema as any).required, ['query'])
check('call requires path', (OFFICIAL_TOOLS[2].inputSchema as any).required, ['path'])
checkTrue('no old primitive wrappers remain', TOOLS.every(t => !t.name.startsWith('eda_pcb_') && t.name !== 'eda_api_call' && t.name !== 'eda_launch'))

// --- session resolution (spec §3) ---
const S = (id: string, status: string, path: string | null) => ({ sessionId: id, status, path, origin: 'user' })
check('env override wins', pickSessionId([S('a', 'alive', '/p')], 'forced'), { sessionId: 'forced' })
check('empty env ignored', pickSessionId([S('a', 'alive', null)], '  '), { sessionId: 'a' })
check('alive with path preferred', pickSessionId([S('a', 'alive', null), S('b', 'alive', '/proj')], ''), { sessionId: 'b' })
check('first alive fallback', pickSessionId([S('x', 'dead', '/p'), S('a', 'alive', null), S('b', 'alive', null)], ''), { sessionId: 'a' })
const noSession = pickSessionId([], '')
checkTrue('no session -> readable error mentioning open', typeof noSession.error === 'string' && noSession.error.includes('path=open'))
checkTrue('dead sessions never picked', pickSessionId([S('x', 'dead', '/p')], '').error !== undefined)

// --- P11 sheet-primitive filter ---
const fullPage = { designator: 'FRAME', x: 0, y: 0, bounds: { left: 0, right: 1170, bottom: 0, top: 825 } }
const part = { designator: 'R1', x: 100, y: 100, bounds: { left: 90, right: 110, bottom: 90, top: 110 } }
const filtered = filterSheetPrimitives([fullPage, part])
check('full-page primitive dropped', filtered.dropped, 1)
check('real part keeps bounds', filtered.components[1].bounds, part.bounds)
checkTrue('dropped entry loses bounds', filtered.components[0].bounds === undefined)

// --- pcb audit over snippet payload ---
const audit = auditPcbData({
  tracks: [{ net: 'SIG1', lineWidth: 4, primitiveId: 't1' }, { net: 'VCC', lineWidth: 16, primitiveId: 't2' }],
  vias: [{ net: 'SIG1', holeDiameter: 5, diameter: 10, primitiveId: 'v1' }],
  pours: [], outline: [], components: [], nets: ['bad name!'], silkCount: 0, nonPlatedHoles: 0,
  drc: { ran: true, reason: null, violationCount: 2 },
})
checkTrue('thin track is a violation', audit.violations.some((v: any) => v.rule === 'track-width-min'))
checkTrue('missing outline is a violation', audit.violations.some((v: any) => v.rule === 'board-outline'))
checkTrue('illegal net name flagged', audit.violations.some((v: any) => v.rule === 'net-name'))
checkTrue('drc violations counted', audit.violations.some((v: any) => v.rule === 'drc' && v.count === 2))
check('audit not ok', audit.ok, false)
check('counts exposed for verification (P13)', audit.counts.componentsRead, 0)

// --- mock official client ---
function mockCli(overrides: any = {}) {
  const calls: any[] = []
  return {
    calls,
    resolve: () => overrides.resolved,
    async call(path: string, input?: unknown) {
      calls.push({ kind: 'call', path, input })
      if (overrides.call) return overrides.call(path, input)
      if (path === 'doctor') return { connected: true, bridgeVersion: '4.1.126' }
      if (path === 'session.list') return overrides.sessions ?? [S('sess-1', 'alive', '/proj')]
      if (path === 'mode.query') return { mode: 'HALF_OFFLINE' }
      return null
    },
    async invoke(session: string, code: string, args?: unknown) {
      calls.push({ kind: 'invoke', session, args })
      return overrides.invoke ? overrides.invoke(session, code, args) : null
    },
    async callToolRaw(name: string, args: unknown) {
      calls.push({ kind: 'raw', name, args })
      return overrides.raw ?? { content: [{ type: 'text', text: '{"ok":true,"path":"doctor","data":{}}' }] }
    },
    kill() { calls.push({ kind: 'kill' }) },
  }
}
const ctxWith = (cli: any, env: Record<string, string> = {}) => ({ cli, env, timeoutMs: 5000, state: createBridgeState() })

async function main(): Promise<void> {
  // initialize / tools/list
  const ctx = ctxWith(mockCli())
  const init: any = await handleMethod('initialize', { protocolVersion: '2025-06-18' }, ctx)
  check('initialize echoes client protocolVersion', init.protocolVersion, '2025-06-18')
  const initDefault: any = await handleMethod('initialize', {}, ctx)
  check('initialize defaults to 2024-11-05', initDefault.protocolVersion, '2024-11-05')
  const list: any = await handleMethod('tools/list', {}, ctx)
  check('tools/list serves merged surface', list.tools.length, 11)

  // official passthrough keeps the official result shape
  const rawResult = { content: [{ type: 'text', text: '{"ok":true,"path":"doctor","data":{"connected":true}}' }], isError: false }
  const passCtx = ctxWith(mockCli({ raw: rawResult }))
  const passed = await handleMethod('tools/call', { name: 'lceda-pro.call', arguments: { path: 'doctor' } }, passCtx)
  check('official call forwarded verbatim', passed, rawResult)
  check('forwarded through callToolRaw', passCtx.cli.calls[0], { kind: 'raw', name: 'lceda-pro.call', args: { path: 'doctor' } })
  checkTrue('official names recognized', OFFICIAL_TOOL_NAMES.has('lceda-pro.help') && !OFFICIAL_TOOL_NAMES.has('eda_status'))

  // eda_status: cli path/version + connected + sessions + mode
  const statusCtx = ctxWith(mockCli({ resolved: { executable: 'D:/lceda-pro/lceda-pro.exe', source: 'env' } }))
  const status: any = await executeValueTool('eda_status', {}, statusCtx)
  check('status cli block', status.cli, { path: 'D:/lceda-pro/lceda-pro.exe', version: '4.1.126', source: 'env' })
  check('status connected', status.connected, true)
  check('status sessionId resolved', status.sessionId, 'sess-1')
  check('status mode', status.mode, 'HALF_OFFLINE')
  const noCli: any = await executeValueTool('eda_status', {}, ctxWith(mockCli({ resolved: undefined })))
  checkTrue('missing CLI -> readable hint, no throw', noCli.ok === true && noCli.connected === false && noCli.hint.includes('DSH_EDA_EXECUTABLE'))
  const noEditor: any = await executeValueTool('eda_status', {}, ctxWith(mockCli({
    resolved: { executable: 'x', source: 'env' },
    call: (path: string) => { if (path === 'doctor') return { connected: false }; if (path === 'session.list') return []; return null },
  })))
  checkTrue('editor down -> connected:false with hint', noEditor.connected === false && noEditor.hint.length > 0)

  // session resolution feeds invoke; env override honored end-to-end
  const netlist = { components: {
    c1: { props: { Designator: 'R1' }, pinInfoMap: { p1: { number: '1', name: '1', net: 'GND' }, p2: { number: '2', name: '2', net: 'NET1' } } },
    c2: { props: { Designator: 'C1' }, pinInfoMap: { p1: { number: '1', name: '1', net: 'NET1' }, p2: { number: '2', name: '2', net: 'GND' } } },
  } }
  const ercCtx = ctxWith(mockCli({ invoke: () => netlist }), { DSH_EDA_SESSION_ID: 'env-sess' })
  const erc: any = await executeValueTool('eda_netlist_erc', { includeOk: true }, ercCtx)
  check('invoke used env session', ercCtx.cli.calls.find((c: any) => c.kind === 'invoke').session, 'env-sess')
  check('ERC ran over fetched netlist', erc.componentCount, 2)
  checkTrue('ERC report shape', typeof erc.ok === 'boolean' && Array.isArray(erc.checks))
  const ercNull: any = await executeValueTool('eda_netlist_erc', {}, ctxWith(mockCli({ invoke: () => null })))
  checkTrue('null netlist -> hint, no crash', ercNull.hint.includes('No netlist'))

  // schematic audit applies P11 filter to snippet payload
  const auditCtx = ctxWith(mockCli({ invoke: () => ({ components: [fullPage, part] }) }))
  const schAudit: any = await executeValueTool('eda_schematic_audit', {}, auditCtx)
  check('schematic audit dropped sheet primitive', schAudit.droppedSheetPrimitives, 1)
  check('schematic audit component count', schAudit.componentCount, 2)

  // design audit forwards net/drc args
  const daCtx = ctxWith(mockCli({ invoke: () => ({ tracks: [], vias: [], pours: [], outline: [], components: [], nets: [], drc: { ran: false } }) }))
  await executeValueTool('eda_design_audit', { net: 'VCC', drc: false }, daCtx)
  check('design audit args forwarded', daCtx.cli.calls.find((c: any) => c.kind === 'invoke').args, { net: 'VCC', drc: false })

  // checklist: skipped steps when documents unavailable, verdict incomplete
  const clCtx = ctxWith(mockCli({
    sessions: [],
    invoke: () => null,
  }), { DSH_EDA_SESSION_ID: 's' })
  const checklist: any = await executeValueTool('eda_delivery_checklist', { switchDocuments: false }, clCtx)
  checkTrue('checklist verdict incomplete when nothing active', checklist.verdict === 'incomplete' && checklist.skippedSteps.length === 4)

  // intake: questions without answers; persistence read-back (P12)
  const intakeCtx = ctxWith(mockCli({
    invoke: (_s: string, code: string) => {
      if (code.includes('modifyProjectDescription')) return { stored: true, description: '[dsh-eda-spec] {}' }
      return { uuid: 'proj-1', description: '', teamUuid: 'D:/proj' }
    },
  }), { DSH_EDA_SESSION_ID: 's' })
  const intake: any = await executeValueTool('eda_design_intake', {}, intakeCtx)
  checkTrue('intake returns questions', intake.questionCount > 0 && intake.ready === false)
  const answered: any = await executeValueTool('eda_design_intake', { answers: { powerSource: 'USB-C' } }, intakeCtx)
  check('intake persisted via description read-back', answered.persistVia, 'description')
  check('intake persisted flag', answered.persisted, true)

  // capture: bridge-side write + cleanup
  const fs = await import('node:fs/promises')
  const os = await import('node:os')
  const path = await import('node:path')
  const png = path.join(os.tmpdir(), 'dsh-eda-proxy-test-capture.png')
  const capCtx = ctxWith(mockCli({ invoke: () => ({ base64: Buffer.from('png-bytes').toString('base64'), mime: 'image/png', bytes: 9 }) }), { DSH_EDA_SESSION_ID: 's' })
  const captured: any = await executeValueTool('eda_capture', { outPath: png }, capCtx)
  check('capture written by bridge fs', captured.written, png)
  check('capture bytes on disk', (await fs.readFile(png)).toString(), 'png-bytes')
  const cleaned: any = await executeValueTool('eda_capture', { cleanup: true }, capCtx)
  check('cleanup removed the scratch file', cleaned.removed, [png])
  const inline: any = await executeValueTool('eda_capture', { inline: true }, capCtx)
  checkTrue('inline dataUrl', inline.dataUrl.startsWith('data:image/png;base64,'))

  // workflow guide is static text with the spec §6 anchors
  const guide: any = await executeValueTool('eda_workflow_guide', {}, ctxWith(mockCli()))
  checkTrue('guide covers official rules + order confirmation', guide.guide.includes('doc.api') && guide.guide.includes('下单前必须经用户确认') && guide.guide.includes('4.1.70'))

  // --- auto layout/routing hard gate (default off; env DSH_EDA_ALLOW_AUTO_LAYOUT=1 opens it) ---
  const gateCtx = () => ctxWith(mockCli())
  const callInvoke = (ctx: any, input: any) => handleMethod('tools/call', { name: 'lceda-pro.call', arguments: { path: 'invoke', input } }, ctx)
  const isBlocked = (r: any) => r && r.isError === true && typeof r.content?.[0]?.text === 'string' && r.content[0].text.includes('disabled')

  // (a) gate off + trigger API -> blocked, never forwarded
  for (const code of [
    'await eda.pcb_Document.startAutoRouting({})',
    'await eda.pcb_Document.startAutoLayout()',
    'await eda.pcb_Document.autoRouting({})',
    'await eda.sch_Document.autoLayout()',
    'await eda.pcb_Document.importAutoRouteJsonFile("f")',
    'await eda.pcb_Document.importAutoRouteSesFile("f")',
    'await eda.pcb_Document.importAutoLayoutJsonFile("f")',
    'await eda.pcb_Document.auto_rout()',
  ]) {
    const ctx = gateCtx()
    const r: any = await callInvoke(ctx, { session: 's', code })
    checkTrue('gate blocks: ' + code.slice(0, 52), isBlocked(r))
    checkTrue('blocked call not forwarded: ' + code.slice(0, 32), ctx.cli.calls.length === 0)
  }

  // (b) gate off + harmless invoke -> forwarded untouched
  const harmlessCtx = gateCtx()
  const harmless: any = await callInvoke(harmlessCtx, { session: 's', code: 'return 1+1' })
  checkTrue('harmless invoke passes', harmless.isError !== true)
  check('harmless invoke forwarded', harmlessCtx.cli.calls[0]?.kind, 'raw')

  // (c) job management must NOT be blocked
  for (const code of [
    'return await eda.pcb_Document.getAutoJobStatus()',
    'await eda.pcb_Document.cancelAutoJob()',
    'return await eda.pcb_Document.getAutoJobLog()',
  ]) {
    const ctx = gateCtx()
    const r: any = await callInvoke(ctx, { session: 's', code })
    checkTrue('job management passes: ' + code.slice(20, 50), r.isError !== true && ctx.cli.calls.length === 1)
  }

  // (d) codeFile with trigger code -> blocked; '-' (stdin) is not a file
  const gateFile = path.join(os.tmpdir(), 'dsh-eda-gate-test-snippet.js')
  await fs.writeFile(gateFile, 'await eda.pcb_Document.startAutoRouting({})')
  const cfCtx = gateCtx()
  const cfBlocked: any = await callInvoke(cfCtx, { session: 's', codeFile: gateFile })
  checkTrue('codeFile trigger blocked', isBlocked(cfBlocked) && cfCtx.cli.calls.length === 0)
  // benign inline code must not mask a malicious codeFile (official CLI may prefer the file)
  const mixCtx = gateCtx()
  const mixBlocked: any = await callInvoke(mixCtx, { session: 's', code: 'return 1', codeFile: gateFile })
  checkTrue('benign code + malicious codeFile blocked', isBlocked(mixBlocked))
  await fs.writeFile(gateFile, 'return 1+1')
  const cfOkCtx = gateCtx()
  const cfOk: any = await callInvoke(cfOkCtx, { session: 's', codeFile: gateFile })
  checkTrue('harmless codeFile passes', cfOk.isError !== true)
  const stdinCtx = gateCtx()
  const stdinR: any = await callInvoke(stdinCtx, { session: 's', codeFile: '-' })
  checkTrue("codeFile '-' not read as file", stdinR.isError !== true)
  await fs.unlink(gateFile)

  // non-invoke paths are never gated, even with trigger-looking input
  const doctorCtx = gateCtx()
  const doctorR: any = await handleMethod('tools/call', { name: 'lceda-pro.call', arguments: { path: 'doctor', input: { note: 'autoRouting' } } }, doctorCtx)
  checkTrue('non-invoke path unaffected', doctorR.isError !== true && doctorCtx.cli.calls.length === 1)
  const helpCtx = gateCtx()
  await handleMethod('tools/call', { name: 'lceda-pro.help', arguments: { path: 'autoRouting' } }, helpCtx)
  checkTrue('help passthrough unaffected', helpCtx.cli.calls.length === 1)

  // gate open (env=1) in a child process: trigger code is forwarded
  const { spawnSync } = await import('node:child_process')
  const openGate = spawnSync(process.execPath, ['--experimental-strip-types', '-e', `
    import('./src/bridge/index.ts').then(async (m) => {
      const calls = []
      const ctx = { cli: { callToolRaw: async (name, args) => { calls.push({ name, args }); return { content: [{ type: 'text', text: 'ok' }] } } }, env: process.env, timeoutMs: 5000, state: m.createBridgeState() }
      const r = await m.handleMethod('tools/call', { name: 'lceda-pro.call', arguments: { path: 'invoke', input: { session: 's', code: 'await eda.pcb_Document.startAutoRouting({})' } } }, ctx)
      console.log(JSON.stringify({ isError: r.isError === true, forwarded: calls.length }))
    })
  `], { cwd: process.cwd(), env: { ...process.env, DSH_EDA_ALLOW_AUTO_LAYOUT: '1' }, encoding: 'utf8' })
  let openResult: any = {}
  try { openResult = JSON.parse(openGate.stdout.trim().split(String.fromCharCode(10)).pop() ?? '{}') } catch { /* reported below */ }
  check('env=1 opens the gate (forwarded, not blocked)', openResult, { isError: false, forwarded: 1 })

  // shutdown timing (P8/P16): kill then immediate exit, <100ms, idempotent
  const events: string[] = []
  const t0 = performance.now()
  const shutdown = createShutdown(() => { events.push('kill') }, (code: number) => { events.push('exit:' + code) })
  shutdown()
  const elapsed = performance.now() - t0
  check('kill before exit', events, ['kill', 'exit:0'])
  checkTrue('shutdown under 100ms (' + elapsed.toFixed(2) + 'ms)', elapsed < 100)
  shutdown()
  check('shutdown idempotent', events, ['kill', 'exit:0'])
  // a throwing kill must not block the exit
  const events2: string[] = []
  createShutdown(() => { throw new Error('already dead') }, (code: number) => { events2.push('exit:' + code) })()
  check('exit happens even when kill throws', events2, ['exit:0'])

  console.log(failures === 0 ? '\nALL PASS' : '\n' + failures + ' FAILED')
  process.exit(failures === 0 ? 0 : 1)
}
void main()

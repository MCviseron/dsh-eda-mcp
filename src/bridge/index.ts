// @ts-nocheck -- the bridge is authored as dependency-free JS and bundled by esbuild; runtime tests cover it.
/**
 * dsh-eda-mcp bridge, v4.1 route (frozen spec docs/refactor-v4.1-plan.md):
 * one MCP stdio server toward DSH, proxying the official `lceda-pro --mcp stdio`
 * subprocess (3 passthrough tools) plus 8 value-added audit/guide tools.
 * The self-built WebSocket extension route is gone.
 */
import { createInterface } from 'node:readline'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join, resolve as resolvePath } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { OfficialCli } from './official-cli.ts'
import { SNIPPETS } from './snippets.ts'
import { buildIntake } from './design-intake.ts'
import { auditSchematicGeometry } from './schematic-audit.ts'
import { runNetlistErc } from './netlist-erc.ts'
import {
  ANNULUS_MIN_MM, BOARD_OUTLINE_WIDTH_MIL, MIN_TRACK_WIDTH_MIL, POUR_CLEARANCE_MIN_MIL,
  POUR_CLEARANCE_RECOMMENDED_MIL, SILKSCREEN_HEIGHT_MIN_MM, SILKSCREEN_WIDTH_MIN_MM,
  TRACK_WIDTH_MIL, VIA_HOLE_MIN_MM, VIA_SIZES_MM,
  checkNetName, checkTrackWidth, checkVia, classifyNet, suggestTrackWidthMil,
} from './design-rules.ts'
import { WORKFLOW_GUIDE, WORKFLOW_SUMMARY } from './workflow-guide.ts'

const VERSION = '4.1.0'
const TOOL_TIMEOUT_MS = Number(process.env.DSH_EDA_MCP_TOOL_TIMEOUT_MS ?? 60000)
// Hard gate for auto layout/routing (off by default; see allowAutoLayoutRouting config).
const ALLOW_AUTO_LAYOUT = (process.env.DSH_EDA_ALLOW_AUTO_LAYOUT ?? '0') === '1'
// Triggers auto layout/routing on PCB_Document / SCH_Document (verified via doc api):
// startAutoRouting / startAutoLayout / autoRouting / autoLayout / importAutoRoute* / importAutoLayout*.
// Job management (getAutoJobStatus / cancelAutoJob / getAutoJobLog) deliberately NOT matched.
const AUTO_LAYOUT_RE = /auto.?rout|auto.?layout/i

async function checkAutoLayoutGate(args) {
  if (String((args && args.path) || '') !== 'invoke') return null
  const input = (args && args.input) || {}
  let src = typeof input.code === 'string' ? input.code : ''
  const cf = input.codeFile
  if (typeof cf === 'string' && cf !== '-') {
    // Check the file EVEN WHEN inline code exists: the official CLI may prefer
    // codeFile, so a benign code + malicious codeFile must not slip through.
    try { src += String.fromCharCode(10) + await readFile(cf, 'utf8') } catch { /* unreadable codeFile: gate checks what it can read */ }
  }
  if (!src) return null
  const m = src.match(AUTO_LAYOUT_RE)
  if (m) return 'Auto layout/routing is disabled (allowAutoLayoutRouting=false). Enable it in the plugin settings or confirm with the user before routing. Blocked call: "' + m[0] + '".'
  return null
}
const BRIEF_TAG = '[dsh-eda-spec]'

const A4_FRAME = { left: 0, bottom: 0, right: 1170, top: 825 }
const A4_TITLE_BLOCK = { left: 460, bottom: 10, right: 1160, top: 190 }

function objectSchema(properties, required = []) {
  return { type: 'object', properties, ...(required.length > 0 ? { required } : {}) }
}

/** Official passthrough tools, schemas verbatim from the 4.1.126 tools/list (spec §2.1). */
export const OFFICIAL_TOOLS = [
  {
    name: 'lceda-pro.help',
    description: 'ALWAYS call this FIRST when interacting with a CLI capability. Returns available subcommands, their purpose, input schemas, and usage examples. After understanding via mcli.help, use mcli.discover to find specific commands or mcli.call to execute them.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: "Optional command path like 'github' or 'github.issue'. Omit to see top-level." } } },
  },
  {
    name: 'lceda-pro.discover',
    description: 'Search for commands by keyword AFTER using mcli.help to understand the tool. Returns matching command paths and summaries. Use mcli.help first for overview, then discover to find specifics, then mcli.call to execute.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Search query' }, limit: { type: 'number', description: 'Max results (default 10)' } }, required: ['query'] },
  },
  {
    name: 'lceda-pro.call',
    description: 'Execute a registered command. Returns real data (search results, page content, etc.). Call mcli.help FIRST for overview, optionally mcli.discover to find commands, then mcli.call to fulfill user requests.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: "Command path like 'github.issue.close' or 'search'" }, input: { type: 'object', additionalProperties: true, description: 'Command input parameters' } }, required: ['path'] },
  },
]

export const OFFICIAL_TOOL_NAMES = new Set(OFFICIAL_TOOLS.map(tool => tool.name))

/** Value-added tools (spec §2.2); input field names stay compatible with the old bridge. */
export const VALUE_TOOLS = [
  { name: 'eda_status', description: 'Bridge + official CLI status: doctor probe, live sessions, run mode, resolved CLI path/version. Read-only; returns a readable hint instead of throwing when the CLI or editor is absent.', inputSchema: objectSchema({}) },
  { name: 'eda_netlist_erc', description: 'Read-only electrical smoke test over the schematic NETLIST (no application DRC needed): duplicate designators, unconnected pins, single-endpoint nets, shorted parts, power rails and decoupling, USB D+/D- pair, crystal, reset RC, BOOT pull, Type-C CC pull-downs. Pass includeOk:true to see passing checks too.', inputSchema: objectSchema({ includeOk: { type: 'boolean' } }) },
  { name: 'eda_schematic_audit', description: 'Geometry audit of the active schematic page: symbols outside the frame, overlapping the title block, body-on-body overlap, off-grid placement. Frame/title-block primitives are dropped (P11). Read-only.', inputSchema: objectSchema({ grid: { type: 'number' }, includeOk: { type: 'boolean' } }) },
  { name: 'eda_design_audit', description: 'Read-only audit of the active PCB against docs/design-rules.md: per-net track widths, via drill/annular ring, net-name legality, board outline, copper pour, mechanical sanity, and optional PCB DRC (drc=false skips it).', inputSchema: objectSchema({ net: { type: 'string' }, drc: { type: 'boolean' } }) },
  { name: 'eda_delivery_checklist', description: 'Delivery checklist in ONE call: netlist ERC, BOM, PCB audit (+DRC), Gerber. Switches documents itself with waitForDocumentReady (switchDocuments:false keeps the current document and skips the other steps). verdict pass/incomplete/fail; outPath writes a Markdown report.', inputSchema: objectSchema({ outPath: { type: 'string' }, pcbDrc: { type: 'boolean' }, switchDocuments: { type: 'boolean' } }) },
  { name: 'eda_design_intake', description: 'Requirement intake for a new board: without answers it returns the questions in 6 sections; pass answers:{questionId:value} to record them. Persistence goes through modifyProjectDescription + read-back, falling back to a sidecar file (P12). Ask the user for critical parameters instead of guessing.', inputSchema: objectSchema({ answers: { type: 'object', additionalProperties: true }, reset: { type: 'boolean' } }) },
  { name: 'eda_workflow_guide', description: 'Return the working standard: official cli-for-ai workflow (CLI first, doc api live lookup, double ok check), grid-aligned manual layout, write barriers, batch sizes, and the PCB-order confirmation rule. Read it before laying out a sheet.', inputSchema: objectSchema({}) },
  { name: 'eda_capture', description: 'Render the active document to PNG and write it to outPath (bridge-side fs write, bypassing the SYS_FileSystem whitelist) or return a data URL with inline:true. cleanup:true deletes every capture path this session wrote.', inputSchema: objectSchema({ outPath: { type: 'string' }, inline: { type: 'boolean' }, cleanup: { type: 'boolean' } }) },
]

export const TOOLS = [...OFFICIAL_TOOLS, ...VALUE_TOOLS]

export function toolResult(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
}
export function toolError(message) {
  return { content: [{ type: 'text', text: message }], isError: true }
}

/**
 * Session resolution (spec §3): env DSH_EDA_SESSION_ID (non-empty) -> first
 * alive session with a non-empty path -> first alive -> readable error.
 * Never close/abort a user session.
 */
export function pickSessionId(sessions, envId) {
  const forced = typeof envId === 'string' ? envId.trim() : ''
  if (forced !== '') return { sessionId: forced }
  const alive = (Array.isArray(sessions) ? sessions : []).filter(entry => entry && entry.status === 'alive')
  const withPath = alive.find(entry => typeof entry.path === 'string' && entry.path !== '')
  const chosen = withPath ?? alive[0]
  if (chosen && chosen.sessionId !== undefined && chosen.sessionId !== null) return { sessionId: String(chosen.sessionId) }
  return { error: 'No live JLCEDA editor session. Open a project first: lceda-pro.call path=open input={"path":"<project file/folder>"} , or open one in the editor GUI (client >= 4.1.70).' }
}

async function resolveSession(ctx) {
  const sessions = await ctx.cli.call('session.list')
  const picked = pickSessionId(sessions, ctx.env.DSH_EDA_SESSION_ID)
  if (picked.error !== undefined) throw new Error(picked.error)
  return picked.sessionId
}

function asRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

/** P11: drop frame/title-block primitives whose box covers >40% of the page. */
export function filterSheetPrimitives(components, frame = A4_FRAME) {
  const frameArea = (frame.right - frame.left) * (frame.top - frame.bottom)
  let dropped = 0
  const kept = components.map(component => {
    const bounds = component.bounds
    if (bounds == null) return component
    const area = (bounds.right - bounds.left) * (bounds.top - bounds.bottom)
    if (area > frameArea * 0.4) { dropped += 1; return { ...component, bounds: undefined } }
    return component
  })
  return { components: kept, dropped }
}

/** PCB audit over the projected pcbData snippet payload (design-rules.ts checks). */
export function auditPcbData(data, options = {}) {
  const tracks = Array.isArray(data.tracks) ? data.tracks : []
  const vias = Array.isArray(data.vias) ? data.vias : []
  const pours = Array.isArray(data.pours) ? data.pours : []
  const outline = Array.isArray(data.outline) ? data.outline : []
  const components = Array.isArray(data.components) ? data.components : []
  const netNames = Array.isArray(data.nets) ? data.nets : []
  const violations = []
  const warnings = []
  const add = (bucket, rule, message, samples) => {
    const entry = bucket.find(item => item.rule === rule)
    if (entry === undefined) bucket.push({ rule, message, count: 1, samples: samples.slice(0, 5) })
    else { entry.count += 1; if (entry.samples.length < 5) entry.samples.push(samples[0]) }
  }

  const widthByNet = new Map()
  for (const track of tracks) {
    const net = String(track.net ?? '')
    const width = Number(track.lineWidth)
    if (!Number.isFinite(width) || width <= 0) continue
    const seen = widthByNet.get(net)
    if (seen === undefined || width < seen) widthByNet.set(net, width)
    const check = checkTrackWidth(net, width, false)
    if (!check.ok) add(violations, 'track-width-min', check.errors.join('; '), [track.primitiveId])
    else if (check.warnings.length > 0) add(warnings, 'track-width-role', check.warnings.join('; '), [track.primitiveId])
  }
  for (const via of vias) {
    const net = String(via.net ?? '')
    const hole = Number(via.holeDiameter)
    const pad = Number(via.diameter)
    if (!Number.isFinite(hole) || !Number.isFinite(pad)) continue
    const check = checkVia(net, hole, pad, false)
    if (!check.ok) add(violations, 'via-geometry', check.errors.join('; '), [via.primitiveId])
    else if (check.warnings.length > 0) add(warnings, 'via-standard', check.warnings.join('; '), [via.primitiveId])
  }
  for (const name of netNames) {
    const check = checkNetName(String(name))
    if (!check.ok) add(violations, 'net-name', check.errors.join('; '), [String(name)])
    else if (check.warnings.length > 0) add(warnings, 'net-name-style', check.warnings.join('; '), [String(name)])
  }
  if (outline.length === 0) violations.push({ rule: 'board-outline', message: 'No board outline on layer 11: auto-routing and Gerber export need a closed outline', count: 1, samples: [] })
  if (pours.length === 0) warnings.push({ rule: 'copper-pour', message: 'No copper pour: a GND pour on the top/bottom layer is the recommended way to carry ground', count: 1, samples: [] })
  if (data.silkCount === 0) warnings.push({ rule: 'silkscreen-text', message: 'No silkscreen text primitive: add board identity and pin functions (official example board carries 19).', count: 1, samples: [] })

  const flatX = []
  const flatY = []
  for (const entry of outline) {
    const source = Array.isArray(entry.polygon) ? entry.polygon : []
    for (let i = 0; i + 1 < source.length; i += 2) {
      if (typeof source[i] === 'number') { flatX.push(source[i]); flatY.push(source[i + 1]) }
    }
  }
  if (data.nonPlatedHoles === 0 && flatX.length > 0 && Math.max(...flatX) - Math.min(...flatX) > 1200) {
    warnings.push({ rule: 'mounting-hole', message: 'No non-plated mounting hole on a board wider than 1200 mil: add 3.2 mm holes in the corners.', count: 1, samples: [] })
  }

  const bodies = components.map(entry => {
    const x = Number(entry.x); const y = Number(entry.y); const w = Number(entry.width); const h = Number(entry.height)
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null
    return { name: String(entry.designator ?? '?'), bounds: { left: x - w / 2, right: x + w / 2, bottom: y - h / 2, top: y + h / 2 } }
  }).filter(entry => entry !== null)
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i].bounds; const b = bodies[j].bounds
      const sharedX = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const sharedY = Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom)
      if (sharedX > 2 && sharedY > 2) add(violations, 'component-overlap', 'Two component bodies overlap; a placement collision here becomes a placement error at assembly.', [bodies[i].name + ' x ' + bodies[j].name])
    }
  }
  if (bodies.length > 0 && flatX.length >= 3) {
    const box = { left: Math.min(...flatX), right: Math.max(...flatX), bottom: Math.min(...flatY), top: Math.max(...flatY) }
    for (const body of bodies) {
      const b = body.bounds
      if (b.left < box.left - 5 || b.right > box.right + 5 || b.bottom < box.bottom - 5 || b.top > box.top + 5) {
        add(warnings, 'component-off-board', 'A component body extends past the board outline.', [body.name])
      }
    }
  }

  const drc = asRecord(data.drc)
  const drcOut = { ran: drc.ran === true, reason: drc.reason ?? null, violationCount: drc.violationCount ?? null }
  if (drcOut.ran && drcOut.violationCount !== null && drcOut.violationCount > 0) {
    violations.push({ rule: 'drc', message: 'PCB DRC reports ' + drcOut.violationCount + ' violation(s)', count: drcOut.violationCount, samples: [] })
  }
  const checklist = [
    { item: '板框存在（层 11 闭合折线）', status: outline.length > 0 ? 'pass' : 'fail' },
    { item: '走线宽度 ≥ ' + MIN_TRACK_WIDTH_MIL + ' mil（0.15 mm）', status: violations.some(item => item.rule === 'track-width-min') ? 'fail' : 'pass' },
    { item: '过孔孔径/焊环合规（≥' + VIA_HOLE_MIN_MM + ' mm 建议，焊环 ≥' + ANNULUS_MIN_MM + ' mm）', status: violations.some(item => item.rule === 'via-geometry') ? 'fail' : 'pass' },
    { item: '网络名仅含可解析字符', status: violations.some(item => item.rule === 'net-name') ? 'fail' : 'pass' },
    { item: 'GND 铺铜', status: pours.length > 0 ? 'pass' : 'warn' },
    { item: 'PCB DRC', status: drcOut.violationCount === 0 ? 'pass' : (drcOut.violationCount === null ? 'unknown' : 'fail') },
  ]
  return {
    ok: violations.length === 0,
    counts: { tracks: tracks.length, vias: vias.length, pours: pours.length, outlinePolylines: outline.length, nets: netNames.length, componentsRead: components.length },
    minWidthByNet: Object.fromEntries([...widthByNet.entries()].map(([net, width]) => [net, { widthMil: width, role: classifyNet(net), suggestedMil: suggestTrackWidthMil(net) }])),
    violations, warnings, checklist, drc: drcOut,
    rules: {
      minTrackMil: MIN_TRACK_WIDTH_MIL,
      trackWidthTiers: TRACK_WIDTH_MIL,
      viaSizesMm: VIA_SIZES_MM,
      viaHoleMinMm: VIA_HOLE_MIN_MM,
      annulusMinMm: ANNULUS_MIN_MM,
      pourClearanceMil: { required: POUR_CLEARANCE_MIN_MIL, recommended: POUR_CLEARANCE_RECOMMENDED_MIL },
      silkscreenMinMm: { height: SILKSCREEN_HEIGHT_MIN_MM, width: SILKSCREEN_WIDTH_MIN_MM },
      boardOutlineWidthMil: BOARD_OUTLINE_WIDTH_MIL,
    },
  }
}

function briefBlock(brief) {
  return BRIEF_TAG + ' ' + JSON.stringify(brief)
}
function parseBriefBlock(description) {
  const text = typeof description === 'string' ? description : ''
  const index = text.indexOf(BRIEF_TAG)
  if (index < 0) return null
  const body = text.slice(index + BRIEF_TAG.length).trim()
  const close = body.indexOf('}')
  try {
    const parsed = JSON.parse(close < 0 ? body : body.slice(0, close + 1))
    return parsed !== null && typeof parsed === 'object' ? parsed : null
  } catch { return null }
}
/** Sidecar file next to a local project directory (P12 fallback). */
function specFilePath(project) {
  const dir = String(project?.teamUuid ?? '')
  const uuid = String(project?.uuid ?? '')
  if (dir === '' || uuid === '') return ''
  if (!/^[A-Za-z]:[\\/]/.test(dir) && !dir.startsWith('/')) return ''
  return join(dir, '.dsh-eda-spec', uuid + '.json')
}

export function createBridgeState() {
  return { capturedFiles: [], designBrief: null }
}

/** Value-tool execution with injectable deps (tests pass a mock cli). */
export async function executeValueTool(name, rawArgs, ctx) {
  const args = asRecord(rawArgs)
  const timeoutMs = ctx.timeoutMs ?? TOOL_TIMEOUT_MS
  const invoke = (snippet, snippetArgs) => resolveSession(ctx).then(session => ctx.cli.invoke(session, SNIPPETS[snippet], snippetArgs, timeoutMs))

  switch (name) {
    case 'eda_status': {
      const resolved = ctx.cli.resolve()
      const out = {
        ok: true, connected: false, bridgeVersion: VERSION,
        cli: { path: resolved?.executable ?? null, version: null, source: resolved?.source ?? null },
        doctor: null, sessions: [], mode: null, sessionId: null, hint: '',
      }
      if (resolved === undefined) {
        out.hint = 'lceda-pro executable not found. Set DSH_EDA_EXECUTABLE (or the edaExecutable setting) to lceda-pro.exe; JLCEDA Pro desktop client >= 4.1.70 is required (browser/online editions are not supported).'
        return out
      }
      try {
        out.doctor = asRecord(await ctx.cli.call('doctor'))
        out.cli.version = out.doctor.bridgeVersion ?? null
      } catch (error) { out.hint = 'doctor failed: ' + (error instanceof Error ? error.message : String(error)) }
      try {
        const sessions = await ctx.cli.call('session.list')
        out.sessions = Array.isArray(sessions) ? sessions : []
      } catch (error) { if (out.hint === '') out.hint = 'session.list failed: ' + (error instanceof Error ? error.message : String(error)) }
      try {
        const mode = asRecord(await ctx.cli.call('mode.query'))
        out.mode = mode.mode ?? null
      } catch { /* mode is informational */ }
      const picked = pickSessionId(out.sessions, ctx.env.DSH_EDA_SESSION_ID)
      out.sessionId = picked.sessionId ?? null
      out.connected = out.doctor?.connected === true && out.sessions.some(entry => entry?.status === 'alive')
      if (out.hint === '') {
        out.hint = !out.connected
          ? 'Editor endpoint not connected: start the JLCEDA Pro desktop client (>= 4.1.70).'
          : (out.sessionId === null
            ? 'Editor is up but no live session: open a project with lceda-pro.call path=open.'
            : 'ok')
      }
      return out
    }

    case 'eda_netlist_erc': {
      const netlist = await invoke('netlist', { timeoutMs: 15000 })
      const report = runNetlistErc(netlist)
      const checks = args.includeOk === true ? report.checks : report.checks.filter(check => check.status !== 'pass')
      return {
        ok: report.ok, counts: report.counts, componentCount: report.componentCount, netCount: report.netCount, checks,
        hint: netlist === null
          ? 'No netlist produced: open a schematic page first (lceda-pro.call path=invoke with eda.dmt_EditorControl.openDocument, or eda_delivery_checklist which switches documents).'
          : (report.ok
            ? 'No electrical failure found. This is a smoke test, not a simulation: run DRC and review the schematic as well.'
            : 'Fix the failing checks before routing.'),
      }
    }

    case 'eda_schematic_audit': {
      const payload = asRecord(await invoke('schematicComponents', {}))
      const raw = Array.isArray(payload.components) ? payload.components : []
      const { components, dropped } = filterSheetPrimitives(raw)
      const report = auditSchematicGeometry({
        components,
        frame: A4_FRAME,
        titleBlock: A4_TITLE_BLOCK,
        grid: args.grid === undefined ? 10 : Number(args.grid),
      })
      const checks = args.includeOk === true ? report.checks : report.checks.filter(check => check.status !== 'pass')
      return {
        ok: report.ok, counts: report.counts, componentCount: report.componentCount,
        boxesRead: components.filter(component => component.bounds !== undefined).length,
        droppedSheetPrimitives: dropped, checks,
        notes: dropped > 0 ? ['Skipped ' + dropped + ' primitive(s) whose box covers the whole sheet (frame/title block, P11).'] : [],
      }
    }

    case 'eda_design_audit': {
      const data = asRecord(await invoke('pcbData', {
        net: args.net === undefined ? undefined : String(args.net),
        drc: args.drc !== false,
      }))
      return auditPcbData(data)
    }

    case 'eda_delivery_checklist': {
      const steps = []
      const startedAt = new Date().toISOString()
      const project = await invoke('projectInfo', {}).catch(() => null)
      const boards = Array.isArray(project?.data) ? project.data : []
      const schematicPage = boards[0]?.schematic?.page?.[0]?.uuid ?? ''
      const pcbUuid = boards.find(board => board?.pcb?.uuid)?.pcb?.uuid ?? ''
      const switchDocuments = args.switchDocuments !== false
      const activeType = async () => {
        try { return Number((await invoke('activeDocument', {}))?.documentType) } catch { return NaN }
      }
      // P14: readiness barrier instead of a fixed sleep after openDocument.
      const activate = async (uuid) => {
        if (typeof uuid !== 'string' || uuid === '') return false
        try { await invoke('switchDocument', { uuid, timeoutMs: 15000 }); return true } catch { return false }
      }

      let netlistErc = null
      const onSchematic = switchDocuments ? await activate(schematicPage) : (await activeType()) === 1
      if (!onSchematic) {
        steps.push({ step: 'netlist-erc', document: 'schematic', ok: false, skipped: 'schematic page is not the active document' })
        steps.push({ step: 'bom', document: 'schematic', ok: false, skipped: 'schematic page is not the active document' })
      } else {
        try {
          netlistErc = runNetlistErc(await invoke('netlist', { timeoutMs: 15000 }))
          steps.push({ step: 'netlist-erc', document: 'schematic', ok: netlistErc.ok, detail: netlistErc.counts, failing: netlistErc.checks.filter(check => check.status === 'fail').map(check => check.id) })
        } catch (error) {
          steps.push({ step: 'netlist-erc', document: 'schematic', ok: false, error: error instanceof Error ? error.message : String(error) })
        }
        try {
          const bomPayload = asRecord(await invoke('bom', {}))
          const rows = Number(bomPayload.rows ?? 0)
          steps.push({ step: 'bom', document: 'schematic', ok: rows > 0, detail: { rows }, ...(rows > 0 ? {} : { error: 'no BOM rows exported' }) })
        } catch (error) {
          steps.push({ step: 'bom', document: 'schematic', ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      }

      const onPcb = switchDocuments ? await activate(pcbUuid) : (await activeType()) === 3
      let pcbAudit = null
      let gerber = null
      if (!onPcb) {
        steps.push({ step: 'pcb-audit', document: 'pcb', ok: false, skipped: 'PCB is not the active document' })
        steps.push({ step: 'gerber', document: 'pcb', ok: false, skipped: 'PCB is not the active document' })
      } else {
        try {
          pcbAudit = auditPcbData(asRecord(await invoke('pcbData', { drc: args.pcbDrc !== false })))
          steps.push({ step: 'pcb-audit', document: 'pcb', ok: pcbAudit.violations.length === 0, detail: { violations: pcbAudit.violations.length, warnings: pcbAudit.warnings.length, drc: pcbAudit.drc }, failing: pcbAudit.violations.map(entry => entry.rule) })
        } catch (error) {
          steps.push({ step: 'pcb-audit', document: 'pcb', ok: false, error: error instanceof Error ? error.message : String(error) })
        }
        try {
          const payload = asRecord(await invoke('gerber', {}))
          const bytes = Number(payload.bytes ?? 0)
          gerber = { bytes, ok: bytes > 1000 }
          steps.push({ step: 'gerber', document: 'pcb', ok: gerber.ok, detail: { bytes } })
        } catch (error) {
          steps.push({ step: 'gerber', document: 'pcb', ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      }

      const failedSteps = steps.filter(step => step.ok !== true && step.skipped === undefined)
      const skippedSteps = steps.filter(step => step.ok !== true && step.skipped !== undefined)
      const verdict = failedSteps.length > 0 ? 'fail' : (skippedSteps.length > 0 ? 'incomplete' : 'pass')
      const report = {
        ok: verdict === 'pass', verdict,
        failedSteps: failedSteps.map(step => step.step),
        skippedSteps: skippedSteps.map(step => step.step),
        next: verdict === 'pass'
          ? 'Every step passed. PCB ordering still requires explicit user confirmation before any order API call.'
          : (verdict === 'incomplete'
            ? 'Run the checklist again with the other document active (' + skippedSteps.map(step => step.document).filter((value, index, all) => all.indexOf(value) === index).join(', ') + ' needed).'
            : 'Fix the failing steps first; skipped steps are listed separately.'),
        startedAt, finishedAt: new Date().toISOString(),
        documents: { schematicPage, pcb: pcbUuid, switched: switchDocuments },
        netlistErc: netlistErc === null ? null : { ok: netlistErc.ok, counts: netlistErc.counts, componentCount: netlistErc.componentCount, netCount: netlistErc.netCount },
        pcbAudit: pcbAudit === null ? null : { violations: pcbAudit.violations, warnings: pcbAudit.warnings },
        gerber,
      }
      const outPath = args.outPath === undefined ? '' : String(args.outPath).trim()
      if (outPath !== '') {
        const markdown = [
          '# 交付检查报告', '',
          '- 开始：' + report.startedAt,
          '- 结束：' + report.finishedAt,
          '- 结论：' + (report.ok ? 'PASS（可以下单，仍需用户确认）' : '未通过'),
          '- 原理图页：' + (schematicPage || '未取到'),
          '- PCB：' + (pcbUuid || '未取到'), '',
          '| 步骤 | 文档 | 结果 | 说明 |', '|---|---|---|---|',
          ...steps.map(step => '| ' + step.step + ' | ' + step.document + ' | ' + (step.ok === true ? 'PASS' : (step.skipped !== undefined ? 'SKIP' : 'FAIL')) + ' | ' + JSON.stringify(step.detail ?? step.error ?? step.skipped ?? {}) + ' |'),
          '', '## 电气检查（eda_netlist_erc）', '',
          ...(netlistErc === null ? ['（未执行）'] : netlistErc.checks.map(check => '- [' + check.status + '] ' + check.id + '：' + check.message)),
          '', '## PCB 审计', '',
          ...(pcbAudit === null ? ['（未执行）'] : [
            '- 违规：' + pcbAudit.violations.length,
            '- 警告：' + pcbAudit.warnings.length,
            ...pcbAudit.violations.map(entry => '  - ' + entry.rule + '：' + entry.message),
            ...pcbAudit.warnings.map(entry => '  - (warn) ' + entry.rule + '：' + entry.message),
          ]),
          '', '## 制造文件', '',
          '- Gerber：' + (gerber === null ? '未导出' : gerber.bytes + ' 字节'), '',
        ].join(String.fromCharCode(10))
        await writeFile(outPath, markdown)
        report.reportPath = outPath
      }
      return report
    }

    case 'eda_design_intake': {
      const state = ctx.state
      if (args.reset === true) state.designBrief = null
      let project = null
      if (state.designBrief === null) {
        try {
          project = await invoke('projectInfo', {})
          const stored = parseBriefBlock(project?.description)
          if (stored !== null) state.designBrief = stored
        } catch { /* no project open: session-only */ }
      }
      const answers = args.answers !== undefined && args.answers !== null ? args.answers : null
      const answersReport = buildIntake(answers)
      const merged = { ...(state.designBrief ?? {}), ...answersReport.brief }
      const mergedReport = buildIntake(merged)
      let persisted = false
      let persistVia = 'none'
      let persistPath = ''
      if (Object.keys(merged).length > 0) {
        state.designBrief = merged
        if (answers !== null) {
          try {
            if (project === null) project = await invoke('projectInfo', {})
            const projectUuid = String(project?.uuid ?? '')
            const existing = typeof project?.description === 'string' ? project.description : ''
            const index = existing.indexOf(BRIEF_TAG)
            const base = index < 0 ? existing : existing.slice(0, index).trimEnd()
            const next = (base === '' ? '' : base + String.fromCharCode(10)) + briefBlock(merged)
            let stored = false
            if (projectUuid !== '') {
              try {
                // P12: write + read-back; the description write can be inert.
                const outcome = asRecord(await invoke('persistBrief', { uuid: projectUuid, description: next, tag: BRIEF_TAG }))
                stored = outcome.stored === true
                if (stored) persistVia = 'description'
              } catch { stored = false }
            }
            if (!stored) {
              const sidecar = specFilePath(project)
              if (sidecar !== '') {
                await mkdir(join(sidecar, '..'), { recursive: true })
                await writeFile(sidecar, JSON.stringify({ projectUuid, brief: merged }, null, 2) + String.fromCharCode(10))
                const check = JSON.parse(await readFile(sidecar, 'utf8'))
                stored = check !== null && typeof check === 'object' && Object.keys(merged).every(key => check.brief?.[key] === merged[key])
                if (stored) { persistVia = 'file'; persistPath = sidecar }
              }
            }
            persisted = stored === true
          } catch { persisted = false }
        }
      }
      return {
        ready: mergedReport.ready,
        questionCount: mergedReport.questionCount,
        criticalCount: mergedReport.criticalCount,
        answered: mergedReport.answered,
        missingCritical: mergedReport.missingCritical,
        unknownAnswerKeys: mergedReport.unknownAnswerKeys,
        brief: mergedReport.brief,
        hydratedFromProject: answers === null && state.designBrief !== null,
        persisted, persistVia, persistPath,
        sections: mergedReport.sections.filter(section => section.questions.some(question => mergedReport.brief[question.id] === undefined)),
        next: mergedReport.ready
          ? 'All critical parameters are known: lay out the schematic, then eda_netlist_erc before routing.'
          : 'Ask the user for the missing critical parameters with ask_user_question, grouped by section, before placing parts. Do not invent values.',
      }
    }

    case 'eda_workflow_guide':
      return { summary: WORKFLOW_SUMMARY, guide: WORKFLOW_GUIDE }

    case 'eda_capture': {
      const state = ctx.state
      if (args.cleanup === true) {
        const removed = []
        const failed = []
        for (const file of state.capturedFiles.splice(0, state.capturedFiles.length)) {
          try { await unlink(file); removed.push(file) } catch { failed.push(file) }
        }
        return { ok: failed.length === 0, removed, failed, hint: 'Capture files are scratch: delete them as soon as you have looked at the image.' }
      }
      const captured = asRecord(await invoke('capture', {}))
      const base64 = typeof captured.base64 === 'string' ? captured.base64 : ''
      if (base64 === '') throw new Error('eda_capture: the editor returned no image (is a document tab active?)')
      const pngBytes = Buffer.from(base64, 'base64')
      const mime = typeof captured.mime === 'string' ? captured.mime : 'image/png'
      const capturePath = args.outPath === undefined ? '' : String(args.outPath).trim()
      if (capturePath !== '') {
        // Bridge-side fs write: bypasses the editor SYS_FileSystem whitelist.
        await writeFile(capturePath, pngBytes)
        state.capturedFiles.push(capturePath)
        return { ok: true, written: capturePath, bytes: pngBytes.length, hint: 'Read the file with the image reader, then call eda_capture({cleanup:true}).' }
      }
      if (args.inline === true) return { ok: true, bytes: pngBytes.length, dataUrl: 'data:' + mime + ';base64,' + base64 }
      return { ok: true, bytes: pngBytes.length, hint: 'Pass outPath to save a PNG, or inline:true to receive the data URL.' }
    }

    default:
      throw new Error('unknown tool: ' + name)
  }
}

function writeJson(value) {
  process.stdout.write(JSON.stringify(value) + String.fromCharCode(10))
}

export async function handleMethod(method, params, ctx) {
  if (method === 'initialize') {
    const protocolVersion = params && params.protocolVersion ? params.protocolVersion : '2024-11-05'
    return { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'dsh-eda-mcp-bridge', version: VERSION } }
  }
  if (method === 'notifications/initialized') return undefined
  if (method === 'notifications/cancelled') return undefined
  if (method === 'ping') return {}
  if (method === 'tools/list') return { tools: TOOLS }
  if (method === 'tools/call') {
    const name = String((params && params.name) || '')
    const args = (params && params.arguments) || {}
    if (OFFICIAL_TOOL_NAMES.has(name)) {
      // Hard gate: block auto layout/routing invokes unless explicitly allowed.
      if (name === 'lceda-pro.call' && !ALLOW_AUTO_LAYOUT) {
        const blocked = await checkAutoLayoutGate(args)
        if (blocked) return toolError(blocked)
      }
      // Passthrough: keep the official result shape (content/isError) untouched.
      try { return await ctx.cli.callToolRaw(name, args) }
      catch (error) { return toolError(error instanceof Error ? error.message : String(error)) }
    }
    try { return toolResult(await executeValueTool(name, args, ctx)) }
    catch (error) { return toolError(error instanceof Error ? error.message : String(error)) }
  }
  throw new Error('method not found: ' + method)
}

/**
 * Exit as soon as the host lets go (P8/P16): kill ONLY the official MCP client
 * child, then leave immediately — never the official `stop` command, which
 * would stop the user's editor service.
 */
export function createShutdown(kill, exit) {
  let done = false
  return () => {
    if (done) return
    done = true
    try { kill() } catch { /* best effort */ }
    exit(0)
  }
}

function main() {
  const cli = new OfficialCli({
    timeoutMs: TOOL_TIMEOUT_MS,
    onStderr: text => process.stderr.write('[lceda-pro] ' + text),
  })
  const ctx = { cli, env: process.env, timeoutMs: TOOL_TIMEOUT_MS, state: createBridgeState() }
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', (line) => {
    let message
    try { message = JSON.parse(line) } catch { return }
    if (message === null || typeof message !== 'object' || message.jsonrpc !== '2.0') return
    if (message.id !== undefined && message.method !== undefined) {
      void handleMethod(message.method, message.params ?? {}, ctx).then((result) => {
        if (result !== undefined) writeJson({ jsonrpc: '2.0', id: message.id, result })
      }).catch((error) => {
        writeJson({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: error instanceof Error ? error.message : String(error) } })
      })
    } else if (message.method !== undefined) {
      void handleMethod(message.method, message.params ?? {}, ctx).catch(() => { /* notifications best-effort */ })
    }
  })
  const shutdown = createShutdown(() => cli.kill(), code => process.exit(code))
  process.stdin.on('end', shutdown)
  process.stdin.on('close', shutdown)
  process.on('disconnect', shutdown)
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
  process.stderr.write('[dsh-eda-mcp] bridge ' + VERSION + ' (official CLI proxy) ready on stdio' + String.fromCharCode(10))
}

// Start only when run as the bridge entry (bundled lib/bridge.mjs or direct node),
// never when a test imports this module for its seams.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolvePath(process.argv[1])).href) {
  main()
}

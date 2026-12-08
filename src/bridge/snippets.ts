/**
 * invoke snippets for the value-added tools (spec §2.2/§3).
 *
 * Each entry is an async function BODY run by `lceda-pro invoke` in the editor
 * command space; parameters arrive via __CLI__.args. The official static API
 * hangs off the global `eda` object (measured: bare `sch_*` names are
 * ReferenceError). Business failure THROWS here so the outer ok:false carries a
 * readable message (double-layer check).
 *
 * Netlist format: getNetlistFile's netlistType is passed EXPLICITLY as 'JLCEDA'
 * (ESYS_NetlistType.JLCEDA_PRO, confirmed via doc api) instead of relying on the
 * default — no project was open on the build machine to measure the default,
 * and the JLCEDA JSON shape is what parseNetlist/runNetlistErc consume.
 */

export const SNIPPETS = {
  /** Active document identity (documentType 1 = schematic page, 3 = PCB). */
  activeDocument: `
const d = await eda.dmt_SelectControl.getCurrentDocumentInfo()
return d ? { documentType: d.documentType ?? null, uuid: d.uuid ?? null, tabId: d.tabId ?? null } : null
`,

  /** Current project info, or null when no project is open. */
  projectInfo: `
const p = await eda.dmt_Project.getCurrentProjectInfo()
return p ?? null
`,

  /**
   * Netlist as parsed JLCEDA JSON. Returns null when no file is produced (no
   * schematic active), matching the old fetchParsedNetlist contract. The
   * consistency barrier is only usable while a schematic is active; ok:false +
   * timeout:false means "unavailable", not a timeout, so it is not fatal here.
   */
  netlist: `
const args = __CLI__.args ?? {}
try {
  await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: args.timeoutMs ?? 15000 })
} catch { /* barrier unavailable on this document: read-only export still works */ }
const file = await eda.sch_ManufactureData.getNetlistFile(undefined, 'JLCEDA')
if (!file) return null
const text = await file.text()
let parsed
try { parsed = JSON.parse(text) } catch {
  throw new Error('netlist: JLCEDA netlist text is not JSON (length ' + text.length + ')')
}
if (parsed === null || typeof parsed !== 'object') throw new Error('netlist: parsed netlist is not an object')
return parsed
`,

  /** Schematic components + bounding boxes for the geometry audit (P11 filter runs in the bridge). */
  schematicComponents: `
const args = __CLI__.args ?? {}
const list = await eda.sch_PrimitiveComponent.getAll(undefined, args.allSchematicPages === true)
const items = Array.isArray(list) ? list.slice(0, 200) : []
const out = []
for (let i = 0; i < items.length; i++) {
  const entry = items[i] ?? {}
  const id = String(entry.primitiveId ?? entry.id ?? '')
  let bounds = null
  if (id !== '') {
    try {
      const b = await eda.sch_Primitive.getPrimitivesBBox([id])
      if (b && [b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite)) {
        bounds = { left: b.minX, right: b.maxX, bottom: b.minY, top: b.maxY }
      }
    } catch { /* a primitive without a box is still listed, just un-auditable */ }
  }
  out.push({
    designator: String(entry.designator ?? entry.name ?? ('#' + i)),
    x: Number(entry.x ?? 0),
    y: Number(entry.y ?? 0),
    bounds,
  })
}
return { components: out }
`,

  /**
   * PCB audit inputs, projected to the fields design-rules checks need (raw
   * primitive arrays can be huge). Optional DRC runs in the same invoke.
   */
  pcbData: `
const args = __CLI__.args ?? {}
const net = typeof args.net === 'string' && args.net !== '' ? args.net : undefined
const arr = (v) => Array.isArray(v) ? v : []
const pick = (o, ...keys) => { for (const k of keys) { if (o && o[k] !== undefined && o[k] !== null) return o[k] } return undefined }
const tracks = arr(await eda.pcb_PrimitiveLine.getAll(net, undefined, undefined)).map(t => ({
  net: String(pick(t, 'net', 'Net') ?? ''),
  lineWidth: Number(pick(t, 'lineWidth', 'LineWidth')),
  primitiveId: String(pick(t, 'primitiveId', 'PrimitiveId') ?? ''),
}))
const vias = arr(await eda.pcb_PrimitiveVia.getAll(net, undefined)).map(v => ({
  net: String(pick(v, 'net', 'Net') ?? ''),
  holeDiameter: Number(pick(v, 'holeDiameter', 'HoleDiameter')),
  diameter: Number(pick(v, 'diameter', 'Diameter')),
  primitiveId: String(pick(v, 'primitiveId', 'PrimitiveId') ?? ''),
}))
const pours = arr(await eda.pcb_PrimitivePour.getAll(net, undefined, undefined)).map(p => ({
  net: String(pick(p, 'net', 'Net') ?? ''),
}))
const outline = arr(await eda.pcb_PrimitivePolyline.getAll(undefined, 11, undefined)).map(o => ({
  polygon: (o && o.polygon && Array.isArray(o.polygon.polygon)) ? o.polygon.polygon : [],
}))
let components = []
try {
  components = arr(await eda.pcb_PrimitiveComponent.getAll(1, undefined)).map(c => ({
    designator: String(pick(c, 'designator', 'Designator') ?? pick(c, 'primitiveId', 'PrimitiveId') ?? '?'),
    x: Number(pick(c, 'x', 'X')), y: Number(pick(c, 'y', 'Y')),
    width: Number(pick(c, 'width', 'Width')), height: Number(pick(c, 'height', 'Height')),
  }))
} catch { /* P13: some builds return nothing here; counts.componentsRead exposes it */ }
let nets = []
try { nets = arr(await eda.pcb_Net.getAllNetsName()).map(String) } catch { /* optional read */ }
let silkCount = null
try { silkCount = arr(await eda.pcb_PrimitiveString.getAll(3, undefined)).length } catch { /* optional read */ }
let nonPlatedHoles = null
try {
  nonPlatedHoles = arr(await eda.pcb_PrimitivePad.getAll(12, undefined, undefined))
    .filter(p => (p?.metallization ?? p?.Metallization) === false).length
} catch { /* optional read */ }
let drc = { ran: false, reason: null, violationCount: null }
if (args.drc === true) {
  try {
    const r = await eda.pcb_Drc.check(true, false, true)
    drc = { ran: true, reason: null, violationCount: Array.isArray(r) ? r.length : (r === true ? 0 : null) }
  } catch (e) {
    drc = { ran: false, reason: String(e && e.message ? e.message : e), violationCount: null }
  }
}
return { tracks, vias, pours, outline, components, nets, silkCount, nonPlatedHoles, drc }
`,

  /** Switch the active document and wait for readiness (P14: no fixed sleep). */
  switchDocument: `
const args = __CLI__.args ?? {}
const uuid = String(args.uuid ?? '')
if (uuid === '') throw new Error('switchDocument: uuid is required')
const tabId = await eda.dmt_EditorControl.openDocument(uuid)
const ready = await eda.dmt_EditorControl.waitForDocumentReady(tabId ?? uuid, args.timeoutMs ?? 15000)
if (ready === false) throw new Error('switchDocument: document ' + uuid + ' not ready within timeout')
return { tabId: tabId ?? null, ready: ready !== false }
`,

  /** Gerber export probe for the delivery checklist (bytes only, no payload). */
  gerber: `
const file = await eda.pcb_ManufactureData.getGerberFile()
if (!file) throw new Error('gerber: no file produced (is a PCB document active?)')
return { name: file.name ?? null, bytes: Number(file.size ?? 0) }
`,

  /** BOM export probe: csv row count, UTF-16LE BOM handled (old build exported UTF-16). */
  bom: `
const file = await eda.sch_ManufactureData.getBomFile(undefined, 'csv')
if (!file) throw new Error('bom: no file produced (is a schematic document active?)')
const buf = new Uint8Array(await file.arrayBuffer())
const text = (buf[0] === 0xFF && buf[1] === 0xFE)
  ? new TextDecoder('utf-16le').decode(buf)
  : new TextDecoder('utf-8').decode(buf)
const lines = text.split(String.fromCharCode(10)).map(l => l.trim()).filter(l => l !== '')
return { rows: Math.max(0, lines.length - 1) }
`,

  /**
   * Persist the design brief into the project description and READ IT BACK
   * (P12: modifyProjectDescription can report success without writing).
   */
  persistBrief: `
const args = __CLI__.args ?? {}
const uuid = String(args.uuid ?? '')
const description = String(args.description ?? '')
const tag = String(args.tag ?? '[dsh-eda-spec]')
if (uuid === '') throw new Error('persistBrief: project uuid is required')
await eda.dmt_Project.modifyProjectDescription(uuid, description)
const back = await eda.dmt_Project.getCurrentProjectInfo()
const stored = String(back?.description ?? '').includes(tag)
return { stored, description: String(back?.description ?? '') }
`,

  /** Render the active canvas to PNG base64 (Blob in 4.1; bridge writes the file). */
  capture: `
const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage()
if (!blob) throw new Error('capture: the editor returned no image (is a document tab active?)')
const buf = new Uint8Array(await blob.arrayBuffer())
let bin = ''
const CH = 8192
for (let i = 0; i < buf.length; i += CH) bin += String.fromCharCode.apply(null, buf.subarray(i, i + CH))
return { base64: btoa(bin), mime: blob.type || 'image/png', bytes: buf.length }
`,
} as const

export type SnippetName = keyof typeof SNIPPETS

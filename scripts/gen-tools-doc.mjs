// Generates docs/tools.md from the built bridge's MCP `tools/list`.
//
//   node build.mjs && node scripts/gen-tools-doc.mjs
//
// The bridge is spawned over stdio exactly like DSH spawns it, so the document
// always matches what the agent can actually call.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const bridge = join(root, 'lib', 'bridge.mjs')
const outFile = join(root, 'docs', 'tools.md')

const child = spawn(process.execPath, [bridge], { stdio: ['pipe', 'pipe', 'ignore'] })
let buffer = ''
const pending = new Map()
let nextId = 1

child.stdout.on('data', (chunk) => {
  buffer += chunk.toString('utf8')
  let index
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index)
    buffer = buffer.slice(index + 1)
    if (line.trim() === '') continue
    const message = JSON.parse(line)
    const resolve = pending.get(message.id)
    if (resolve !== undefined) { pending.delete(message.id); resolve(message) }
  }
})

function rpc(method, params) {
  const id = nextId
  nextId += 1
  return new Promise((resolve) => {
    pending.set(id, resolve)
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
}

function paramsOf(schema) {
  const props = schema?.properties ?? {}
  const required = Array.isArray(schema?.required) ? schema.required : []
  return Object.entries(props).map(([key, spec]) => {
    const type = Array.isArray(spec.type) ? spec.type.join('|') : (spec.type ?? 'any')
    return key + (required.includes(key) ? '' : '?') + ': ' + type
  }).join(', ')
}

function escapeCell(text) {
  return String(text ?? '').replace(/\|/g, '\\|')
}

const GROUPS = [
  ['Official CLI passthrough', /^lceda-pro\./],
  ['Value-add audit & guide', /^eda_/],
]

await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'docs', version: '0.0.0' } })
const listed = await rpc('tools/list', {})
const tools = listed.result.tools

const seen = new Set()
const lines = [
  '# Tool reference (generated)',
  '',
  'Generated from the built bridge\'s MCP `tools/list` by `node scripts/gen-tools-doc.mjs` — this is the',
  'authoritative list of what the agent can call. The bridge proxies the official JLCEDA EDA Pro v4.1',
  'CLI (`lceda-pro --mcp stdio`): **Official CLI passthrough** tools forward to the editor; **value-add**',
  'tools run read-only audits/guides over the official invoke. Coordinates: schematic/symbol = **0.01 inch**',
  '(MCP units), PCB = **mil**. Design limits (track widths, via sizes, net naming) are in',
  '[design-rules.md](design-rules.md); the official CLI workflow is in [cli-for-ai.md](https://prodocs.lceda.cn/docs/cli-for-ai.md).',
  '',
]

for (const [title, pattern] of GROUPS) {
  const picked = tools.filter(tool => pattern.test(tool.name))
  if (picked.length === 0) continue
  lines.push('## ' + title, '', '| Tool | Description | Parameters |', '|---|---|---|')
  for (const tool of picked) {
    seen.add(tool.name)
    lines.push('| `' + tool.name + '` | ' + escapeCell(tool.description) + ' | `' + paramsOf(tool.inputSchema) + '` |')
  }
  lines.push('')
}

const rest = tools.filter(tool => !seen.has(tool.name))
if (rest.length > 0) {
  lines.push('## Other', '', '| Tool | Description | Parameters |', '|---|---|---|')
  for (const tool of rest) {
    lines.push('| `' + tool.name + '` | ' + escapeCell(tool.description) + ' | `' + paramsOf(tool.inputSchema) + '` |')
  }
  lines.push('')
}

mkdirSync(dirname(outFile), { recursive: true })
writeFileSync(outFile, lines.join('\n') + '\n', 'utf8')
console.log('wrote ' + outFile + ' (' + tools.length + ' tools, ' + rest.length + ' ungrouped)')
child.kill()
process.exit(0)

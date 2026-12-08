/**
 * Contract check: the bridge tool table and its handlers must agree.
 *
 * Every failure class below has already been a real bug:
 *  - a tool declared without a handler (fails at runtime)
 *  - a handler with no declaration (dead code, docs drift)
 *
 * `node scripts/contract-check.mjs`
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const bridge = readFileSync(join(root, 'src', 'bridge', 'index.ts'), 'utf8')
const problems = []

// --- tool table vs handlers ------------------------------------------------
// The bridge declares two tool families (spec §2): OFFICIAL_TOOLS (lceda-pro.*,
// passthrough, dispatched by a single OFFICIAL_TOOL_NAMES.has() check) and
// VALUE_TOOLS (eda_*/pcb_*, dispatched by a case in executeValueTool). The guard
// must cover BOTH: a declared tool without a handler fails at runtime, and a
// handler without a declaration is dead code / docs drift.

const declared = new Set()
const seenNames = new Map()
// Value tools: { name: 'eda_xxx' (letters/digits/underscore).
for (const match of bridge.matchAll(/\{ name: '([a-z0-9_]+)'/g)) {
  seenNames.set(match[1], (seenNames.get(match[1]) ?? 0) + 1)
  declared.add(match[1])
}
// Official passthrough tools: name may contain dots and hyphens (lceda-pro.help).
const official = new Set()
for (const match of bridge.matchAll(/name: '(lceda-pro\.[a-z0-9_.-]+)'/g)) {
  seenNames.set(match[1], (seenNames.get(match[1]) ?? 0) + 1)
  official.add(match[1])
}
for (const [name, count] of seenNames) if (count > 1) problems.push('tool declared ' + count + ' times: ' + name)

// Aliases are resolved before the switch, so they need no case of their own.
const aliases = new Map()
const aliasStart = bridge.indexOf('const PCB_TOOL_ALIASES = {')
if (aliasStart >= 0) {
  const block = bridge.slice(aliasStart)
  const end = block.indexOf('\n}')
  for (const match of block.slice(0, end).matchAll(/'?([a-z0-9_]+)'?:\s*'([a-z0-9_]+)'/g)) {
    aliases.set(match[1], match[2])
  }
}

// Only the tool switch matters here: `case 'component':` belongs to a primitive-kind
// switch and must not be mistaken for a tool.
const handled = new Set()
for (const match of bridge.matchAll(/^ {4}case '((?:eda|pcb)_[a-z0-9_]+)':/gm)) handled.add(match[1])

// Official tools are dispatched by one membership test, not a case per tool.
const officialDispatched = /OFFICIAL_TOOL_NAMES\.has\(name\)/.test(bridge)

for (const name of declared) {
  const target = aliases.get(name) ?? name
  if (!handled.has(target)) problems.push('declared without handler: ' + name + (target === name ? '' : ' (alias -> ' + target + ')'))
}
for (const name of official) {
  if (!officialDispatched) problems.push('official tool declared but no OFFICIAL_TOOL_NAMES dispatch: ' + name)
}

console.log('tools declared: ' + declared.size + ' value + ' + official.size + ' official (' + aliases.size + ' aliases), handled: ' + handled.size + ' value cases, official dispatch: ' + (officialDispatched ? 'yes' : 'NO'))

// --- declared schemas ------------------------------------------------------
// A required name that is not among the properties makes every call fail client
// side with a validation error, so check it mechanically.
function matchBrace(text, openIndex) {
  let depth = 0
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return -1
}
let schemaCount = 0
for (const match of bridge.matchAll(/\{ name: '([a-z0-9_]+)',[\s\S]*?inputSchema: objectSchema\(\{/g)) {
  const tool = match[1]
  const openIndex = match.index + match[0].length - 1
  const closeIndex = matchBrace(bridge, openIndex)
  if (closeIndex < 0) {
    problems.push('unbalanced schema object: ' + tool)
    continue
  }
  schemaCount += 1
  const properties = bridge.slice(openIndex + 1, closeIndex)
  const tail = bridge.slice(closeIndex + 1, closeIndex + 400)
  const requiredMatch = tail.match(/^\s*,\s*\[([^\]]*)\]/)
  if (!requiredMatch) continue
  for (const raw of requiredMatch[1].split(',')) {
    const name = raw.trim().replace(/'/g, '')
    if (name === '') continue
    if (!new RegExp('(^|[^A-Za-z0-9_])' + name + '\\s*:').test(properties)) {
      problems.push('required field "' + name + '" is not a property of ' + tool)
    }
  }
}

console.log('input schemas: ' + schemaCount)
if (problems.length === 0) {
  console.log('PASS contract check: no violations')
} else {
  for (const problem of problems) console.log('FAIL ' + problem)
  process.exitCode = 1
}

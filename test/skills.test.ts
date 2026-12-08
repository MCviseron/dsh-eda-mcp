/**
 * The plugin registers its JLCEDA working manual as a DSH skill. These assertions
 * pin the provider contract AND the completeness of the manual on the v4.1
 * official-CLI route: every frozen section and tool name has to be there,
 * because an incomplete playbook is what makes an agent improvise.
 *
 * `node --experimental-strip-types test/skills.test.ts`
 */
import { EDA_SKILL_NAME, EDA_SKILL_PROVIDER, createEdaSkillProvider, skillBody, skillLineCount } from '../src/skills.ts'
import { SKILL_SECTIONS } from '../src/skills-content.ts'

let failures = 0
function report(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures += 1
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (detail === '' ? '' : ' — ' + detail))
}

const provider = createEdaSkillProvider()
const candidates = await provider.list()
const candidate = candidates[0]
const body = skillBody()

report('provider name is stable', provider.name === EDA_SKILL_PROVIDER, provider.name)
report('exactly one skill is offered', candidates.length === 1, String(candidates.length))
report('skill name is kebab-case', /^[a-z0-9]+(-[a-z0-9]+)*$/.test(EDA_SKILL_NAME), EDA_SKILL_NAME)
report('skill is model and user invocable', candidate.invocation.modelInvocable === true && candidate.invocation.userInvocable === true)
report('description states a trigger', candidate.description.includes('TRIGGER when'))
report('description states a non-trigger', candidate.description.includes('DO NOT TRIGGER'))
report('rank beats the user root (400)', candidate.rank > 400, String(candidate.rank))
report('playbook has every section (13: intake → rules → tools → sessions → standards → barriers → flows → rules → verify → faults → env → checklist)', SKILL_SECTIONS.length === 13, String(SKILL_SECTIONS.length))
report('playbook is a real manual, not a summary', body.length > 6000 && skillLineCount() > 120, body.length + ' chars / ' + skillLineCount() + ' lines')

const definition = await provider.get(candidate)
report('definition carries the body', definition?.content === body)

for (const section of SKILL_SECTIONS) {
  report('section present: ' + section.replace('## ', ''), body.includes(section))
}

// Frozen spec §6: the five content points plus the new tool surface must all be
// named, and none of the retired extension-route vocabulary may survive.
const required = [
  'mcp__jlceda__',
  'lceda-pro.help',
  'lceda-pro.discover',
  'lceda-pro.call',
  'eda_status',
  'eda_netlist_erc',
  'eda_schematic_audit',
  'eda_design_audit',
  'eda_delivery_checklist',
  'eda_design_intake',
  'eda_workflow_guide',
  'eda_capture',
  'cli-for-ai.md',
  'doc.api',
  'waitForPersistReady',
  'waitForAllDocsConsistent',
  'waitForDocumentReady',
  'dmt_Project.waitForReady',
  'DSH_EDA_SESSION_ID',
  '4.1.70',
  '4.1.118',
  'ask_user_question',
  '下单前必须经用户确认',
  '非必要不自动布局布线',
  '目视复核',
  '正斜杠',
  '20-25',
  '| 现象 | 原因 | 动作 |',
  '重启 DSH',
  '/api/dsh-eda-mcp/diagnostics',
  'verdict',
]
for (const token of required) {
  report('manual mentions ' + token, body.includes(token))
}

const forbidden = [
  'eda_extension_package',
  'eda_list_api_methods',
  'extension.zip',
  'dsh-eda-bridge-extension',
  '39009',
  'allowRawApi',
  'allowAutoLayoutRouting',
  'eda_place_component',
  'pcb_draw_track',
]
for (const token of forbidden) {
  report('manual no longer mentions ' + token, !body.includes(token))
}

report('unknown skill resolves to undefined', (await provider.get({ ...candidate, name: 'nope' })) === undefined)

if (failures === 0) console.log('ALL PASS')
else { console.log(failures + ' FAILED'); process.exitCode = 1 }

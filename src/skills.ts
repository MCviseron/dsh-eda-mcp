/**
 * Skill registration: dsh-eda-mcp exposes its schematic working standard as a DSH
 * skill, so it appears in the session skill catalog and the agent can load it on
 * demand with the `skill` tool instead of carrying the whole playbook in every
 * system prompt.
 *
 * DSH has no plugin-facing package to depend on here; the provider shape is
 * structural (ctx.skills.registerProvider), which keeps this build working across
 * DSH generations that ship the service under slightly different types.
 */
import { SKILL_PLAYBOOK, SKILL_PLAYBOOK_LINES } from './skills-content.ts'
import { WORKFLOW_GUIDE, WORKFLOW_SUMMARY } from './bridge/workflow-guide.ts'

export const EDA_SKILL_NAME = 'jlceda-schematic-workflow'
export const EDA_SKILL_PROVIDER = 'dsh-eda-mcp'

/** DSH ranks project skills 100, custom dirs 300, user root 400, bundled 600. */
const EDA_SKILL_RANK = 500

const DESCRIPTION =
  'Draw or edit JLCEDA Pro (EasyEDA Pro) schematics and PCBs through the dsh-eda-mcp tools on the official CLI route: ' +
  'lceda-pro.help/discover/call plus the audit and delivery tools, grid-aligned manual placement, signal-flow layout, ' +
  'write barriers, PNG visual review, and netlist ERC / DRC / delivery-checklist verification. ' +
  'TRIGGER when: laying out or editing a schematic or PCB, connecting pins across a sheet, running ERC/DRC audits, ' +
  'exporting deliverables (Gerber/BOM), or any JLCEDA editor automation through lceda-pro.call. ' +
  'DO NOT TRIGGER for other CAD tools (KiCad/Altium) or for pure electronics theory questions with no editor work.'

const WHEN_TO_USE =
  'Use before touching a JLCEDA project, and again whenever a layout, connectivity or delivery decision has to be made.'

/**
 * The skill body: the full project playbook (project → schematic → PCB → rules →
 * troubleshooting → end-to-end scripts → delivery checklist), with the condensed
 * bridge guide appended so the skill and eda_workflow_guide never contradict each
 * other on the quick rules.
 */
export function skillBody(): string {
  return [
    SKILL_PLAYBOOK,
    '',
    '---',
    '',
    '## 附：精简版规范（与 eda_workflow_guide 同源）',
    '',
    WORKFLOW_SUMMARY,
    '',
    WORKFLOW_GUIDE,
  ].join(String.fromCharCode(10))
}

/** Line count of the playbook, surfaced for diagnostics and tests. */
export function skillLineCount(): number {
  return SKILL_PLAYBOOK_LINES.length
}

interface SkillCandidateLike {
  name: string
  description: string
  whenToUse?: string
  invocation: { modelInvocable: boolean; userInvocable: boolean }
  source: string
  provider: string
  rank: number
  locator?: unknown
  metadata?: Record<string, unknown>
}

function candidate(): SkillCandidateLike {
  return {
    name: EDA_SKILL_NAME,
    description: DESCRIPTION,
    whenToUse: WHEN_TO_USE,
    invocation: { modelInvocable: true, userInvocable: true },
    source: 'custom',
    provider: EDA_SKILL_PROVIDER,
    rank: EDA_SKILL_RANK,
    locator: { kind: 'inline', skill: EDA_SKILL_NAME },
    metadata: { plugin: 'dsh-eda-mcp', area: 'eda' },
  }
}

/** The SkillProvider registered on ctx.skills (list + get, read-through). */
export function createEdaSkillProvider() {
  return {
    name: EDA_SKILL_PROVIDER,
    list: async (): Promise<SkillCandidateLike[]> => [candidate()],
    get: async (input: SkillCandidateLike) => {
      if (input?.name !== EDA_SKILL_NAME) return undefined
      return { ...candidate(), description: DESCRIPTION, content: skillBody() }
    },
  }
}

/** Order of the announcement section within the tool-guidance band. */
export const SECTION_ORDER = 211

/**
 * Injected into every request when `announceToAgent` is on.
 *
 * It is a system-prompt section, so it stays short: the five frozen points of
 * the v4.1 spec (§6) plus the entry points; the full manual lives in the skill
 * (jlceda-schematic-workflow) and eda_workflow_guide.
 */
export const EDA_MCP_GUIDANCE = [
  '本机已安装 dsh-eda-mcp 插件（DSH ↔ 嘉立创EDA专业版，官方 CLI 路线），工具名形如 mcp__jlceda__lceda-pro.call / mcp__jlceda__eda_design_audit。',
  '工具面：官方透传 lceda-pro.help / lceda-pro.discover / lceda-pro.call 覆盖全部编辑器能力（会话 / invoke / doc api / doc format / format validate / mode）；8 个增值工具 eda_status / eda_netlist_erc / eda_schematic_audit / eda_design_audit / eda_delivery_checklist / eda_design_intake / eda_workflow_guide / eda_capture 做审计与向导。旧的 110 个图元包装工具已废弃，改用 lceda-pro.call。',
  '官方三规则（以官方 cli-for-ai.md 为准）：CLI 优先；写代码前用 lceda-pro.call path=doc.api 现查 API，不凭记忆猜签名；每次调用查外层 ok，invoke 再查 data 里的业务结果（snippet 内业务失败必须 throw）。',
  '本仓库标准：栅格对齐手工布局、信号流可读（左→右、电源在上地在下）、非必要不自动布局布线（仅用户明确要求时）；版面用 eda_capture 导出 PNG 交 AI 目视复核；PCB 下单前必须经用户确认（order API 会生成真实订单数据，先 ask_user_question）。',
  '开工前先问参数：eda_design_intake 拿问卷，critical 项用 ask_user_question 一次问清，不要编造默认值；交付前跑 eda_delivery_checklist（verdict=pass 才算可下单），布线/投板前跑 eda_netlist_erc（电气正确性别指望 DRC）。',
  '写入屏障四选一：磁盘→waitForPersistReady({projectId})；画布→waitForAllDocsConsistent；工程树→dmt_Project.waitForReady；切文档读取前→openDocument+waitForDocumentReady。批量器件 20-25 个一批；路径用正斜杠；只写工程目录内。',
  '会话：配置 edaSessionId（env DSH_EDA_SESSION_ID）非空时优先；否则取第一个 alive 会话；绝不 close/abort 用户会话。坐标：原理图 10mil（A4 1170×825，原点左下 Y 向上），PCB mil，角度逆时针为正。',
  '版本要求：嘉立创EDA专业版客户端 ≥4.1.70（waitForAllDocsConsistent 需 ≥4.1.118）；浏览器/在线版不支持。自研扩展路线已废弃，旧扩展请从扩展管理器移除。',
  '连接问题先调 eda_status（CLI 路径/版本/编辑器连接）；排查出口 /api/dsh-eda-mcp/diagnostics；重启桥接子进程 POST /api/dsh-eda-mcp/reconnect；插件 src/ 改动要 node build.mjs 后重启 DSH 才生效。完整手册：技能 jlceda-schematic-workflow 或 eda_workflow_guide。',
].join('\n')

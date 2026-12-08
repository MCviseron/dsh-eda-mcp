/**
 * Working standard for the v4.1 official-CLI route (spec §6): the short form goes
 * into the DSH system prompt (guidance.ts), the long form is served by
 * eda_workflow_guide. Content follows the official cli-for-ai.md workflow plus
 * this repository's design standards.
 */
export const WORKFLOW_SUMMARY = [
  '嘉立创EDA专业版工作规范（v4.1 官方 CLI 路线，默认全部手工，非必要不自动布局/布线）：',
  '1) 官方三规则：以官方 cli-for-ai.md 为准；CLI 优先，API 用 lceda-pro.call path=doc.api 现查，不凭记忆猜；每次调用查外层 ok，invoke 再查 data 业务结果（snippet 内业务失败必须 throw）。',
  '2) 工具面：lceda-pro.help / discover / call 覆盖全部编辑器能力（会话/invoke/doc api/doc format/format validate/mode）；8 个 eda_* 增值工具做审计与向导。先 help 再 discover 再 call。',
  '3) 布局：按 10 单位栅格对齐手工布局；信号从左到右、电源在上、地在下；不压字、不压标题栏；非必要不自动布局布线。',
  '4) 布线硬约束：导线不随器件走——移动器件后禁止批量手工重布线，长连接一律网络标签/网络端口；走线避开与既有线的共线重叠、不穿引脚列（先 stub 再转弯）、异网 T 触=短路。',
  '5) 写入屏障四选一：磁盘→waitForPersistReady({projectId})；画布→waitForAllDocsConsistent；工程树→dmt_Project.waitForReady；切文档→openDocument+waitForDocumentReady（禁固定 sleep）。',
  '6) 批量器件 20-25 个一批；路径用正斜杠；只写工程目录内。',
  '7) 导出 PNG（eda_capture）用 AI 目视复核；看完 eda_capture({cleanup:true}) 删临时文件。',
  '8) PCB 下单前必须经用户确认（order API 生成真实订单数据）。',
  '9) 版本：桌面客户端 ≥4.1.70（waitForAllDocsConsistent 需 ≥4.1.118）；浏览器/在线版不支持。',
].join(String.fromCharCode(10))

export const WORKFLOW_GUIDE = WORKFLOW_SUMMARY + String.fromCharCode(10, 10) + [
  '## 官方 CLI 工作流（cli-for-ai.md）',
  '',
  '- 数据流：DSH ─MCP stdio→ 本桥 ─MCP stdio→ lceda-pro --mcp stdio ─官方本地桥→ 编辑器。桥不再需要导入任何扩展。',
  '- 三个官方工具：lceda-pro.help（先看总览/子命令 schema）、lceda-pro.discover（按关键词找命令）、lceda-pro.call（执行，input 传参）。',
  '- 常用 path：doctor / session.list / open / mode.query / invoke / doc.api / doc.format / format.validate。会话 id 用 session.list 现查，不要硬编码；绝不 close/abort 用户会话（origin=user）。',
  '- invoke 的 code 是 async 函数体，参数经 input.args 传入（snippet 里读 __CLI__.args）；编辑器静态 API 挂在全局 eda 对象上（eda.sch_* / eda.pcb_* / eda.dmt_* / eda.sys_*），裸 sch_* 名字是 ReferenceError。',
  '- 双层检查：外层 ok:true 只表示命令/代码跑完；invoke 的业务成败在 data——snippet 内校验业务结果，不成立就 throw。',
  '- 大代码用 input.codeFile（>32KB 命令行会被 Windows 拒绝）；路径正斜杠。',
  '',
  '## 取数与坐标约定',
  '',
  '- 会话解析：env DSH_EDA_SESSION_ID → session.list 中 alive 且 path 非空的第一个 → 第一个 alive。',
  '- 文档层读取前：eda.dmt_EditorControl.openDocument(uuid) + waitForDocumentReady(tabId)。',
  '- 网表/DRC/区域查询前：eda.sch_Document.waitForAllDocsConsistent({timeoutMs})（仅原理图激活时可用；PCB 激活时 ok:false+timeout:false=不可用，不是超时）。',
  "- 网表：eda.sch_ManufactureData.getNetlistFile(undefined, 'JLCEDA') 返回 File → await f.text() → JSON.parse（JLCEDA JSON，components[key].pinInfoMap）。",
  '- 坐标：原理图 10mil（A4 1170×825，原点左下 Y 向上）；PCB mil；角度 API 逆时针为正。',
  '',
  '## 本仓库设计标准',
  '',
  '- 栅格对齐手工布局、信号流可读；一页一个功能块，去耦电容贴近电源脚；器件间留 ≥20 单位走线/标签空间。',
  '- 非必要不自动布局布线（官方 call 面天然 raw，没有门控开关，约束靠自觉与复核）。',
  '- 导线 net 只对悬空导线有效：端点一旦落在引脚上，EDA 按连通性重算网络名；跨区域同名网络用网络端口/网络标签。',
  '- 手工布线硬约束（2026-12 实测，P25）：wire.create 拒绝共线重叠（同走廊区间相接即失败，无细节）；走线穿过其他引脚=误接（被拒或短路）；出引脚先走 stub（≥15 单位、背离锚点）再转弯；异网端点 T 触=短路；垂直正交交叉合法（无节点=不连通）。',
  '- 移动器件后导线全部孤儿化（不跟随）：禁止批量手工重布线——贪心走廊布线与引脚 fanout 桩区结构性冲突，多组合实测不收敛；重布局按网络标签/网络端口规划（sch_SourcePrimitiveAttribute.addNetLabel，签名现查 doc.api）或 GUI 手工。',
  '- PCB 自动布线收尾（2026-12 实测，P26）：布线作业寿命与 invoke 解耦，getAutoJobStatus 可能为 null——用图元计数当完成 oracle；DRC 明细用 pcb_Drc.check(true,false,true)（violationCount 计组数）；间距修复须层感知扫描（track 只同层冲突、via 全层）+可回滚替换；rebuildAllCopperRegions 归属 pcb_PrimitivePour，可返回空数组但铜皮已生成（以 audit pours 计数为 oracle）。',
  '- 无需连接的引脚显式设 No-Connect，不要留空。',
  '- 校验顺序：eda_status 确认会话 → eda_netlist_erc（电气冒烟）→ eda_schematic_audit（几何）→ eda_design_audit（PCB 规则+DRC）→ eda_delivery_checklist（交付）。',
  '- 看图（eda_capture）只在 4 个时刻：布局完成待布线、布线完成待 DRC、丝印放完、坐标与直觉冲突时；不要每改一个图元截一次。',
  '- PCB 下单前必须经用户确认：order API 生成真实订单数据，不可自动执行。',
  '',
  '## 版本与限制',
  '',
  '- 桌面客户端 ≥4.1.70；waitForAllDocsConsistent 需 ≥4.1.118；浏览器/在线版不支持。',
  '- 覆铜/填充在旧构建无法经 API 创建（P10）；eda_design_audit 持续报 copper-pour 警告时按手工覆铜处理。',
].join(String.fromCharCode(10))

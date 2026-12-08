<!-- 本文件由 scripts/gen-skill-doc.mjs 从 src/skills-content.ts 生成，请勿手工编辑。 -->
<!-- 同一份内容同时作为 DSH 技能 jlceda-schematic-workflow 的正文，以及系统提示精简版的来源。 -->

# 嘉立创EDA专业版作业手册（官方 CLI 路线 v4.1）

工具前缀 mcp__jlceda__。本手册覆盖：官方三规则、工具面、会话与取数、本仓库设计标准、
写入屏障、原理图/PCB 流程、设计规则、验证三件套、故障处置、环境生效规则与交付清单。
适用：嘉立创EDA专业版客户端 ≥4.1.70（waitForAllDocsConsistent 需 ≥4.1.118）；浏览器/在线版不支持。

## 0. 开工前：参数没问清就不要动手

"帮我画一块 X 板"不是规格。供电、接口、板框、层数、连接器朝向一旦猜错，板子可能电气正确但完全用不了。

**第一动作**：调 eda_design_intake，拿到 6 个部分 22 个问题（其中 14 个 critical）。

| 部分 | critical 问题 |
|---|---|
| 供电与电流 | 电源来源、输入电压/电流、需要的电源轨 |
| 主控与固件 | 主控型号、时钟方案、烧写接口 |
| 接口与外设 | 对外接口清单、是否隔离/高压 |
| 机械与结构 | 板框尺寸形状、定位孔、连接器朝向 |
| 工艺与制造 | 层数、贴片方式 |
| 交付与验证 | 交付到什么程度（原理图/PCB/可下单） |

1. critical 项用 ask_user_question 一次问清（有 options 的直接给选项），不要编造默认值当作已知；
2. non-critical 项在用户没意见时用工具给的 fallback，并在回复里明说按默认值处理；
3. 拿到答复后用 eda_design_intake({answers:{...}}) 记录，ready:true 才算参数齐全；
4. 持久化走 invoke modifyProjectDescription + 回读校验；写入失败自动落侧车文件（.dsh-eda-spec/<uuid>.json），persisted 只在读回成功后为 true。

## 1. 官方三规则（以官方 cli-for-ai.md 为准）

1. **CLI 优先**：能用 CLI/API 完成的不要让用户去 GUI 里点。
2. **现查 API，不凭记忆猜**：写 invoke 代码前用 lceda-pro.call path=doc.api 查当前版本的真实签名；
   不确定有什么能力时先 lceda-pro.help（input { path?: string }）或 lceda-pro.discover（input { query: string, limit?: number }）。
3. **双层检查**：每次调用先查外层 ok（只表示命令/代码跑完）；invoke 的业务成败在 data 里，
   snippet 内业务失败必须 throw，否则外层 ok:true 会掩盖真实错误。

lceda-pro.call input { path: string, input?: object }；返回 content[0].text = JSON { ok, path, data }，invoke 的 data 即代码返回值。

## 2. 工具面：3 官方透传 + 8 增值

官方透传（名字与 schema 原样）：lceda-pro.help / lceda-pro.discover / lceda-pro.call，
覆盖全部编辑器能力：会话（session）、invoke、doc api、doc format、format validate、mode。子进程未启动时首个调用触发懒启动。

| 增值工具 | 输入 | 行为 |
|---|---|---|
| eda_status | {} | doctor + session.list + mode.query + CLI 路径/版本；无编辑器/无 CLI 时返回可读错误而非 throw |
| eda_netlist_erc | { includeOk?: boolean } | 取网表文本做网表级电气烟雾测试（只读） |
| eda_schematic_audit | { grid?: number, includeOk?: boolean } | 器件包围盒+标签几何审计（丢弃面积>页面40%的图框图元） |
| eda_design_audit | { net?: string, drc?: boolean } | PCB 走线/过孔/器件/网络/覆铜/板框规则检查 + 可选 pcb_Drc.check |
| eda_delivery_checklist | { outPath?: string, pcbDrc?: boolean, switchDocuments?: boolean } | 编排 ERC+PCB审计/DRC+Gerber+BOM；verdict pass/incomplete/fail |
| eda_design_intake | { answers?: object, reset?: boolean } | 设计问卷与参数持久化 |
| eda_workflow_guide | {} | 官方 cli-for-ai.md 工作流 + 本仓库设计标准的静态文本 |
| eda_capture | { outPath?: string, inline?: boolean, cleanup?: boolean } | 渲染区域 PNG；outPath 由桥进程 node fs 写盘；inline 返回 dataUrl |

旧的 110 个 eda_*/pcb_* 图元包装工具已废弃：旧工具名的调用一律迁移到 lceda-pro.call（现查 doc api 后 invoke）。

## 3. 会话与取数约定

- 会话解析顺序：env DSH_EDA_SESSION_ID（配置 edaSessionId，非空）→ session.list 中 status=alive 且 path 非空的第一个 → 第一个 alive → 无会话则返回可读错误（提示用 lceda-pro.call path=open 打开工程）。
- **绝不** close/abort 用户会话（origin=user）。
- invoke snippet 是 async 函数体，__CLI__.args 传参；大代码用 input.codeFile（桥写临时文件）或控制 code 长度 <32KB。
- 文档层读取前：dmt_EditorControl.openDocument(uuid) + waitForDocumentReady(tabId)。
- 网表/DRC/区域查询前：sch_Document.waitForAllDocsConsistent({timeoutMs})——仅原理图激活时可用；PCB 激活时返回 ok:false+timeout:false，这是**不可用**不是超时，先切文档。
- 网表取数：sch_ManufactureData.getNetlistFile() 返回 File → await f.text() → JSON.parse（JLCEDA JSON 格式）。
- 坐标：原理图 10mil（A4 1170×825，原点左下 Y 向上）；PCB mil；角度 API 逆时针为正。

## 4. 本仓库设计标准

- **栅格对齐手工布局**：原理图 10 单位栅格；同块器件等间距（≥30 单位），块间 ≥40 单位，器件间留 ≥20 单位走线与标签空间。
- **信号流可读**：左→右；电源旗标朝上、地旗标朝下；主控居中，去耦电容贴电源脚（≤20 单位），晶振贴芯片且周围净空；分区用虚线框+文本标注（电源/主控/接口/信号处理）。
- **非必要不自动布局布线**：自动布局会把分好的区打散；仅当用户明确要求时才用，版面检查优先导出图片自行识别。
- **导出 PNG 用 AI 目视复核**：eda_capture 四个必看时刻——布局完成待布线、布线完成待 DRC、丝印/工艺文字放完、坐标结果与直觉冲突时；不要每改一个图元截一次，也不要为确认返回值看图（读数据更准）。PNG 是临时文件，看完立刻 eda_capture({cleanup:true})。
- **PCB 下单前必须经用户确认**：order API 会生成真实订单数据，任何下单动作前必须 ask_user_question 拿到明确同意，不许代用户决定。

## 5. 写入屏障与批量纪律

Source 写入后按依赖选屏障（四选一）：

| 写入落在哪 | 屏障 |
|---|---|
| 磁盘（工程文件） | waitForPersistReady({projectId}) |
| 画布（图元/文档数据） | waitForAllDocsConsistent |
| 工程树 | dmt_Project.waitForReady |
| 切文档后读取 | openDocument + waitForDocumentReady(tabId) |

- 批量器件 20-25 个一批，批间夹一次读取作进度锚点；超时后凭锚点续做，不要全量重来。
- 路径一律正斜杠；只写工程目录内（eda_capture 的 outPath 由桥进程写盘，绕开 SYS_FileSystem 白名单）。
- 禁固定 sleep 等文档就绪（交付清单切文档用 waitForDocumentReady）。

## 6. 原理图作业流程

1. 打开工程：lceda-pro.call path=open；确认活动文档是原理图页（HOME/PCB 都不行）。
2. 读清楚再动手：invoke 取页面信息（图框/标题栏/安全区）、器件+包围盒+标签、引脚（一次拿全 pinName/pinNumber/x/y/rotation）、现有连线与网络。
3. 摆位：按第 4 节标准手工摆放；挪已有器件保 designator/value，不要删除+重放；摆完回读包围盒检查相交。
4. 连线：局部直线或 45°，不穿符号不重叠；**跨区域同名网络必须用网络端口/网络标签**——导线 net 只对悬空导线有效，端点一接触引脚 EDA 按连通性重算网络名，"两处画同名导线"不成立。
5. 差分对写成 USB_DP / USB_DM 两个网络；网络名只允许字母数字下划线点加减号；不用的引脚打未连接标记。
6. 校验：eda_netlist_erc（电气）+ eda_schematic_audit（几何），再保存。

**手工布线硬约束（2026-12 布局重做实测，根因见 pitfalls P25）**：
- wire.create 拒绝共线重叠：两条线共用同一直线（同 x/y 走廊）且区间相接即报 create failed（无细节）；垂直正交交叉合法（无节点圆点=不连通），平行线必须错开走廊。
- 走线不得穿过其他引脚（密集引脚 pitch 10，穿引脚=误接：被拒或 ERC 短路）；出引脚列先走 stub（≥15 单位、背离器件锚点）再转弯。
- 异网线的端点触到另一条线（T 触）= 短路 junction，规划时避开。
- **移动器件后导线不跟随（全部孤儿化）：禁止批量手工重布线**——多组合实测不收敛（贪心走廊 vs 引脚 fanout 桩区结构性冲突）；重布局=网络标签/网络端口规划重建（eda.sch_SourcePrimitiveAttribute.addNetLabel 创建网络标签，签名现查 doc.api）或 GUI 手工。

## 7. PCB 作业流程

1. 切到 PCB 页（openDocument），从原理图导入变更；等新器件出现再动手（现查 doc api，不要硬等对话框）。
2. 读现状：层、网络、器件+引脚；板框用板框层闭合折线（不要用铜线画板框）。
3. 布局：安装孔 → 板边接口 → 主控 → 配套器件；去耦电容距引脚 ≤2mm，晶振靠芯片且下方净空。
4. 布线顺序：先信号线 → 再电源线（按角色线宽）→ GND 缝合孔 → 铺 GND 铜；线宽/过孔按第 8 节。
5. 覆铜若被应用侧拒绝（旧构建实测无法 API 创建），在界面手工铺，eda_design_audit 会持续记 copper-pour 警告。
6. 校验：eda_design_audit（drc:true 带真 DRC）；交付走 eda_delivery_checklist（Gerber/BOM 一并编排）。
7. 连接器/USB 座插口朝板边，IC pin1 统一朝向，极性元件方向一致；丝印写引脚功能/接口名/版号，不压焊盘。

**自动布线收尾实测（2026-12，根因见 pitfalls P26）**：
- 布线作业寿命与 invoke 解耦：invoke 超时作业照常提交几何；getAutoJobStatus 可能返回 null——用图元计数当完成 oracle（两次探测计数稳定=完成）。
- DRC 明细用 eda.pcb_Drc.check(true, false, true)（默认 check() 只回 boolean；violationCount 计组数不计对数）；DRC 内部 ID 不是图元 ID——定位违规对用几何扫描，且扫描必须层感知（track-track 只同层冲突，via 参与所有层）。
- 间距擦边修复=外科手术模式：保存原几何→层感知扫描+候选路径搜索→删旧建新（Line.create(net,layer,x1,y1,x2,y2,width,lock)；Line.modify 可改端点）→DRC 复查→失败自动回滚。
- 铺铜：rebuildAllCopperRegions 在 pcb_PrimitivePour 下（不是 PCB_Document），可返回空数组但铜皮已生成（以 audit pours 计数为 oracle）；轮廓矩形用 pcb_MathPolygon.createPolygon 的 R 形式（首元素为字母 R 的扁平数组）。

## 8. 设计规则速查（eda_design_audit 据此判定）

- 网络名：字母/数字/下划线/点/加号/减号，≤255 字符；空格、斜杠、括号、中文会被拒绝；$ 开头的自动名放行。
- 线宽：普通信号 ≥6mil(0.15mm)、去耦分支 10mil、主干电源 16mil、>500mA 或 GND 20mil；15/25mil 是官方示例常规档位。
- 过孔：信号 0.2/0.4mm、电源/GND 0.3/0.6mm、大电流 0.4/0.8mm；焊环 ≥0.2mm 强制。
- 铺铜：顶/底层铺 GND，与其它网络间距 ≥6mil（建议 10mil），导出前移除孤岛。
- 丝印：字符高度 ≥1mm、线宽 ≥0.15mm，方向统一不压焊盘。完整规则见 docs/design-rules.md。

## 9. 验证三件套：把做完了变成证据

| 工具 | 检查什么 | 什么时候跑 |
|---|---|---|
| eda_schematic_audit | 几何：符号出框、压标题栏、互相压住、偏栅格、标签落进符号体 | 布局完成后 |
| eda_netlist_erc | 电气：位号重复、悬空脚、单端点网络、器件全脚同网、电源脚悬空、缺去耦、USB D± 不成对、晶振缺负载电容、复位/BOOT 缺上下拉、Type-C CC 缺下拉 | 布线前、投板前 |
| eda_delivery_checklist | 一次串完 ERC + PCB 审计/DRC + Gerber + BOM，逐步 PASS/FAIL；outPath 落 Markdown 报告 | 交付前 |

- 交付清单返回 verdict：pass（全过）/ incomplete（有步骤被跳过）/ fail（有步骤真失败）；skippedSteps 与 failedSteps 分开列——**别把没跑当成通过**。
- 交付口径：verdict=pass 才算可以下单；任何一步 FAIL 先修，不许口头绕过；下单本身仍须用户确认（第 4 节）。
- ERC 不是仿真，不能替代 DRC 与人工复核；DRC 干净但电路错是 AI 画板的典型翻车点，所以网表级 ERC 必跑。

## 10. 故障与处置（现象 → 原因 → 动作）

| 现象 | 原因 | 动作 |
|---|---|---|
| eda_status connected:false | 编辑器没开、CLI 没找到或版本过旧 | 看返回 cli.path/version 与 hint；确认客户端 ≥4.1.70 并已打开工程 |
| 报无可用会话 | 没有 alive 会话 | lceda-pro.call path=open 打开工程；不要 close/abort 用户会话 |
| 外层 ok:true 但结果不对 | invoke 业务失败没 throw | 查 data 里的业务结果；snippet 内失败必须 throw |
| waitForAllDocsConsistent ok:false+timeout:false | PCB 激活时该屏障不可用 | 不是超时：先 openDocument 切到原理图再查 |
| invoke 超时 | 单次改太多或代码太大 | 拆到 20-25 个/批；大代码用 input.codeFile |
| API 签名对不上 | 凭记忆猜了旧版本 API | lceda-pro.call path=doc.api 现查；help/discover 找能力 |
| 工具莫名消失 | 桥接子进程退了 | POST /api/dsh-eda-mcp/reconnect；仍不行看 /api/dsh-eda-mcp/diagnostics 的 clientStartupError |
| 读图返回空 | 活动文档不对 | 先确认活动文档再 openDocument 切页 |
| 覆铜创建被拒 | 应用侧限制 | 界面手工铺铜；design_audit 记 copper-pour 警告 |

## 11. 环境与生效规则（全新会话必读）

| 改了什么 | 谁来做 | 怎么生效 | 怎么确认 |
|---|---|---|---|
| 插件源码 src/（配置、路由、技能、工具表） | 开发者 | node build.mjs 后**重启 DSH** | 会话里能看到新工具；/api/dsh-eda-mcp/diagnostics 的 skills 字段 |
| 只需重启桥接子进程（改了 lib/bridge.mjs、卡住） | agent 可自行 | POST /api/dsh-eda-mcp/reconnect | 返回 200 且 eda_status 正常 |
| 官方 CLI / 编辑器 | 用户 | 安装/升级客户端 ≥4.1.70 并打开工程 | eda_status 的 cli.version 与 connected |

- 自研 WebSocket 扩展路线已废弃：不再需要导入扩展 zip；旧扩展建议从扩展管理器移除。
- 插件代码改动对当前会话完全不生效（宿主启动时载入内存）。
- 新会话开工顺序：eda_status（CLI/连接/会话）→ 本技能（怎么干）→ 再动手；不要先假设环境就绪。
- 排查顺序：eda_status → /api/dsh-eda-mcp/diagnostics（clientStartupError / skills / bridgeHealth / cli / eda）→ /api/dsh-eda-mcp/self-test。

## 12. 交付前检查清单

- [ ] eda_status：connected:true，CLI 版本 ≥4.1.70，会话正确。
- [ ] 参数：eda_design_intake ready:true，critical 项全部经用户确认。
- [ ] 网表：eda_netlist_erc 无 fail；每个网络 ≥2 端点，差分对成对。
- [ ] 几何：eda_schematic_audit 无重叠/出框/偏栅格。
- [ ] PCB：eda_design_audit（含 DRC）违规清零或已确认豁免。
- [ ] 视觉：eda_capture 导出 PNG 目视复核通过，临时截图已 cleanup。
- [ ] 交付：eda_delivery_checklist verdict=pass，报告已 outPath 存档。
- [ ] 下单：已经 ask_user_question 拿到用户明确确认（order API 生成真实订单数据）。

# v4.1 官方 CLI 重构 · 冻结规格（子代理共同契约）

> 本文件是 Lead 冻结的架构契约。三个子代理（A 桥核心 / B 宿主半 / C 构建与废弃）按此并行施工，
> 不得改动本文件，不得越界改他人文件。与本文冲突的旧实现一律以本文为准。
> 调研出处：https://prodocs.lceda.cn/cn/api/guide/cli.html 、https://prodocs.lceda.cn/docs/cli-for-ai.md 、
> https://prodocs.lceda.cn/cn/release-note/v4.1.x/ ；本机实测 D:/lceda-pro/lceda-pro.exe v4.1.126.e878aa07。

## 1. 新数据流（替换自研 WS 扩展路线）

```
DSH Host ──MCP stdio──> lib/bridge.mjs（代理 + 增值层）
                           └──MCP stdio──> lceda-pro --mcp stdio ──官方本地桥──> 编辑器 ≥4.1.70
```

- 桥进程对 DSH 仍是**一个** MCP stdio server（serverName jlceda 不变，dsh-mcp-client 挂载方式不变）。
- 桥内部spawn官方 `lceda-pro --mcp stdio` 子进程作为 MCP client；官方暴露且仅暴露 3 个工具（已实测）：
  - `lceda-pro.help`  input `{ path?: string }`
  - `lceda-pro.discover`  input `{ query: string, limit?: number }`
  - `lceda-pro.call`  input `{ path: string, input?: object }`
- 官方 MCP 协议版本 2025-06-18；initialize 发 2024-11-05 即可协商。JSON-RPC 换行分隔。
- `call` 返回 content[0].text = JSON `{ ok, path, data }`；invoke 的 data 即代码返回值。
- **双层检查**：外层 ok 只表示命令/代码跑完；invoke 的业务成败在 data（snippet 内业务失败必须 throw）。
- 废弃：自研 WebSocket server(39009)、jlc-extension 扩展、zip/digest/下载服务器流、110 个图元包装工具。

## 2. 工具面（冻结）

### 2.1 官方透传（3 个，名字与 schema 原样）
`lceda-pro.help` / `lceda-pro.discover` / `lceda-pro.call`。tools/list 静态给出上述 schema（已实测），
tools/call 按名字转发给官方子进程。子进程未启动时 help/discover/call 触发懒启动。

### 2.2 增值工具（8 个，全部经官方 call(invoke) 取数，纯函数审计模块保留）

| 工具 | 输入 | 行为 |
| --- | --- | --- |
| `eda_status` | `{}` | doctor + session.list + mode.query + CLI 路径/版本；无编辑器/无 CLI 时返回可读错误而非 throw |
| `eda_netlist_erc` | `{ includeOk?: boolean }` | invoke 取网表文本→JSON.parse→`runNetlistErc`（netlist-erc.ts 保留不动） |
| `eda_schematic_audit` | `{ grid?: number, includeOk?: boolean }` | invoke 取器件+包围盒+标签→`auditSchematicGeometry`（保留不动；丢弃面积>页面40%的图框图元，P11） |
| `eda_design_audit` | `{ net?: string, drc?: boolean }` | invoke 取 PCB 走线/过孔/器件/网络/覆铜/板框→design-rules.ts 检查（保留不动）+可选 pcb_Drc.check |
| `eda_delivery_checklist` | `{ outPath?: string, pcbDrc?: boolean, switchDocuments?: boolean }` | 编排 ERC+PCB审计/DRC+Gerber+BOM；切文档用 waitForDocumentReady（禁固定 sleep，P14）；verdict pass/incomplete/fail |
| `eda_design_intake` | `{ answers?: object, reset?: boolean }` | 问卷内容保留（design-intake.ts）；持久化=invoke modifyProjectDescription+回读，失败落侧车文件（P12） |
| `eda_workflow_guide` | `{}` | 静态文本：官方 cli-for-ai.md 工作流 + 本仓库设计标准（见 §6） |
| `eda_capture` | `{ outPath?: string, inline?: boolean, cleanup?: boolean }` | invoke getCurrentRenderedAreaImage→b64；outPath 由**桥进程 node fs** 写盘（绕开 SYS_FileSystem 白名单）；inline 返回 dataUrl |

旧工具 schema 参考：`git show HEAD:src/bridge/index.ts`（110 个定义在 266 行起）。保留工具的输入字段名尽量兼容。

## 3. 会话与取数约定（冻结）

- 会话解析顺序：env `DSH_EDA_SESSION_ID`（非空）→ `session.list` 中 status=alive 且 path 非空的第一个 → 第一个 alive → 无会话则返回可读错误（提示用 lceda-pro.call path=open）。
- **绝不** close/abort 用户会话（origin=user）。
- invoke snippet 是 async 函数体，`__CLI__.args` 传参；大代码用 input.codeFile（桥写临时文件）或控制 code 长度 <32KB。
- 文档层读取前：`dmt_EditorControl.openDocument(uuid)` + `waitForDocumentReady(tabId)`；
  网表/DRC/区域查询前：`sch_Document.waitForAllDocsConsistent({timeoutMs})`（仅原理图激活时可用，PCB 激活时返回 ok:false+timeout:false=不可用，不是超时）。
- Source 写入后按依赖选屏障：磁盘→waitForPersistReady({projectId})；画布→waitForAllDocsConsistent；工程树→dmt_Project.waitForReady。
- 网表取数：`sch_ManufactureData.getNetlistFile()` 返回 File → `await f.text()` → JSON.parse（JLCEDA JSON 格式，旧桥 fetchParsedNetlist 即此形状）。**施工时用 doc api + 只读 invoke 实测确认默认格式**，不要猜。
- 坐标：原理图 10mil（A4 1170×825，原点左下 Y 向上）；PCB mil；角度 API 逆时针为正。

## 4. 配置与 env 契约（冻结）

Config schema（B 负责）：`enabled`、`announceToAgent`、`toolCallTimeoutMs`(1000-300000, 默认60000)、`edaExecutable`(string, 默认'')、**新增** `edaSessionId`(string, 默认''，volatile)。
**删除** `allowRawApi`、`allowAutoLayoutRouting`（官方 call 面天然 raw，门控失效；自动布局布线约束改为 guidance 文本，见 §6）。

env（B 写 / A 读，名字冻结）：
- 保留：`DSH_EDA_MCP_TOOL_TIMEOUT_MS`、`DSH_EDA_EXECUTABLE`
- 新增：`DSH_EDA_SESSION_ID`
- 删除：`DSH_EDA_MCP_ALLOW_RAW_API`、`DSH_EDA_ALLOW_AUTO_LAYOUT`、`DSH_EDA_EXTENSION_BASE`

## 5. 子进程生命周期与退场（冻结，P8/P16 教训）

- 懒启动：首个需要它的 tools/call 时 spawn；initialize 握手；子进程死亡→下次调用重 spawn（一次）。
- CLI 可执行解析：env DSH_EDA_EXECUTABLE → PATH(lceda-pro/easyeda-pro) → 常见安装目录（C:/Program Files/lceda-pro、D:/lceda-pro、%LOCALAPPDATA%/Programs/lceda-pro 等）。复用 eda-launch.ts 的解析器（保留该模块为纯解析器，launch 工具废弃）。
- 桥退场：stdin end/close、process disconnect、SIGTERM、SIGINT → kill 官方子进程 → **立即 process.exit(0)**（目标 <100ms）。
- **绝不**调用官方 `stop` 命令（那会停掉用户的编辑器服务）；kill 的只是 MCP client 子进程。
- 官方子进程 spawn 用 stdio pipe；Windows 下 PowerShell 无法捕获其 stdout（官方文档明示），桥用 node spawn 不受影响。

## 6. guidance / skills 内容要点（B 落文本，Lead 审）

1. 官方三规则：以 cli-for-ai.md 为准；CLI 优先 + `lceda-pro.call path=doc.api` 现查 API，不凭记忆猜；每次调用查外层 ok，invoke 再查 data 业务结果。
2. 工具面：官方 help/discover/call 覆盖全部编辑器能力（会话/invoke/doc api/doc format/format validate/mode）；8 个增值工具做审计与向导。
3. 本仓库标准：栅格对齐手工布局、信号流可读、**非必要不自动布局布线**、导出 PNG 用 AI 目视复核、**PCB 下单前必须经用户确认**（order API 生成真实订单数据）。
4. 写入屏障四选一（§3）；批量器件 20-25 个一批；路径正斜杠；只写工程目录内。
5. 版本要求：客户端 ≥4.1.70（waitForAllDocsConsistent 需 ≥4.1.118）；浏览器/在线版不支持。

## 7. 文件边界（冻结）

| 子代理 | 拥有（可改/删/增） | 禁动 |
| --- | --- | --- |
| A 桥核心 | `src/bridge/**`（index.ts 重写；新增 official-cli.ts、snippets.ts；保留 netlist-erc/schematic-audit/design-rules/design-intake/eda-launch；workflow-guide.ts 内容更新；删 extension-package.ts）；`test/official-cli.test.ts`、`test/bridge-proxy.test.ts`（新增）；删 `test/extension-package.test.ts` | src/bridge 外的一切；docs；package.json |
| B 宿主半 | `src/index.ts`、`src/routes.ts`、`src/guidance.ts`、`src/skills.ts`、`src/skills-content.ts`、`src/bridge-diagnostics.ts`、`src/client/**`；删 `test/extension-routes.test.ts`；适配 `test/skills.test.ts` | src/bridge/**；build.mjs；package.json；docs |
| C 构建与废弃 | `build.mjs`、`package.json`（仅 files 与 scripts.test）、删 `scripts/zip.mjs`、删 `scripts/extension-digest.expected.json`、删 `jlc-extension/`、`scripts/contract-check.mjs` 与 `scripts/guard-bundle-paths.mjs`（若引用扩展产物则修正）、`.gitignore`（zip 行可留） | src/**；test/**；docs；版本号 |

C 的 scripts.test 冻结为（删 extension-package/extension-routes，加 A 的两个新测试）：
node-runtime, config-values, design-rules, seams, eda-launch, schematic-audit, design-intake, netlist-erc, skills, official-cli, bridge-proxy（均 `node --experimental-strip-types test/<name>.test.ts`）。

## 8. 验收（Lead 统一跑）

`pnpm typecheck && pnpm test && pnpm build && pnpm guard:bundle` 全绿；seam-check 流程不变（DSH 接缝未动）。
扩展产物不复存在 → 无需重新导入 EDA；旧扩展建议用户从扩展管理器移除。
本次**不打 tag、不 bump 版本、不发版**；commit+push 记 unreleased。

## 9. 破坏性变更（Lead 汇总入文档）

- 110 个 eda_*/pcb_* 图元包装工具 → 8 增值 + 3 官方透传；旧工具名调用方需迁移到 lceda-pro.call。
- 扩展 zip/下载服务器/校验路由全部废弃；`allowRawApi`/`allowAutoLayoutRouting` 配置删除。
- 要求 EDA 专业版客户端 ≥4.1.70（旧 3.x + 自研扩展路线不再支持）。

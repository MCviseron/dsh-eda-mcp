# 项目现状（Project Status）

> **改动任何代码前先完整读完本文**（再用 `docs/pitfalls.md` 对照本任务相关条目）。
> 本文记录「现在是什么样」，不记录历史原因；原因见 `docs/pitfalls.md`，版本要点见 `CHANGELOG.md`，
> 发布说明见 `RELEASE.md`。架构、命令、服务器地址、已知限制变化时**必须同步更新本文**。
> 当前架构为 2026-12 的 v4.1 官方 CLI 重构（冻结规格见 `docs/refactor-v4.1-plan.md`）。

## 1. 一句话定位

DSH（DeepSeek Harness）的 cordis 插件，把 DSH 会话接到**嘉立创EDA专业版 v4.1+ 官方命令行客户端（AI CLI）**：
桥进程代理官方 `lceda-pro --mcp stdio`，AI Agent 以官方标准方式驱动编辑器画原理图 / PCB、做审计、导出交付物。
**不再使用自研 WebSocket 扩展。**

## 2. 运行时组成与数据流

```
DSH Host ──MCP(stdio)──> lib/bridge.mjs（代理 + 增值层）
                           └──MCP(stdio)──> lceda-pro --mcp stdio ──官方本地桥──> 编辑器 ≥4.1.70
   │                          ▲
   │ /api/dsh-eda-mcp/*       │ 同一份 lib/index.js 提供设置卡片与诊断路由
   └─ 浏览器半 lib/client.js ──┘
```

- **宿主半** `src/index.ts` → `lib/index.js`：注册 MCP 客户端（`@deepseek-ai/dsh-mcp-client`，stdio，`serverName: jlceda`）、设置页、HTTP 路由、技能、系统提示。
- **桥进程** `src/bridge/index.ts` → `lib/bridge.mjs`：对 DSH 是一个 MCP stdio server；内部 spawn 官方 `lceda-pro --mcp stdio` 子进程作为 MCP client。工具面 = 官方 3 透传 + 8 增值。
- **官方传输层** `src/bridge/official-cli.ts`：可执行解析、JSON-RPC 客户端、信封双层检查、懒启动/重spawn、退场。
- **取数片段** `src/bridge/snippets.ts`：8 个增值工具的 invoke JS（async 函数体，`__CLI__.args` 传参）。
- **浏览器半** `src/client/*` → `lib/client.js`：设置卡片（开关、CLI 路径/版本/连接状态；环境字段提交后自动重连桥）。

## 3. 目录与模块

| 路径 | 作用 |
| --- | --- |
| `src/index.ts` | 插件入口：MCP 挂载/重挂、路由、设置同步、技能、系统提示 |
| `src/routes.ts` | HTTP 路由：`/api/dsh-eda-mcp/{test,reconnect,diagnostics,self-test,settings/*}`（扩展下载/校验路由已删） |
| `src/node-runtime.ts` | 选桥进程用的 node 可执行文件（优先用户目录，避开安装包 payload） |
| `src/config-values.ts` | 配置字段解包（DSH 0.2 volatile 句柄） |
| `src/bridge/index.ts` | MCP 代理 + 8 增值工具（文件头 `@ts-nocheck`，仅此一处） |
| `src/bridge/official-cli.ts` | 官方 CLI 可执行解析 + MCP 子进程客户端 + 信封检查 |
| `src/bridge/snippets.ts` | 增值工具的 invoke 取数片段 |
| `src/bridge/{netlist-erc,schematic-audit,design-rules,design-intake,workflow-guide}.ts` | 纯函数审计/向导，单测直接覆盖 |
| `src/bridge/eda-launch.ts` | 保留为纯可执行解析器（launch 工具已废弃） |
| `src/client/*` | 设置卡片 UI |
| `scripts/{version-sweep,seam-check,contract-check,guard-bundle-paths}.mjs` | 巡检、接缝探针、契约检查、产物守卫 |
| `build.mjs` | esbuild 三产物 + 清理陈旧扩展产物 |
| `test/*.test.ts` | 11 套，`node --experimental-strip-types` 直跑 |

## 4. 构建产物

| 产物 | 内容 |
| --- | --- |
| `lib/index.js` | 宿主半 ESM，`@deepseek-ai/dsh-*` 外部化 |
| `lib/client.js` | 浏览器半，包裹成 shell CJS 模块格式 |
| `lib/bridge.mjs` | 桥，全部依赖内联 |

`lib/` 在 `.gitignore` 内，由 `prepare`/CI 构建；仓库不提交构建产物。**扩展 zip / digest 已废弃，不再产出。**

## 5. 常用命令

| 命令 | 用途 |
| --- | --- |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm test` | 11 套单测（任一 FAIL 即退出非 0） |
| `pnpm build` | 三产物；启动时清理陈旧扩展 zip/digest |
| `pnpm check` | typecheck + test + contract-check + build + guard:bundle |
| `pnpm seam-check <ver>` | DSH 接缝探针；显式官方源避免镜像滞后误判 |
| `pnpm version-sweep` | 只读巡检，输出唯一 VERDICT |

## 6. 配置项

`enabled`、`announceToAgent`、`toolCallTimeoutMs`(默认 60000)、`edaExecutable`(留空按 env/PATH/常见目录解析)、`edaSessionId`(留空自动解析会话)、`allowAutoLayoutRouting`(默认 false：硬门控，桥拦截自动布局/布线 invoke)。
**已删除** `allowRawApi`。设置卡片提交环境字段后自动重连桥（拨动即生效，见 P24）。

## 7. 兼容性

- **EDA 专业版客户端 ≥ V4.1.70**（`waitForAllDocsConsistent` 需 ≥4.1.118）；浏览器/在线版不支持 CLI 会话。
- DSH 代际区间见 `package.json`；已验证代际权威清单在 `README.md` 的 `Verified generations:` 行（`version-sweep` 从此行解析）；英文镜像在 `docs/README-en.md`。
- 巡检与适配流程见 `docs/dsh-version-sweep.md`。

## 8. 下载服务器（已废弃）

扩展 zip 下载/校验流随 v4.1 重构废弃。服务器旧 zip 保留供旧版用户，不再更新；发布无需上传/重钉指纹/回读 tarball 指纹。
历史根因见 `docs/pitfalls.md` P1/P20。

## 9. 已知限制

- 多数增值工具要求有编辑器会话且文档已打开；无会话返回可读错误。
- 覆铜/填充在旧 EDA 3.2.186 上无法经 API 创建（P10）；v4.1.126 实测铺铜/丝印/定位孔可经 API 完成（P23），其余能力以 `doc.api` 现查为准。
- 官方 `--mcp http` 暴露到 localhost 之外必须设 `--token`。
- PowerShell 捕获不到官方 CLI stdout（P17）；桥用 node spawn 不受影响，人工作业用 bash。
- `allowAutoLayoutRouting` 门控只覆盖 MCP 工具面（拦 invoke 与 codeFile）；Agent 经 shell 直调 `lceda-pro` 不在门控范围内。

## 10. 文档地图

| 文档 | 内容 |
| --- | --- |
| `AGENTS.md` | agent 工作规则（必读顺序、验证纪律、文档维护） |
| `docs/project-status.md` | 本文：现状、模块、命令、限制 |
| `docs/refactor-v4.1-plan.md` | v4.1 重构冻结规格（架构契约） |
| `docs/pitfalls.md` | 根因档案（P1 起持续追加） |
| `docs/release.md` | 发版步骤 + **标准工作流程（九步）**（zip 流已废弃） |
| `RELEASE.md` / `docs/releases/` | GitHub Releases 格式发布说明索引 + 逐版本详细文件 |
| `docs/dsh-version-sweep.md` | 每周巡检流程与判定表 |
| `docs/tools.md` | 工具参考（官方 3 + 增值 8） |
| `docs/design-rules.md` | PCB 设计规则 |
| `docs/schematic-workflow.md` | 生成文档（`pnpm docs`）：源 = `src/skills-content.ts` 的 SKILL_PLAYBOOK |
| `README.md` / `docs/README-en.md` | 中文主 / 英文镜像：安装、配置、已验证代际、排查 |
| `CONTRIBUTING.md` | 开发流程 |

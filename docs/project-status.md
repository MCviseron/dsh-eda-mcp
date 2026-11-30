# 项目现状（Project Status）

> **改动任何代码前先完整读完本文**（再用 `docs/pitfalls.md` 对照本任务相关条目）。
> 本文记录「现在是什么样」，不记录历史原因；原因见 `docs/pitfalls.md`，版本要点见 `CHANGELOG.md`。
> 架构、命令、服务器地址、已知限制发生变化时**必须同步更新本文**。

## 1. 一句话定位

DSH（DeepSeek Harness）的 cordis 插件，把 DSH 会话接到嘉立创EDA专业版（EasyEDA Pro）：DSH 侧提供 MCP 工具，EDA 侧通过一个 WebSocket 桥接扩展执行 Fabric 风格的 API，用于画原理图、做几何/电气审计、导出交付物。

## 2. 运行时组成与数据流

```
DSH Host ──MCP(stdio)──> lib/bridge.mjs ──WebSocket 127.0.0.1:39009──> EDA 内扩展(jlc-extension) ──> 嘉立创EDA API
   │                          ▲
   │ /api/dsh-eda-mcp/*       │ 同一份 lib/index.js 提供设置卡片与下载路由
   └─ 浏览器半 lib/client.js ──┘
```

- **宿主半** `src/index.ts` → `lib/index.js`：注册 MCP 客户端（`@deepseek-ai/dsh-mcp-client`，stdio 传输，`serverName: jlceda`）、设置页、HTTP 路由、技能注册、系统提示片段。
- **桥进程** `src/bridge/index.ts` → `lib/bridge.mjs`：MCP server + WebSocket server（39009），110 个工具的实现在这里（`bridge/*.ts` 是纯函数子模块）。
- **浏览器半** `src/client/*` → `lib/client.js`：设置卡片（开关、下载扩展包、校验服务器副本）。
- **EDA 扩展** `jlc-extension/`：导入到 EDA 的 zip 内容（`extension.json` + `api-bridge.js`，版本占位 `__EXTENSION_VERSION__` 由构建替换）。线协议版本 **0.4.9**。

## 3. 目录与模块

| 路径 | 作用 |
| --- | --- |
| `src/index.ts` | 插件入口：MCP 挂载/重挂、路由、设置同步、技能、系统提示 |
| `src/routes.ts` | HTTP 路由：`/api/dsh-eda-mcp/{extension.zip,extension/info,extension/verify,diagnostics}` |
| `src/node-runtime.ts` | 选桥进程用的 node 可执行文件（**优先用户目录**，避开安装包 payload） |
| `src/config-values.ts` | 配置字段解包（DSH 0.2 的 volatile 句柄） |
| `src/bridge/index.ts` | MCP/WS 桥全部工具实现（文件头部 `@ts-nocheck`，仅此一处） |
| `src/bridge/{netlist-erc,schematic-audit,design-intake,design-rules,extension-package,eda-launch,workflow-guide}.ts` | 纯函数子模块，单测直接覆盖 |
| `src/client/*` | 设置卡片 UI（React，打成 CJS 由 shell require） |
| `scripts/zip.mjs` | 确定性 zip 写入器（store/排序/固定时间/CRC32） |
| `scripts/{version-sweep,seam-check,contract-check,guard-bundle-paths}.mjs` | 巡检、接缝探针、契约检查、产物守卫 |
| `build.mjs` | esbuild 三产物 + 扩展 zip + `lib/extension-digest.json`（含指纹钉死校验） |
| `test/*.test.ts` | 11 套，`node --experimental-strip-types` 直接跑 |

## 4. 构建产物

| 产物 | 内容 |
| --- | --- |
| `lib/index.js` | 宿主半 ESM，`@deepseek-ai/dsh-*` 由宿主提供（外部化） |
| `lib/client.js` | 浏览器半，包裹成 shell 的 CJS 模块格式 |
| `lib/bridge.mjs` | 桥，全部依赖内联 |
| `lib/extension-digest.json` | 扩展 zip 的 version/bytes/sha256（**发布包只带它，不带 zip**） |
| `dsh-eda-bridge-extension-<ver>.zip` | 确定性 zip（当前 0.4.9 / 37044 B / `dc994bd1…`），上传到下载服务器 |

`lib/` 与 zip 都在 `.gitignore` 内，由 `prepare`/CI 构建；仓库里**不提交构建产物**。

## 5. 常用命令

| 命令 | 用途 |
| --- | --- |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm test` | 11 套单测（任一 FAIL 即退出非 0） |
| `pnpm build` | 三产物 + zip + digest；**指纹与 `scripts/extension-digest.expected.json` 不符直接失败** |
| `pnpm check` | typecheck + test + contract-check + build + guard:bundle（提交前跑这个） |
| `pnpm seam-check <ver>` | 对某 DSH 代际跑接缝探针；**显式指定官方源**避免镜像滞后误判 |
| `pnpm version-sweep` | 只读巡检，输出唯一 VERDICT（`new version line` / `same line, unverified` / `nothing to do`） |

## 6. 配置项（设置卡片 / cordis 配置）

`enabled`、`allowRawApi`（默认开）、`allowAutoLayoutRouting`（默认关）、`toolCallTimeoutMs`（默认 60000）、`edaExecutable`（留空则按环境变量/注册表/常见目录/PATH 解析）。

## 7. 兼容性（DSH 代际）

- 运行时声明区间：`^0.1.5-rc.2 || ^0.2.0-rc.2 || ^0.2.1-rc.2 || ^0.2.2-rc.1 || ^0.2.3-alpha.1`（`dependencies` 只保留 `dsh-mcp-client`/`dsh-settings`，其余官方包为可选 peer 或不声明）。
- 已验证代际的权威清单在 `README.md` / `README.zh.md`（巡检脚本 `version-sweep` 也从这里读）。
- 巡检与适配流程见 `docs/dsh-version-sweep.md`（含「不能只看 latest」「同线新构建也要探针」两个坑）。

## 8. 下载服务器

- 直链：`http://159.75.130.207/eda/dsh-eda-bridge-extension-0.4.9.zip`；服务器目录 `/var/www/eda-download/`（nginx `location /eda/`，`autoindex on`）。
- 限流：`limit_req_zone ... rate=5r/m`、`burst=5 nodelay`，超限 429；`127.0.0.1`/`::1` 白名单放行。429 **不是**校验不一致。
- 上传流程与核对步骤见 `CONTRIBUTING.md` 与 `docs/release.md`；**zip 内容变了必须重传并重钉指纹**。

## 9. 已知限制

- **覆铜/填充无法通过 API 创建**（本机 EDA 3.2.186 实测，见 P10）；`pcb_create_copper_pour` 之类的工具刻意不提供，覆铜需手工。
- 多数工具要求 EDA 正在运行且已连接扩展；`connectedClients: 0` 时返回可读错误而不是崩溃。
- EDA GUI 端口每次重启会变；需要时用 `dmt_EditorControl` 相关 API 现查，不要硬编码。
- 扩展 zip 只能从下载服务器获取，**离线安装不再可能**（1.1.2 起的取舍）。

## 10. 文档地图

| 文档 | 内容 |
| --- | --- |
| `AGENTS.md` | 给 agent 的工作规则（必读顺序、验证纪律、文档维护） |
| `docs/project-status.md` | 本文：现状、模块、命令、服务器、限制 |
| `docs/pitfalls.md` | 根因档案（P1…），改相关模块前对照 |
| `docs/release.md` | 发版步骤，含「发布后回读 tarball 指纹」 |
| `docs/dsh-version-sweep.md` | 每周巡检流程与判定表 |
| `docs/tools.md` | 工具参考（110 个工具的参数与返回） |
| `docs/design-rules.md` | PCB 设计规则（审计工具据此判定） |
| `docs/schematic-workflow.md` | 原理图作业标准（同时是 DSH 技能内容） |
| `README.md` / `README.zh.md` | 安装、配置、已验证代际、故障排查 |
| `CONTRIBUTING.md` | 开发与上传流程 |

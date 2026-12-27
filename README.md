# dsh-eda-mcp

[![npm](https://img.shields.io/npm/v/dsh-eda-mcp.svg)](https://www.npmjs.com/package/dsh-eda-mcp)

**English README → [docs/README-en.md](docs/README-en.md)**

把 DSH（DeepSeek Harness）会话接到**嘉立创EDA专业版 v4.1+ 官方命令行客户端（AI CLI）**的 cordis 插件。
自 2026-12 起，本插件不再使用自研 WebSocket 扩展：桥进程直接代理官方 `lceda-pro --mcp stdio`，
让 AI Agent 以官方标准方式驱动编辑器完成原理图 / PCB / 检查 / 制造文件全流程。

## 工作原理

```
DSH Host ──MCP stdio──> lib/bridge.mjs（代理 + 增值层）
                           └──MCP stdio──> lceda-pro --mcp stdio ──官方本地桥──> 编辑器 ≥4.1.70
```

- **官方透传**：`lceda-pro.help` / `lceda-pro.discover` / `lceda-pro.call` 三个工具覆盖全部编辑器能力
  （会话管理、invoke 执行 JS、doc api 查 API、doc format 查文件格式、format validate、mode 切换）。
- **增值层**：8 个审计 / 向导工具（见下），取数一律经官方 invoke，纯函数审计逻辑保留。
- 官方文档为准：<https://prodocs.lceda.cn/cn/api/guide/cli.html> 与 <https://prodocs.lceda.cn/docs/cli-for-ai.md>。

## 版本要求

- **嘉立创EDA专业版客户端 ≥ V4.1.70**（`waitForAllDocsConsistent` 需 ≥4.1.118）。命令行客户端内置于客户端，
  无需单独安装；浏览器 / 在线版**不支持**会话与桥接。可执行文件通常名为 `lceda-pro`（国内版）/ `easyeda-pro`（海外版）。
- DSH 代际兼容区间见 `package.json`；本仓库实际探针验证过的代际：

> Verified generations: `0.1.5-rc.2`, `0.2.0-rc.2`, `0.2.1-rc.2`, `0.2.1-rc.3`, `0.2.1-rc.5`, `0.2.2-rc.1`, `0.2.2-rc.3`, `0.2.3-alpha.1`, `0.2.3-alpha.3`, `0.2.3-alpha.4`, `0.3.0-rc.1`, `0.3.0-rc.4`, `0.4.0-rc.1`（`pnpm seam-check` 全接缝通过；两处人工契约仍成立）。

## 安装

### 0. 从 npm（推荐）

```powershell
cd "$env:DSH_HOME\profiles\<profile>"
pnpm add dsh-eda-mcp
# 重启 DSH
```

### 1. 安装到 DSH Web profile / 本地开发

```bash
pnpm add github:MCviseron/dsh-eda-mcp   # pnpm 会跑包里的 prepare 构建
# 或本地克隆后 link，改完 pnpm build 重启 profile 即生效
```

### 2. 准备嘉立创EDA客户端（无需导入扩展）

安装 EDA 专业版客户端 ≥4.1.70 并启动一个编辑器窗口。**不再需要下载 / 导入任何扩展 zip**。
若曾导入过旧版 dsh-eda 桥接扩展，请在「高级 → 扩展管理器」里移除它（旧扩展会尝试连接已不存在的 39009 端口）。

### 3. 验证

在 DSH 会话里调用 `eda_status`：应回报 CLI 路径 / 版本、doctor 连接状态、会话列表与运行模式。
或直接在终端（**用 bash，不要用 PowerShell 捕获 stdout**）：

```bash
lceda-pro doctor        # connected:true 表示有编辑器在运行
lceda-pro session list
```

### 3c. 升级桌面端后安装本插件导致启动崩溃（profile 里的旧 lock）

症状：装完插件重启桌面端，启动死于 `DesktopHostFatalError: dsh: startup failed: 1 required plugin did not activate`，
十几个插件卡在 `systemPrompt` / `tools`。

根因不在插件本身：`%USERPROFILE%\.dsh\profiles\desktop` 里还留着**旧 DSH 代际**的 `pnpm-lock.yaml`
（例如把官方包锁在 `0.2.1-rc.3`），而桌面端已是更新代际。旧构建仍满足声明区间，pnpm 合法复用了它们，
把一组旧代际官方插件写回 profile；它们提供不了新宿主要求的服务，required 的 `agent-loop` 激活失败 → 启动中止。

修复（任选其一，然后重启桌面端）：

```powershell
Remove-Item -Recurse -Force "$env:USERPROFILE\.dsh\profiles\desktop\node_modules"
Remove-Item -Force "$env:USERPROFILE\.dsh\profiles\desktop\pnpm-lock.yaml"
```

- 「禁用第三方插件并重启」**没用**：坏的是写进 profile 的官方依赖，不是插件本身。
- 自 1.1.7 起官方区间收紧为 `^0.2.1-rc.5 || ^0.2.2-rc.1`，旧 lock 不再满足，pnpm 必须重新解析。

## MCP 工具

### 官方透传（3 个）

| 工具 | 输入 | 用途 |
| --- | --- | --- |
| `lceda-pro.help` | `{ path? }` | 查命令总览 / 某命令的输入 schema 与示例（**首次交互先调它**） |
| `lceda-pro.discover` | `{ query, limit? }` | 按关键词搜命令 |
| `lceda-pro.call` | `{ path, input? }` | 执行命令：`session.list` / `open` / `invoke` / `doc.api` / `doc.format` / `format.validate` / `mode.query` 等 |

### 增值工具（8 个）

| 工具 | 用途 |
| --- | --- |
| `eda_status` | CLI 路径 / 版本 + doctor + 会话列表 + 运行模式（无编辑器也可调用） |
| `eda_netlist_erc` | 网表级电气烟雾测试（位号重复 / 悬空脚 / 单端网络 / 去耦 / USB / 晶振 / 复位 / BOOT / Type-C CC / 可下单性） |
| `eda_schematic_audit` | 原理图几何审计（出框 / 压标题栏 / 符号重叠 / 偏栅格 / 标签压符号） |
| `eda_design_audit` | PCB 设计规则审计（线宽 / 过孔 / 网络名 / 板框 / 覆铜）+ 可选 DRC |
| `eda_delivery_checklist` | 交付检查：ERC + PCB 审计/DRC + Gerber + BOM 一次串完，逐步 PASS/FAIL |
| `eda_design_intake` | 开工前参数问卷（6 部分 22 问），答复持久化到工程 |
| `eda_workflow_guide` | 官方工作流 + 本仓库设计标准 |
| `eda_capture` | 当前文档渲染成 PNG（落盘或 base64），供 AI 目视复核 |

完整参数与返回见 [docs/tools.md](docs/tools.md)。

## 配置

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | true | 启用插件 |
| `announceToAgent` | true | 向 Agent 公告工具面 |
| `toolCallTimeoutMs` | 60000 | 单次调用预算（1000–300000） |
| `edaExecutable` | '' | lceda-pro 可执行路径；留空按 env / PATH / 常见目录解析 |
| `edaSessionId` | '' | 指定会话 id；留空自动解析（优先有工程路径的 alive 会话） |
| `allowAutoLayoutRouting` | false | 自动布局/布线硬门控：关闭时桥拦截相关 invoke 调用；拨动即生效（自动重连） |

旧字段 `allowRawApi` 已删除（官方 call 面天然 raw）。`allowAutoLayoutRouting` 语义变更：默认关，关闭时桥硬拦自动布局/布线类 invoke 调用。

## 工作流（官方标准 + 本仓库规范）

1. **以官方 cli-for-ai.md 为准**；CLI 优先，用 `lceda-pro.call path=doc.api` 现查 API，**不凭记忆猜**。
2. **双层检查**：每次调用查外层 `ok`；invoke 再查 `data` 业务结果（snippet 内业务失败要 throw）。
3. 流程：建工程 → 画原理图（Source API 优先）→ PCB → DRC → 制造文件与报告 →（经用户确认后）下单。
4. 本仓库标准：栅格对齐**手工布局**、信号流可读、**非必要不自动布局布线**、导出 PNG 用 AI 目视复核。
5. **PCB 下单前必须经用户确认**：order API 会生成真实订单数据。
6. 写入屏障四选一：磁盘 `waitForPersistReady` / 画布 `waitForAllDocsConsistent` / 工程树 `waitForReady` / 标签页 `waitForDocumentReady`；批量器件 20–25 个一批；路径用正斜杠；只写工程目录内。

## 开发

```bash
pnpm typecheck     # tsc --noEmit
pnpm test          # 11 套单测（node --experimental-strip-types 直跑）
pnpm build         # 三产物：lib/index.js / lib/client.js / lib/bridge.mjs
pnpm guard:bundle  # 产物无构建机路径
pnpm check         # 以上全部 + contract-check
pnpm seam-check <DSH版本>   # 接缝探针（显式官方源）
pnpm version-sweep          # 每周巡检
```

## 安全

桥与官方 CLI 只绑定本机；官方 `--mcp http` 若暴露到 localhost 之外必须设 `--token`。
插件不上传任何设计数据；下载服务器流已废弃。

## 已知限制

- 覆铜 / 填充在旧 EDA 3.2.186 上无法经 API 创建（见 docs/pitfalls.md P10）；v4.1 能力以 `doc api` 现查为准。
- 多数增值工具要求有编辑器会话且文档已打开；无会话时返回可读错误。
- 浏览器 / 在线版 EDA 不支持 CLI 会话。

## 故障排查（CLI）

| 现象 | 处理 |
| --- | --- |
| command not found | 用绝对路径，或把安装目录加入 PATH |
| PowerShell 捕获不到输出 | 官方 CLI 的 stdout 与 PowerShell 管道不兼容；用 bash（Git Bash / win_bash） |
| doctor connected:false | 没有编辑器在运行；启动客户端或 `lceda-pro.call path=open` |
| doctor versionMatch:false | 重启编辑器；持续则升级客户端 |
| invoke ok:true 但结果不对 | ok 只表示代码跑完；查 data、会话 id、工程/文档是否打开 |

## 仓库结构

`src/index.ts` 宿主半 · `src/bridge/` 桥（官方 MCP 代理 + 增值工具 + 纯函数审计）· `src/client/` 设置卡片 ·
`scripts/` 巡检/探针/守卫 · `test/` 单测 · `docs/` 文档（含 [README-en](docs/README-en.md)、[pitfalls](docs/pitfalls.md)、[project-status](docs/project-status.md)、[tools](docs/tools.md)）。

## 许可证

见 [LICENSE](LICENSE)。

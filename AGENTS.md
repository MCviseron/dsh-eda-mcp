# AGENTS.md — 在本仓库工作的规则

> 适用于任何在本仓库动手的 agent（含定时巡检任务）。人类协作者也建议按同样顺序读。

## 1. 动手前的必读顺序（硬性）

1. **`docs/project-status.md`（必须完整读完）** — 现状、模块地图、命令、服务器、限制。约 100 行，一次 `read` 可读全。
2. **`docs/pitfalls.md`（必须完整读完）** — 根因档案 P1 起持续追加（当前至 P26）。改到相关模块时，先对照该条，避免重犯。
3. 任务相关的专项文档：发版 → `docs/release.md`；DSH 版本巡检 → `docs/dsh-version-sweep.md`；工具行为 → `docs/tools.md`；PCB 规则 → `docs/design-rules.md`；原理图作业 → `docs/schematic-workflow.md`。

**规则：未完整读完 1 与 2 之前，不要修改代码、不要打 tag、不要发布。**
若这两个文档与代码不一致，先修文档或在回复中指出，不要让它们停留在错误状态。

## 2. 读取方式

- 用 `read` 读全文（默认 2000 行上限，两篇都在范围内）；需要定位时再用 `grep` 找关键词（如 `P8`、`seam-check`、`limit_req`）。
- `docs/project-status.md` 的「文档地图」一节是索引；新增文档时**必须**在那里登记，否则视为未完成。
- 每次开工先确认三处与代码一致：`package.json` 的 `scripts`/`files`/版本、`src/` 目录树、`docs/` 目录列表。

## 3. 文档分工（不要写错地方）

| 文档 | 写什么 |
| --- | --- |
| `CHANGELOG.md` | 只写改动要点：这一版改了什么都列出来，但不展开原因、证据、取舍与推导 |
| `docs/pitfalls.md` | 根因、误判过程、证据、处理办法（编号 P1…，新坑继续往后加） |
| `docs/project-status.md` | 现状变化：新增模块/命令/路由/服务器事实/已知限制 |
| `docs/release.md` / `docs/dsh-version-sweep.md` | 流程本身的变化 |

提交前自检：`CHANGELOG` 里出现「根因」「实测」「A/B」「为什么」这类内容 → 挪去 `docs/pitfalls.md`；要点本身不要漏。

**新约定必须入文件**：用户口头约定 / 临时规则（发版、流程、设计标准等易忘事项）确认后当场写进对应文档——发版相关 → 本文件 §5 与 `docs/release.md`；根因教训 → `docs/pitfalls.md`；现状变化 → `docs/project-status.md`。只留在会话上下文里等于不存在（上下文会被压缩丢失）。

## 4. 验证纪律（最容易被违反的一条）

- **不允许用「本地自证」当成结论**：本地构建通过不等于**发布包**正确（P1 就是这么漏了 7 个版本）。凡涉及发布物，必须用发布对象核对：
  - 发布后回读 tarball：`npm pack dsh-eda-mcp@<ver>` → 核对 `package/lib/` 三件套（index.js / client.js / bridge.mjs）、版本号、无已废弃产物残留（zip / digest 流随 v2.0.0 废弃，见 P20）；
  - npm 可见性以 **tarball 200** 为准（元数据先到、tarball 滞后数分钟，见 P7）。
- 探针/安装类命令**显式指定官方源**：`npm_config_registry=https://registry.npmjs.org/`（本机默认是 npmmirror，滞后会被误读成不兼容，P6）。
- 结构性结论要给证据行（文件:行号、命令输出、哈希），不接受「应该没问题」。

## 5. 发布纪律

**发布分级**（硬性约定；细化并覆盖旧「未经确认一律禁止 push/发版」——修复类小补丁为例外）：

| 改动类型 | push | 发版 + tag | 版本位 | 确认前提 |
| --- | --- | --- | --- | --- |
| 修复类小补丁 | ✔ 立即 | ✔ 立即 | 补丁位（如 v2.0.1） | 无需等待 |
| 新功能（用户要求或非修复类行为新增） | ✘ 仅本地 commit | ✘ 暂持 | 次版本位（如 v2.1.0） | 测试完成后等用户明确指示，再 push+发版 |
| 重构等大改 | ✘ 仅本地 commit | ✘ 暂持 | 主版本位（如 v3.0.0） | 测试完成后等用户明确指示，再 push+发版 |

- 一次改动混合多类时，按最高档执行（最保守）。
- 「暂持」= 不改 `package.json` 版本、不打 tag、不 push；改动记入 CHANGELOG「未发布（unreleased）」节（预期版本按上表），发版时统一抬版本。
- **文档梳理为发版前必做**：未完成不得 push、不得发版。文档标准 = 完整、统一、无歧义，覆盖 CHANGELOG、`docs/releases/`、`docs/project-status.md`、README 等。
- 定时巡检任务按 `自动发版授权` 自行发版；两者冲突时以任务 prompt 的书面限制为准。
- 改依赖区间必须同步 `pnpm-lock.yaml`（`pnpm install --lockfile-only`），否则 CI 在 Install 步骤失败（P4）。
- 发版前跑 `pnpm check`（typecheck + 11 套测试 + contract-check + build + guard:bundle）。
- **npm 发布 = tag 触发的 trusted publishing**：推 `v*` tag 自动触发 `.github/workflows/publish.yml`（GitHub Actions OIDC 换发布凭证；仓库无 NPM_TOKEN 且不得配置）；tag 版本必须与 `package.json` 一致（workflow 校验）；CLI `npm publish` 不是流程；tag 推送后用 npm view 核实可见，再补 GitHub Release。
- npm 发布后**必须补 GitHub Release**（由 Lead 用 gh 发，勿忘）：`gh release create v<版本> --title "<版本> — <主题>" --notes-file docs/releases/v<版本>.md`；gh 装于 `D:\GitHubCLI\bin`（用户 PATH 已含，认证 MCviseron）；正文即逐版本文件（自带 compare 链接），清单见 `docs/release.md` §6。
- 发布失败（publish.yml workflow 红）不重试、不重复 bump：回退 tag，写 `docs/release-pending.md`。
- **标准工作流程（九步，2026-12-08 用户固化）**：①收到修改指令开始修改 → ②代码级别检测 → ③若要求了实机测试则进行 → ④根据发布纪律执行发布分级（仅分级）→ ⑤梳理所有文档 → ⑥按分级推送+tag 或本地暂存（npm 发布=推 `v*` tag 触发 `publish.yml` trusted publishing，CLI publish 不是流程）→ ⑦gh 补 Release → ⑧等待并核实 npm 发布成功（tarball 200）→ ⑨输出。全文见 `docs/release.md`「标准工作流程」节；上下文压缩后以该节为准，不凭记忆。

## 6. 代码约定

- TypeScript strict；`@ts-nocheck` 只允许出现在 `src/bridge/index.ts`（历史遗留大文件）。
- 注释写「为什么」，不写「做了什么」；不写冗余注释。
- 纯逻辑放 `src/bridge/*.ts` 等可单测模块，`test/*.test.ts` 用 `node --experimental-strip-types` 直接跑，不引入测试框架。
- 工具新增/改名要同步：`docs/tools.md`、README 工具数量、`docs/project-status.md` 的模块表。

## 7. 常见任务的入口

| 任务 | 先看 |
| --- | --- |
| 改工具行为 | `docs/project-status.md` §3、`docs/pitfalls.md` 相关条、`src/bridge/*` |
| 发版 | `docs/release.md`、P1、P4、P7 |
| 每周巡检 | `docs/dsh-version-sweep.md`、P5、P6 |
| 排查「插件阻止更新」 | P8、P16 |

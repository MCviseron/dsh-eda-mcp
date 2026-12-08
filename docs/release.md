# 发布到 npm（维护者手册）

> 面向把 `dsh-eda-mcp` 发到公共 npm registry 的人。用户侧的安装说明在
> [README.zh.md](../README.zh.md)，与发布无关的 CI 说明在 `.github/workflows/`。

## 标准工作流程（九步，2026-12-08 用户固化）

> 收到任何修改指令都按此顺序走；上下文压缩后以本节为准，不凭记忆。

1.收到修改指令，开始修改。
2.修改完成后，代码级别检测。
3.若要求了实机测试则进行实机测试。
4.根据发布纪律。执行发布分级。（仅分级）
5.梳理所有文档
6.根据分级的发布级别。进行发布（推送+tag）或本地暂存。（明确npm发布是随tag的trustpublish）
   - npm 发布 = 推 `v*` tag 触发 `.github/workflows/publish.yml` 的 trusted publishing（GitHub Actions OIDC 换发布凭证；仓库无 NPM_TOKEN 且不得配置；CLI `npm publish` 不是流程）。tag 版本必须与 `package.json` 一致（workflow 内校验，不符=红构建）。
7.使用gh进行发布的版本的release补全。
   - `gh release create v<版本> --title "<版本> — <主题>" --notes-file docs/releases/v<版本>.md`（gh 装于 `D:\GitHubCLI\bin`，认证 MCviseron；正文即逐版本文件，自带 compare 链接）。
8.等待检测npm发布成功。
   - 显式官方源核实：`npm_config_registry=https://registry.npmjs.org/`；以 **tarball 200** 为可见性判据（元数据先到、tarball 滞后数分钟，P7）；回读 tarball 核对 lib 三件套 / 版本号 / 无 zip 残留（AGENTS.md §4 验证纪律）。
9.输出。
   - 附实测证据行：版本号、commit/tag、publish.yml 运行结果、npm tarball 200、gh release 链接、工作流程落盘的文件与行号。

**失败处置**：publish.yml 红不重试、不重复 bump——回退 tag，写 `docs/release-pending.md`。
**分级与暂持**：见本文 §5 与 AGENTS.md §5（修复档直接推送+tag；新功能/重构档本地 commit 暂持待指示；混合按最高档）。
## 0. 事实与前提（先读，能省掉一半失败）

| 项 | 值 / 说明 |
|---|---|
| 包名 | `dsh-eda-mcp` —— 在 `registry.npmjs.org` 与 `registry.npmmirror.com` 上**均未被占用**（2026-10 实测 404） |
| 发布源 | **只能**用 `https://registry.npmjs.org`。`package.json` 的 `publishConfig.registry` 已写死，正常不需要再传 `--registry` |
| 本机默认 registry | 通常是 `registry.npmmirror.com`（**只读镜像，不能发布**）。`publishConfig.registry` 会覆盖它；如仍报 `E403`，显式加 `--registry=https://registry.npmjs.org` |
| npm 发布方式 | **tag 触发的 trusted publishing**：推 `v*` tag → `.github/workflows/publish.yml`（GitHub Actions OIDC 换发布凭证；仓库无 NPM_TOKEN 且不得配置——配置后 npm 改走 bearer 令牌、OIDC 交换失败）。tag 版本必须与 `package.json` 一致（workflow 内校验，不符=红构建）；CLI `npm publish` 不是流程的一部分（旧 2FA `--otp` / `0.0.0-stage` 暂存路径随 CLI 发布一并废弃） |
| 首次发布 | 必须**手动**完成：trusted publisher 只能对已存在的包配置 |
| 包体积 | 约 247 kB（56 个文件，v2.0.0 实测），`dependencies` 只指向公开的 `@deepseek-ai/*`，安装方不需要构建工具链 |

## 1. 发布前自检

```powershell
cd D:\Program\DSH-Plugin-Class\dsh-eda-mcp

git status                          # 干净
node -p "require('./package.json').version"   # 与即将打的 tag 一致
git tag -l                          # 不能重复

pnpm check                          # typecheck + 11 套单测 + contract-check + build + guard:bundle
node scripts/gen-tools-doc.mjs      # 工具描述变了就重新生成 docs/tools.md

npm pack --dry-run                  # 看 tarball 内容
```

`npm pack --dry-run` 里必须能同时看到 **`lib/index.js`、`lib/client.js`、`lib/bridge.mjs`、`cordis.patch.yml`、`docs/`**，
且**不得含任何 `*.zip`**（扩展流已随 v4.1 废弃）。`lib/` 是构建产物（被 gitignore），由 `prepare` 脚本在打包时生成。

**文档梳理为发版前必做**：CHANGELOG、`docs/releases/`、`docs/project-status.md`、README 必须完整、统一、无歧义；未完成不得 push、不得发版（发布分级见 AGENTS.md §5）。

## 2. 首次手动发布（必须手动，顺序不能颠倒）

```powershell
npm login --registry=https://registry.npmjs.org      # 浏览器登录
npm whoami --registry=https://registry.npmjs.org     # 应回显你的用户名

npm publish            # registry / access 已由 publishConfig 指定
```

**为什么必须手动**：trusted publisher 只能绑定到**已存在**的包，所以「推 tag → CI 自动发布」
在包首次出现之前无法工作。`publish.yml` 里有一道守卫：包里查不到 `dsh-eda-mcp` 时会直接跳过
`npm publish` 并打印说明，因此**先推 tag 也不会产生一次失败构建**，但也不会发布任何东西 ——
真正的首发仍然是上面这条手动命令。

首次发布成功之后，再去 npmjs.com → 该包 → Settings → Trusted Publisher 绑定本仓库（见 §4），
之后每次推 `v*` tag 才会由 CI 自动发布。

### 2. 2FA：两种形态，先看自己是哪种

npm 支持两种 2FA 形态（[官方文档](https://github.com/npm/documentation/blob/main/content/getting-started/setting-up-your-npm-user-account/accessing-npm-using-2fa.mdx)），
命令层面靠 `auth-type` 配置区分：

```powershell
npm config get auth-type     # web = 浏览器/安全密钥；legacy（默认）= TOTP 6 位码
```

| `auth-type` | 发布时会出现 | 怎么过 |
|---|---|---|
| `web`（建议，本机已是这个） | `npm notice Open https://www.npmjs.com/auth/cli/<uuid> ...` 并自动打开浏览器 | 在网页上点「Use security key」/设备验证即可，**不需要输 6 位码** |
| `legacy` / 未设置（且账号开了 TOTP） | `npm error ... Two-factor authentication ... is required` | 加 `--otp=123456`（30 秒有效），或改用 `npm publish --auth-type=web` |

所以：**能弹浏览器就不用 OTP**；只有 TOTP 账号才需要 `--otp`。不带 `--otp` 又被拒时，
说明账号是 TOTP 形态，改用 `npm publish --auth-type=web` 或补 `--otp`。

### 2a. 如果 npm 把它「暂存」了（`0.0.0-stage` 占位版）

现象：终端显示发布成功，但 registry 上 `latest` 是 `0.0.0-stage`，而
`https://registry.npmjs.org/dsh-eda-mcp/-/dsh-eda-mcp-<版本>.tgz` 是 **404**。

本地 npm 需要 **≥ 11.6** 才有 `stage` 命令（npm 10 没有），用 `npx` 跑新版即可：

```powershell
npx --yes npm@12 stage list                        # 列出暂存版本与 stage-id
npx --yes npm@12 stage approve <stage-id>          # 批准即真正发布（同样走 2FA 流程）
# 需要重新暂存时：
npx --yes npm@12 stage publish . --registry=https://registry.npmjs.org
```

> npm 12 要求 Node ≥ 22.22.2；本机 Node 22.19 只会打 warning，`npx` 可以正常运行。

### 2b. 占位版清理（可选）

```powershell
npx --yes npm@12 unpublish dsh-eda-mcp@0.0.0-stage --registry=https://registry.npmjs.org
```

### 2c. 手动发布之后推 tag 是安全的

`publish.yml` 里有一步 `Is this version already on the registry?`：版本已存在时**跳过发布**，
所以手动发布后再推 `v<版本>` tag 不会让 CI 变红（它会跑完校验并打印「already published」）。

## 3. 发布后验证

```powershell
# ① 版本与 tag
curl.exe -s https://registry.npmjs.org/dsh-eda-mcp | Select-String '"latest"'
# ② tarball 可下载（应为 200）
curl.exe -sI https://registry.npmjs.org/dsh-eda-mcp/-/dsh-eda-mcp-<版本>.tgz | Select-Object -First 1
# ③ 国内镜像同步（npmmirror 会自动同步，这条是催一下）
curl.exe -sX PUT "https://registry.npmmirror.com/-/package/dsh-eda-mcp/syncs"
```

再实测一次「别人装」的路径（干净目录，不带任何 link 历史）：

```powershell
mkdir $env:TEMP\npm-check; cd $env:TEMP\npm-check
npm init -y
npm i dsh-eda-mcp --registry=https://registry.npmjs.org
dir node_modules\dsh-eda-mcp\lib            # index.js / client.js / bridge.mjs
node -e "import('dsh-eda-mcp').then(m => console.log(Object.keys(m).slice(0, 6)))"
```

## 4. 配置 CI 自动发布（一次，取代手动 OTP）

1. `docs/release.md` 所在仓库已带 `.github/workflows/publish.yml`；
2. 打开 npmjs.com → 该包 → **Settings → Trusted Publisher → GitHub Actions**：

| 字段 | 值 |
|---|---|
| Organization or user | `MCviseron` |
| Repository | `dsh-eda-mcp` |
| Workflow filename | `publish.yml` |
| Environment | **留空** |
| 勾选项 | ✔ **Allow npm publish**（必勾，否则 CI 只能暂存）；✔ **Allow npm dist-tag**（可选，用于修正 `latest`） |

3. 之后发版就是：

```powershell
npm version patch        # 改 package.json + 提交 + 打 tag
git push --follow-tags   # CI: check → publish --provenance（OIDC，无需动态码）
```

> **不要再往仓库里加 `NPM_TOKEN`**：OIDC 模式下设置 `NODE_AUTH_TOKEN` 会让 npm 走 bearer token
> 而不是 OIDC 交换，反而失败。工作流里已用注释说明。

## 5. 发布分级与版本约定

> 发布分级为硬性约定（修复补丁直接 push+发版；新功能 / 重构类本地 commit 暂持、待用户明确指示；混合按最高档；文档梳理为发版前必做），权威表格见 **AGENTS.md §5 发布纪律**。本节保留版本号语义：

| 版本 | 含义 | 例子 |
|---|---|---|
| `package.json.version` | 插件包版本 = git tag（`v` + 版本号） | `0.6.1` ↔ `v0.6.1` |
| `lib/bridge.mjs` 的 `VERSION`（桥版本号，`eda_status` 显示） | 桥工具面/代理行为变化时才抬；旧线协议版本对（含 `jlc-extension/extension.json`）随扩展流废弃 | `4.1.0` |

扩展重新导入机制已不存在，用户升级后无需导入任何扩展；CHANGELOG 写明对用户的迁移影响即可。

## 6. 发布后收尾清单

- [ ] `README.md` / `docs/README-en.md` 顶部加 npm 徽章：
      `[![npm](https://img.shields.io/npm/v/dsh-eda-mcp.svg)](https://www.npmjs.com/package/dsh-eda-mcp)`
- [ ] README 安装小节加「从 npm 安装」三行：

      ```powershell
      cd "$env:DSH_HOME\profiles\<profile>"
      pnpm add dsh-eda-mcp          # 或用 DSH 插件管理器的安装
      # 重启 DSH；需已安装嘉立创EDA专业版客户端 ≥4.1.70（无需导入扩展）
      ```

- [ ] `CHANGELOG.md` 把该版本标为「已发布到 npm」
- [ ] 发布失败要补发时**不要重打 tag**：在 Actions 里手动运行 `publish`，勾选 `publish` 输入（`workflow_dispatch` 从 main 取代码，自动带上失败之后的所有修复；tag 校验只在 tag 触发时生效）。
- [ ] 流水线自身失败时先本地复跑同一条命令：`pnpm check`（= typecheck + 11 套单测 + contract-check + build + guard:bundle）
- [ ] npmmirror 已同步（`dist-tags.latest` 一致）
- [ ] GitHub Release 由 Lead 用 gh 发布：`gh release create v<版本> --title "<版本> — <主题>" --notes-file docs/releases/v<版本>.md`（gh 装在 `D:\GitHubCLI\bin`，用户 PATH 已含；正文即版本文件，自带 compare 链接）

## 7. 已知失败模式速查

| 现象 | 原因 | 处理 |
|---|---|---|
| `E403 ... Two-factor authentication ... is required` | 没带 `--otp` | 加 `--otp=123456`；或按 §2a 批准暂存 |
| `E403 Forbidden - PUT https://registry.npmmirror.com/...` | 默认 registry 是只读镜像 | 加 `--registry=https://registry.npmjs.org` |
| 发布成功但 `latest` 是 `0.0.0-stage`、真实 tgz 404 | staged publishing | §2a |
| `E404` 安装时找不到依赖 | `@deepseek-ai/*` 版本在本机源不可用 | 用官方 registry 安装，检查 `dependencies` 版本区间 |
| tarball 里没有 `lib/` | 打包机没跑 `prepare`（例如 `--ignore-scripts`） | 去掉 `--ignore-scripts`，或先 `pnpm build` |
| CI 报 tag 与 version 不一致 | 忘了 `npm version` | `npm version patch && git push --follow-tags` |
| CI 报 `Bundles contain build-machine module paths` | 构建可复现性守卫 | `pnpm build` 后提交（`build.mjs` 会剥离这类注释） |

## 8. 账号不可用期间（例如 npm 账号被临时停用）

发布流程本身不受仓库侧改动影响：先把版本、CHANGELOG、CI 与文档准备好并推 `main`，
**不要**在账号恢复前打 `v*` tag —— 否则 CI 会触发一次注定失败的发布。

恢复后：

```powershell
npm whoami --registry=https://registry.npmjs.org     # 确认账号可用
git tag -a v<版本> -m "..." && git push origin v<版本> # 首次发布建议手动 npm publish，见 §2
```

首次手动发布完成、配置好 trusted publisher 之后，才把 tag 交给 CI。

## Extension zip 流程已废弃（v4.1 官方 CLI 重构）

自 2026-12 重构起，插件不再附带/下载自研扩展 zip：桥进程直接代理官方 `lceda-pro --mcp stdio`。
`scripts/zip.mjs`、`scripts/extension-digest.expected.json`、`lib/extension-digest.json`、下载/校验路由均已删除。
发布后**无需**上传 zip、无需重钉指纹、无需回读 tarball 指纹。服务器旧 zip 保留供旧版用户，不再更新。
历史根因见 `docs/pitfalls.md` P1/P20。用户侧迁移：安装 EDA 专业版客户端 ≥4.1.70，从扩展管理器移除旧 dsh-eda 扩展。

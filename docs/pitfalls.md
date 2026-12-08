# 踩坑与根因档案（Pitfalls）

> 本文件保存**根因、误判过程与证据**；`CHANGELOG.md` 只保留每个版本的一行要点。
> 改动相关模块前，先读与本任务相关的条目，避免重犯。编号 P1… 供 CHANGELOG 与代码注释引用。

## 发布 / 校验链路

### P1 扩展 zip 的 sha256 校验长期失败（issue #4）

- **症状**：用户下载 `dsh-eda-bridge-extension-0.4.9.zip` 得到 `827e9ad9…`，插件要求 `518fef20…`；1.1.3 起每个版本都中招。
- **根因**：`build.mjs` 用 PowerShell `Compress-Archive` 打包，条目 mtime 被写成**本地时区**的 DOS 时间戳。本机 UTC+8 与 CI（UTC）对同一份源码产出**同大小、不同字节**的 zip；服务器放本机构建的、发布包内嵌 CI 构建的指纹。
- **误判**：本地 `eda_extension_package(download:true)` 一直是 `match` —— 它比的是「本地 digest vs 本地 zip」，两者自洽，从未与发布包比对（自证陷阱）。
- **处理**：`scripts/zip.mjs` 自写确定性 zip（store、条目排序、固定 DOS 时间、自算 CRC32）；`scripts/extension-digest.expected.json` 钉死期望指纹，不符即**构建失败**；`docs/release.md` 增加「发布后从 tarball 回读指纹并与服务器文件比对」。
- **证据**：三次构建含 `TZ=UTC` 均为 `dc994bd1…`（37044 B）；1.1.10 起包内指纹 = 服务器 HTTP 拉取指纹。

### P2 升级桌面端后安装插件直接崩溃（issue #2）

- **症状**：`DesktopHostFatalError: 1 required plugin did not activate`，十几项插件卡在 `systemPrompt`/`tools`。
- **根因**：`dependencies` 用 `^0.2.1-rc.2` 这类宽区间，profile 里上一个代际的 `pnpm-lock.yaml`（锁 `0.2.1-rc.3`）**合法**复用旧官方包；旧代际插件提供不了新宿主的服务 → 依赖链整体阻塞。
- **处理**：运行时区间收紧为已验证代际（`^0.2.1-rc.5 || ^0.2.2-rc.1 || ^0.2.3-alpha.1`）；`dsh-system-prompt`/`dsh-host-webserver` 移出 `dependencies`（运行时未引用，纯类型）。
- **A/B 证据**：种子锁 rc.3 后装 1.1.3 → 仍解析 rc.3；装 1.1.7 → 解析当前线。

### P3 同一依赖既写 dependencies 又写 optional peer（1.1.6 的回归）

- **症状**：干净环境安装后 `node_modules/.pnpm` 里只有 `schemastery`，`dsh-mcp-client`/`dsh-settings` **没有安装**。
- **根因**：pnpm 认为 optional peer 已满足，于是不再安装同名 dependency；插件转而完全依赖 profile 恰好能解析到宿主副本（未经验证的行为变化）。
- **处理**：1.1.7 回退该写法，只保留「收紧范围」这项实质修复。**教训：元数据改动必须用真实安装验证，不能只读 lock 差异。**

### P4 只改 package.json 不刷新 lockfile → CI 在 Install 失败（v1.1.5）

- **症状**：三个 CI run 全挂，失败步骤是 `5. Install`，不是测试。
- **根因**：workflow 用 `--frozen-lockfile`，改了依赖区间却没更新 `pnpm-lock.yaml`。
- **处理**：`pnpm install --lockfile-only` 后提交 lockfile；此后每次改区间都要跑一次并本地验证 `--frozen-lockfile`。

### P5 接缝测试的假绿灯（SKIP 当 PASS）

- **症状**：`DSH_SEAM_ROOT` 指向空目录时，`test/seams.test.ts` 打印若干 `SKIP` 后仍输出 `ALL PASS`。
- **根因**：缺包走 `continue`，不计入失败；安装只完成一半时会被读成「全部通过」，足以让未验证的版本线被采纳。
- **处理**：缺包即 **FAIL** 并计入失败数（空目录实测由 `SKIP + ALL PASS` 变为 `4 FAILED`）。

### P6 镜像滞后被误读为「不兼容」

- **症状**：`seam-check 0.2.3-alpha.1` 报 `ERESOLVE`/`notarget`，形态与不兼容一模一样。
- **根因**：本机 npm 默认源是 `registry.npmmirror.com`，当时还没同步该 alpha 版本。
- **处理**：探针显式走官方源 `npm_config_registry=https://registry.npmjs.org/`；`seam-check` 在 `notarget/ERESOLVE` 时打印实际 registry 并给出重试命令。

### P7 npm 元数据先到、tarball 后到

- **症状**：`dist-tags.latest` 已是新版本，但 `…/-/dsh-eda-mcp-<ver>.tgz` 仍 404 数分钟。
- **处理**：发布核对以 **tarball 200** 为准，轮询到 200 才收工（历史上最长约 6–8 分钟）；期间不要判定发布失败、更不要回退 tag。

## 宿主 / 进程生命周期

### P8 桥进程阻止桌面端安装更新

- **症状**：点官方更新 → 「更新未安装」，应用继续跑旧版；插件关掉后更新成功。
- **根因 a**：桥用**安装目录**的 `resources/runtime/.../node.exe` 启动，该文件属安装包 payload，进程活着安装器无法替换。
- **根因 b**：Host 退场预算 5 s，超时被强杀 → 不发 `shutdown-complete` → 桌面壳抛 `DesktopHostUncleanExitError` → 安装器根本没跑。桥的 `server.close(cb)` 会被 WebSocket 长连接挂住。
- **处理**：`resolveBridgeRuntime` 优先 `~/.dsh/dsh-runtimes/.../node.exe`（与 payload 二进制 sha256 相同）；`shutdown()` 关 socket 后立即 `process.exit(0)`，并监听 stdin `close` 与 `disconnect`（实测 8.2 ms 退出）。

## EDA 侧能力与 API 事实

### P9 nginx `limit_req` 的单位只有 `r/s` 和 `r/m`

- 写 `rate=20r/h` 直接 `nginx: [emerg] invalid rate`；最终按窗口定 `5r/m`、`burst=5 nodelay`，超限 429，loopback 用 `geo` 置空 key 放行。

### P10 该 EDA 构建无法通过 API 创建铜面/填充（EDA 3.2.186 / pro-api 0.3.18.0bc12bb0）

- **证据**：`pcb_PrimitivePour.create` 静态 8 种组合、实例入口、9 种填充方式、`pcb_PrimitiveFill.create` 4 种变体全部被拒；**控制组**写丝印折线同样失败 → 应用侧限制，不是参数问题。
- **处理**：撤掉必然失败的 `pcb_create_copper_fill`（白名单原语保留），覆铜改为手工，`eda_design_audit` 持续报 `copper-pour` 警告。
- **更新（2026-12，v4.1.126 实测）**：此为 3.2.186 构建专属限制。v4.1 的 `pcb_PrimitivePour.create` + `rebuildAllCopperRegions` 已成功创建 GND 顶/底层覆铜（`Poured` 铜皮），不再是死路——签名与流程见 P23。

### P11 几何审计把整页图元当器件（误报 30 对重叠）

- **根因**：`sch_PrimitiveComponent.getAll` 混入图框/标题栏图元，包围盒是整张页面（`0..1170 × 0..825`）。
- **处理**：丢弃面积超过页面 40% 的图元并在 `droppedSheetPrimitives` 报数量（30 对误报 → 0）。

### P12 参数持久化「报成功但没写」

- **根因**：`dmt_Project.modifyProjectDescription` 在本机构建返回 false、不生效；调用还曾把文本当 uuid 传。
- **处理**：按官方签名写入并**回读校验**；失败落侧车文件 `.dsh-eda-spec/<uuid>.json`，`persisted` 只在读回成功后为 true，并暴露 `persistVia`/`persistPath`。

### P13 PCB 机械检查是死代码

- **根因**：`pcb_PrimitiveComponent.getAll([undefined, undefined])` 返回空列表（同一 API 在 `pcb_get_components` 里能取到 29 个器件）。
- **处理**：改用与 `pcb_get_components` 相同的调用形态，并暴露 `counts.componentsRead` 供核对。

### P14 交付清单切文档后挂死

- **根因**：`openDocument` 后立即导网表，被页面加载阻塞 → MCP 超时。
- **处理**：切文档后等待 1.5 s；结果区分 `skippedSteps` 与 `failedSteps`，给出 `verdict`（pass/incomplete/fail）。

### P15 扩展通知堆叠且永不消失

- **根因**：`showToastMessage(..., 0)` 表示**永不自动关闭**，而 `SYS_Message` 没有 hide/remove 接口。
- **处理**：改用 `showFollowMouseTip(tip, 8000)` + 在 `onopen` 里 `removeFollowMouseTip`；`showToast` 一律传有限时长。

### P16 mcp-client 的单次关闭预算

- 事实：`@deepseek-ai/dsh-mcp-client` 的 `GENERATION_CLOSE_TIMEOUT_MS = 5e3`，每次 generation 关闭最多等 5 s。桥必须自己**毫秒级**退场，否则叠加多个 MCP 子进程就会吃光 Host 的 5 s 总预算（见 P8）。

## v4.1 官方 CLI 重构（2026-12）

### P17 PowerShell 捕获不到 lceda-pro 的 stdout

- **症状**：`$x = & lceda-pro --help` 与 `> out.txt` 都得到空内容。
- **根因**：官方 CLI 的 stdout 实现与 PowerShell 管道不兼容（官方文档 cli.html「PowerShell 与标准输出」明示）。
- **处理**：桥用 node `spawn` + stdio pipe（不受影响）；人工作业用 bash（win_bash）。出处：https://prodocs.lceda.cn/cn/api/guide/cli.html

### P18 invoke 的 ok:true 不等于业务成功

- **根因**：官方信封语义——外层 ok 只表示命令/代码执行完毕；invoke 的业务结果在 value/data 里。
- **处理**：双层检查；snippet 内业务失败必须主动 throw，让失败体现在返回结构。出处：cli-for-ai.md §4.4/§6。

### P19 官方 MCP 只暴露 3 个通用工具，不是图元工具集

- **事实**：`lceda-pro --mcp stdio` 实测只有 help/discover/call（协议 2025-06-18）；全部编辑器能力经 call(invoke/doc.api/…) 运行时发现。
- **决策根因**：自研 110 个图元包装必然滞后于官方 API 面（v4.1 新增 Source API/极速布线/作业模型/下单 URL，旧包装全无）；官方设计就是「现查 doc api，不凭记忆猜」。
- **处理**：桥改为官方 MCP 子进程代理 + 8 个增值审计/向导工具；图元操作一律走官方 call。出处：本机 MCP 握手实测 + cli-for-ai.md §2 规则10。

### P20 自研扩展 zip/下载流整体废弃

- **根因**：v4.1 官方 CLI 取代了「自研扩展是唯一编程入口」的前提；P1 的整类问题（时区指纹/上传/校验）随之消失。
- **处理**：删 jlc-extension/、scripts/zip.mjs、extension-digest.expected.json、下载/校验路由；旧扩展建议用户从扩展管理器移除。服务器旧 zip 保留供旧版用户，不再更新。
- **迁移**：要求客户端 ≥4.1.70（waitForAllDocsConsistent 需 ≥4.1.118）；浏览器/在线版不支持 CLI 会话。出处：cli.html「准备工作」+ release-note/v4.1.x。
- **遗漏（2026-12-08 发现，v2.0.2 修复）**：废弃清单漏了 `.github/workflows/check.yml` 的「Upload the EDA bridge extension」步骤——`if-no-files-found: error` 让 check 工作流自 v2.0.0 起在 main/tag 推送上全红。**教训：废弃一个产物类型时，清单必须包含 CI 工作流与构建脚本的所有引用点。**

## 官方 CLI Source API 使用坑（2026-12 真机验收发现）

### P21 Source API 的四个陷阱（MusicPlayer 验收实测）

- **`update()` 部分字段会破坏器件关联**：`sch_SourcePrimitiveComponent.update({primitiveId, x, y})` 移动后器件丢失 device/footprint 链接（DRC 报 MISSDEVICE/MISSFOOTPRINT fatal）。修复：`replace({primitiveId, libraryUuid, name})` 原地重绑（保留位置与 designator），再重标 NC 引脚。**移动器件后必须 replace 重绑。**
- **标签会被重叠走线劫持**：网络标签锚在多条重叠走线的公共点上时，会附到其中一条（实测 CC2/USB_D+ 标签落到相邻器件的桩线上，造成 U4.VCC→CC2、U4.GND→USB_D+ 的真实误接）。桩线走廊必须互不重叠；标签只放在自己那条线的端点。
- **标签不会事后重附着**：删除标签所附的走线后，标签成为惰性孤儿，不会自动附到同坐标的新走线上。重建走线后要重新添加标签（旧的需 removeNetLabel 或任其惰性）。
- **`pcb_PrimitiveComponent.getAll(undefined, true)` 的第二参是 primitiveLock**（按锁定过滤），不是「包含未放置」——传 true 会返回空列表，误判为导入失败。无参 `getAll()` 才是全量。

其余实测事实：net 名含 `+`（USB_D+）在原理图与 PCB 网表均有效；`pcb_PrimitiveComponent.modify(id, {x, y})` 有效；引脚对象带 `pinId`（`<compId>-eN`）供 setNoConnect；`sch_PrimitiveWire.get(id)` 可读 `{line, net}` 用于诊断走线归属。

## 官方自动布线实测（2026-12 MusicPlayer 验收）

### P22 极速自动布线的四个实测事实

- **`startAutoRouting` 的主题订阅错误是瞬时的**：「指定的主题消息在对应的画布内没有相关订阅」——重试即成功（jobId 正常返回、作业 running）。遇到先重试，不要改代码。
- **极速引擎默认线宽低于仓库规则**：信号 5mil（< 6mil 设计下限，实测 49 条需批量 `pcb_PrimitiveLine.modify(id,{lineWidth:6})` 加宽）、电源 10mil（< 16mil 建议值，属警告级）。布线后必须跑 `eda_design_audit` 并按角色线宽复核。
- **Slot Region × Track 间距残留**：连接器封装内的机械槽区（如 microSD 卡座）会被极速引擎的走线擦边（实测 3 条 SPI/GND）。DRC 内部 ID（如 `e12e38`）无法用 `pcb_Primitive.getPrimitivesBBox` 解析；移器件会断已布走线，盲改走线风险更大——属 GUI 精修项，如实记录。
- **作业模型**：`startAutoRouting({optimization:2})` 立即返回 `{jobId}`；`getAutoJobStatus` 轮询（1.5s 间隔 + `sys_Timer`）；只有 `state:completed` 提交几何。实测 28 网络 824 走线约 3-15s 完成。

## v4.1 PCB 精修 API 实测（2026-12 MusicPlayer 验收）

### P23 v4.1 支持 API 铺铜/丝印/定位孔（P10 是旧构建专属）

- **铺铜**：`pcb_MathPolygon.createPolygon([x1,y1,'L',x2,y2,…])` 构造覆铜轮廓（板框内缩 30mil 避板边）→ `pcb_PrimitivePour.create(net, layer, polygon, 'solid', false, name, priority, lineWidth, lock)` → `rebuildAllCopperRegions()` 才真正生成铜皮（返回 `Poured` 图元）。**net 不能传空**。GND 顶层(1)+底层(2) 实测成功，审计 `pours:2` 计入。
- **丝印文本**：PCB 丝印是 `PCB_PrimitiveString`（搜 "String"；搜 "Text" 只命中 SCH_ 原理图文本）。`create(layer, x, y, text, fontFamily, fontSize, lineWidth, alignMode, rotation, reverse, expansion, mirror, lock)`——丝印用 layer 3（TOP_SILKSCREEN），官方示例 fontSize 45 / lineWidth 6 / alignMode 3（左下）。
- **定位孔（NPTH）**：`pcb_PrimitivePad.create(layer, padNumber, x, y, rotation, ['ELLIPSE',d,d], '', ['ROUND',d], 0,0,0, metallization, padType)`。**必须放 layer 12（多层通孔）+ `metallization:false`**——我最初错放 layer 1，审计 `nonPlatedHoles` 只查 layer 12（`getAll(12,…)` 过滤 `metallization===false`），layer 1 的孔不计入、`mounting-hole` 警告持续；改 layer 12 后 3×3.2mm 角孔被认下。
- **审计口径**：`eda_design_audit`/checklist 的 copper-pour / silkscreen-text / mounting-hole 三警告分别对应 `pours>0` / `silkCount>0` / `nonPlatedHoles>0`；实测三项全清，且铺铜/定位孔/丝印**未引入新 DRC 违规**。

### P24 设置变更不自动传播到桥（拨开关须 reconnect 才生效）

- **根因**：UI 拨 `allowAutoLayoutRouting` 等 → 配置 `value` 变（describe `value=true`），但运行中桥的 spawn env 不变（门控按旧 env 继续拦）。宿主 `onChange→sync→remountClient()` 自动重挂有竞态（注释：前一个 fiber dispose 完才能重挂），没真正重建桥子进程。**双向**：拨 OFF 也不会立刻关门。
- **证据**：describe `value=true` 而 typeof 被拦；diagnostics launchConfig 已含 `DSH_EDA_ALLOW_AUTO_LAYOUT=1`；显式 `POST /reconnect` 重建桥后 typeof 才放行（返回 `function`）。
- **修法（用户选务实路线）**：卡片在环境字段（`allowAutoLayoutRouting`/`edaExecutable`/`edaSessionId`/`toolCallTimeoutMs`）提交后自动调 `/reconnect`——toggle 即时、文本 600ms 防抖；`enabled`/`announceToAgent` 不触发（宿主 sync 处理、remountClient 自身查 enabled 兜底）。根因修（让 sync 的 remount 可靠）未做——卡片侧 workaround 稳定，真机验证需重载 DSH 客户端。

## 布局重做实测（2026-12 MusicPlayer 夜战）

### P25 原理图手工布线的三堵结构性墙（MusicPlayer 布局重做实测）

- **现象**：批量移动器件后 132 条线全部孤儿化（wire 不随器件走）。用自研路由器重建布线，6 种布局×路由组合均不收敛（硬冲突 24-39），最终原理图回退到改动前备份。
- **墙一——wire.create 拒绝共线重叠**：两条线共用同一直线（同 x 或同 y 走廊）且区间相接/重叠 → `create failed!`（无细节）；垂直正交交叉合法（无节点圆点=不连通）。平行线必须错开走廊。
- **墙二——穿引脚列=误接**：密集引脚 pitch 10 单位；走线沿引脚列穿过别的网络的引脚即构成误接 → 创建被拒（或 ERC 短路）。出线必须先走 stub（≥15 单位、背离锚点）再转弯。
- **墙三——贪心走廊布线 vs fanout 结构性死路**：长线绕行走廊必然横切其他器件的 fanout 桩区；短线优先/长线优先排序、高密度 lane（步长 10/20）、硬约束权重加大全部试过均不收敛——是结构问题，不是参数问题。
- **对策**：官方质量原理图的长连接用**网络标签/网络端口**（不跨板画线）或 GUI 手工布线；移动器件前先备份 wire 几何，或按网络标签规划重建。回退路径已验证：kill 编辑器 → backup 换回工程文件 → 重启编辑器 → 重开工程 → 验证（器件数/线数/坐标/ERC 全对）。

### P26 PCB 自动布线收尾实测（MusicPlayer 布局重做）

- **作业寿命与 invoke 解耦**：invoke 超时不影响已发起的 `startAutoRouting` 作业（几何照常提交）；`getAutoJobStatus` 可能返回 null——**用图元计数当完成 oracle**（计数两次探测稳定=完成）。
- **DRC violationCount 计组数不计对数**：`check()` 默认返回 boolean；**`check(true, false, true)` = 详细模式**（返回全部违规对+实际距离 vs 要求值）。
- **DRC 内部 ID ≠ 图元 ID**：e936/e184 式后缀无法解析图元——需几何扫描定位；**扫描必须层感知**（track-track 只同层冲突；via 穿孔参与所有层）。忽略层会误报（实测：跨层 -0.13 误判导致全部候选被判脏）。
- **发丝级擦边确实会出现**：引擎产出 5.9 vs 规则 6mil（2 段线 vs 1 过孔）。**外科手术修复模式**（已验证）：保存原几何 → 层感知扫描+网格搜索候选路径 → 删旧建新 → DRC 复查 → 失败自动回滚。`Line.modify` 支持端点修改（startX/startY/endX/endY/lineWidth）；`Line.create(net, layer, x1, y1, x2, y2, width, lock)`。
- **铺铜 API 归属**：`rebuildAllCopperRegions` 在 **PCB_PrimitivePour** 下（不是 PCB_Document）；可返回空数组但铜皮实际已生成——以 audit 的 `pours` 计数为 oracle。`createPolygon` 矩形形式 `['R',x,y,w,h,0,0]`（官方示例）。
- **布局组织后 slot 残留未复发**：验收期的 3 条 slot 违规本次重做 = 0（DRC 0、checklist verdict=pass）——有组织的摆放减少引擎擦边。

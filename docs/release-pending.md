# 待补发（Release pending）

> 记录「已就绪但未能推送/发布」的版本。限制解除或网络恢复后**优先补发**，补发完成后删除对应条目。

## v2.0.6 — 待补发（2026-12-13 周巡检）

| 项 | 值 |
|---|---|
| 版本 | `2.0.6`（patch：依赖/兼容性对齐） |
| 内容 | dependencies/peerDependencies 追加 DSH `^0.3.0-rc.1` 线（旧区间保留）+ lockfile 同步 + README 双语代际 + CHANGELOG |
| 门禁 | `pnpm check` 全绿（typecheck exit 0 / 11 套单测 ALL PASS / contract PASS / build ok / guard:bundle PASS） |
| 阻塞原因 | **GitHub 网络不可达**：`curl https://github.com` → HTTP 000；`git ls-remote origin` → connect timeout（21000ms）。npm registry 正常（HTTP 200），故非 npm 侧故障 |
| 未执行动作 | `git push origin main`、`git push origin v2.0.6`（tag 未创建）→ publish.yml 未触发 → npm 未发布 |
| 补发步骤 | 网络恢复后：`git push origin main` → `git tag -a v2.0.6 -m "v2.0.6 — DSH 0.3.0 版本线兼容"` → `git push origin v2.0.6` → 等 publish.yml success → 核实 tarball 200 → `gh release create v2.0.6 --title "v2.0.6 — DSH 0.3.0 版本线兼容" --notes-file docs/releases/v2.0.6.md` → 删除本条 |

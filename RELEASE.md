# Release Notes 索引

每个版本一个独立的详细发布说明文件，放在 [`docs/releases/`](docs/releases/)，格式对齐 **GitHub Releases**
（Highlights + What's Changed 的 Added/Changed/Fixed/Removed 分节 + Breaking Changes & Migration + Full Changelog compare 链接）。
发布 GitHub Release 时直接复制对应版本文件的内容即可。

## 约定
- 从当前版本起，**每个版本一个文件**：`docs/releases/v<X.Y.Z>.md`。
- 起草新版本时复制 [`docs/releases/TEMPLATE.md`](docs/releases/TEMPLATE.md)。
- 未发布的版本先以草稿形式存在（文件头标注「草稿/未发布」与建议版本号），发布时由维护者确认版本号、重命名文件并打 tag。
- 逐版本**要点**仍记在 [CHANGELOG.md](CHANGELOG.md)；本目录是可直接发布的**详细**说明。
- 维护者发版操作见 [docs/release.md](docs/release.md)。

## 版本列表
| 版本 | 状态 | 文件 |
| --- | --- | --- |
| v2.0.2 (2026-12-08) — CI 修复（check 工作流） | 已发布 | [docs/releases/v2.0.2.md](docs/releases/v2.0.2.md) |
| v2.0.1 (2026-12-08) — 发布流程规则文档 | 已发布 | [docs/releases/v2.0.1.md](docs/releases/v2.0.1.md) |
| v2.0.0 (2026-12-08) — v4.1 官方 AI CLI 基础性重构 | 已发布 | [docs/releases/v2.0.0.md](docs/releases/v2.0.0.md) |
| v1.1.12 (2026-12-06) | 已发布 | [docs/releases/v1.1.12.md](docs/releases/v1.1.12.md) |

> 更早版本的要点见 CHANGELOG.md（1.0.0 之前为历史归档）。

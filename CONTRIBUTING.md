# Contributing

Thanks for taking a look. This document is short on purpose — the plugin is
small, and the checks below are the whole contract.

## Repository layout

| Path | What it is |
|---|---|
| `src/index.ts` | DSH host half: settings seam, loopback routes, MCP client mount |
| `src/node-runtime.ts` | Picks the executable that can actually run the bridge (Node host vs. Electron desktop) |
| `src/config-values.ts` | Resolves DSH `volatile` config fields (live handles) to plain values |
| `src/bridge-diagnostics.ts` | Mount/bridge diagnostics and the host-side spawn self-test |
| `src/routes.ts` | Loopback HTTP routes: test, reconnect, diagnostics, self-test, settings bridge, extension zip |
| `src/guidance.ts` | System-prompt section injected when `announceToAgent` is on |
| `src/bridge/index.ts` | Standalone MCP (stdio) + WebSocket bridge child, zero dependencies |
| `src/bridge/design-rules.ts` | Enforceable half of the design rules: net naming, width tiers, via geometry |
| `src/client/` | Web settings card (slot `settings.section`) |
| `jlc-extension/` | JLCEDA Pro extension (allow-listed API bridge) packaged into the zip |
| `test/` | Node-runtime, config-value and design-rule unit tests |
| `docs/design-rules.md` | Normative schematic + PCB rule set, with the enforcement mapping |
| `docs/tools.md` | Generated reference for every MCP tool (`pnpm docs`) |
| `scripts/gen-tools-doc.mjs` | Regenerates `docs/tools.md` from the built bridge's `tools/list` |
| `build.mjs` | esbuild bundles + extension zip |

## Development

Requirements: Node `^22.19.0 || >=24`, pnpm (the repo pins `pnpm@10.6.3` through
`packageManager`), and **Windows** for `pnpm build` — the extension zip is
packaged with PowerShell `Compress-Archive`.

```sh
pnpm install
pnpm typecheck   # tsc --noEmit
pnpm test        # unit tests + the seam compatibility test
pnpm build       # lib/*.js, lib/bridge.mjs, lib/client.js, dsh-eda-bridge-extension-<version>.zip
pnpm check       # all three, in that order
pnpm docs        # regenerate docs/tools.md from the built bridge
pnpm seam-check  # assert the plugin's DSH contracts against another version line
```

`pnpm seam-check` defaults to the registry's `latest`; pass a dist-tag or a version
to check a specific one:

```sh
pnpm seam-check next            # e.g. 0.2.1-rc.2
pnpm seam-check 0.2.0-rc.2
```

It installs that generation's seam packages into a throwaway directory and runs
`test/seams.test.ts` against them, so it never touches this repo's `node_modules`.
When a new DSH line appears, run it first; only widen the ranges in `package.json`
once it passes. Note the semver trap: `^0.2.0-rc.2` does **not** cover `0.2.1-rc.x`
(a prerelease only matches a comparator with the same major.minor.patch), so each
new `0.2.x` prerelease line needs its own entry.

Install the working copy into a DSH profile as a link, so every rebuild is picked
up by a profile restart:

```sh
dsh plugin --profile web add "link:/absolute/path/to/dsh-eda-mcp"
```

The host half is loaded as a packaged ESM module: **a plugin reload does not
re-import a cached module**, so a change under `src/` needs `pnpm build` plus a
Host restart.

## Tests

`test/node-runtime.test.ts` and `test/config-values.test.ts` cover the two places
where a wrong guess is invisible at runtime: which executable starts the bridge on
an Electron host, and how DSH hands `volatile` config fields to `apply()`. Add a
case there when you touch either file — both bugs they cover presented as "the
plugin silently does nothing".

## Pull requests

- Keep a change to one concern; describe what you observed (commands, output) and
  what changed.
- Run `pnpm check` before opening the PR.
- Update `CHANGELOG.md` when behaviour or the tool set changes (record under the
  unreleased heading; it becomes the version heading at release time).
- `lib/bridge.mjs` carries a `VERSION` that `eda_status` reports; bump it only when
  the bridge tool surface or proxy behaviour changes. The old extension wire-version
  pair is retired with the v4.1 refactor (P20) — no re-import is ever needed again.

## Releases

**Release tiers are a hard rule — the authoritative table is AGENTS.md §5 发布纪律.**
Summary: fix-level patches are committed, pushed, tagged and released immediately
(patch bump, no confirmation needed); new features and refactor-class changes stay
local commits until the maintainer gives explicit instruction (minor / major bump).
Mixed changes follow the highest tier. Documentation tidy-up (CHANGELOG,
`docs/releases/`, `docs/project-status.md`, README — complete, consistent,
unambiguous) is mandatory before any push or release.

The weekly DSH upgrade sweep keeps its written authorisation (see
[`docs/dsh-version-sweep.md`](docs/dsh-version-sweep.md)) — follow it instead of
judging by `latest` alone. A pushed `v*` tag triggers the `publish` workflow, so
tagging by accident means an accidental npm release.

```sh
# release steps (fix patches: direct; features / refactors: only after explicit instruction)
# 1. tidy docs, move the unreleased changelog heading to the version, bump package.json, run pnpm check
# 2. commit, then tag and push
git commit -am "chore(release): 2.0.1"
git tag -a v2.0.1 -m "dsh-eda-mcp 2.0.1"
git push origin main --follow-tags
```

`package.json.version` tracks the plugin package; `lib/bridge.mjs` has its own
`VERSION` reported by `eda_status`.

### Extension zip and download server — retired

The self-built extension, its zip and the download-server flow were retired in the v4.1
refactor (P20): no zip is produced, nothing is uploaded to `/var/www/eda-download/`, and
no fingerprint is re-pinned. Old zips on the server remain for legacy users but are never
updated (nginx rate-limit history: P9). User-side migration: install the EDA Pro client
≥ 4.1.70 and remove the old dsh-eda extension from the extension manager.

Publishing to npm is documented step by step in [`docs/release.md`](docs/release.md):
first release is manual (2FA / staged publishing), afterwards the `publish`
workflow releases on every `v*` tag through npm trusted publishing (OIDC, no
token in the repo). Run `npm pack --dry-run` before tagging — the tarball must
contain `lib/` (the three bundles), `cordis.patch.yml` and `docs/`, and no `*.zip`.

## License

Apache-2.0 — see [LICENSE](LICENSE).

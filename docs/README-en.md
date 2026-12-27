# dsh-eda-mcp (English)

[![npm](https://img.shields.io/npm/v/dsh-eda-mcp.svg)](https://www.npmjs.com/package/dsh-eda-mcp)

**中文主 README → [README.md](../README.md)**

A cordis plugin that connects a DSH (DeepSeek Harness) session to the **official AI command-line client
built into JLCEDA EDA Pro (EasyEDA Pro) v4.1+**. Since 2026-12 the plugin no longer uses a home-grown
WebSocket extension: the bridge proxies the official `lceda-pro --mcp stdio` so an AI Agent drives the
editor the official way — schematic, PCB, checks and manufacturing files end to end.

## How it works

```
DSH Host ──MCP stdio──> lib/bridge.mjs (proxy + value-add)
                           └──MCP stdio──> lceda-pro --mcp stdio ──official local bridge──> editor ≥4.1.70
```

- **Official passthrough**: `lceda-pro.help` / `lceda-pro.discover` / `lceda-pro.call` cover the whole editor
  surface (sessions, invoke JS, doc api, doc format, format validate, mode).
- **Value-add**: 8 audit / guide tools (below); all data acquisition goes through the official invoke,
  the pure-function auditors are kept.
- Authoritative docs: <https://prodocs.lceda.cn/cn/api/guide/cli.html> and <https://prodocs.lceda.cn/docs/cli-for-ai.md>.

## Requirements

- **EasyEDA Pro desktop client ≥ V4.1.70** (`waitForAllDocsConsistent` needs ≥4.1.118). The CLI is built
  into the client, no separate install; the browser / online edition does **not** support sessions and bridging.
  The executable is usually `lceda-pro` (domestic) / `easyeda-pro` (overseas).
- DSH generation ranges live in `package.json`; the generations actually probed by this repo:

> Verified generations: `0.1.5-rc.2`, `0.2.0-rc.2`, `0.2.1-rc.2`, `0.2.1-rc.3`, `0.2.1-rc.5`, `0.2.2-rc.1`, `0.2.2-rc.3`, `0.2.3-alpha.1`, `0.2.3-alpha.3`, `0.2.3-alpha.4`, `0.3.0-rc.1`, `0.3.0-rc.4`, `0.4.0-rc.1` (`pnpm seam-check` passed every seam; both manual contracts still hold).

## Install

### 0. From npm (recommended)

```powershell
cd "$env:DSH_HOME\profiles\<profile>"
pnpm add dsh-eda-mcp
# restart DSH
```

### 1. Into a DSH web profile / local dev

```bash
pnpm add github:MCviseron/dsh-eda-mcp   # pnpm runs the package prepare build
# or clone + link; every pnpm build is picked up by a profile restart
```

### 2. Prepare the EDA client (no extension import)

Install EasyEDA Pro client ≥4.1.70 and open an editor window. **No extension zip to download or import.**
If you previously imported the old dsh-eda bridge extension, remove it under Advanced → Extension Manager
(it would try to reach the now-gone port 39009).

### 3. Verify

Call `eda_status` in a DSH session: it reports the CLI path/version, doctor connection, sessions and run mode.
Or in a terminal (**use bash; PowerShell cannot capture this program's stdout**):

```bash
lceda-pro doctor        # connected:true means an editor is running
lceda-pro session list
```

### 3c. After upgrading the Desktop app, installing this plugin can crash startup (stale profile lock)

Symptom: right after installing the plugin and restarting the Desktop app, startup dies with
`DesktopHostFatalError: dsh: startup failed: 1 required plugin did not activate`, listing a dozen plugins
stuck waiting on `systemPrompt` / `tools`.

The plugin itself is not the cause: `%USERPROFILE%\.dsh\profiles\desktop` still holds a `pnpm-lock.yaml`
from an **older DSH generation** (e.g. pinning every `@deepseek-ai/dsh-*` to `0.2.1-rc.3`) while the Desktop
app is newer. The older builds still satisfied the declared ranges, so pnpm legitimately reused them and wrote
old-generation official plugins back into the profile; those cannot provide the services the newer host expects,
so the required `agent-loop` fails to activate and startup aborts.

Fix (either one, then restart the Desktop app):

```powershell
Remove-Item -Recurse -Force "$env:USERPROFILE\.dsh\profiles\desktop\node_modules"
Remove-Item -Force "$env:USERPROFILE\.dsh\profiles\desktop\pnpm-lock.yaml"
```

- "Disable third-party plugins and restart" does **not** help: the broken pieces are official dependencies
  written into the profile, not the plugin.
- From 1.1.7 on the official ranges are tightened to `^0.2.1-rc.5 || ^0.2.2-rc.1`, so an old lock no longer
  satisfies them and pnpm must re-resolve.

## MCP tools

### Official passthrough (3)

| Tool | Input | Purpose |
| --- | --- | --- |
| `lceda-pro.help` | `{ path? }` | Command overview / one command's input schema and examples (**call it first**) |
| `lceda-pro.discover` | `{ query, limit? }` | Search commands by keyword |
| `lceda-pro.call` | `{ path, input? }` | Run a command: `session.list` / `open` / `invoke` / `doc.api` / `doc.format` / `format.validate` / `mode.query` ... |

### Value-add (8)

| Tool | Purpose |
| --- | --- |
| `eda_status` | CLI path/version + doctor + sessions + run mode (works without an editor) |
| `eda_netlist_erc` | Netlist-level electrical smoke test (duplicate refs, floating pins, single-endpoint nets, decoupling, USB, crystal, reset, BOOT, Type-C CC, orderability) |
| `eda_schematic_audit` | Schematic geometry audit (outside frame, title block, symbol overlap, off-grid, label over symbol) |
| `eda_design_audit` | PCB design-rule audit (track width, vias, net names, outline, copper pour) + optional DRC |
| `eda_delivery_checklist` | Delivery check: ERC + PCB audit/DRC + Gerber + BOM in one call, per-step PASS/FAIL |
| `eda_design_intake` | Pre-work requirement questionnaire (6 sections, 22 questions), persisted to the project |
| `eda_workflow_guide` | Official workflow + this repo's design standards |
| `eda_capture` | Render the active document to PNG (file or base64) for AI visual review |

Full parameters and returns: [docs/tools.md](tools.md).

## Configuration

| Field | Default | Meaning |
| --- | --- | --- |
| `enabled` | true | Enable the plugin |
| `announceToAgent` | true | Announce the tool surface to the Agent |
| `toolCallTimeoutMs` | 60000 | Per-call budget (1000–300000) |
| `edaExecutable` | '' | Path to lceda-pro; empty resolves via env / PATH / common dirs |
| `edaSessionId` | '' | Pin a session id; empty auto-resolves (prefers an alive session with a project path) |

The old `allowRawApi` / `allowAutoLayoutRouting` fields are removed: the official call surface is raw by
design, and the manual-layout/routing rule now lives in the workflow guide.

## Workflow (official standard + repo rules)

1. **Follow the official cli-for-ai.md**; prefer the CLI and query APIs live with `lceda-pro.call path=doc.api` — **never guess from memory**.
2. **Double check**: check the outer `ok` on every call; for invoke also check the business result in `data` (throw inside the snippet on failure).
3. Flow: create project → schematic (Source APIs preferred) → PCB → DRC → manufacturing files & report → (after user confirmation) order.
4. Repo standards: grid-aligned **manual layout**, readable signal flow, **no auto layout/routing unless necessary**, export PNG for AI visual review.
5. **Confirm with the user before placing a PCB order**: the order APIs generate real order data.
6. Pick the right write barrier: disk `waitForPersistReady` / canvas `waitForAllDocsConsistent` / project tree `waitForReady` / tab `waitForDocumentReady`; batch 20–25 components; forward-slash paths; write only inside project dirs.

## Development

```bash
pnpm typecheck     # tsc --noEmit
pnpm test          # 11 suites (node --experimental-strip-types)
pnpm build         # three bundles: lib/index.js / lib/client.js / lib/bridge.mjs
pnpm guard:bundle  # no build-machine paths in bundles
pnpm check         # all of the above + contract-check
pnpm seam-check <DSH-version>   # seam probe (explicit official registry)
pnpm version-sweep              # weekly sweep
```

## Security

The bridge and the official CLI bind to localhost only; exposing the official `--mcp http` beyond localhost
requires `--token`. The plugin uploads no design data; the download-server flow is retired.

## Known limitations

- Copper pour / fill could not be created through the API on the old EDA 3.2.186 (docs/pitfalls.md P10);
  for v4.1 capabilities query `doc api` live.
- Most value-add tools need an editor session with the document open; without one they return a readable error.
- The browser / online EDA edition does not support CLI sessions.

## Troubleshooting (CLI)

| Symptom | Action |
| --- | --- |
| Command not found | Use the absolute path, or add the install dir to PATH |
| PowerShell captures no output | The official CLI stdout is incompatible with PowerShell pipes; use bash (Git Bash / win_bash) |
| doctor connected:false | No editor running; launch the client or `lceda-pro.call path=open` |
| doctor versionMatch:false | Restart the editor; upgrade the client if it persists |
| invoke ok:true but wrong result | ok only means the code ran; check data, the session id, and whether a project/document is open |

## Repository

`src/index.ts` host half · `src/bridge/` bridge (official MCP proxy + value-add + pure auditors) ·
`src/client/` settings card · `scripts/` sweep/probe/guard · `test/` suites · `docs/` docs
([README-en](README-en.md), [pitfalls](pitfalls.md), [project-status](project-status.md), [tools](tools.md)).

## License

See [LICENSE](../LICENSE).

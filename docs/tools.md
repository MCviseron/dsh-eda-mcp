# Tool reference (generated)

Generated from the built bridge's MCP `tools/list` by `node scripts/gen-tools-doc.mjs` — this is the
authoritative list of what the agent can call. The bridge proxies the official JLCEDA EDA Pro v4.1
CLI (`lceda-pro --mcp stdio`): **Official CLI passthrough** tools forward to the editor; **value-add**
tools run read-only audits/guides over the official invoke. Coordinates: schematic/symbol = **0.01 inch**
(MCP units), PCB = **mil**. Design limits (track widths, via sizes, net naming) are in
[design-rules.md](design-rules.md); the official CLI workflow is in [cli-for-ai.md](https://prodocs.lceda.cn/docs/cli-for-ai.md).

## Official CLI passthrough

| Tool | Description | Parameters |
|---|---|---|
| `lceda-pro.help` | ALWAYS call this FIRST when interacting with a CLI capability. Returns available subcommands, their purpose, input schemas, and usage examples. After understanding via mcli.help, use mcli.discover to find specific commands or mcli.call to execute them. | `path?: string` |
| `lceda-pro.discover` | Search for commands by keyword AFTER using mcli.help to understand the tool. Returns matching command paths and summaries. Use mcli.help first for overview, then discover to find specifics, then mcli.call to execute. | `query: string, limit?: number` |
| `lceda-pro.call` | Execute a registered command. Returns real data (search results, page content, etc.). Call mcli.help FIRST for overview, optionally mcli.discover to find commands, then mcli.call to fulfill user requests. | `path: string, input?: object` |

## Value-add audit & guide

| Tool | Description | Parameters |
|---|---|---|
| `eda_status` | Bridge + official CLI status: doctor probe, live sessions, run mode, resolved CLI path/version. Read-only; returns a readable hint instead of throwing when the CLI or editor is absent. | `` |
| `eda_netlist_erc` | Read-only electrical smoke test over the schematic NETLIST (no application DRC needed): duplicate designators, unconnected pins, single-endpoint nets, shorted parts, power rails and decoupling, USB D+/D- pair, crystal, reset RC, BOOT pull, Type-C CC pull-downs. Pass includeOk:true to see passing checks too. | `includeOk?: boolean` |
| `eda_schematic_audit` | Geometry audit of the active schematic page: symbols outside the frame, overlapping the title block, body-on-body overlap, off-grid placement. Frame/title-block primitives are dropped (P11). Read-only. | `grid?: number, includeOk?: boolean` |
| `eda_design_audit` | Read-only audit of the active PCB against docs/design-rules.md: per-net track widths, via drill/annular ring, net-name legality, board outline, copper pour, mechanical sanity, and optional PCB DRC (drc=false skips it). | `net?: string, drc?: boolean` |
| `eda_delivery_checklist` | Delivery checklist in ONE call: netlist ERC, BOM, PCB audit (+DRC), Gerber. Switches documents itself with waitForDocumentReady (switchDocuments:false keeps the current document and skips the other steps). verdict pass/incomplete/fail; outPath writes a Markdown report. | `outPath?: string, pcbDrc?: boolean, switchDocuments?: boolean` |
| `eda_design_intake` | Requirement intake for a new board: without answers it returns the questions in 6 sections; pass answers:{questionId:value} to record them. Persistence goes through modifyProjectDescription + read-back, falling back to a sidecar file (P12). Ask the user for critical parameters instead of guessing. | `answers?: object, reset?: boolean` |
| `eda_workflow_guide` | Return the working standard: official cli-for-ai workflow (CLI first, doc api live lookup, double ok check), grid-aligned manual layout, write barriers, batch sizes, and the PCB-order confirmation rule. Read it before laying out a sheet. | `` |
| `eda_capture` | Render the active document to PNG and write it to outPath (bridge-side fs write, bypassing the SYS_FileSystem whitelist) or return a data URL with inline:true. cleanup:true deletes every capture path this session wrote. | `outPath?: string, inline?: boolean, cleanup?: boolean` |


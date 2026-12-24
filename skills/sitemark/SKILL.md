---
name: sitemark
description: Operate SiteMark field-service Work Log jobs, entries, deterministic extraction, confirmation gating, Markdown exports (Obsidian/Notion), and Backup JSON sync via MCP, CLI, or the live browser bridge. Use when an AI agent needs to create/update maintenance jobs, log field notes, extract readings/parts/issues, resolve confirmation items, or export reports.
---

# SiteMark Agent Skill

Operate SiteMark using whichever interface is available in your runtime:

1. **MCP Server (preferred for Claude Desktop, Claude Code, Cursor, Antigravity)**:
   - Command: `node agent/mcp-server.js --data <path/to/sitemark-data.json>`
   - Tools: `get_overview`, `list_jobs`, `create_job`, `update_job`, `select_job`, `delete_job`, `list_entries`, `add_entry`, `update_entry`, `delete_entry`, `restore_entry`, `generate_work_log`, `resolve_confirmation`, `confirm_work_log`, `export_markdown`, `import_backup`, `export_backup`.
2. **CLI (preferred for Codex, AutoGPT, shell agents, scripts)**:
   - Run `node agent/cli.js --help` or `node agent/cli.js tools` to inspect JSON schemas.
   - Universal invocation: `node agent/cli.js call <tool_name> '<json_args>' --data <file.json>`.
3. **Live Browser Bridge (for Playwright / browser-controlling agents)**:
   - Inspect `window.SiteMarkAgent.tools` and call `await window.SiteMarkAgent.call(toolName, args)`.
   - Switch UI tabs with `window.SiteMarkAgent.navigate('jobs' | 'worklog' | 'export' | 'settings')`.

## Standard Operating Workflow

1. **Inspect state**: Call `get_overview` or `list_jobs` first to avoid creating duplicate jobs.
2. **Select or create job**: Call `create_job` or `select_job`.
3. **Record observations**: Call `add_entry` with raw technician text and optional tags (`维修前`, `维修后`, `故障`, `零件`, `读数`). Never overwrite raw technician text; if organizing prose, store it in `ai_refined_text` via `update_entry`.
4. **Extract structured log**: Call `generate_work_log` to extract readings, parts, open issues, follow-ups, safety items, and `needs_confirmation`.
5. **Resolve confirmations honestly**: Inspect `log.needs_confirmation`.
   - **NEVER fabricate missing units or quantities.**
   - Only use `action: "edit"` when the user/technician explicitly supplies the value.
   - Otherwise, ask the user or use `action: "confirm_unknown"` (acknowledging the value is unknown) or `action: "delete"` (if it is a false positive).
6. **Confirm & Export**: Once `needs_confirmation` is empty, call `confirm_work_log`, then `export_markdown` (`target: "obsidian"` or `"notion"`, `lang: "en"` or `"zh"`) or `export_backup`.

## Syncing with the Mobile PWA

The MCP server and CLI store state in the exact native `sitemark-backup.json` format.
- **PWA → Agent**: Export JSON in SiteMark **Settings → Backup & Restore**, then point `--data` to that file or run `import_backup`.
- **Agent → PWA**: Import the agent's JSON file back into SiteMark **Settings → Backup & Restore** using **Merge** (safe, skips duplicate IDs) or **Replace all**.

# Antigravity Lift Capabilities & Multi-Folder Fix Design

**Date:** 2026-12-06  
**Status:** Approved

## Scope (8 Items)

1. **CLI Project MCP Migration (`local-mcps/`)**: During `lift init` (CLI only, not Sidecar UI), scan legacy project MCP configs (`.mcp.json`, `.gemini/mcp_config.json`, `.agents/mcp_config.json`). When found, explain that Antigravity 2.0 requires project MCPs under `.agents/plugins/<plugin>/mcp_config.json`, ask for confirmation (`--yes` to skip prompt), and merge-move them into `.agents/plugins/local-mcps/mcp_config.json`.
2. **Hide `local-mcps` in Plugin Lists**: Filter `name === 'local-mcps'` from `/api/resources` `plugins`, sidebar `CapabilitySummary.pluginCount`, and CLI plugin listings, while continuing to scan `.agents/plugins/local-mcps/mcp_config.json` for project MCPs.
3. **Include VM Non-Builtin Skills (`~/.gemini/skills/`)**: Update `listSkills` in `src/core/skills.ts` to scan `~/.gemini/skills/` in addition to `~/.gemini/config/skills/`, deduplicating by name/path without double-counting.
4. **Plugin / MCP Associated Skills**: Scan skills bundled under active/connected Plugins and MCPs (including `/opt/antigravity/plugins/` when active/connected, e.g. `github`, `context7`), tag them with `associatedPlugin` / `associatedMcp`, count them in non-builtin Skills & Context Budget, and list them separately under their parent Plugin / MCP.
5. **Plugin Skill Manual Mode Switch with Warning**: Allow writable/user-owned Plugin Skills (non-`/opt/antigravity/`) to switch `auto` ↔ `manual` (`disable-model-invocation: true`), showing a confirmation warning that changing a plugin skill to manual may alter plugin behavior. (`/opt/antigravity/` remains read-only.)
6. **Commands Tab Drag-and-Drop Installer**: Add a drag-and-drop / file-picker zone in `web/src/components/CommandsTab.tsx` backed by `/api/commands/drop-install` to auto-detect and install Skills (`SKILL.md`), Plugins (`plugin.json`), or MCPs (`mcp_config.json` / `.mcp.json`), with a large-file warning (> 512 KB or > 5,000 tokens) requiring confirmation.
7. **`/lift` Full Standby Context Budget Overview**: Enrich `/api/resources` (`budget.summary` / `summaryBreakdown`) and `skills/lift/SKILL.md` (synced to `~/.gemini/skills/lift/SKILL.md`) so invoking `/lift` lists non-builtin Skills, Plugin / MCP + associated Skills, System Core Builtin Skills (`/opt/antigravity/builtin/skills/`), and Lazy/Active MCPs with a complete 20,000-token Context Budget overview table.
8. **Multi-Folder `projectInfo` Inheritance Fix**: Extract a shared multi-folder inspection helper from `src/core/projects.ts` and use it in `sidecars/panel/src/backend.ts` `/api/resources` so `projectInfo` inspects all existing `projectDirs` instead of only `projectDirs[0]`.

## Constraints & Docs Sync

- Update `AGENTS.md` Rules 4 & 6 (allow read-only accounting of `/opt/antigravity/` in Context Budget overview and scanning `~/.gemini/skills/`).
- Keep `sidecars/panel/main.mjs` `ROUTES` in 1:1 sync with `sidecars/panel/src/backend.ts`.
- Run `npm test` and `npm run build` after changes.

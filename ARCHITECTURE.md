# Architecture Overview

## Directory Structure

- `src/core/` — Pure domain logic (zero UI dependencies):
  - `budget.ts`: CJK-aware token estimation, **20,000-token** Context Budget cap, Skill standby/expanded & MCP index/spec breakdown (no double-counting for plugin-bundled items).
  - `skills.ts`: AGY2 Skill scanning (`~/.gemini/config/skills/`, VM `~/.gemini/skills/`, `<project>/.agents/skills/`, `skills.json` read-only entries, `listSystemBuiltinSkills` for read-only overview), frontmatter parsing, invocation mode toggling (`auto` / `manual` including user-owned plugin skills), stashing (`config/disabled-skills/`, `.agents/disabled-skills/`), and `moveSkill`.
  - `plugins.ts`: AGY2 Plugin scanning (`~/.gemini/config/plugins/`, `<project>/.agents/plugins/`), installation, stashing, and `movePlugin`.
  - `mcp.ts`: AGY2 MCP config reading/merging (`~/.gemini/config/mcp_config.json`, active plugin `mcp_config.json`s, `<project>/.agents/plugins/*/mcp_config.json`), legacy project MCP migration (`migrateLegacyProjectMcpsToLocalMcps`), upserting, stashing, and `moveMcpServer` (auto-creates/cleans up `local-mcps/`).
  - `projects.ts`: Antigravity project discovery from `~/.gemini/config/projects/*.json` (UUID `id` primary key, `name`, excluding `sidecar` and `outside-of-project`), `state.vscdb` / `storage.json` / `workspaceStorage`, multi-folder config inheritance detection (`mergeDetectedProjectDirs`), `renameAntigravityProjectJson`, `mountFolderToAntigravityProjectJson`, `unmountFolderFromAntigravityProjectJson`, `compareVersions`, and merged `recordedPaths` + IDE history folder listing.
  - `settings.ts`: Persistent user settings (`~/.lift/settings.json`), `recordedHistoryPaths` tracking (`recordHistoryFolders`), i18n locale preference (`auto` / `zh-TW` / `zh-CN` / `en`), plugin version reading, and GitHub self-update check/apply (manual + weekly auto-update).
  - `i18n.ts`: Shared locale detection and CLI/core localization helpers.
  - `bundle.ts` / `state.ts`: `.antigravity/bundle.json` export/sync (`vendoredRoot: .agents/skills`), Profiles (`~/.lift/profiles/`), project registry, and local secret storage (`~/.lift/secrets.local.json`).
- `src/cli/` — `lift` CLI and interactive TUI (`@clack/prompts`).
- `sidecars/panel/` — Antigravity Auxiliary Pane sidecar:
  - `main.mjs`: Sidecar entry & `ROUTES` manifest (kept in 1:1 sync with `backend.ts`).
  - `src/backend.ts`: HTTP/RPC API handler (`/api/init`, `/api/resources`, `/api/*/toggle`, `/api/*/move`, `/api/commands/drop-install`, `/api/history/*`, `/api/projects/*` including `mount`/`unmount`/`resolve-conflict`, `/api/bundle/*`, `/api/profiles/*`, `/api/settings/*`, `/api/update/*`) plus `CapabilitySummary` (`skillCount`/`pluginCount`/`mcpCount`/`windowPercent`, hiding `local-mcps`) and `budget.overview` enrichment.
  - `backend.mjs`: esbuild-bundled ESM output loaded by Antigravity.
  - `index.html`, `app.js`, `styles.css`: Vite-built React UI bundle.
- `web/` — React 19 + Vite frontend source for the sidecar panel (`Sidebar` with 3-color capability badges, expandable mounted folders, and gear settings, `ContextBudgetBar`, `SkillsTab`, `PluginsTab`, `McpServersTab`, `CommandsTab`, `SyncRemoteTab` with Profiles, `SettingsTab`), with full-page scroll and host theme / `12px`/`14px`/`16px` font-size sync.

## Key Design Invariants

1. **System-Layer Filtering**: `/opt/antigravity/` read-only Skills, Plugins, and plugin-bundled MCPs are excluded from `/api/resources` so users only manage capabilities they own.
2. **No Double-Counting in Context Budget**: `buildContextBudget` sums atomic active units (enabled `auto` Skills + enabled MCP servers) against a 20K cap. Plugin cards display the sum of their bundled items with an explicit note explaining they are not double-counted.
3. **Direct Scope Relocation**: `Move to Project` and `Move to Global` physically relocate files/entries between AGY2 Global (`~/.gemini/config/`) and Project (`<project>/.agents/`) directories rather than maintaining shadow blocklists.
4. **UUID-Keyed Antigravity Projects & Safe Rename**: Projects discovered from `~/.gemini/config/projects/*.json` use `id` (UUID) as primary key and `name` as display name, allowing multiple projects to share the same `folderUri`. Empty-resource projects are retained as `Inherits Global`. Renaming updates only existing `config/projects/*.json` entries (after warning confirmation) and rejects missing IDs without creating files; pathless projects remain read-only for capability writes.
5. **Capability-Focused Sidebar & Conflict-Safe Mounting**: Switching conversations does not auto-switch the selected project in the panel (no "Current Project" alignment); instead, Lift persistently records all used folders (`recordedHistoryPaths`) and displays Skill (green) / Plugin (blue) / MCP (purple) counts + Context Budget % on Global, Projects, Mounted Folders, and History Folders. Mounting a folder onto a project resolves Global conflicts in favor of Global (notifying the user and offering to promote newer folder versions to Global) and prompts the user to choose between versions on folder-to-folder conflicts.

## Build Pipeline

```bash
npm run build   # tsc -> vite build (web -> sidecars/panel) -> esbuild (backend.ts -> backend.mjs)
npm test        # vitest run
```

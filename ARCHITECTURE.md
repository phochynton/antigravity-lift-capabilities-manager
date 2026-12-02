# Architecture Overview

## Directory Structure

- `src/core/` — Pure domain logic (zero UI dependencies):
  - `budget.ts`: CJK-aware token estimation and Context Budget breakdown (no double-counting for plugin-bundled items).
  - `skills.ts`: Skill scanning, frontmatter parsing, invocation mode toggling (`auto` / `manual`), stashing, and `moveSkill`.
  - `plugins.ts`: Plugin scanning, installation, stashing, and `movePlugin`.
  - `mcp.ts`: MCP config reading/merging, upserting, stashing, and `moveMcpServer`.
  - `projects.ts`: Antigravity project discovery from `~/.gemini/config/projects/*.json` (UUID `id` primary key, `name`, excluding `sidecar` and `outside-of-project`), `state.vscdb` / `storage.json` / `workspaceStorage`, config inheritance detection, and `renameAntigravityProjectJson`.
  - `settings.ts`: Persistent user settings (`~/.lift/settings.json`), i18n locale preference (`auto` / `zh-TW` / `zh-CN` / `en`), plugin version reading, and GitHub self-update check/apply (manual + weekly auto-update).
  - `i18n.ts`: Shared locale detection and CLI/core localization helpers.
  - `bundle.ts` / `state.ts`: `.antigravity/bundle.json` export/sync, Profiles (`~/.lift/profiles/`), project registry, and local secret storage (`~/.lift/secrets.local.json`).
- `src/cli/` — `lift` CLI and interactive TUI (`@clack/prompts`).
- `sidecars/panel/` — Antigravity Auxiliary Pane sidecar:
  - `src/backend.ts`: HTTP/RPC API handler (`/api/init`, `/api/resources`, `/api/*/toggle`, `/api/*/move`, `/api/projects/*`, `/api/bundle/*`, `/api/profiles/*`, `/api/settings/*`, `/api/update/*`).
  - `backend.mjs`: esbuild-bundled ESM output loaded by Antigravity.
  - `index.html`, `app.js`, `styles.css`: Vite-built React UI bundle.
- `web/` — React 19 + Vite frontend source for the sidecar panel (`Sidebar`, `SkillsTab`, `PluginsTab`, `McpServersTab`, `CommandsTab`, `SyncRemoteTab` with Profiles, `SettingsTab`).

## Key Design Invariants

1. **System-Layer Filtering**: `/opt/antigravity/` read-only Skills, Plugins, and plugin-bundled MCPs are excluded from `/api/resources` so users only manage capabilities they own.
2. **No Double-Counting in Context Budget**: `buildContextBudget` sums atomic active units (enabled `auto` Skills + enabled MCP servers). Plugin cards display the sum of their bundled items with an explicit note explaining they are not double-counted.
3. **Direct Scope Relocation**: `Move to Project` and `Move to Global` physically relocate files/entries between Global and Project directories rather than maintaining shadow blocklists.
4. **UUID-Keyed Antigravity Projects & Safe Rename**: Projects discovered from `~/.gemini/config/projects/*.json` use `id` (UUID) as primary key and `name` as display name, allowing multiple projects to share the same `folderUri`. Empty-resource projects are retained as `Inherits Global`. Renaming updates only existing `config/projects/*.json` entries (after warning confirmation) and rejects missing IDs without creating files; pathless projects remain read-only for capability writes.
5. **Live Workspace Sync & Profiles in Sync**: The panel polls and subscribes to host `onWorkspaceChange` events to track the active conversation workspace. Profiles are managed in the Sync tab and saved directly under the selected project's sanitized name.

## Build Pipeline

```bash
npm run build   # tsc -> vite build (web -> sidecars/panel) -> esbuild (backend.ts -> backend.mjs)
npm test        # vitest run
```

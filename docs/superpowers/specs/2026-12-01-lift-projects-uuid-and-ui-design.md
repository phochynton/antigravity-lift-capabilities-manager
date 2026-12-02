# Design Spec: Project UUID Primary Key, Sidebar Cleanup, & Profiles in Sync

**Date:** 2026-12-01
**Status:** Pending Approval

## 1. Intent & Why

Antigravity stores each project as a separate JSON file under `~/.gemini/config/projects/<id>.json` (`C:\Users\<user>\.gemini\config\projects\<id>.json` on Windows), where multiple projects can share the same `folderUri` (e.g., `monthly-architecture-review` and `工項差異管理 CODING 工作台` both reference `WorkpackageReportingSystem`). Using folder path alone as the primary key collapses distinct projects and prevents renaming the actual Antigravity project JSON.

At the same time, the sidebar has accumulated redundant controls (manual add, delete, chat-load hint, profile drawer) that clutter the panel, and `ARCHITECTURE.md` / `GLOSSARY.md` need to be updated with the latest specs from the past 16 hours of commits (`a03a627`–`f1fff71`).

## 2. Goals & Non-Goals

### Goals
1. **Empty-resource projects included**: Any non-sidecar project that exists in `~/.gemini/config/projects/*.json` (or active workspace/recent entries) is included in the project list; if it has no local `.agents`/`.gemini`/`.antigravity`/`.mcp.json` (or no folder resources), it is marked `inheritsGlobal: true` (繼承全域).
2. **Version badge shape**: Change "目前版本:" badge in `SettingsTab` from pill/oval (`border-radius: 999px`) to a rounded rectangle (`border-radius: 6px`).
3. **Remove delete button**: Remove the `<Trash2 />` delete button from project list items in `Sidebar`.
4. **Collapsible project list (limit 4)**: Show at most 4 items (Global + first 3 projects) when collapsed; when total items > 4, show a downward `>>` expand button (`展開全部 >>`) below the list, and an upward `>>` collapse button (`收起 >>`) when expanded.
5. **Remove manual add project button**: Remove the `+` "手動加入專案" button and inline form from `Sidebar`.
6. **Rename updates Antigravity project JSON with warning**:
   - Rename UI label from "自訂專案名稱" to "更改專案名稱".
   - Show a confirmation warning before applying the rename.
   - Actually update the `name` field in the corresponding `~/.gemini/config/projects/<id>.json` file.
   - **Strict rule**: Only update an existing JSON file; if no matching JSON file exists for that project, return an error and do not create a new file.
7. **Remove chat-load hint**: Remove "讀取專案內對話以載入專案" from `Sidebar`.
8. **Move Profiles (設定檔) to Sync tab**:
   - Remove the Profiles drawer and toggle button from `Sidebar`.
   - Render Profiles management inside `SyncRemoteTab`.
   - Remove the custom profile name input; saving a profile automatically uses the currently selected project's `name`.
9. **Sync documentation**: Extract specs from the past 16 hours of commits (`a03a627`–`f1fff71`) into `ARCHITECTURE.md` and `GLOSSARY.md`.

### Non-Goals / Anti-Goals
- Do not manage or expose `sidecar` entries (e.g. `antigravity-lift/panel`, `usage-monitor/panel`) from `~/.gemini/config/projects/*.json` in the project list.
- Do not create new `~/.gemini/config/projects/<id>.json` files when renaming.
- Do not expose `/opt/antigravity/` system-layer resources.

## 3. Approaches Considered

- **Approach A (Folder path as primary key)**: Keep `path` as the sole key and try to disambiguate `~/.gemini/config/projects/*.json` by matching `path` + `name`. *Rejected* because multiple Antigravity projects can share one `folderUri` and need independent identities and `name` fields.
- **Approach B (Chosen — Project `id` UUID as primary key, `name` as display name)**:
  - `ProjectInfo` gains `id: string` (the UUID from `~/.gemini/config/projects/<id>.json`, or `path` fallback for workspace/recent-only entries without a config JSON) and `configJsonPath?: string`.
  - `Sidebar` and `App.tsx` track `selectedProjectKey` (`id` or `path`) alongside `selectedProjectPath` (resolved folder path for `/api/resources`, `/api/bundle/*`, `/api/profiles/*`), or pass `projectId` + `project` to APIs.
  - Renaming targets `id` (and `configJsonPath`) directly, updating `name` in `~/.gemini/config/projects/<id>.json`.

## 4. Architecture & Data Flow Details

1. **Project Discovery (`src/core/projects.ts`)**:
   - Add `getAntigravityProjectConfigDir(geminiHome)` -> `join(geminiHome, 'config', 'projects')`.
   - Scan `*.json` in that directory:
     - Skip any JSON with `sidecar?.sidecarId` (sidecar metadata, not a user project).
     - Extract `id` (from `parsed.id` or filename stem), `name` (from `parsed.name`), and `folderUri`s from `projectResources.resources[]` (`item.gitFolder?.folderUri ?? item.folderUri`).
     - Resolve the primary local `path` via `uriToLocalPath`. If `projectResources` is empty `{}` or has no valid local folder, `path` is `''` (or `null` on `ProjectInfo`), `hasProjectConfig: false`, `inheritsGlobal: true`.
     - If a folder exists, inspect `.agents`/`.gemini`/`.antigravity`/`.mcp.json` for `hasProjectConfig` & `detectedDirs`, but **always** use `parsed.name` as `name`.
     - Merge `workspaceFolders`, `antigravityStorageDirs`, and `registry.projects` without duplicating entries whose `path` is already represented by a matching `config/projects` entry (unless multiple UUIDs share a path — each UUID remains its own entry in the list).
2. **Renaming (`src/core/projects.ts` + `sidecars/panel/src/backend.ts`)**:
   - Add `renameAntigravityProjectJson(geminiHome, projectId, nextName)`:
     - Locate `<geminiHome>/config/projects/<projectId>.json` (or scan `*.json` for `parsed.id === projectId`).
     - If not found, throw a clear error (`Project config JSON not found for id: ...`).
     - Read, update `parsed.name = nextName`, and atomically write back.
   - `/api/projects/rename` accepts `{ id, path, name }` and calls `renameAntigravityProjectJson`.
3. **Frontend Selection & UI (`web/src/`)**:
   - `selectedProject` state tracks the selected `ProjectInfo` (or `null` for Global). API calls for resources/skills/mcps/plugins/bundle pass `project.path || null` (and `project.id` for `projectInfo` lookup / profile name).
   - `Sidebar`:
     - Collapsed shows `Global` + first 3 projects (4 rows total). Toggle button below shows `展開全部 >>` / `收起 >>` (localized in `zh-TW`, `zh-CN`, `en`).
     - Inline rename shows a warning message/confirmation before calling `onRenameProject`.
     - No `+` add button, no `Trash2` delete button, no `readChatProjectHint`, no Profiles drawer.
   - `SettingsTab`:
     - Version badge uses `.badge.badge-square` (`border-radius: 6px`).
   - `SyncRemoteTab`:
     - Includes the Profiles section (`設定檔`), with a single "Save Profile" action that uses `selectedProject.name` directly (no name input), plus the list of saved profiles with `Apply` buttons.

## 5. Verification Plan

- Unit tests in `tests/core/projects.test.ts` covering:
  - Scanning `~/.gemini/config/projects/*.json` (UUID primary key, `name`, excluding `sidecar`, including empty-resource projects as `inheritsGlobal: true`, multiple projects sharing one `folderUri`).
  - `renameAntigravityProjectJson` updating existing JSON `name` and throwing when JSON does not exist.
- Run `npm test` and `npm run build` after implementation to ensure `sidecars/panel/index.html` and `sidecars/panel/backend.mjs` are rebuilt cleanly.

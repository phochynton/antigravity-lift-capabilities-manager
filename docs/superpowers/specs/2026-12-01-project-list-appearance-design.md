# Design Spec: Project List Cleanup, Multi-Folder Workspace Mounting & Appearance Settings

**Date:** 2026-12-01  
**Branch:** `develop`  
**Status:** Draft (Pending Builder Check & User Approval)

---

## 1. Intent & Why

Users running Antigravity Lift on Windows and multi-root workspaces hit four pain points:
1. **Noisy Project List & `EPERM` Lock Conflicts**: `scanLocalProjects` scans IDE recent-folder history (`state.vscdb`, `storage.json`, `workspaceStorage`) into the main project list (`Antigravity 列表`) and auto-writes them to `~/.lift/registry.json` on every scan, causing `EPERM` rename errors on Windows when sidecar and CLI run concurrently.
2. **Missing Scheduled Task Projects**: `readAntigravityProjectConfigs` skips every project JSON with `sidecar.sidecarId`, hiding scheduled/automation projects (e.g., `weekly-ssot-spec-lib-refactoring`, `monthly-architecture-review`) alongside plugin panel virtual projects.
3. **Multi-Folder Workspace Blind Spot & Ambiguous Badges**: `extractPrimaryFolderPathFromConfig` only reads `projectResources.resources[0]`, missing Skills/Plugins/MCPs in additional workspace folders. Multiple projects pointing to the same or overlapping folders all show `目前對話`, without distinguishing the active project from identical, superset, or partial-overlap workspaces.
4. **Panel Customization**: Users need Appearance settings (follow Antigravity theme, or explicit Light / Dark theme with 3-step font size) and cleaner UI (no `>>` on expand/collapse, clock-folder icon for scheduled projects, and IDE folder history moved to Settings with delete support).

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Clean Sidebar Project List**: Display only Antigravity projects (`~/.gemini/config/projects/*.json`) and currently open workspace folders (`workspaceUris`). Remove IDE recent-folder history (`Antigravity 列表` / `已註冊`) from the sidebar.
- **Scheduled Task Projects**: Keep projects with `sidecar.sidecarId` when `projectResources.resources` is non-empty; hide plugin panel virtual projects (`sidecar.sidecarId` present AND `resources` empty). Render scheduled projects with a clock-folder icon (`FolderClock`) and a `排程` badge.
- **UI Polish**: Remove `>>` (`&gt;&gt;`) from the project list expand/collapse button.
- **Stop Auto-Writing `registry.json`**: `scanLocalProjects` must not call `upsertProjectRegistry`. Add `EPERM`/`EBUSY` retry logic to `atomicWriteJson` in `src/core/state.ts`. Retain `registry.json` read support only for backward compatibility / explicit CLI `--project` usage.
- **Multi-Folder Capability Mounting**: Extend `ProjectInfo` with `paths: string[]` (all valid folders in `projectResources.resources`). Update `/api/resources` and core scanners (`skills.ts`, `plugins.ts`, `mcp.ts`) to scan and merge capabilities across all folders of a project, deduplicating by resolved path and accurately computing Context Budget.
- **Workspace Relation Badges**: Relative to the active workspace / selected project, label projects as:
  - `目前專案` (active/selected project matching the current workspace)
  - `相同工作區` (exact same folder set)
  - `相同工作區+` (superset: contains all reference folders + extra folders)
  - `相同工作區-` (subset or partial overlap: shares ≥1 folder but not all)
- **Settings — Previously Used Project Folders**: Move IDE recent-folder history (`readAntigravityRecentProjectEntries`) to a dedicated section in `SettingsTab` titled **「各專案曾經使用過的資料夾」** (EN: *Previously Used Project Folders*), allowing users to inspect/open a folder in the panel or delete it from the list (persisted via `dismissedHistoryPaths` in `~/.lift/settings.json`).
- **Settings — Appearance**: Add **「外觀設定」** (Appearance) in `SettingsTab` with:
  - Theme: `auto` (Follow Antigravity / 跟隨 Antigravity 設定), `light` (淺色主題), `dark` (深色主題).
  - Font Size (shown & active when `theme !== 'auto'`): 3-step selector (`sm` / `md` / `lg`).

### Non-Goals
- Mutating Antigravity IDE's own `state.vscdb`, `storage.json`, or `workspaceStorage` when a user deletes an entry from the history list in Settings.
- Exposing `/opt/antigravity/` system-layer capabilities (must remain filtered out per `AGENTS.md`).

### Anti-Goals
- Double-counting Skills, MCPs, or Context Budget when multiple folders in a workspace resolve to the same physical file or symlink.
- Auto-writing `registry.json` during passive `/api/init` or `/api/projects/rescan` calls.

---

## 3. Constraints
- **Host API**: `window.sidecar` only provides `getWorkspaceUris()` and `onWorkspaceChange()`, not the active project's UUID. Therefore, when multiple projects share the exact same workspace folders, `目前專案` is assigned to the currently selected project (defaulting to the first exact workspace match on initial load), and the other exact matches show `相同工作區`.
- **Terminology & Build**: Follow `GLOSSARY.md` for all UI/CLI copy, update `tests/` for all `src/core/` changes, and run `npm run build` so `sidecars/panel/` stays in sync.

---

## 4. Approaches Considered

### Approach A (Selected): Full Multi-Folder Aggregation + `config/projects/*.json` Main List + `settings.json` Persistence
- `ProjectInfo` exposes `paths: string[]` (alongside `path: string` = `paths[0] ?? ''` for backward compatibility) and `isScheduled?: boolean`.
- `scanLocalProjects` reads `~/.gemini/config/projects/*.json` + `workspaceFolders` only, never calling `readAntigravityRecentProjectEntries` or `upsertProjectRegistry`.
- `/api/resources` accepts `projectPaths?: string[]` (falling back to `[project]` for single-folder callers), aggregates Skills/Plugins/MCPs across all folders, and deduplicates by resolved path.
- `LiftSettings` (`~/.lift/settings.json`) stores `theme`, `fontSize`, and `dismissedHistoryPaths`.
- **Trade-offs**: Touches core, backend, and frontend, but eliminates `EPERM` races, keeps the sidebar clean, and makes multi-folder Context Budget & capability management accurate.

### Approach B (Rejected): UI-Only Filtering + Single-Folder Scanning
- Keep `/api/resources` scanning only `resources[0]` and only use `resources` for badge comparison.
- **Why rejected**: Skills, Plugins, and MCPs in the 2nd+ workspace folder would remain invisible and uncounted in Context Budget.

---

## 5. Architecture & Detailed Design

### 5.1 Core: `src/core/projects.ts`
- **`ProjectInfo` additions**:
  - `paths: string[]` — all resolved folder paths from `projectResources.resources` (or `[resolvedPath]` for fallback workspace entries). `path` remains `paths[0] ?? ''`.
  - `isScheduled?: boolean` — `true` when `parsed.sidecar?.sidecarId` is a non-empty string AND `paths.length > 0`.
- **`readAntigravityProjectConfigs`**:
  - Extract all valid folder paths from `projectResources.resources` (`gitFolder.folderUri` or `folderUri`).
  - Skip entry ONLY if `sidecar.sidecarId` is non-empty **AND** `paths.length === 0` (plugin panel virtual projects).
  - Keep entry with `isScheduled: true` if `sidecar.sidecarId` is non-empty **AND** `paths.length > 0`.
- **`scanLocalProjects`**:
  - Remove calls to `readAntigravityRecentProjectEntries`, `registry.projects`, and `upsertProjectRegistry`.
  - Include projects from `readAntigravityProjectConfigs` plus any `workspaceFolders` not already covered by a config entry's `paths`.
  - Keep `source`: `'workspace'` if its `paths` match the active `workspaceFolders` (exact or overlapping), else `'antigravity'`.
- **Workspace Relation Helper (`computeWorkspaceRelation`)**:
  - Given reference folder set `W` (active host workspace folders, or selected project's `paths` when no host workspace is active) and project `P` with folder set `F(P)`:
    - If `P.id === activeProjectId`: `'current'` (`目前專案`)
    - Else if `W.size > 0 && F(P).size > 0`:
      - Exact same set (`F(P).size === W.size` and every folder in `W` is in `F(P)`): `'same'` (`相同工作區`)
      - Superset (`F(P).size > W.size` and every folder in `W` is in `F(P)`): `'superset'` (`相同工作區+`)
      - Overlap/Subset (`F(P)` shares ≥1 folder with `W`, but does not contain all of `W`): `'subset'` (`相同工作區-`)
      - Disjoint: `'none'` (no workspace-relation badge)
- **History Helper (`listAntigravityHistoryFolders`)**:
  - Reads `readAntigravityRecentProjectEntries()`, filters out `dismissedHistoryPaths` from `LiftSettings`, and returns entries `{ path, name, exists }` for the Settings tab.

### 5.2 Core: `src/core/state.ts` & `src/core/settings.ts`
- **`state.ts`**:
  - Add retry helper in `atomicWriteJson` for `EPERM` / `EBUSY` (up to 3 retries with 50ms backoff) so Windows file locks don't fail writes.
- **`settings.ts`**:
  - Extend `LiftSettings`:
    ```ts
    export type ThemePreference = 'auto' | 'light' | 'dark';
    export type FontSizePreference = 'sm' | 'md' | 'lg';
    // Added to LiftSettings:
    theme: ThemePreference;         // default 'auto'
    fontSize: FontSizePreference;   // default 'md'
    dismissedHistoryPaths?: string[];
    ```
  - Validate `theme`, `fontSize`, and `dismissedHistoryPaths` in `readLiftSettings` / `writeLiftSettings`.

### 5.3 Core & Backend: Multi-Folder Capability Mounting (`sidecars/panel/src/backend.ts` & `src/core/*`)
- **`/api/resources`**:
  - Accept `projectPaths?: string[]` (or resolve `paths` from `projectId` in `readAntigravityProjectConfigs`, falling back to `[project]` if single path).
  - For **Skills** (`listAllCallableSkills` / `listDisabledSkills`): scan each `dir` in `projectDirs`, merge with global skills, and deduplicate by resolved `skillMdPath` (or `${scope}:${name}:${resolvedPath}`).
  - For **Plugins** (`resolvePluginRoots` + `scanPluginsFromRoots`): include `.agents/plugins` / `.gemini/plugins` from every `dir` in `projectDirs`, deduplicating by resolved plugin path.
  - For **MCP Servers** (`resolveMcpConfigPaths`): include `<dir>/.agents/mcp_config.json`, `<dir>/.gemini/mcp_config.json`, `<dir>/.mcp.json` for every `dir` in `projectDirs`, deduplicating config paths.
  - For mutations (`Move to Project`, `Install`, `Toggle`): when `projectDirs.length > 0`, default target project directory to `projectDir ?? projectDirs[0]`.
- **New/Updated Backend Endpoints**:
  - `/api/history/list`: returns `listAntigravityHistoryFolders` filtered by `settings.dismissedHistoryPaths`.
  - `/api/history/remove`: adds resolved `path` to `settings.dismissedHistoryPaths` and returns updated history list.
  - `/api/settings/update`: persists `locale`, `autoUpdateWeekly`, `theme`, `fontSize`.

### 5.4 Frontend (`web/src/`)
- **`Sidebar.tsx`**:
  - Remove `&gt;&gt;` from expand/collapse button; use clean `ChevronDown` / `ChevronUp` icons.
  - For `proj.isScheduled`, render `<FolderClock size={14} />` instead of `<FolderGit2 size={14} />` and show a `排程` badge.
  - Replace `sourceAntigravity` / `sourceRegistered` / `sourceWorkspace` badges with workspace-relation badges (`目前專案`, `相同工作區`, `相同工作區+`, `相同工作區-`) when applicable (plus tooltip showing extra/missing folders for `+` / `-`).
- **`SettingsTab.tsx`**:
  - **外觀設定 (Appearance)**:
    - Theme selector: `auto` (跟隨 Antigravity 設定), `light` (淺色主題), `dark` (深色主題).
    - When `theme !== 'auto'`, show 3-step Font Size selector: `sm` (小), `md` (標準), `lg` (大).
  - **各專案曾經使用過的資料夾 (Previously Used Project Folders)**:
    - Displays IDE recent folder history (name + path), with a button to inspect/manage in panel (temporarily select) and a delete button (`Trash2` / `X`) to remove it from the list.
- **`App.tsx` & `index.css`**:
  - Apply `data-theme="light" | "dark"` (when `theme !== 'auto'`) and `data-font-size="sm" | "md" | "lg"` (when `theme !== 'auto'`) on `document.documentElement`.
  - Define light/dark CSS variable overrides and 3-step font-size rules in `web/src/index.css`.

---

## 6. Left to the Builder
- Exact CSS palette values for `[data-theme="light"]` and `[data-theme="dark"]` in `web/src/index.css` (ensuring WCAG AA contrast).
- Exact root font-size values for `sm` / `md` / `lg` (e.g., `13px` / `14.5px` / `16px`).
- Exact Vitest unit test cases in `tests/core/projects.test.ts`, `tests/core/settings.test.ts`, `tests/core/state.test.ts`, and `tests/core/panel-backend.test.ts`.

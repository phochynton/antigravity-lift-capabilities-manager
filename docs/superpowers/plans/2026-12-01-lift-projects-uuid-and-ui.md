# Project UUID Primary Key, Sidebar Cleanup, & Profiles in Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Use Antigravity project JSON `id` (UUID) as the primary key and `name` as the display name, simplify the sidebar (4-item collapse/expand without scrollbar, no add/delete/chat-hint/profiles), update `~/.gemini/config/projects/<id>.json` on rename with warning, make version badge rounded-rectangle, move Profiles to Sync (auto-using project name), and update `ARCHITECTURE.md` & `GLOSSARY.md` from the past 24h commits.

**Architecture:** `src/core/projects.ts` scans `~/.gemini/config/projects/*.json` (excluding `sidecar` entries and `id === "outside-of-project"`) and merges with workspace/recent entries, giving each project a stable `id` (UUID or path fallback) and optional `configJsonPath`. `renameAntigravityProjectJson` updates only existing JSON files in `~/.gemini/config/projects/`. The React UI tracks selection by project `id` while passing `project.path || null` to capability/bundle APIs, and `SyncRemoteTab` hosts Profiles saving directly under the selected project's `name`.

**Tech Stack:** TypeScript, Node.js (`node:fs/promises`, `node:path`), React 19, Vite, Vitest, esbuild.

**Spec:** [2026-12-01-lift-projects-uuid-and-ui-design.md](file:///home/antigravity/phochynton/antigravity-lift-capabilities-manager/docs/superpowers/specs/2026-12-01-lift-projects-uuid-and-ui-design.md)

## Global Constraints

- Exclude `sidecar` entries (`parsed.sidecar?.sidecarId`) and `"id": "outside-of-project"` when scanning `~/.gemini/config/projects/*.json`.
- Empty-resource projects (no `.agents`/`.gemini`/`.antigravity`/`.mcp.json` or empty `projectResources`) must still be included in the project list with `inheritsGlobal: true`.
- Renaming must only update an existing `~/.gemini/config/projects/<id>.json` (`name` field); if not found, return an error and never create a new JSON file.
- Expanded project list must show all items without a scrollbar (`max-height: none; overflow-y: visible`).
- Always run `npm run build` after modifying `src/core/`, `sidecars/panel/src/`, or `web/src/` so `sidecars/panel/index.html` and `sidecars/panel/backend.mjs` stay in sync.
- Never expose `/opt/antigravity/` read-only system resources.

## Review Focus

1. **Multiple project JSONs sharing one `folderUri`**: Two `~/.gemini/config/projects/*.json` files pointing to the same `folderUri` must both appear in the project list with distinct `id`s and their own `name`s, and renaming one must not mutate the other.
2. **Project JSON with `projectResources: {}` (no `folderUri`, no `sidecar`, `id !== "outside-of-project"`)**: Must appear in the list with `path: ""`, `inheritsGlobal: true`, and selecting it must still load Global capabilities cleanly without crashing `/api/resources`.
3. **Rename target missing from `~/.gemini/config/projects/`**: Calling `renameAntigravityProjectJson` for a non-existent `id` (or workspace-only project without a JSON file) must throw an error and not create any file.
4. **Excluding `sidecar` and `outside-of-project`**: JSON files with `sidecar.sidecarId` or `id === "outside-of-project"` must never appear in `scanLocalProjects` output.
5. **Saving Profile in Sync tab with no custom name**: When `selectedProject` is active, saving a profile must use `selectedProject.name` directly and succeed even if the project has no `.antigravity/bundle.json` yet.

---

### Task 1: Core Project Discovery & JSON Rename (`src/core/projects.ts`)

**Files:**
- Modify: `src/core/projects.ts`
- Test: `tests/core/projects.test.ts`

**Interfaces:**
- Produces:
  - `ProjectInfo` (with `id: string`, `path: string`, `configJsonPath?: string`)
  - `AntigravityConfigProjectEntry` (`id`, `name`, `path`, `configJsonPath`)
  - `getAntigravityProjectConfigDir(geminiHome?: string): string`
  - `readAntigravityProjectConfigs(configDir?: string): Promise<AntigravityConfigProjectEntry[]>`
  - `renameAntigravityProjectJson(geminiHome: string, projectId: string, nextName: string): Promise<{ id: string; name: string; configJsonPath: string }>`
  - Updated `scanLocalProjects(opts: { workspaceFolders?: string[]; antigravityStorageDirs?: string[]; antigravityProjectConfigDir?: string; liftHome: string; }): Promise<ProjectInfo[]>`

- [ ] **Step 1: Write failing tests in `tests/core/projects.test.ts`**

Add tests covering:
1. `scans ~/.gemini/config/projects/*.json using id (UUID) as primary key, excludes sidecar and outside-of-project, preserves multiple projects sharing one folderUri, and includes empty-resource projects as inheritsGlobal`
2. `renameAntigravityProjectJson updates name in existing JSON and throws when JSON is missing without creating a file`

- [ ] **Step 2: Run Vitest to verify tests fail**

Run: `npx vitest run tests/core/projects.test.ts`
Expected: FAIL (missing `readAntigravityProjectConfigs`, `renameAntigravityProjectJson`, `id` field).

- [ ] **Step 3: Implement UUID-based project config scanning & rename in `src/core/projects.ts`**

- Add `id: string` and `configJsonPath?: string` to `ProjectInfo` (defaulting `id: resolved` in `inspectProjectConfig` when not provided).
- Implement `getAntigravityProjectConfigDir(geminiHome = process.env.GEMINI_HOME?.trim() || join(homedir(), '.gemini'))` returning `join(geminiHome, 'config', 'projects')`.
- Implement `readAntigravityProjectConfigs(configDir)`:
  - Read `*.json` files in `configDir`.
  - Skip if `parsed.sidecar?.sidecarId` is truthy or `id === 'outside-of-project'`.
  - Extract `id` (`parsed.id?.trim() || filenameStem`), `name` (`parsed.name?.trim() || id`), and first local path from `projectResources.resources[]` (`item.gitFolder?.folderUri ?? item.folderUri` via `uriToLocalPath`).
- Implement `renameAntigravityProjectJson(geminiHome, projectId, nextName)`:
  - Validate `nextName.trim()` is non-empty.
  - Scan `getAntigravityProjectConfigDir(geminiHome)` for `<projectId>.json` or a `.json` file whose `parsed.id === projectId`.
  - If not found, throw `new Error(\`Project config JSON not found for id: \${projectId}\`)`.
  - Update `parsed.name = nextName.trim()` and write back atomically (temp file + rename).
- Update `scanLocalProjects`:
  - Accept optional `antigravityProjectConfigDir`.
  - First load `readAntigravityProjectConfigs(...)`; each entry becomes a `ProjectInfo` keyed by `entry.id` with `name: entry.name`, `source: 'antigravity'`, `configJsonPath: entry.configJsonPath`. If `entry.path` exists on disk, inspect it with `inspectProjectConfig`; if `entry.path` is empty or missing on disk, set `hasProjectConfig: false, inheritsGlobal: true, detectedDirs: []`.
  - Merge `workspaceFolders`, `antigravityStorageDirs`, and `registry.projects`: if an entry's `path` matches one or more config-JSON entries, keep those config-JSON entries (and promote matching `source` to `'workspace'` if in `workspaceFolders`) instead of duplicating by path; otherwise add with `id: resolvedPath`.
  - Sort `workspace` first, then `antigravity`, then `registered`.

- [ ] **Step 4: Run Vitest to verify tests pass**

Run: `npx vitest run tests/core/projects.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/core/projects.ts tests/core/projects.test.ts
git commit -m "feat(core): use Antigravity project JSON id as primary key and support JSON rename"
```

---

### Task 2: Backend API Updates (`sidecars/panel/src/backend.ts`)

**Files:**
- Modify: `sidecars/panel/src/backend.ts`
- Test: `tests/core/projects.test.ts` (or backend dispatch test)

**Interfaces:**
- Consumes: `renameAntigravityProjectJson`, `scanLocalProjects` from `src/core/projects.ts`
- Produces:
  - `/api/projects/rename` accepting `{ id?: string; path?: string; name: string }` -> calls `renameAntigravityProjectJson(paths.geminiHome, projectId, nextName)` and returns `{ projects, renamedId: projectId, renamedPath }`.
  - `/api/resources` accepting `{ project?: string | null; projectId?: string | null }` -> resolves `projectInfo` by `projectId` (from `scanLocalProjects` or `readAntigravityProjectConfigs`) when `projectId` is provided, and uses `projectDir` (or `null` for Global) for capabilities.
  - `/api/profiles/save` accepting `{ name?: string; project?: string | null; projectName?: string | null }` -> if `name` is omitted, uses `projectName` (or resolved project `name`).

- [ ] **Step 1: Update `/api/projects/rename`, `/api/resources`, and `/api/profiles/save` in `sidecars/panel/src/backend.ts`**

- In `/api/projects/rename`: require `id` (fallback to `path` only if `id` missing, but `renameAntigravityProjectJson` requires existing JSON for that `id` and returns 400/404 if not found).
- In `/api/resources`: treat `project === 'global' || !project` as `projectDir = null` (Global scope), while still returning `projectInfo` if `projectId` is passed (for empty-resource / pathless projects).
- In `/api/profiles/save`: allow `name` to default to `payload.projectName` when saving from Sync tab.

- [ ] **Step 2: Run TypeScript typecheck**

Run: `npx tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
git add sidecars/panel/src/backend.ts
git commit -m "feat(backend): support project id in rename, resources, and profile save"
```

---

### Task 3: Frontend Types, API Client, & i18n (`web/src/types.ts`, `web/src/api.ts`, `web/src/i18n.ts`)

**Files:**
- Modify: `web/src/types.ts`
- Modify: `web/src/api.ts`
- Modify: `web/src/i18n.ts`

**Interfaces:**
- Produces:
  - `ProjectInfo.id: string`, `ProjectInfo.configJsonPath?: string`
  - `renameProject(id: string, name: string, path?: string)`
  - `fetchResources(project: string | null, projectId?: string | null)`
  - Updated i18n keys in `zh-TW`, `zh-CN`, `en`:
    - `renameProjectTitle`: `'更改專案名稱'` / `'更改项目名称'` / `'Change project name'`
    - `renameProjectWarning`: `'警告：這將會直接修改 Antigravity 專案設定檔中的 name 欄位。確定要更改嗎？'` (and `zh-CN` / `en`)
    - `expandProjects`: `'展開全部 >>'` / `'展开全部 >>'` / `'Show all >>'`
    - `collapseProjects`: `'收起 >>'` / `'收起 >>'` / `'Collapse >>'`
    - `saveCurrentProjectProfile`: `'儲存目前專案為設定檔'` / `'保存当前项目为配置文件'` / `'Save current project as profile'`
    - `profileSavedAs`: `'已儲存設定檔'` / `'已保存配置文件'` / `'Saved profile'`

- [ ] **Step 1: Update `web/src/types.ts` and `web/src/api.ts`**
- [ ] **Step 2: Update `web/src/i18n.ts` for `zh-TW`, `zh-CN`, and `en`**
- [ ] **Step 3: Commit**

```bash
git add web/src/types.ts web/src/api.ts web/src/i18n.ts
git commit -m "feat(web): update ProjectInfo types, API signatures, and i18n copy"
```

---

### Task 4: Sidebar, SettingsTab, SyncRemoteTab, App.tsx, & CSS (`web/src/`)

**Files:**
- Modify: `web/src/components/Sidebar.tsx`
- Modify: `web/src/components/SettingsTab.tsx`
- Modify: `web/src/components/SyncRemoteTab.tsx`
- Modify: `web/src/App.tsx`
- Modify: `web/src/index.css`

**Interfaces:**
- Consumes: `ProjectInfo` (with `id`), `renameProject`, `fetchResources`, `saveProfile`, `applyProfile`, i18n keys from Task 3.

- [ ] **Step 1: Update `web/src/components/Sidebar.tsx`**
  - Remove `readChatProjectHint` block, `+` `addProject` button & form, `Trash2` delete button, and `showProfiles` / `profiles-drawer`.
  - Track `expanded` state (default `false`): when collapsed, show `Global` + first 3 projects (`projects.slice(0, 3)`); when `projects.length > 3`, render toggle button below `.project-list` showing `t.expandProjects` (`>>` down) or `t.collapseProjects` (`>>` up).
  - Select and highlight projects by `proj.id` (`selectedProjectId === proj.id`).
  - Inline rename (`t.renameProjectTitle`): show warning text (`t.renameProjectWarning`) with confirm/cancel before calling `onRenameProject(proj.id, renameValue, proj.path)`.

- [ ] **Step 2: Update `web/src/index.css`**
  - `.project-list`: remove `max-height: 165px; overflow-y: auto;` (or add `.project-list.expanded { max-height: none; overflow-y: visible; }` and default no scrollbar when expanded). Actually, removing `max-height` and `overflow-y` altogether ensures expanded list never has a scrollbar, and collapsed list only renders 4 items!
  - Add `.badge.badge-square { border-radius: 6px; }` for the version badge.

- [ ] **Step 3: Update `web/src/components/SettingsTab.tsx`**
  - Change `<span className="badge">` on `{t.currentVersion}: v{version}` to `<span className="badge badge-square">`.

- [ ] **Step 4: Update `web/src/components/SyncRemoteTab.tsx`**
  - Add Profiles (`設定檔`) card above or below Bundle actions:
    - Save button directly saves using `selectedProjectName` (no name input field!).
    - Lists saved `profiles` with `Apply` button (`onApplyProfile(profile.name)`).

- [ ] **Step 5: Update `web/src/App.tsx`**
  - Track `selectedProjectId: string | null` (where `null` = Global, otherwise `proj.id`), derive `selectedProjectObj = projects.find(p => p.id === selectedProjectId) ?? null` and `selectedProjectPath = selectedProjectObj?.path || null`.
  - Pass `selectedProjectObj?.name` to `SyncRemoteTab` and `handleSaveProfile`.
  - Update `handleSelectProject`, `handleRenameProject`, `syncActiveConversationProject` to match by `id` (and on `workspaceChange`, match active workspace path to the first project with that path if `selectedProjectObj?.path !== nextActive`).

- [ ] **Step 6: Run `npm test` and `npm run build`**

Run: `npm test && npm run build`
Expected: All Vitest tests pass, `tsc` + `vite build` + `esbuild` succeed, `sidecars/panel/index.html` and `sidecars/panel/backend.mjs` updated.

- [ ] **Step 7: Commit**

```bash
git add web/src/ sidecars/panel/index.html sidecars/panel/app.js sidecars/panel/styles.css sidecars/panel/backend.mjs
git commit -m "feat(ui): streamline sidebar, UUID project selection, square version badge, and profiles in Sync"
```

---

### Task 5: Update `ARCHITECTURE.md` and `GLOSSARY.md` from Past 24h Commits

**Files:**
- Modify: `ARCHITECTURE.md`
- Modify: `GLOSSARY.md`

- [ ] **Step 1: Review 24h commits (`a03a627`–`f1fff71` + new changes)**
  - Extract specs added in the past 24h:
    - Adaptive segmented tabs & collapsible cards, `zh-TW` / `zh-CN` / `en` i18n (`settings.ts`, `i18n.ts`).
    - Settings tab (`SettingsTab.tsx`): language selector (`auto`/`zh-TW`/`zh-CN`/`en`), weekly/manual GitHub self-update (`checkForUpdates`/`applyUpdate`), version display.
    - Antigravity project discovery (`projects.ts`): reading `~/.gemini/config/projects/*.json` (UUID primary key, `name`, excluding `sidecar` & `outside-of-project`) + `state.vscdb` / `storage.json` / `workspaceStorage`, live workspace mount/unmount sync, and `renameAntigravityProjectJson`.
    - Profiles integrated into `SyncRemoteTab`.
- [ ] **Step 2: Update `ARCHITECTURE.md` and `GLOSSARY.md`**
- [ ] **Step 3: Commit**

```bash
git add ARCHITECTURE.md GLOSSARY.md
git commit -m "docs: sync ARCHITECTURE.md and GLOSSARY.md with latest 24h specs"
```

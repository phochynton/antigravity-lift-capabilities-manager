# Project List Cleanup, Multi-Folder Mounting & Appearance Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clean up the sidebar project list (`config/projects/*.json` + active workspaces only, scheduled task `FolderClock` icon, no `>>`), stop auto-writing `registry.json`, support multi-folder capability mounting & workspace-relation badges (`目前專案` / `相同工作區` / `相同工作區+` / `相同工作區-`), move IDE folder history to Settings (deletable), and add Appearance settings (`auto` / `light` / `dark` + 3-step font size).

**Architecture:** Core domain logic in `src/core/` (`projects.ts`, `settings.ts`, `state.ts`) owns multi-folder project discovery, workspace-relation calculation, history filtering, and Windows-safe JSON writes. `sidecars/panel/src/backend.ts` aggregates Skills/Plugins/MCPs across all mounted folders of a project without double-counting, and `web/src/` renders the updated `Sidebar`, `SettingsTab`, and theme/font-size CSS variables.

**Tech Stack:** TypeScript, Node.js 22 (`node:sqlite`, `node:fs/promises`), React 19, Vite, esbuild, Lucide Icons, Vitest.

**Spec:** [2026-12-01-project-list-appearance-design.md](../specs/2026-12-01-project-list-appearance-design.md)

## Global Constraints

- Follow `GLOSSARY.md` canonical English & Traditional Chinese (Taiwan) terms.
- Never expose or mutate `/opt/antigravity/` read-only system resources.
- Never double-count plugin-bundled or multi-folder duplicated Skills/MCPs in Context Budget.
- Never mutate Antigravity's native `state.vscdb`, `storage.json`, or `workspaceStorage` when deleting history entries.
- Always run `npm test` and `npm run build` so `sidecars/panel/index.html` and `sidecars/panel/backend.mjs` stay in sync.

## Review Focus

- **Multi-folder deduplication**: When two folders in the same project point to the same physical Skill/Plugin/MCP file (or symlink), deduplicate by resolved path so Context Budget never double-counts.
- **Empty/missing paths in `projectResources.resources`**: Pathless projects (`paths: []`) must remain selectable as `Inherits Global` without crashing `computeWorkspaceRelation` or `/api/resources`.
- **Windows `EPERM` / `EBUSY` on `atomicWriteJson`**: Transient lock errors during `rename()` must retry (up to 3 times, 50ms backoff) and still clean up the `.tmp-*` file on permanent failure.
- **Theme + Font Size switching**: When `theme === 'auto'`, `data-theme` and `data-font-size` attributes are omitted so `--vscode-*` variables control styling; when `theme` is `'light'` or `'dark'`, both `data-theme` and `data-font-size` apply immediately.
- **Scheduled project vs. plugin panel**: A project with `sidecar.sidecarId` and empty `resources` is hidden; a project with `sidecar.sidecarId` and non-empty `resources` is shown with `isScheduled: true` and `FolderClock` icon (no extra `排程` badge).

---

### Task 1: Windows-Safe `atomicWriteJson` Retry & `LiftSettings` Schema

**Files:**
- Modify: `src/core/state.ts:49-71`
- Modify: `src/core/settings.ts:10-93`
- Test: `tests/core/state.test.ts`
- Test: `tests/core/settings.test.ts`

**Interfaces:**
- Produces:
  - `ThemePreference = 'auto' | 'light' | 'dark'` in `src/core/settings.ts`
  - `FontSizePreference = 'sm' | 'md' | 'lg'` in `src/core/settings.ts`
  - `LiftSettings` with `theme: ThemePreference`, `fontSize: FontSizePreference`, `dismissedHistoryPaths?: string[]`

- [ ] **Step 1: Write failing tests for `LiftSettings` (`theme`, `fontSize`, `dismissedHistoryPaths`) in `tests/core/settings.test.ts`**

Add a test `it('persists theme, fontSize, and dismissedHistoryPaths with defaults and validation', ...)` verifying defaults (`theme: 'auto'`, `fontSize: 'md'`, `dismissedHistoryPaths: undefined`), updating to `theme: 'light'`, `fontSize: 'lg'`, `dismissedHistoryPaths: ['/tmp/a']`, and ignoring invalid values on reload.

- [ ] **Step 2: Run `npm test -- tests/core/settings.test.ts` to verify it fails**

Run: `npm test -- tests/core/settings.test.ts`
Expected: FAIL because `theme` / `fontSize` / `dismissedHistoryPaths` are not yet on `LiftSettings`.

- [ ] **Step 3: Implement `atomicWriteJson` retry in `src/core/state.ts` and `LiftSettings` extensions in `src/core/settings.ts`**

In `src/core/state.ts`, retry `rename(tmpPath, filePath)` up to 3 times with 50ms delay when `err.code` is `'EPERM'` or `'EBUSY'`.
In `src/core/settings.ts`, add `ThemePreference`, `FontSizePreference`, and `dismissedHistoryPaths?: string[]` to `LiftSettings`, defaulting to `theme: 'auto'` and `fontSize: 'md'`, and validating in `readLiftSettings` / `writeLiftSettings`.

- [ ] **Step 4: Run `npm test -- tests/core/settings.test.ts tests/core/state.test.ts` to verify pass**

Run: `npm test -- tests/core/settings.test.ts tests/core/state.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/core/state.ts src/core/settings.ts tests/core/settings.test.ts tests/core/state.test.ts
git commit -m "feat(core): add Windows rename retry and appearance/history fields in LiftSettings"
```

---

### Task 2: Multi-Folder `ProjectInfo`, Scheduled Task Filtering, `scanLocalProjects` Cleanup & `computeWorkspaceRelation`

**Files:**
- Modify: `src/core/projects.ts`
- Test: `tests/core/projects.test.ts`

**Interfaces:**
- Produces:
  - `ProjectInfo` with `paths: string[]` and `isScheduled?: boolean`
  - `WorkspaceRelation = 'current' | 'same' | 'superset' | 'subset' | 'none'`
  - `computeWorkspaceRelation(projectPaths: string[], referencePaths: string[], isCurrent: boolean): { relation: WorkspaceRelation; extraPaths: string[]; missingPaths: string[] }`
  - `listAntigravityHistoryFolders(opts?: { storageDirs?: string[]; dismissedPaths?: string[] }): Promise<Array<{ path: string; name: string; exists: boolean }>>`

- [ ] **Step 1: Write failing tests in `tests/core/projects.test.ts`**

Add tests for:
1. `readAntigravityProjectConfigs` extracts all folders into `paths`, hides `sidecar` with empty `resources`, keeps `sidecar` with non-empty `resources` (`isScheduled: true`).
2. `scanLocalProjects` does NOT include IDE recent folders (`state.vscdb` / `storage.json` / `workspaceStorage`) and does NOT create/write `registry.json`.
3. `computeWorkspaceRelation` returns `'current'`, `'same'`, `'superset'` (with `extraPaths`), `'subset'` (with `missingPaths`), and `'none'` (including pathless `[]`).
4. `listAntigravityHistoryFolders` returns recent IDE folders minus `dismissedPaths`.

- [ ] **Step 2: Run `npm test -- tests/core/projects.test.ts` to verify failure**

Run: `npm test -- tests/core/projects.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement changes in `src/core/projects.ts`**

- Update `extractFolderPathsFromConfig` to return all resolved local paths from `projectResources.resources`.
- Update `readAntigravityProjectConfigs` to skip only when `sidecar.sidecarId` is non-empty AND `paths.length === 0`, and set `isScheduled: true` when `sidecar.sidecarId` is non-empty AND `paths.length > 0`.
- Update `scanLocalProjects` to read only `readAntigravityProjectConfigs` + `workspaceFolders` (no `readAntigravityRecentProjectEntries`, no `registry.projects`, no `upsertProjectRegistry`), marking `source: 'workspace'` when any of a project's `paths` overlaps `workspaceSet`.
- Implement `computeWorkspaceRelation` and `listAntigravityHistoryFolders`.

- [ ] **Step 4: Run `npm test -- tests/core/projects.test.ts` to verify pass**

Run: `npm test -- tests/core/projects.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/core/projects.ts tests/core/projects.test.ts
git commit -m "feat(projects): support multi-folder projects, scheduled tasks, and remove registry auto-write"
```

---

### Task 3: Multi-Folder Capability Mounting in `backend.ts` & History/Settings Endpoints

**Files:**
- Modify: `sidecars/panel/src/backend.ts`
- Test: `tests/core/backend.test.ts`

**Interfaces:**
- Consumes: `ProjectInfo.paths`, `listAntigravityHistoryFolders`, `readLiftSettings`, `writeLiftSettings`
- Produces:
  - `/api/resources` accepting `projectPaths?: string[]` (or resolving `paths` via `projectId` from `readAntigravityProjectConfigs`)
  - `/api/history/list` -> `{ folders: Array<{ path: string; name: string; exists: boolean }> }`
  - `/api/history/remove` -> `{ folders: Array<{ path: string; name: string; exists: boolean }> }`
  - `/api/settings/update` accepting `theme`, `fontSize`, `locale`, `autoUpdateWeekly`

- [ ] **Step 1: Write failing tests in `tests/core/backend.test.ts`**

Add tests for:
1. `/api/resources` with multi-folder `projectPaths: [dirA, dirB]` merges Skills, Plugins, and MCPs from both folders, deduplicates identical paths, and excludes `/opt/antigravity/`.
2. `/api/history/list` and `/api/history/remove` filter out dismissed paths and persist them to `settings.json` without touching `state.vscdb`/`storage.json`.
3. `/api/settings/update` persists `theme` and `fontSize`.

- [ ] **Step 2: Run `npm test -- tests/core/backend.test.ts` to verify failure**

Run: `npm test -- tests/core/backend.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement multi-folder aggregation and new endpoints in `sidecars/panel/src/backend.ts`**

- In `/api/resources`, resolve `projectDirs: string[]` from `payload.projectPaths`, or `matchedCfg.paths`, or `[projectDir]`. Scan Skills (`listAllCallableSkills` + `listDisabledSkills`), Plugins (`resolvePluginRoots` + `scanPluginsFromRoots`), and MCPs (`resolveMcpConfigPaths`) across all `projectDirs`, deduplicating by resolved path.
- Add `/api/history/list`, `/api/history/remove`, and update `/api/settings/update` to accept `theme` and `fontSize`.

- [ ] **Step 4: Run `npm test -- tests/core/backend.test.ts` to verify pass**

Run: `npm test -- tests/core/backend.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add sidecars/panel/src/backend.ts tests/core/backend.test.ts
git commit -m "feat(backend): aggregate multi-folder capabilities and add history/appearance endpoints"
```

---

### Task 4: Frontend Types, API Client, i18n & Theme/Font-Size CSS

**Files:**
- Modify: `web/src/types.ts`
- Modify: `web/src/api.ts`
- Modify: `web/src/i18n.ts`
- Modify: `web/src/index.css`
- Modify: `web/src/App.tsx`

**Interfaces:**
- Produces:
  - `HistoryFolderEntry { path: string; name: string; exists: boolean }` in `web/src/types.ts`
  - `fetchHistoryFolders()`, `removeHistoryFolder(path: string)` in `web/src/api.ts`
  - `data-theme="light" | "dark"` and `data-font-size="sm" | "md" | "lg"` CSS rules in `web/src/index.css`

- [ ] **Step 1: Update `web/src/types.ts` and `web/src/api.ts`**

Add `paths?: string[]`, `isScheduled?: boolean` to `ProjectInfo`; `theme`, `fontSize`, `dismissedHistoryPaths` to `LiftSettings`; `HistoryFolderEntry`; `fetchHistoryFolders`, `removeHistoryFolder`; pass `projectPaths` in `fetchResources`.

- [ ] **Step 2: Update `web/src/i18n.ts` (`zh-TW`, `zh-CN`, `en`)**

Add canonical labels for:
- `relationCurrent`: `'目前專案'` / `'当前项目'` / `'Current Project'`
- `relationSame`: `'相同工作區'` / `'相同工作区'` / `'Same Workspace'`
- `relationSuperset`: `'相同工作區+'` / `'相同工作区+'` / `'Same Workspace+'`
- `relationSubset`: `'相同工作區-'` / `'相同工作区-'` / `'Same Workspace-'`
- `extraFoldersLabel` / `missingFoldersLabel`
- `settingsAppearanceTitle`, `settingsAppearanceDesc`, `themeAuto`, `themeLight`, `themeDark`, `fontSizeLabel`, `fontSizeSm`, `fontSizeMd`, `fontSizeLg`
- `settingsHistoryTitle` (`'各專案曾經使用過的資料夾'`), `settingsHistoryDesc`, `settingsHistoryEmpty`, `inspectFolderBtn`, `removeHistoryBtn`

- [ ] **Step 3: Add `[data-theme="light"]`, `[data-theme="dark"]`, and `[data-font-size="sm"|"md"|"lg"]` in `web/src/index.css` and wire in `web/src/App.tsx`**

Apply `data-theme` and `data-font-size` on `document.documentElement` when `settings.theme !== 'auto'`, and remove them when `settings.theme === 'auto'`.

- [ ] **Step 4: Run `npx tsc --noEmit` to verify type-checking**

Run: `npx tsc --noEmit`
Expected: 0 errors

- [ ] **Step 5: Commit**

```bash
git add web/src/types.ts web/src/api.ts web/src/i18n.ts web/src/index.css web/src/App.tsx
git commit -m "feat(web): add multi-folder types, i18n labels, and appearance theme/font-size CSS"
```

---

### Task 5: `Sidebar.tsx` & `SettingsTab.tsx` UI Updates, Full Test & Build

**Files:**
- Modify: `web/src/components/Sidebar.tsx`
- Modify: `web/src/components/SettingsTab.tsx`
- Modify: `web/src/App.tsx`

- [ ] **Step 1: Update `web/src/components/Sidebar.tsx`**

- Remove `&gt;&gt;` from expand/collapse button; use `ChevronDown` / `ChevronUp`.
- Render `<FolderClock size={14} style={{ flexShrink: 0 }} />` when `proj.isScheduled` is true (without an extra badge).
- Compute workspace relation relative to the active workspace / selected project and render `目前專案`, `相同工作區`, `相同工作區+`, or `相同工作區-` (with tooltip listing extra/missing folders).

- [ ] **Step 2: Update `web/src/components/SettingsTab.tsx` & `web/src/App.tsx`**

- Add **外觀設定** card (`theme`: `auto` / `light` / `dark`; 3-step `fontSize`: `sm` / `md` / `lg` shown when `theme !== 'auto'`).
- Add **各專案曾經使用過的資料夾** card loading `fetchHistoryFolders()`, allowing users to inspect a folder in the panel or delete it via `removeHistoryFolder(path)`.

- [ ] **Step 3: Run full test suite and build**

Run: `npm test && npm run build`
Expected: All Vitest tests pass; `tsc`, `vite build`, and `esbuild` succeed with `sidecars/panel/` updated.

- [ ] **Step 4: Commit**

```bash
git add web/src/components/Sidebar.tsx web/src/components/SettingsTab.tsx web/src/App.tsx sidecars/panel/
git commit -m "feat(ui): update sidebar badges/icons, add appearance & folder history in settings"
```

---

## Self-Review

- **Spec coverage**: Every goal in the spec (clean sidebar, scheduled `FolderClock` icon without `排程` badge, no `>>`, stop auto-writing `registry.json` + `EPERM` retry, multi-folder `paths` + `/api/resources` deduplication, `目前專案`/`相同工作區`/`相同工作區+`/`相同工作區-`, Settings history list with delete, Settings appearance with `auto`/`light`/`dark` + 3-step font size) maps to Tasks 1–5.
- **Type consistency**: `ThemePreference`, `FontSizePreference`, `ProjectInfo.paths`, `ProjectInfo.isScheduled`, `computeWorkspaceRelation`, `listAntigravityHistoryFolders`, and `HistoryFolderEntry` match across tasks.
- **Review Focus**: All 5 edge cases have explicit assertions in Tasks 1–4.

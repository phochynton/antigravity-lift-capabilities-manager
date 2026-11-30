# Lift IDE Extension & Antigravity 2.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the `lift ui` web server with a VS Code / Antigravity IDE Extension (opened in the right-side Secondary Side Bar) that auto-scans projects, reads Antigravity 2.0 configs with global inheritance visibility, classifies & toggles Skills (`auto` / `manual` / `builtin`), and follows system locale (`zh-TW` & `en`).

**Architecture:** `src/core/` remains the single source of truth for Skills, Plugins, MCPs, Bundles, and Project scanning. `src/server/` and `lift ui` are removed. A new `extension/` package hosts the VS Code Extension (`WebviewViewProvider` in `secondarySideBar`) calling `src/core/` directly and communicating with the React Webview (`web/`) via `postMessage`.

**Tech Stack:** TypeScript, Node.js 22 (ESM), Vitest, React 19 + Vite, VS Code Extension API (`@types/vscode`, `esbuild`).

**Spec:** [2026-11-29-lift-extension-design.md](file:///home/antigravity/phochynton/antigravity-lift/docs/superpowers/specs/2026-11-29-lift-extension-design.md)

## Global Constraints
- Node.js `>=22.0.0`, TypeScript ESM (`"type": "module"`).
- No HTTP server (`src/server/` and `lift ui` completely removed).
- Never commit secrets to Git; preserve existing `SKILL.md` frontmatter fields and markdown body when toggling `disable-model-invocation`.
- Built-in (`/opt/antigravity/builtin/skills/`) and plugin-bundled (`/opt/antigravity/plugins/*/skills/`) skills are read-only (`builtin` category).

## Review Focus
1. **Frontmatter edge cases:** `SKILL.md` without frontmatter, with `>` / `>-` multiline YAML descriptions, CRLF line endings, or `disable-model-invocation: false` vs `true`.
2. **Project without local `.agents/` or `.gemini/` directory:** Must still load and display `inheritsGlobal: true` with effective Global + Built-in skills.
3. **Auto-scan performance & safety:** Must skip `node_modules`, `.git`, `dist`, and symlinks/unreadable directories without crashing.
4. **Locale fallback:** `zh-TW`, `zh-Hant`, `zh-HK`, `zh` map to `zh-TW`; `en-*` and unknown locales fall back to `en`.
5. **Read-only skill protection:** Attempting to toggle invocation mode on a `builtin` or `plugin` skill must reject cleanly with a clear error.

---

### Task 1: Remove `src/server/`, `tests/server/`, and `lift ui`
**Files:**
- Delete: `src/server/app.ts`, `tests/server/api.test.ts`
- Modify: `src/cli/index.ts`, `src/cli/tui.ts`, `tests/cli/cli.test.ts`

- [ ] Remove `src/server/app.ts` and `tests/server/api.test.ts`.
- [ ] Remove `ui` subcommand and `startServer` import from `src/cli/index.ts`, and remove Web UI launch option from `src/cli/tui.ts`.
- [ ] Update `tests/cli/cli.test.ts` if any test references `lift ui`.
- [ ] Run `npm test` to verify CLI & Core tests pass.

### Task 2: Antigravity 2.0 Skill Discovery, 3-Category Classification & Invocation Toggling
**Files:**
- Modify: `src/core/types.ts`, `src/core/skills.ts`, `src/core/mcp.ts`
- Test: `tests/core/skills.test.ts`

- [ ] Add `SkillInvocationMode = 'auto' | 'manual' | 'builtin'`, `SkillOrigin = 'project' | 'global' | 'builtin' | 'plugin' | 'workflow'`, and `SkillDetail` metadata (`invocationMode`, `origin`, `description`, `writable`, `disabled`).
- [ ] Update `listSkills` (or add `listAllCallableSkills`) to scan:
  - Project: `<project>/.agents/skills/`, `<project>/.agent/skills/`, `<project>/.gemini/skills/`, plus workflows `<project>/.agents/workflows/*.md` and `<project>/.agent/workflows/*.md` (classified as `manual`).
  - Global: `~/.gemini/antigravity/skills/`, `~/.gemini/antigravity-cli/skills/`, `~/.agents/skills/`, `~/.gemini/skills/`.
  - Built-in: `/opt/antigravity/builtin/skills/` (configurable via `builtinRoot`) and `/opt/antigravity/plugins/*/skills/` (classified as `builtin`, `writable: false`).
- [ ] Parse `SKILL.md` YAML frontmatter (`description`, `disable-model-invocation`, `user-invocable`) and implement `setSkillInvocationMode(skillPath, 'auto' | 'manual')` preserving all other frontmatter keys and markdown body.
- [ ] Update `src/core/mcp.ts` to support Antigravity 2.0 MCP config discovery (`~/.gemini/antigravity/mcp_config.json`, `~/.gemini/antigravity-cli/mcp_config.json`, `<project>/.agents/mcp_config.json`).
- [ ] Add unit tests in `tests/core/skills.test.ts` for 2.0 paths, 3-category classification, frontmatter toggling, and read-only builtin rejection.

### Task 3: Automatic Project Scanning & Global Inheritance
**Files:**
- Create: `src/core/projects.ts`
- Test: `tests/core/projects.test.ts`

- [ ] Implement `inspectProjectConfig(projectDir)` returning `{ path, name, hasProjectConfig, inheritsGlobal, detectedDirs }`.
- [ ] Implement `scanLocalProjects({ workspaceFolders, scanRoots, liftHome, maxDepth })` merging open IDE workspaces, `~/.lift/registry.json`, and auto-discovered projects (`.antigravity`, `.agents`, `.agent`, `.gemini`, `.git`), skipping `node_modules` / `.git` / `dist` / `build`.
- [ ] Write unit tests in `tests/core/projects.test.ts` verifying auto-discovery and `inheritsGlobal: true` when a project has no `.agents`/`.gemini` dir.

### Task 4: System-Locale i18n (`zh-TW` & `en`)
**Files:**
- Create: `src/core/i18n.ts`, `web/src/i18n.ts`
- Test: `tests/core/i18n.test.ts`

- [ ] Implement `resolveLocale(systemLocale?: string): 'zh-TW' | 'en'` in `src/core/i18n.ts`.
- [ ] Create complete Traditional Chinese (`zh-TW`) and English (`en`) translation dictionaries in `web/src/i18n.ts` covering all UI tabs, skill categories (`Agent 自動呼叫 (進 Token)`, `使用者主動呼叫`, `Built-in 內建`), global inheritance badges, project auto-scan, MCPs, Plugins, Sync, and toasts.
- [ ] Write unit tests in `tests/core/i18n.test.ts`.

### Task 5: IDE Extension (`extension/`) in Secondary Side Bar
**Files:**
- Create: `extension/package.json`, `extension/tsconfig.json`, `extension/src/extension.ts`, `extension/src/LiftViewProvider.ts`
- Modify: `package.json` (build scripts for core + webview + extension)

- [ ] Create `extension/package.json` with `contributes.viewsContainers.secondarySideBar` and `contributes.views` registering Lift in the right-side auxiliary panel, plus `lift.scanRoots` and `lift.language` settings.
- [ ] Implement `LiftViewProvider` (`vscode.WebviewViewProvider`) handling `postMessage` RPCs directly against `src/core/` (`getInitState`, `getResources`, `toggleSkill`, `setSkillInvocationMode`, `getSkillContent`, `toggleMcp`, `saveMcpSecrets`, `exportBundle`, `syncBundle`, `saveProfile`, `applyProfile`, `rescanProjects`, `setLocale`).
- [ ] Bundle extension host with `esbuild` to `extension/dist/extension.js` and webview assets to `extension/media/webview/`.

### Task 6: Update Webview UI (`web/src/`) for Right-Side Panel, 3-Category Skills, Global Inheritance & i18n
**Files:**
- Modify: `web/src/types.ts`, `web/src/api.ts`, `web/src/App.tsx`, `web/src/components/Sidebar.tsx`, `web/src/components/SkillsTab.tsx`, `web/src/components/PluginsTab.tsx`, `web/src/components/McpServersTab.tsx`, `web/src/components/SyncRemoteTab.tsx`, `web/src/index.css`, `web/vite.config.ts`

- [ ] Replace `fetch('/api/...')` in `web/src/api.ts` with `acquireVsCodeApi().postMessage` request/response bridge.
- [ ] Adapt layout in `web/src/App.tsx` & `web/src/index.css` for a narrow vertical **right-side auxiliary panel** (collapsible/compact project selector + tabs).
- [ ] Display **Global Inheritance badge** (`繼承全域設定`) when `project.inheritsGlobal` is true, and origin badges (`Project` / `Global` / `Built-in` / `Plugin`).
- [ ] Add 3-category filter pills in `SkillsTab.tsx`: `All`, `Auto (In Token)`, `Manual (User-Invoked)`, `Built-in`, plus one-click toggle button to switch writable skills between `auto` and `manual`.
- [ ] Wire `web/src/i18n.ts` across all components with auto-detected system locale and manual language toggle (`繁體中文` / `English`).

### Task 7: Full Build, Test & Verification
- [ ] Run `npm test` — all Vitest suites pass.
- [ ] Run `npm run build` — `tsc`, `vite build`, and `extension` bundle succeed with zero errors.
- [ ] Verify `extension/` manifest and packaged output.

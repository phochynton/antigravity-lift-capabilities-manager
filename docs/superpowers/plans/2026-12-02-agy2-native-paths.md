# Antigravity 2.0 Native Directory Specialization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Specialize Lift's Skills, Plugins, MCP discovery/install/move/disable paths to Antigravity 2.0 native directories, parse disabled-skill frontmatter, sync `sidecars/panel/main.mjs` routes, and align `SkillsTab.tsx` switch/action buttons and colors.

**Architecture:** `src/core/` (`skills.ts`, `plugins.ts`, `mcp.ts`, `bundle.ts`) enforces Antigravity 2.0 native directories (`~/.gemini/config/*` for Global, `<project>/.agents/*` for Project). `sidecars/panel/src/backend.ts` parses disabled `SKILL.md` frontmatter, auto-manages `<project>/.agents/plugins/local-mcps/` for Project MCPs, and `sidecars/panel/main.mjs` registers all backend routes. `web/src/components/SkillsTab.tsx` swaps header switch (`auto` yellow ↔ `manual` green) and expanded `[停用]`/`[啟用]` actions.

**Tech Stack:** TypeScript, Node.js 22, React 19, Vite, esbuild, Vitest.

**Spec:** [2026-12-02-agy2-native-paths-design.md](../specs/2026-12-02-agy2-native-paths-design.md)

## Global Constraints
- Follow `GLOSSARY.md` canonical English & Traditional Chinese (Taiwan) terms.
- Never expose or mutate `/opt/antigravity/` system resources.
- Always run `npm test && npm run build` so `sidecars/panel/` stays in sync.

## Review Focus
- `skills.json` supports `{ entries: [{ path }] }`, `{ paths: string[] }`, and `string[]` (with `~/` and relative paths) and marks external skills `writable: false`.
- `LIFT_PLUGINS_ROOT` and `LIFT_MCP_CONFIG` env overrides work in `resolvePluginRoots` and `backend.ts`.
- `scanDisabledSkillsDir` parses `SKILL.md` frontmatter (`disable-model-invocation: true` -> `invocationMode: 'manual'`, `description` populated).
- `local-mcps` is auto-created on Global→Project MCP move/add and cleaned up when empty on Project→Global move.
- Bidirectional check verifies every `ROUTES` entry in `main.mjs` and every route in `backend.ts` match.

---

### Task 1: Skills Native Paths, `skills.json`, `disabled-skills` & `bundle.ts`

**Files:**
- Modify: `src/core/skills.ts`
- Modify: `src/core/bundle.ts`
- Modify: `src/cli/index.ts`
- Test: `tests/core/skills.test.ts`, `tests/core/bundle-sync.test.ts`, `tests/cli/cli.test.ts`

- [ ] **Step 1: Update/add failing tests in `tests/core/skills.test.ts` and `tests/core/bundle-sync.test.ts`**
  - Verify `listSkills` scans `~/.gemini/config/skills`, `<project>/.agents/skills`, and `skills.json` (`entries`, `paths`, `string[]`, `~/` & relative paths, `writable: false`), and excludes `~/.gemini/skills`, `<project>/.gemini/skills`, `~/.agents/skills`.
  - Verify `getSkillStashRoot` & `toggleSkill` use `~/.gemini/config/disabled-skills` (Global) and `<project>/.agents/disabled-skills` (Project), with fallback from legacy `~/.lift/disabled/skills`.
  - Verify `bundle.ts` `vendoredRoot` uses `.agents/skills` (and backward-compatible sync).
- [ ] **Step 2: Run `npm test -- tests/core/skills.test.ts tests/core/bundle-sync.test.ts` (expect FAIL)**
- [ ] **Step 3: Implement changes in `src/core/skills.ts`, `src/core/bundle.ts`, and `src/cli/index.ts`**
- [ ] **Step 4: Run `npm test -- tests/core/skills.test.ts tests/core/bundle-sync.test.ts tests/cli/cli.test.ts` (expect PASS)**
- [ ] **Step 5: Commit**

---

### Task 2: Plugins & MCP Native Paths

**Files:**
- Modify: `src/core/plugins.ts`
- Modify: `src/core/mcp.ts`
- Modify: `src/cli/index.ts`
- Test: `tests/core/plugins-mcp.test.ts`

- [ ] **Step 1: Update/add failing tests in `tests/core/plugins-mcp.test.ts`**
  - Verify `resolvePluginRoots` scans `<project>/.agents/plugins`, `<project>/.agents/plugins.json`, `~/.gemini/config/plugins`, `~/.gemini/config/plugins.json`, and respects `LIFT_PLUGINS_ROOT`, excluding `~/.gemini/plugins` and `/opt/antigravity/plugins` by default.
  - Verify `resolveMcpConfigPaths` returns only `~/.gemini/config/mcp_config.json` (plus `LIFT_MCP_CONFIG` if set), excluding `<project>/.mcp.json`, `<project>/.agents/mcp_config.json`, `~/.gemini/antigravity/mcp_config.json`, etc.
- [ ] **Step 2: Run `npm test -- tests/core/plugins-mcp.test.ts` (expect FAIL)**
- [ ] **Step 3: Implement changes in `src/core/plugins.ts`, `src/core/mcp.ts`, and `src/cli/index.ts`**
- [ ] **Step 4: Run `npm test -- tests/core/plugins-mcp.test.ts` (expect PASS)**
- [ ] **Step 5: Commit**

---

### Task 3: Backend Disabled-Skill Frontmatter, `local-mcps` Moves & `main.mjs` Routes

**Files:**
- Modify: `sidecars/panel/src/backend.ts`
- Modify: `sidecars/panel/main.mjs`
- Test: `tests/core/backend.test.ts`

- [ ] **Step 1: Add failing tests in `tests/core/backend.test.ts`**
  - Disabled skill with `disable-model-invocation: true` and `description` returns `invocationMode: 'manual'` and parsed `description` in `/api/resources`.
  - `/api/mcps/move` (Global→Project and Project→Global) and `/api/mcps/add` (`scope: 'project'`) auto-create/reuse `<project>/.agents/plugins/local-mcps/plugin.json` + `mcp_config.json`, and clean up empty `local-mcps` when moved back to Global.
  - Bidirectional route check: every `ROUTES` entry in `sidecars/panel/main.mjs` exists in `backend.ts` `switch (pathname)` and every `/api/*` case in `backend.ts` is registered in `main.mjs` `ROUTES`.
- [ ] **Step 2: Run `npm test -- tests/core/backend.test.ts` (expect FAIL)**
- [ ] **Step 3: Implement changes in `sidecars/panel/src/backend.ts` and `sidecars/panel/main.mjs`, then run `npm run build`**
- [ ] **Step 4: Run `npm test -- tests/core/backend.test.ts` (expect PASS)**
- [ ] **Step 5: Commit**

---

### Task 4: SkillsTab UI Switch, Colors & Expanded Disable/Enable Action

**Files:**
- Modify: `web/src/components/SkillsTab.tsx`
- Modify: `web/src/index.css`
- Modify: `web/src/i18n.ts`

- [ ] **Step 1: Update `web/src/i18n.ts` with concise `[停用]` / `[啟用]` action labels (`disableSkillBtn` / `enableSkillBtn`)**
- [ ] **Step 2: Update `web/src/components/SkillsTab.tsx` & `web/src/index.css`**:
  - Header `.switch` toggles `auto` (off/left, yellow `warning`) ↔ `manual` (on/right, green `success`), hidden when `!canSwitchMode`.
  - Mode badge uses `warning` (yellow) for `auto` and `success` (green) for `manual`.
  - Expanded `card-actions` shows `[停用]` / `[啟用]` calling `handleToggleClick` (with Global disable confirmation).
- [ ] **Step 3: Run `npm test && npm run build` (expect PASS)**
- [ ] **Step 4: Commit**

# Lift Capabilities & Multi-Folder Fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the 8 requested updates across `src/core/`, `src/cli/`, `sidecars/panel/`, `web/`, `skills/lift/SKILL.md`, and project docs.

**Architecture:** Shared scanning, migration, and budget overview logic lives in `src/core/` (`projects.ts`, `mcp.ts`, `skills.ts`), exposed through `sidecars/panel/src/backend.ts` (mirrored in `sidecars/panel/main.mjs` `ROUTES`) and `src/cli/index.ts`, and consumed by React UI tabs (`CommandsTab.tsx`, `SkillsTab.tsx`, `PluginsTab.tsx`) and `/lift` (`skills/lift/SKILL.md`).

**Tech Stack:** TypeScript, Node.js 22, Vitest, React 19, Vite, esbuild.

**Spec:** [2026-12-06-lift-capabilities-and-multifolder-design.md](../specs/2026-12-06-lift-capabilities-and-multifolder-design.md)

## Global Constraints

- Max Context Budget is **20,000 tokens**; never double-count plugin-bundled items.
- `/opt/antigravity/` remains read-only (counted in Context Budget overview, never mutated).
- `sidecars/panel/main.mjs` `ROUTES` must stay in 1:1 sync with `sidecars/panel/src/backend.ts`.
- Always run `npm test` and `npm run build` after core/sidecar/web changes.

---

### Task 1: Multi-Folder `projectInfo` Inheritance Fix
**Files:** `src/core/projects.ts`, `sidecars/panel/src/backend.ts`, `tests/core/backend.test.ts`
- [ ] Write failing test in `tests/core/backend.test.ts` where `paths[0]` has no `.agents/` and `paths[1]` has `.agents/skills/`, asserting `/api/resources` returns `projectInfo.hasProjectConfig === true`, `projectInfo.inheritsGlobal === false`, `projectInfo.detectedDirs` includes `'.agents'`.
- [ ] Extract `mergeDetectedProjectDirs(dirs: string[])` in `src/core/projects.ts` and use it in both `projects.ts` and `sidecars/panel/src/backend.ts` `/api/resources` (`projectInfo` assembly).
- [ ] Run `npx vitest run tests/core/backend.test.ts` and verify pass.

### Task 2: Hide `local-mcps` from Plugin Lists
**Files:** `sidecars/panel/src/backend.ts`, `src/cli/index.ts`, `tests/core/backend.test.ts`
- [ ] Write failing test in `tests/core/backend.test.ts` verifying `.agents/plugins/local-mcps/` is excluded from `/api/resources` `plugins` and `CapabilitySummary.pluginCount` while its `mcp_config.json` servers still appear in `mcps`.
- [ ] Filter `p.name !== 'local-mcps'` in `backend.ts` (`plugins` response and `CapabilitySummary`) and `src/cli/index.ts` (`list` / `status`).
- [ ] Run `npx vitest run tests/core/backend.test.ts` and verify pass.

### Task 3: CLI `lift init` Legacy Project MCP Migration to `local-mcps/`
**Files:** `src/core/mcp.ts`, `src/cli/index.ts`, `tests/core/mcp.test.ts`
- [ ] Write failing tests in `tests/core/mcp.test.ts` for `findLegacyProjectMcpConfigs` and `migrateLegacyProjectMcpsToLocalMcps` (merging `.mcp.json`, `.gemini/mcp_config.json`, `.agents/mcp_config.json` into `.agents/plugins/local-mcps/mcp_config.json`).
- [ ] Implement both functions in `src/core/mcp.ts` and wire confirmation prompt (explaining Antigravity 2.0 system requirement, with `--yes` flag) into `lift init` in `src/cli/index.ts`.
- [ ] Run `npx vitest run tests/core/mcp.test.ts` and verify pass.

### Task 4: VM `~/.gemini/skills/` + Plugin/MCP Associated Skills + Budget Overview
**Files:** `src/core/skills.ts`, `sidecars/panel/src/backend.ts`, `web/src/types.ts`, `web/src/components/PluginsTab.tsx`, `web/src/components/McpServersTab.tsx`, `tests/core/skills.test.ts`, `tests/core/backend.test.ts`
- [ ] Write failing tests for scanning `~/.gemini/skills/` (without double-counting), tagging `associatedPlugin` / `associatedMcp` on plugin/MCP skills, and returning `budget.overview` (4 categories: `nonBuiltinSkills`, `associatedSkills`, `systemBuiltinSkills`, `activeMcps`, plus totals against 20,000 tokens).
- [ ] Implement in `src/core/skills.ts` and `sidecars/panel/src/backend.ts`; display associated skills grouped under their Plugin/MCP in `PluginsTab.tsx` / `McpServersTab.tsx`.
- [ ] Run `npx vitest run tests/core/skills.test.ts tests/core/backend.test.ts` and verify pass.

### Task 5: Plugin Skill Manual Mode Switch with Warning
**Files:** `src/core/skills.ts`, `sidecars/panel/src/backend.ts`, `web/src/components/SkillsTab.tsx`, `web/src/components/PluginsTab.tsx`, `web/src/i18n.ts`, `tests/core/skills.test.ts`
- [ ] Write failing test verifying writable/user-owned plugin skills (`origin === 'plugin'` outside `/opt/antigravity/`) have `canSwitchMode: true` and can switch `auto` ↔ `manual`.
- [ ] Enable `canSwitchMode` for writable plugin skills and add confirmation warning in UI ("Changing a plugin skill to manual may alter plugin behavior") before switching.
- [ ] Run tests and verify pass.

### Task 6: Commands Tab Drag-and-Drop Installer with Large-File Warning
**Files:** `sidecars/panel/src/backend.ts`, `sidecars/panel/main.mjs`, `web/src/api.ts`, `web/src/components/CommandsTab.tsx`, `web/src/i18n.ts`, `tests/core/backend.test.ts`
- [ ] Write failing tests for `/api/commands/drop-install` (Skill/Plugin/MCP auto-detection + large-file warning over 512 KB or 5,000 tokens + route parity).
- [ ] Implement `/api/commands/drop-install` in `backend.ts` and add to `main.mjs` `ROUTES`.
- [ ] Add drag-and-drop & file-picker UI with large-file confirmation in `CommandsTab.tsx` + `web/src/api.ts` + `web/src/i18n.ts`.
- [ ] Run `npx vitest run tests/core/backend.test.ts` and verify pass.

### Task 7: Update `skills/lift/SKILL.md`, `AGENTS.md`, `ARCHITECTURE.md`, and Build
**Files:** `skills/lift/SKILL.md`, `~/.gemini/skills/lift/SKILL.md`, `AGENTS.md`, `ARCHITECTURE.md`
- [ ] Update `skills/lift/SKILL.md` to instruct `/lift` to list non-builtin Skills, Plugin/MCP + associated Skills, and the full 20,000-token Standby Context Budget overview table.
- [ ] Sync to `~/.gemini/skills/lift/SKILL.md` (preserving `disable-model-invocation: true`).
- [ ] Update `AGENTS.md` Rules 4 & 6 and `ARCHITECTURE.md`.
- [ ] Run `npm test` and `npm run build`, and verify `/api/resources` output via `dispatchApi`.

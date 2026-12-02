# Design Spec: Antigravity 2.0 Native Directory Specialization & Skills UI Alignment

**Date:** 2026-12-02  
**Branch:** `develop`  
**Status:** Draft (Pending Builder Check & User Approval)

---

## 1. Intent & Why

Antigravity Lift currently scans and writes to legacy/cross-tool paths (`~/.gemini/skills/`, `~/.gemini/antigravity/mcp_config.json`, `~/.lift/disabled/skills/`, `<project>/.gemini/skills/`, etc.) that Antigravity 2.0 does not load. This causes a mismatch where Skills/MCPs appear `enabled` in Lift but cannot be invoked with `/` in Antigravity 2.0. Additionally, `scanDisabledSkillsDir` hardcodes `invocationMode: 'auto'` instead of parsing frontmatter, `sidecars/panel/main.mjs` is missing `/api/*/move` routes (returning 404), and `SkillsTab.tsx` has the switch vs. expanded action buttons inverted.

---

## 2. Goals & Non-Goals

### Goals
1. **Skills (`src/core/skills.ts`, `src/core/bundle.ts`, `sidecars/panel/src/backend.ts`)**:
   - **Discovery**:
     - Global: scan `~/.gemini/config/skills` (and paths declared in `~/.gemini/config/skills.json` if present).
     - Project: scan `<project>/.agents/skills` (and paths declared in `<project>/.agents/skills.json` if present; compatible with `.agent/`, `_agents/`, `_agent/`).
     - Exclude `~/.gemini/skills`, `~/.gemini/antigravity/skills`, `~/.gemini/antigravity-cli/skills`, `~/.agents/skills`, and `<project>/.gemini/skills`.
   - **Install / Move / Enable / Disable Targets**:
     - Global active: `~/.gemini/config/skills/<name>`.
     - Project active: `<project>/.agents/skills/<name>`.
     - Global disabled (`getSkillStashRoot` / `toggleSkill`): `~/.gemini/config/disabled-skills/<name>`.
     - Project disabled (`getSkillStashRoot` / `toggleSkill`): `<project>/.agents/disabled-skills/<name>`.
   - **`bundle.ts`**: Update `vendoredRoot` from `.gemini/skills` to `.agents/skills`.
   - **Disabled Skills Frontmatter**: Update `scanDisabledSkillsDir` in `backend.ts` to read `SKILL.md` and call `parseSkillFrontmatter(content)` so `description`, `disableModelInvocation`, `userInvocable`, and `invocationMode` (`manual` vs. `auto`) are accurate.

2. **Plugins (`src/core/plugins.ts`)**:
   - **Discovery**:
     - Project: `<project>/.agents/plugins` and `<project>/.agents/plugins.json`.
     - Global: `~/.gemini/config/plugins` and `~/.gemini/config/plugins.json`.
     - Exclude `~/.gemini/plugins` and `/opt/antigravity/plugins` (unless explicitly overridden via `LIFT_PLUGINS_ROOT`).

3. **MCP Servers (`src/core/mcp.ts`, `sidecars/panel/src/backend.ts`)**:
   - **Discovery & Global Writes**:
     - Global standalone MCP config: `~/.gemini/config/mcp_config.json` (unless overridden by `LIFT_MCP_CONFIG`).
     - Project MCPs: read only `<project>/.agents/plugins/*/mcp_config.json` (plus active Global plugin `mcp_config.json`s); do NOT scan `<project>/.mcp.json`, `<project>/.agents/mcp_config.json`, `~/.gemini/antigravity/mcp_config.json`, `~/.gemini/antigravity-cli/mcp_config.json`, or `~/.gemini/mcp_config.json`.
   - **Move to Project (`local-mcps` Auto-Plugin)**:
     - When moving a standalone Global MCP to Project scope via `/api/mcps/move`, auto-create `<project>/.agents/plugins/local-mcps/plugin.json` (if missing) and move the MCP entry into `<project>/.agents/plugins/local-mcps/mcp_config.json`.

4. **Sidecar Routes (`sidecars/panel/main.mjs`)**:
   - Register `{ path: '/api/skills/move', method: 'POST' }`, `{ path: '/api/plugins/move', method: 'POST' }`, `{ path: '/api/mcps/move', method: 'POST' }`, `{ path: '/api/history/list', method: 'POST' }`, and `{ path: '/api/history/remove', method: 'POST' }` in `ROUTES`.

5. **Skills Tab UI (`web/src/components/SkillsTab.tsx`, `web/src/index.css`)**:
   - **Header Switch (`.switch`)**: Controls `auto` (`自動觸發`) ↔ `manual` (`手動指令`) via `handleModeChange` (`/api/skills/invocation-mode`). Hidden/disabled for read-only/plugin/workflow/no-`SKILL.md` skills.
   - **Color Spec**: `auto` (`自動觸發`) = yellow (`warning`), `manual` (`手動指令`) = green (`success`), applied to both the `.switch` and the mode badge.
   - **Expanded Action (`card-actions`)**: Replace the mode-toggle button with `[停用]` / `[啟用]` calling `handleToggleClick` (`/api/skills/toggle`), preserving the Global disable warning confirmation.

### Non-Goals
- Legacy directory migration UI/banner (Section 3.5 of `PROMPT.MD`) — explicitly excluded by user.

---

## 3. Architectural Notes & Edge Cases
- **Disabled Skills Path Safety**: `scanDisabledSkillsDir` scans `~/.gemini/config/disabled-skills/` and `<project>/.agents/disabled-skills/` directly (each child directory is a disabled skill `<name>`). When `getSkillStashRoot(liftHome, scope, projectDir)` is updated to return those paths (taking `geminiHome` for `global` or `projectDir` for `project`), `toggleSkill` and `listDisabledSkills` share the exact same root.
- **`local-mcps` Plugin Manifest**: When `/api/mcps/move` or `/api/mcps/add` (`scope === 'project'`) targets project scope, auto-create `<project>/.agents/plugins/local-mcps/plugin.json` (`{ "name": "local-mcps", "displayName": "Local MCPs", "version": "1.0.0" }`) if missing, and write to `<project>/.agents/plugins/local-mcps/mcp_config.json` via `moveMcpServer` / `upsertMcpServer`. *(Builder call: keeps `/api/mcps/add` consistent with `/api/mcps/move` and Antigravity 2.0 discovery.)*
- **`skills.json` Schema (`~/.gemini/config/skills.json` & `<project>/.agents/skills.json`)**: Follow `plugins.json` format (`{ entries: [{ path: string }] }`, also accepting `paths: string[]` or `string[]`), resolving `~/` and relative paths against the `skills.json` parent directory. If a declared path contains `SKILL.md` directly, load it as a single skill; otherwise scan it as a skills root directory (`writable: true`). *(Builder call: matches existing `readPluginsJsonEntries` convention.)*
- **Tests**: Update existing path assertions in `tests/core/skills.test.ts`, `tests/core/plugins-mcp.test.ts`, `tests/core/bundle-sync.test.ts`, `tests/core/backend.test.ts`, and `tests/cli/cli.test.ts`, plus add new tests for disabled-skill frontmatter parsing, `local-mcps` move/add, and `main.mjs` route coverage.

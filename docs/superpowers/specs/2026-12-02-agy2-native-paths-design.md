# Design Spec: Antigravity 2.0 Native Directory Specialization & Skills UI Alignment

**Date:** 2026-12-02  
**Branch:** `develop`  
**Status:** Updated per Review (Pending Approval)

---

## 1. Intent & Why

Antigravity Lift currently scans and writes to legacy/cross-tool paths (`~/.gemini/skills/`, `~/.gemini/antigravity/mcp_config.json`, `~/.lift/disabled/skills/`, `<project>/.gemini/skills/`, etc.) that Antigravity 2.0 does not load. This causes a mismatch where Skills/MCPs appear `enabled` in Lift but cannot be invoked with `/` in Antigravity 2.0. Additionally, `scanDisabledSkillsDir` hardcodes `invocationMode: 'auto'` instead of parsing frontmatter, `sidecars/panel/main.mjs` is missing `/api/*/move` (and `/api/history/*`) routes in `ROUTES` (returning 404), and `SkillsTab.tsx` has the switch vs. expanded action buttons inverted.

---

## 2. Goals & Non-Goals

### Goals
1. **Skills (`src/core/skills.ts`, `src/core/bundle.ts`, `sidecars/panel/src/backend.ts`, `src/cli/index.ts`)**:
   - **Discovery**:
     - Global: scan `~/.gemini/config/skills` (and paths declared in `~/.gemini/config/skills.json` if present).
     - Project: scan `<project>/.agents/skills` (and paths declared in `<project>/.agents/skills.json` if present).
     - Exclude `~/.gemini/skills`, `~/.gemini/antigravity/skills`, `~/.gemini/antigravity-cli/skills`, `~/.agents/skills`, and `<project>/.gemini/skills`.
     - Skills discovered via `skills.json` external entries are marked `writable: false` so toggling/moving never silently relocates external files.
   - **Install / Move / Enable / Disable Targets**:
     - Global active: `~/.gemini/config/skills/<name>`.
     - Project active: `<project>/.agents/skills/<name>`.
     - Global disabled (`getSkillStashRoot` / `toggleSkill`): `~/.gemini/config/disabled-skills/<name>`.
     - Project disabled (`getSkillStashRoot` / `toggleSkill`): `<project>/.agents/disabled-skills/<name>`.
     - Legacy fallback: `toggleSkill` (re-enable) still checks `~/.lift/disabled/skills/<name>` if absent in the new disabled root, and `backend.ts` logs a one-time `console.warn` if leftover legacy directories are detected in `~/.gemini/skills/` or `~/.lift/disabled/skills/`.
   - **`bundle.ts`**: Update `vendoredRoot` and install/sync target from `.gemini/skills` to `.agents/skills` (and global `config/skills`).
   - **Disabled Skills Frontmatter**: Update `scanDisabledSkillsDir` in `backend.ts` to read `SKILL.md` and call `parseSkillFrontmatter(content)` so `description`, `disableModelInvocation`, `userInvocable`, and `invocationMode` (`manual` vs. `auto`) are accurate.

2. **Plugins (`src/core/plugins.ts`)**:
   - **Discovery**:
     - Project: `<project>/.agents/plugins` and `<project>/.agents/plugins.json`.
     - Global: `~/.gemini/config/plugins` and `~/.gemini/config/plugins.json`.
     - Exclude `~/.gemini/plugins` and `/opt/antigravity/plugins` (unless explicitly overridden via `LIFT_PLUGINS_ROOT`).
   - **Active Plugin Definition**: Any plugin directory present under the resolved plugin roots (`~/.gemini/config/plugins/<name>`, `<project>/.agents/plugins/<name>`, or `plugins.json` roots) and not stashed in `~/.lift/disabled/plugins/` is active.

3. **MCP Servers (`src/core/mcp.ts`, `sidecars/panel/src/backend.ts`, `src/cli/index.ts`)**:
   - **Discovery & Global Writes**:
     - Global standalone MCP config: `~/.gemini/config/mcp_config.json` (unless overridden by `LIFT_MCP_CONFIG`).
     - Project MCPs: read only `<project>/.agents/plugins/*/mcp_config.json` (plus active Global plugin `mcp_config.json`s); do NOT scan `<project>/.mcp.json`, `<project>/.agents/mcp_config.json`, `~/.gemini/antigravity/mcp_config.json`, `~/.gemini/antigravity-cli/mcp_config.json`, or `~/.gemini/mcp_config.json`.
   - **Move & Add (`local-mcps` Auto-Plugin)**:
     - Global → Project (`/api/mcps/move` & `/api/mcps/add` with `scope === 'project'`): auto-create `<project>/.agents/plugins/local-mcps/plugin.json` (`{ "name": "local-mcps", "displayName": "Local MCPs", "version": "1.0.0" }`) if missing (reusing it if `local-mcps` already exists), and write to `<project>/.agents/plugins/local-mcps/mcp_config.json`. Antigravity 2.0 discovers plugins directly inside `<project>/.agents/plugins/<name>/` without requiring `plugins.json` registration.
     - Project → Global (`/api/mcps/move` with `toScope === 'global'`): move the server entry to `~/.gemini/config/mcp_config.json`; if the source was `<project>/.agents/plugins/local-mcps/mcp_config.json` and no servers remain, clean up the empty `local-mcps/` directory.

4. **Sidecar Routes (`sidecars/panel/main.mjs`)**:
   - Sync `ROUTES` with all `backend.ts` endpoints by adding `/api/skills/move`, `/api/plugins/move`, `/api/mcps/move`, `/api/history/list`, and `/api/history/remove` (verified with a bidirectional `ROUTES` ↔ `backend.ts` test).

5. **Skills Tab UI (`web/src/components/SkillsTab.tsx`, `web/src/index.css`)**:
   - **Header Switch (`.switch`)**: Controls `auto` (`自動觸發`) ↔ `manual` (`手動指令`) via `handleModeChange` (`/api/skills/invocation-mode`). **Hidden** for read-only/plugin/workflow/no-`SKILL.md` skills.
   - **Color & Accessibility Spec**: `auto` (`自動觸發`, switch off / left) = yellow (`warning`); `manual` (`手動指令`, switch on / right) = green (`success`), paired with explicit text badges (`自動觸發` / `手動指令`) and descriptive `aria-label` / `title` on the switch.
   - **Expanded Action (`card-actions`)**: Replace the mode-toggle button with `[停用]` / `[啟用]` calling `handleToggleClick` (`/api/skills/toggle`), preserving the Global disable warning confirmation.

### Non-Goals
- Legacy directory migration UI/banner (Section 3.5 of `PROMPT.MD`) — explicitly excluded by user.

---

## 3. Architectural Notes & Edge Cases
- **Disabled Skills Isolation**: Antigravity 2.0 only scans `.agents/skills/` (never `.agents/disabled-skills/`) and `~/.gemini/config/skills/` (never `~/.gemini/config/disabled-skills/`). `getSkillStashRoot` takes `{ liftHome, geminiHome, scope, projectDir }` (or `geminiHome` parameter) so `toggleSkill` and `listDisabledSkills` share the exact same root.
- **Move Robustness**: `moveDir` (`skills.ts`) and `movePluginDir` (`plugins.ts`) already handle `EXDEV` (copy + remove fallback) and refuse overwriting existing destinations unless `overwriteStash` is set.
- **`skills.json` Schema**: Follows `plugins.json` (`{ entries: [{ path: string }] }`, also accepting `{ paths: string[] }` or `string[]`), resolving `~/` and relative paths against the `skills.json` parent directory. Entries from `skills.json` are marked `writable: false`.
- **Tests**: Update `tests/core/skills.test.ts`, `tests/core/plugins-mcp.test.ts`, `tests/core/bundle-sync.test.ts`, `tests/core/backend.test.ts`, and `tests/cli/cli.test.ts`; add tests for `skills.json` formats (`entries`, `paths`, `string[]`), env overrides (`LIFT_PLUGINS_ROOT`, `LIFT_MCP_CONFIG`), disabled-skill frontmatter parsing, `local-mcps` Global↔Project moves, `bundle.ts` compatibility, and bidirectional `main.mjs` `ROUTES` ↔ `backend.ts` coverage.

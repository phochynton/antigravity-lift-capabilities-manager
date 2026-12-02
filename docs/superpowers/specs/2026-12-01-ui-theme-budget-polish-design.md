# Design Spec: Antigravity Host Theme/Font Sync, 20K Green/Purple Budget & Right Variable Scrollbar

**Date:** 2026-12-01  
**Branch:** `develop`  
**Status:** Approved for Implementation

## Summary
1. **Fixed Centered Layout & Right Variable Scrollbar**:
   - Lock `html, body, #root, .panel-layout` to `height: 100%; overflow: hidden;` with `.panel-layout { max-width: 960px; margin: 0 auto; }` and `.content { overflow-y: auto; overflow-x: hidden; }` so the bottom horizontal scrollbar is hidden and the page stays fixed and centered.
   - Style vertical scrollbars on the **right** side with a thin default (`5px`) that expands/brightens on hover (`8px`) matching Antigravity's overlay scrollbar feel.
2. **Context Budget 20K Max + Green Skill / Purple MCP + Advanced Estimation**:
   - Set `DEFAULT_CONTEXT_WINDOW_TOKENS = 20_000` (20k).
   - Color Skill bars/tags green (`#38d399`) and MCP bars/tags purple (`#a855f7`), rendered as a two-segment stacked progress bar in `ContextBudgetBar`.
   - Support optional `expandedTokens` (full `SKILL.md` token estimate) on Skills and Lazy (`15 tokens/tool`) vs. Eager (`estimateTokens(name + description + schema)`) MCP tool estimation in `src/core/budget.ts`, falling back to `500` (`estimated: true`) when tool metadata is absent.
3. **Antigravity Host Appearance Sync & 12/14/16px `rem` Scaling**:
   - Read `~/.gemini/config/config.json` (`userSettings.themeMode` and `userSettings.fontSize`) read-only in `/api/init` and `/api/settings/get` as `hostAppearance`.
   - Add `--color-background-*`, `--color-text-*`, `--color-border-*` host CSS variable fallbacks in `web/src/index.css`.
   - Use Antigravity's 3 font sizes (`12px`, `14px`, `16px`) on `:root` (`--lift-font-size`) and convert hardcoded `px` font sizes in `index.css` to `rem` so all panel text scales in both `auto` and manual theme modes.

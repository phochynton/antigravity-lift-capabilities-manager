# Architecture Overview

## Directory Structure

- `src/core/` — Pure domain logic (zero UI dependencies):
  - `budget.ts`: CJK-aware token estimation and Context Budget breakdown (no double-counting for plugin-bundled items).
  - `skills.ts`: Skill scanning, frontmatter parsing, invocation mode toggling (`auto` / `manual`), stashing, and `moveSkill`.
  - `plugins.ts`: Plugin scanning, installation, stashing, and `movePlugin`.
  - `mcp.ts`: MCP config reading/merging, upserting, stashing, and `moveMcpServer`.
  - `projects.ts`: Local project discovery and config inheritance detection.
  - `bundle.ts` / `state.ts`: `.antigravity/bundle.json` export/sync, Profiles, and local secret storage (`~/.lift/secrets.local.json`).
- `src/cli/` — `lift` CLI and interactive TUI (`@clack/prompts`).
- `sidecars/panel/` — Antigravity Auxiliary Pane sidecar:
  - `src/backend.ts`: HTTP/RPC API handler (`/api/resources`, `/api/*/toggle`, `/api/*/move`, `/api/bundle/*`, etc.).
  - `backend.mjs`: esbuild-bundled ESM output loaded by Antigravity.
  - `index.html`: Vite-built single-file React UI bundle.
- `web/` — React 19 + Vite frontend source for the sidecar panel.

## Key Design Invariants

1. **System-Layer Filtering**: `/opt/antigravity/` read-only Skills, Plugins, and plugin-bundled MCPs are excluded from `/api/resources` so users only manage capabilities they own.
2. **No Double-Counting in Context Budget**: `buildContextBudget` sums atomic active units (enabled `auto` Skills + enabled MCP servers). Plugin cards display the sum of their bundled items with an explicit note explaining they are not double-counted.
3. **Direct Scope Relocation**: `Move to Project` and `Move to Global` physically relocate files/entries between Global and Project directories rather than maintaining shadow blocklists.

## Build Pipeline

```bash
npm run build   # tsc -> vite build (web -> sidecars/panel) -> esbuild (backend.ts -> backend.mjs)
npm test        # vitest run
```

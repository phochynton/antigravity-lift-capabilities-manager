# AGENTS.md — AI Coding Agent Guidelines

Welcome to **antigravity-lift-capabilities-manager**. Follow these project rules and references when working in this repository.

## Required Reference Documents

- **[GLOSSARY.md](./GLOSSARY.md)** — Canonical English & Traditional Chinese (Taiwan) terminology. Always use these exact terms in UI copy, CLI output, and documentation (never invent informal terms).
- **[ARCHITECTURE.md](./ARCHITECTURE.md)** — Module boundaries, Context Budget invariants, and build pipeline.
- **[README.md](./README.md)** — Bilingual user-facing documentation (English top, Traditional Chinese Taiwan bottom).

## Development & Verification Commands

```bash
npm test          # Run all Vitest unit & CLI tests
npm run build     # Compile TypeScript, build web UI into sidecars/panel/, and bundle backend.mjs
```

## Coding Rules

1. **Always rebuild sidecar artifacts**: When modifying `src/core/`, `sidecars/panel/src/`, or `web/src/`, run `npm run build` so `sidecars/panel/index.html` and `sidecars/panel/backend.mjs` stay in sync.
2. **Test-Driven Development**: Add or update Vitest tests in `tests/` for every core behavior change (`src/core/`).
3. **Context Budget Integrity**: Max Context Budget is **20,000 tokens** (Skill standby/expanded vs. MCP index/spec). Never double-count plugin-bundled Skills or MCPs in total Context Budget calculations. Always sort Context Budget breakdowns and capability lists descending by token usage.
4. **System-Layer Isolation**: Never mutate `/opt/antigravity/` read-only system resources in user-facing management views (read-only counting in `budget.overview` is permitted).
5. **Global Disable Safety**: Any UI action that disables a `Global` capability must warn the user that it affects all projects; switching a user-owned Plugin Skill to `manual` must warn that it may alter plugin behavior.
6. **AGY2 Native Directory Conventions**:
   - **Skills**: Global `~/.gemini/config/skills/`, `~/.gemini/skills/` (VM non-builtin), & `~/.gemini/config/disabled-skills/`; Project `<project>/.agents/skills/` & `<project>/.agents/disabled-skills/` (plus `skills.json` `{ entries: [{ path }] }` as `writable: false`). Exclude legacy paths (`~/.agents/skills`, `<project>/.gemini/skills`, `<project>/.agent/skills`, `~/.lift/disabled/skills`).
   - **Plugins**: Global `~/.gemini/config/plugins/` (`config/plugins.json`); Project `<project>/.agents/plugins/` (`.agents/plugins.json`). Hide internal `local-mcps` container plugin from Plugin lists.
   - **MCP Servers**: Global `~/.gemini/config/mcp_config.json` (+ `LIFT_MCP_CONFIG`) & active Global plugin `mcp_config.json`s; Project `<project>/.agents/plugins/*/mcp_config.json` only (auto-create/reuse `local-mcps/` on Global → Project move or CLI `lift init` migration; remove empty `local-mcps/` on Project → Global move).
7. **Sidecar Route Parity**: Keep `sidecars/panel/main.mjs` `ROUTES` in strict 1:1 sync with `sidecars/panel/src/backend.ts` handlers (verified by `tests/core/backend.test.ts`).
8. **SkillsTab Switch Semantics**: Header switch toggles `auto` (yellow, left) ↔ `manual` (green, right) when `canSwitchMode`; enable/disable lives in expanded `card-actions`.
9. **Keep Rules & Docs in Sync**: Whenever modifying code, always review whether `AGENTS.md` (and `ARCHITECTURE.md`, `GLOSSARY.md`, `README.md` if affected) needs rule updates—update outdated rules or add new invariants/conventions as needed so project rules stay accurate.

## Branching & Release Workflow

- **`develop`**: Active development and experimental branch. Work on new features/fixes here first.
- **`main`**: Ready-to-install stable release branch (must always include built `sidecars/panel/` artifacts, source, `tests/`, and documentation—never strip `tests/` or docs from `main`). Merge from `develop` into `main` only after `npm test` and `npm run build` pass.


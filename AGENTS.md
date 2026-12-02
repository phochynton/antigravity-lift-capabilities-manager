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
3. **Context Budget Integrity**: Never double-count plugin-bundled Skills or MCPs in total Context Budget calculations. Always sort Context Budget breakdowns and capability lists descending by token usage.
4. **System-Layer Isolation**: Never expose or attempt to mutate `/opt/antigravity/` read-only system resources in user-facing management views.
5. **Global Disable Safety**: Any UI action that disables a `Global` capability must warn the user that it affects all projects.

## Branching & Release Workflow

- **`develop`**: Active development and experimental branch. Work on new features/fixes here first.
- **`main`**: Ready-to-install stable release branch (must always include built `sidecars/panel/` artifacts, source, `tests/`, and documentation—never strip `tests/` or docs from `main`). Merge from `develop` into `main` only after `npm test` and `npm run build` pass.


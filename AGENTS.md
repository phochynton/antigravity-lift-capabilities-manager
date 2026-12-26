# antigravity-lift-capabilities-manager Rules

## Sources of Truth and Sync

- **Approval gate**: Get user approval in chat before editing `AGENTS.md` or docs. State the reason first.
- **Single owner**: Write each fact once in its owner file. Update the owner file when behavior, terms, or design rationale change.
- **Doc style**: Write agent docs in SAE. Use canonical English and Traditional Chinese (Taiwan) terms from `GLOSSARY.md`.
- **Read first**: Read `GLOSSARY.md` for UI, CLI, and doc terms; `ARCHITECTURE.md` for module boundaries, budget invariants, and AGY2 paths; `KNOWN_DESIGN_DECISIONS.md` for runtime contracts and architectural trade-offs; `README.md` for bilingual user docs.
- **Superpowers post-task sync**: Superpowers workflows do not auto-maintain domain docs. After any feature/fix that introduces or changes terms, runtime contracts, or architecture choices, explicitly update `GLOSSARY.md` and/or `KNOWN_DESIGN_DECISIONS.md` (after approval gate).

## Coding Rules

- **Tests**: Add or update Vitest tests in `tests/` for every `src/core/`, `src/hooks/`, `src/mcp/`, or `src/cdp/` behavior change.
- **Architecture guards**: Keep `tests/architecture/invariants.test.ts` green (`src/core/` zero UI imports, single-source `tool-naming.ts`, 1:1 `ROUTES` parity, `/opt/antigravity/` read-only, self-contained `mcp/switcher.html`).
- **Global safety**: Warn before disabling a Global capability because it affects all projects. Warn before switching a user-owned Plugin Skill to `manual`.
- **Fail-closed & security invariants**: `lift-router` fails closed without host `_meta` conversation ID; CDP stays opt-in (`cdpEnabled: false`) on `127.0.0.1` using ShadowDOM + `Runtime.addBinding`; protected Sidecar routes enforce `X-Lift-Token` + loopback `Origin`.
- **SkillsTab switch**: Toggle `auto` (yellow, left) and `manual` (green, right) in the header when `canSwitchMode`. Keep enable/disable inside expanded `card-actions`.
- **AGY2 gotchas**: Follow `ARCHITECTURE.md` paths. Exclude legacy paths, hide `local-mcps` from Plugin lists, and keep `/opt/antigravity/` read-only.

## Workflow and Verification

- **Branches**: Develop features and fixes on `develop`. Merge into `main` only after `npm run verify` passes on both Windows and Ubuntu CI. Keep built `sidecars/panel/`, `hooks/`, `mcp/`, source, `tests/`, and docs on `main`.
- **Doc-only changes**: Skip builds and tests for doc-only edits.

## Completion Criteria

Confirm before finishing:

- For code changes, run `npm run verify` (`tsc --noEmit && npm run build && npm test`) with 0 failures so `sidecars/panel/`, `hooks/cli.mjs`, `mcp/lift_server.mjs`, and `mcp/switcher.html` stay in sync.
- For doc or rule changes, verify single-owner sync (`GLOSSARY.md` / `KNOWN_DESIGN_DECISIONS.md`) and check `git status` and `git diff`.

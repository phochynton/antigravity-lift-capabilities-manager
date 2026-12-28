# Architecture Overview

## Directory Structure

- `src/core/` — Pure domain logic (zero UI dependencies; enforced by `tests/architecture/invariants.test.ts`):
  - `budget.ts`: CJK-aware token estimation, **20,000-token** Context Budget cap, Skill standby/expanded & MCP index/spec breakdown (no double-counting for plugin-bundled items).
  - `skills.ts`: AGY2 Skill scanning (`~/.gemini/config/skills/`, VM `~/.gemini/skills/`, `<project>/.agents/skills/`, `skills.json` read-only entries, `listSystemBuiltinSkills` for read-only overview), frontmatter parsing, invocation mode toggling (`auto` / `manual` including user-owned plugin skills), stashing (`config/disabled-skills/`, `.agents/disabled-skills/`), and `moveSkill`.
  - `plugins.ts`: AGY2 Plugin scanning (`~/.gemini/config/plugins/`, `<project>/.agents/plugins/`), installation, stashing, and `movePlugin`.
  - `mcp.ts`: AGY2 MCP config reading/merging (`~/.gemini/config/mcp_config.json`, active plugin `mcp_config.json`s, `<project>/.agents/plugins/*/mcp_config.json`), legacy project MCP migration (`migrateLegacyProjectMcpsToLocalMcps`), upserting, stashing, and `moveMcpServer` (auto-creates/cleans up `local-mcps/`).
  - `policy.ts`: Cross-process lockfile-safe (`wx` + stale-lock recovery) two-layer policy store (`~/.lift/policy-state.json`) for Project Defaults, 5-minute TTL New-Chat Drafts, and per-`rootConversationId` overrides with corrupt-file backup.
  - `tool-naming.ts`: Single-source AGY2 `call_mcp_tool` (`{ ServerName, ToolName, Arguments }`) and fallback MCP tool-name parser shared by `src/hooks/runtime.ts` and `src/core/mcp-proxy.ts`.
  - `mcp-proxy.ts`: Fail-closed Path B MCP router (`extractHostRootConversationId`, `McpRouterProxy`, `takeoverGlobalMcpConfig`, `restoreGlobalMcpConfig`) with per-upstream timeout/crash isolation.
  - `migration.ts`: Pre-flight scan (`globalConflict`, `hasRelativePaths`, `gitTracked`) and backup-protected migration of legacy project `.agents/plugins/` & `local-mcps/` to Global scope with `rollbackMigration`.
  - `projects.ts`: Antigravity project discovery from `~/.gemini/config/projects/*.json` (UUID `id` primary key, `name`, excluding `sidecar` and `outside-of-project`), `state.vscdb` / `storage.json` / `workspaceStorage`, multi-folder config inheritance detection (`mergeDetectedProjectDirs`), `renameAntigravityProjectJson`, `mountFolderToAntigravityProjectJson`, `unmountFolderFromAntigravityProjectJson`, `compareVersions`, and merged `recordedPaths` + IDE history folder listing.
  - `settings.ts`: Persistent user settings (`~/.lift/settings.json`), `autoOpenOnNewChat` / `cdpEnabled` / `cdpPort`, `recordedHistoryPaths` tracking, i18n locale preference (`auto` / `zh-TW` / `zh-CN` / `en`), plugin version reading, and lock-safe crash-recoverable staged GitHub self-update (`applyPluginUpdate`, `recoverInterruptedPluginUpdate` writing `plugin.json` last).
  - `guard.ts`: Cross-platform case-insensitive, symlink/junction-aware sensitive-path guard (`assertSafeTargetPath`, `assertSafeWriteDestination`, `assertSafeDirectoryTree`) protecting `.ssh`, `.env`, `.git/hooks`, and host hooks while gating plugin-bundled hooks behind explicit confirmation.
  - `environment.ts`: Runtime environment detection (`detectRuntimeEnvironment` for Remote SSH/WSL2 CDP gating), URI parsing (`parseWorkspaceUri` for `file://`, `vscode-remote://`, `antigravity://`), and strict `conversationId` allowlist (`validateConversationId`, `parseConversationIdInfo` for `rc~<device>~<sessionId>`).
  - `ls-client.ts`: Read-only Language Server active-plugin verification (`fetchLsPlugins` via `ANTIGRAVITY_LS_ADDRESS` + `x-codeium-csrf-token`, 1.5s timeout, 10s TTL cache, silent `null` fallback).
  - `telemetry.ts`: Strictly read-only live conversation telemetry (`readConversationTelemetry` via optional dynamic `node:sqlite` + 2 MB bounded `transcript.jsonl` tail-read, turn deduplication, cache hit rate, and `rc~` ownership verification).
  - `i18n.ts`: Shared locale detection and CLI/core localization helpers.
  - `bundle.ts` / `state.ts`: `.antigravity/bundle.json` export/sync (`vendoredRoot: .agents/skills`), Profiles (`~/.lift/profiles/`), project registry, and local secret storage (`~/.lift/secrets.local.json`).
- `src/hooks/` & `hooks/` — AGY2 Lifecycle Hooks (`SessionStart`, `PreInvocation`, `PreToolUse`) bundled to `hooks/cli.mjs` and wired via root `hooks.json`.
- `src/mcp/` & `mcp/` — Combined `lift-router` stdio MCP Proxy + MCP App server (`ui://lift/switcher.html`, `text/html;profile=mcp-app`) bundled to `mcp/lift_server.mjs` + self-contained `mcp/switcher.html` and registered via root `mcp_config.json`.
- `src/cdp/` — Opt-in loopback Electron CDP bridge (`topbar-bridge.ts` with `DevToolsActivePort` dynamic-port auto-discovery + background reconnect, mounting a ShadowDOM Popover left of `...` via `Runtime.addBinding('__liftTopbarRpc')`) and opt-in shortcut/argv provisioning (`provision.ts`).
- `src/cli/` — `lift` CLI (`index.ts`), interactive TUI (`tui.ts`, `@clack/prompts`), and authenticated standalone HTTP + SSE server (`serve.ts` loading `sidecars/panel/backend.mjs` dynamically at runtime).
- `sidecars/panel/` — Dual-entry Antigravity Sidecar (`sidecar.json` registering `/` `AUX_PANE` quick switcher and `/full` `SIDEBAR` Admin Console):
  - `main.mjs`: Sidecar entry serving `/` and `/full`, ephemeral per-boot `X-Lift-Token` + loopback `Origin` guard on protected routes, host `app.config?.conversationId` trust forwarding, and `ROUTES` manifest (1:1 synced with `backend.ts`).
  - `src/backend.ts`: HTTP/RPC API handler (`/api/init`, `/api/resources`, `/api/revision`, `/api/telemetry/conversation`, `/api/switcher/*`, `/api/migration/*`, `/api/cdp/*`, `/api/*/toggle`, `/api/*/move`, `/api/command/run`, `/api/commands/drop-install`, `/api/history/*`, `/api/projects/*`, `/api/bundle/*`, `/api/profiles/*`, `/api/settings/*`, `/api/update/*`).
  - `backend.mjs`: esbuild-bundled ESM output loaded by Antigravity and `lift serve`.
  - `index.html`, `app.js`, `styles.css`: Vite-built React UI bundle.
- `web/` — React 19 + Vite frontend source for both the compact `AuxQuickPane` (`/`), full Sidecar Admin Console (`/full`: `App.tsx`, `Sidebar`, `ContextBudgetBar`, `SkillsTab`, `PluginsTab`, `McpServersTab`, `CommandsTab`, `SyncRemoteTab`, `SettingsTab`), and the shared hierarchical `CapabilitySwitcher.tsx` (`switcher-app.tsx` + `vite.switcher.config.ts` → `mcp/switcher.html`).
- `tests/` — Vitest unit tests (`tests/core/`, `tests/cli/`) and architecture guards (`tests/architecture/invariants.test.ts`).

## Key Design Invariants

*(For runtime contract rationale and trade-offs, see `KNOWN_DESIGN_DECISIONS.md`.)*

1. **System-Layer Filtering**: Keep `/opt/antigravity/` read-only. Exclude its Skills, Plugins, and plugin-bundled MCPs from `/api/resources` so users only manage capabilities they own. Read-only counting in `budget.overview` is permitted.
2. **No Double-Counting in Context Budget**: `buildContextBudget` sums atomic active units (enabled `auto` Skills + enabled MCP servers) against a **20,000-token** cap (Skill standby/expanded vs. MCP index/spec). Sort Context Budget breakdowns and capability lists descending by token usage. Plugin cards display the sum of their bundled items with an explicit note explaining they are not double-counted.
3. **Global Plugins/MCPs & Per-Conversation Isolation**: Plugins and MCP Servers are managed in Global scope (`~/.gemini/config/`); Skills may live in Global or Project scope. Project Defaults inherit into per-`rootConversationId` overrides without a shared `activeContext` race; `lift-router` fails closed when host `_meta` lacks conversation identity.
4. **UUID-Keyed Antigravity Projects & Safe Rename**: Projects discovered from `~/.gemini/config/projects/*.json` use `id` (UUID) as primary key and `name` as display name, allowing multiple projects to share the same `folderUri`. Empty-resource projects are retained as `Inherits Global`. Renaming updates only existing `config/projects/*.json` entries (after warning confirmation) and rejects missing IDs without creating files; pathless projects remain read-only for capability writes.
5. **Capability-Focused Sidebar & Conflict-Safe Mounting**: Switching conversations does not auto-switch the selected project in the Sidecar panel; Lift persistently records used folders (`recordedHistoryPaths`) and displays Skill (green) / Plugin (blue) / MCP (purple) counts + Context Budget %. Mounting a folder resolves Global conflicts in favor of Global and prompts on folder-to-folder conflicts.

## AGY2 Native Directory Conventions

- **Skills**: Global `~/.gemini/config/skills/`, `~/.gemini/skills/` (VM non-builtin), and `~/.gemini/config/disabled-skills/`. Project `<project>/.agents/skills/` and `<project>/.agents/disabled-skills/` (plus `skills.json` `{ entries: [{ path }] }` as `writable: false`). Exclude legacy paths: `~/.agents/skills`, `<project>/.gemini/skills`, `<project>/.agent/skills`, and `~/.lift/disabled/skills`.
- **Plugins**: Global `~/.gemini/config/plugins/` (`config/plugins.json`). Project `<project>/.agents/plugins/` (`.agents/plugins.json`). Hide internal `local-mcps` container plugin from Plugin lists.
- **MCP Servers**: Global `~/.gemini/config/mcp_config.json` (plus `LIFT_MCP_CONFIG`) and active Global plugin `mcp_config.json` files. Project `<project>/.agents/plugins/*/mcp_config.json` only. Auto-create or reuse `local-mcps/` on legacy move/CLI `lift init`, and migrate to Global via `src/core/migration.ts`.

## Build & Verification Pipeline

```bash
npm run build   # tsc -> web Vite (sidecars/panel) -> switcher Vite (mcp/switcher.html) -> esbuild (backend.mjs, hooks/cli.mjs, mcp/lift_server.mjs)
npm test        # vitest run (core + cli + tests/architecture/invariants.test.ts)
npm run verify  # tsc --noEmit && npm run build && npm test (also enforced in Ubuntu + Windows GitHub CI)
```

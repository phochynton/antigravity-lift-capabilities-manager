# Known Design Decisions (KDD)

Concise SAE record of irreversible or non-obvious architectural choices in **Antigravity Lift — Capabilities Manager**. Update this file when changing runtime contracts, isolation boundaries, or security invariants.

## KDD-001: Path B MCP Router Over Per-Conversation `tools/list`
- **Decision**: `lift-router` exposes a fixed 3-tool surface (`lift_open_switcher`, `lift_mcp_discover`, `lift_mcp_call`) rather than mutating `tools/list` per conversation.
- **Reason**: Task 0B live probe confirmed AGY2 shares one stdio MCP server process across conversations and sends empty `params: {}` on `tools/list`. Fixed surface removes dependency on `notifications/tools/list_changed` and keeps standby overhead ~200–300 tokens (discovered schemas still consume active context when called).
- **Owner**: `src/core/mcp-proxy.ts`, `src/mcp/server.ts`.

## KDD-002: Host-Verified `_meta` Identity & Fail-Closed Router
- **Decision**: Read conversation identity exclusively from `params._meta["antigravity.google/root_conversation_id"]` (fallback `antigravity.google/conversation_id`); never trust model-supplied arguments or a shared `activeContext` field. Reject `lift_mcp_discover` / `lift_mcp_call` when host `_meta` is absent.
- **Reason**: Task 0B confirmed AGY2 host natively injects `root_conversation_id` on every `tools/call` for both main chats and subagents, eliminating concurrency races and model forgery.
- **Owner**: `src/core/mcp-proxy.ts`.

## KDD-003: Single-Source AGY2 MCP Tool Naming
- **Decision**: Centralize `call_mcp_tool` (`{ ServerName, ToolName, Arguments }`) and fallback prefix parsing in `src/core/tool-naming.ts`; both `src/hooks/runtime.ts` and `src/core/mcp-proxy.ts` must import it.
- **Reason**: Task 0B revealed AGY2 invokes lazy MCP tools via `toolCall.name === "call_mcp_tool"`. Divergent matchers cause silent bypasses.
- **Guard**: Enforced by `tests/architecture/invariants.test.ts`.

## KDD-004: ShadowDOM + CDP Binding Over Host `<iframe>` (Opt-In)
- **Decision**: Desktop topbar popover mounts inside an isolated ShadowDOM container left of `...` and talks to Sidecar via CDP `Runtime.addBinding('__liftTopbarRpc')`. CDP defaults to `cdpEnabled: false` and silently degrades to `'unavailable'`.
- **Reason**: Electron host CSP blocks external `127.0.0.1` iframes, and default AGY2 installations do not expose port `9222`. Remote/Mobile use the identical MCP App (`ui://lift/switcher.html`).
- **Owner**: `src/cdp/topbar-bridge.ts`, `web/src/components/CapabilitySwitcher.tsx`.

## KDD-005: Cross-Process Lockfile, Corrupt Backup & Draft TTL
- **Decision**: Serialize writes to `~/.lift/policy-state.json` via exclusive `wx` lockfile with stale-lock recovery; back up malformed JSON to `*.corrupt.<ts>.json` before fresh init; expire new-chat drafts after 5 minutes and refuse binding if transcript has prior turns.
- **Reason**: Hooks, MCP Router, and Sidecar run in separate processes; bare atomic rename loses concurrent updates, and resumed sessions must not consume a new-chat draft.
- **Owner**: `src/core/policy.ts`.

## KDD-006: Global-Only Plugins/MCPs with Backup-Protected Migration
- **Decision**: Store user Plugins and MCP Servers in Global scope (`~/.gemini/config/`); allow Skills in Global or Project scope. Legacy project `.agents/plugins/` and `local-mcps/` migrate via `migrateProjectAssetsToGlobal` with mandatory `projectId`, conflict/relative-path/Git pre-flight scan, snapshot backup, and `rollbackMigration`.
- **Reason**: Prevents duplicate per-project MCP/Plugin copies while protecting existing project repos from unrecoverable mutations.
- **Owner**: `src/core/migration.ts`.

## KDD-007: Ephemeral Local Token & Loopback Origin Auth on Sidecar APIs
- **Decision**: Guard `/api/switcher/*`, `/api/migration/*`, `/api/cdp/*`, `/api/telemetry/*`, and `/api/command/run` with per-boot random `X-Lift-Token` (accepting Sidecar IPC `_liftToken` body fallback when `window.sidecar.fetch` strips custom headers) and `Origin` validation allowing loopback (`127.0.0.1`, `localhost`, `[::1]`), `sidecar://`, `vscode-webview://`, and token-verified `null` origins.
- **Reason**: Prevents cross-origin local browser tabs from mutating Lift policy, triggering migrations, or invoking commands while remaining compatible with Electron/VS Code Webview sidecar IPC.
- **Owner**: `sidecars/panel/src/backend.ts`, `sidecars/panel/main.mjs`.

## KDD-008: Dual-Entry Sidecar (`AUX_PANE` + `SIDEBAR`) & Backend-Verified Write Identity
- **Decision**: Register `/` (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`, compact `AuxQuickPane`) and `/full` (`SIDECAR_UI_ENTRYPOINT_SIDEBAR`, full Admin Console) in `sidecar.json`. Separate display identity (`app.config.conversationId` > `window.sidecar.conversationId` > `?conversationId=`) from write identity; per-conversation mutations require backend-trusted host identity (`app.config.conversationId`, MCP `_meta`, or Hook `stdin`) and fail closed (`403`) without it.
- **Reason**: Keeps narrow `AUX_PANE` uncluttered while preventing untrusted URL params or standalone browsers from mutating another conversation's policy.
- **Owner**: `sidecars/panel/sidecar.json`, `sidecars/panel/main.mjs`, `sidecars/panel/src/backend.ts`, `web/src/routing.ts`.

## KDD-009: Authenticated `lift serve` Session/CSRF Isolation & Dynamic Backend Loading
- **Decision**: `lift serve` separates startup `bootstrapToken` from per-session `csrfToken` bound to an `HttpOnly; SameSite=Strict` cookie (12h TTL, in-memory), enforces `Host`/`Origin` allowlists (supporting `--allowed-host` and SSH `-L` port forwarding), streams SSE on `GET /events`, and dynamically loads `sidecars/panel/backend.mjs` via `pathToFileURL`.
- **Reason**: Enables headless VM and Tailscale/SSH-tunnel access without leaking tokens to unauthenticated requests or violating `tsconfig.json` `rootDir: "src"`.
- **Owner**: `src/cli/serve.ts`, `package.json`.

## KDD-010: Lock-Safe Staged Self-Update & Symlink-Aware Path Guard
- **Decision**: Stage git updates under `.git/lift-update.lock` + `.git/lift-update-in-progress.json` using `--no-overlay` excluding `plugin.json`, writing `plugin.json` last before `git reset --soft` (with CRLF-safe rollback without `git clean -fd`). Guard all file writes with `assertSafeWriteDestination` / `assertSafeDirectoryTree` (blocking `.ssh`, `.env`, `.git/hooks`, escaping symlinks/junctions, and unconfirmed plugin hooks).
- **Reason**: Prevents Antigravity hot-reload mid-update, protects user files during crash recovery, and blocks symlink/junction escapes on Windows and POSIX.
- **Owner**: `src/core/settings.ts`, `src/core/guard.ts`.

## KDD-011: Strictly Read-Only Live Telemetry & Windows Plugin Disable Fallback
- **Decision**: Read live conversation telemetry via optional dynamic `node:sqlite` (`{ readOnly: true }`) and bounded 2 MB `transcript.jsonl` tail-reads with strict `conversationId` allowlist and `rc~` ownership verification. When Windows directory locks (`EPERM`/`EBUSY`/`EACCES`) block stashing a Global plugin, fall back to Antigravity's native `~/.gemini/config/config.json` `plugins.<name>.enabled = false`.
- **Reason**: Preserves `engines.node >= 22.0.0` compatibility without mutating host DBs, prevents cross-device `rc~` leakage, and avoids Windows `EPERM` failures when disabling active plugins.
- **Owner**: `src/core/telemetry.ts`, `src/core/plugins.ts`.

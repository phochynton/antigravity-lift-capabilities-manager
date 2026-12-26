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
- **Decision**: Guard `/api/switcher/*`, `/api/migration/*`, and `/api/cdp/*` with per-boot random `X-Lift-Token` and loopback `Origin` (`127.0.0.1`, `localhost`, `sidecar://`) validation.
- **Reason**: Prevents cross-origin local browser tabs from mutating Lift policy or triggering migrations.
- **Owner**: `sidecars/panel/src/backend.ts`, `sidecars/panel/main.mjs`.

# Antigravity Lift v2 — Per-Conversation Hierarchical Switcher Spec

**Date:** 2026-12-26  
**Branch:** `develop`  
**Architecture:** Full C2 (Task 0B Echo-MCP Live Gate → Dual-Track ShadowDOM CDP Topbar + MCP App `ui://` + Lifecycle Hooks + Fail-Closed Lift MCP Router Proxy)

## 1. Goals

1. **Global Plugins & MCPs, Flexible Skills**: User-managed Plugins and MCP Servers live in Global scope (`~/.gemini/config/`). Skills may live in Global (`~/.gemini/config/skills/`) or Project (`<project>/.agents/skills/`) scope.
2. **Two-Layer Inheritance**: Each Project stores a **Project Default** capability toggle state. Every new conversation inherits its Project Default and can independently override toggles (**Per-Conversation Isolation**) without affecting concurrent conversations.
3. **Identical Dual-Track Entrypoints**:
   - **Desktop Topbar Button**: Placed left of the top-right `...` (3-dot) menu via opt-in Electron CDP injection, rendering the Popover in an isolated **ShadowDOM** backed by CDP `Runtime.addBinding('__liftTopbarRpc')` (no host `<iframe>`, avoiding Electron CSP blocks). Auto-opens on a **blank new conversation** and auto-closes on typing or outside click (configurable in Settings).
   - **`/lift` In-Chat UI**: Invoking `/lift` calls `lift_open_switcher`, rendering the exact same hierarchical switcher UI via an AGY2 **MCP App (`ui://lift/switcher.html`)** with text fallback, giving full parity on **Remote** and **Mobile**.
4. **Silent CDP Fallback**: When CDP is unavailable or disabled (`cdpEnabled: false` default), Lift silently degrades without errors, keeping Sidecar + `/lift` MCP App functional, and offers an opt-in CDP setup guide with an explicit local-security warning in Sidecar Settings.
5. **Sidecar as Admin Console**: Clicking the gear (Settings) icon opens the full Sidecar panel for install/remove/edit, Project Defaults, Profiles/Bundles, Context Budget overview, Settings, and backup-protected migration of legacy project Plugins/MCPs into Global scope.

## 2. Hierarchical Switcher UI Spec

- **Header**: Live **Context Budget** bar (20,000-token cap, no double-counting) + Settings gear button (opens Sidecar).
- **Collapsible Sections**:
  1. **Skills**: Sub-grouped into **Project** and **Global**; writable Skills support `auto`, `manual` (0 standby tokens), and `off`.
  2. **Plugins** (Global): Expandable to view and fine-tune bundled Skills and MCP Servers (un-relocated Plugin MCPs are labeled `Unmanaged`).
  3. **MCP Servers** (standalone Global MCPs): Toggle `on` / `off`.
- **Dirty Footer**: Edits apply immediately to the active conversation (or pre-first-message Draft). When dirty vs. Project Default, shows **Apply as Project Default** (`套用為 Project 預設`) and **Reset to Default** (`重設為預設`).

## 3. Runtime Isolation, Honesty & Data Model

- **Path B MCP Routing (Fail-Closed, Native `_meta` Identity)**:
  - `lift-router` exposes 3 model-visible tools: `lift_open_switcher`, `lift_mcp_discover`, `lift_mcp_call` (fixed ~200–300 standby tokens; discovered schemas consume active context when called — never claimed as 0 total tokens).
  - **Host-Verified Identity (Unforgeable)**: AGY2 natively injects `params._meta["antigravity.google/root_conversation_id"]` on every `tools/call` (both main conversation and subagents). `lift-router` reads `_meta` directly, ignores any model-supplied identity args, and **fails closed** if `_meta` lacks a conversation ID.
  - **`PreToolUse` Guardrail**: Matches AGY2's `call_mcp_tool` (`args: { ServerName, ToolName, Arguments }`) to deny disabled servers/plugins and enforce optional per-`serverId.toolName` `decision: "ask"` permission granularity.
  - **MCP App Identity Handoff**: `lift_open_switcher` reads `params._meta["antigravity.google/root_conversation_id"]` and returns it in `structuredContent` to the MCP App UI, which passes it back on `lift_app_*` calls.
- **Managed Upstream Takeover & Rollback**:
  - Enabling Router mode backs up `~/.gemini/config/mcp_config.json` (and opted-in Plugin `mcp_config.json`s) to `~/.lift/backups/`, moves upstream servers into `~/.lift/mcp-upstreams.json` (excluding `lift-router`), and rewrites `~/.gemini/config/mcp_config.json` to register only `lift-router`, with full rollback.
- **Skill & Plugin Isolation Honesty**:
  - Switching Skills to `manual` on disk affects all conversations and can dirty Git in project repos; Lift backs up original frontmatter before modifying and never silently mutates Git-tracked project Skills without consent.
  - `PreToolUse` blocking `read_file`, `view_file`, `grep_search`, `find_by_name`, and `run_command` on `off` Skill paths is a **misuse guardrail**, not a hard security sandbox.
  - Per-conversation Plugin `off` isolates bundled tools & Skills; native Plugin UI/Hooks unload only when disabled globally.
- **Cross-Process Safe Policy Store (`~/.lift/policy-state.json`)**:
  - **No `activeContext` field** (eliminating shared-state concurrency races).
  - Exclusive lockfile (`policy-state.json.lock`, `wx` + retry + stale-lock recovery) wraps all read-modify-write updates.
  - Corrupt JSON is backed up to `policy-state.corrupt.<ts>.json` before fresh initialization.
  - `draftOverrides[projectId]` stores `{ layer, createdAt, ttlMs: 300_000 }`; bound on `SessionStart` only if `rootConversationId` has no existing override, transcript has 0 prior user turns, and draft is within TTL.

## 4. Security & Invariants

- **Local Auth**: Desktop Topbar uses CDP `Runtime.addBinding('__liftTopbarRpc')` (no cross-origin HTTP). Sidecar internal `/api/switcher/*`, `/api/migration/*`, `/api/cdp/*` require ephemeral per-boot `X-Lift-Token` + loopback `Origin`/`Host` checks.
- **CDP Opt-In**: Loopback `127.0.0.1` only, `cdpEnabled: false` by default, explicit local-security warning before enabling.
- **System Isolation & Route Parity**: Never mutate `/opt/antigravity/`; never double-count plugin-bundled items; keep `sidecars/panel/main.mjs` `ROUTES` 1:1 synced with `sidecars/panel/src/backend.ts`; persist MCP App edits eagerly via `app.callServerTool`.

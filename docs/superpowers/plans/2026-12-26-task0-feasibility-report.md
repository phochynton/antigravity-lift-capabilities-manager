# Task 0 — Live AGY2 Feasibility Verification Report

**Date:** 2026-12-26  
**Branch:** `develop`  
**Gate Status:** ✅ **PASSED** — All 4 Task 0B live Echo-MCP + Log-Hook probes succeeded in a fresh Antigravity 2.0 conversation (main chat + `self` subagent). **Task 2 & Task 3 are UNBLOCKED.**  
**Related Spec:** [2026-12-26-lift-v2-per-conversation-switcher.md](../specs/2026-12-26-lift-v2-per-conversation-switcher.md)  
**Related Plan:** [2026-12-26-lift-v2-per-conversation-switcher.md](./2026-12-26-lift-v2-per-conversation-switcher.md)

---

## Live Task 0B Verification Matrix (All Passed)

| # | Verification Item | Status | Verified Live Evidence |
| :--- | :--- | :---: | :--- |
| **1** | `PreToolUse` on MCP tools & exact `toolCall.name` | ✅ **PASSED** | Fires with `toolCall.name === "call_mcp_tool"` and `toolCall.args === { ServerName, ToolName, Arguments }` (lazy-loaded MCPs). |
| **2** | Unforgeable conversation ID on MCP `tools/call` | ✅ **PASSED (Native `_meta`)** | AGY2 host **natively injects** `params._meta["antigravity.google/root_conversation_id"]` (plus `conversation_id` & `parent_conversation_id`) on every `tools/call`. Model cannot forge `_meta`; `lift-router` reads `_meta` directly and fails closed if absent (no Hook `overwrite` hack needed!). |
| **3** | Root conversation ID in main chat & subagent | ✅ **PASSED** | Main chat (`a9789b51-...`) and `self` subagent (`1ba3b8c4-...`) BOTH received identical `rootConversationId: "a9789b51-..."` in Hook payloads AND identical `params._meta["antigravity.google/root_conversation_id"]: "a9789b51-..."` in MCP `tools/call`. |
| **4** | MCP App (`ui://`) conversation ID handoff | ✅ **PASSED** | `task0b_open_app` received `params._meta["antigravity.google/root_conversation_id"]` natively and immediately triggered `resources/read` (`ui://task0b/probe.html`). `lift_open_switcher` returns this host-verified `rootConversationId` in `structuredContent` to the UI. |
| **5** | Shared MCP process & `tools/list` scoping | ✅ **Path B Confirmed** | Single stdio PID (`28920`) served both main chat and subagent; `tools/list` had empty `params: {}`. Confirms **Path B** (`lift_mcp_discover` + `lift_mcp_call` + `lift_open_switcher`) is the exact right architecture. |
| **6** | Desktop CDP default state & Host CSP | ✅ **Verified Live / Ref** | `127.0.0.1:9222` closed by default; `DevToolsActivePort` absent; host CSP blocks external `<iframe>` → **ShadowDOM + CDP `Runtime.addBinding('__liftTopbarRpc')`**. |

---

## Raw Evidence Excerpts (Captured 2026-12-26T12:09Z)

### A. Hook `PreToolUse` on MCP Call (`hook-events.jsonl`)
```json
{
  "hookEventName": "PreToolUse",
  "conversationId": "a9789b51-ed6d-4e67-bd6a-c8019bcde5e2",
  "rootConversationId": "a9789b51-ed6d-4e67-bd6a-c8019bcde5e2",
  "toolCallName": "call_mcp_tool",
  "toolCallArgs": {
    "ServerName": "task0b-echo",
    "ToolName": "task0b_echo",
    "Arguments": { "_liftRootConversationId": "FORGED_BY_MODEL", "message": "main-test" }
  }
}
```

### B. Subagent Hook & MCP `tools/call` (`mcp-server.jsonl`, PID `28920`)
```json
{
  "pid": 28920,
  "method": "tools/call",
  "params": {
    "_meta": {
      "antigravity.google/conversation_id": "1ba3b8c4-a098-4631-934f-7e33c6d376af",
      "antigravity.google/parent_conversation_id": "a9789b51-ed6d-4e67-bd6a-c8019bcde5e2",
      "antigravity.google/root_conversation_id": "a9789b51-ed6d-4e67-bd6a-c8019bcde5e2"
    },
    "name": "task0b_echo",
    "arguments": { "message": "subagent-test" }
  }
}
```

---

## Locked Implementation Contracts for Tasks 2 & 3

1. **`src/core/tool-naming.ts` & `src/hooks/runtime.ts` (Task 2)**:
   - Match `toolCall.name === "call_mcp_tool"` using `args.ServerName`, `args.ToolName`, and `args.Arguments` (plus fallback support for direct `mcp_<server>_<tool>` / `<server>__<tool>`).
   - Resolve root conversation strictly via `payload.rootConversationId || payload.parentConversationId || payload.conversationId`.
2. **`src/core/mcp-proxy.ts` & `src/mcp/server.ts` (Task 3)**:
   - Extract `rootConversationId` directly from `req.params._meta["antigravity.google/root_conversation_id"]` (falling back to `antigravity.google/conversation_id` only if root is absent, **never** trusting model-supplied `arguments`).
   - **Fail closed**: reject `lift_mcp_discover` / `lift_mcp_call` when host `_meta` lacks conversation identity.
   - `lift_open_switcher` returns host-verified `rootConversationId` in `structuredContent` for the MCP App UI.

**Cleanup Verified:** `~/.gemini/config/mcp_config.json` restored to `{ "mcpServers": {} }` and temporary `.agents/hooks.json` removed.

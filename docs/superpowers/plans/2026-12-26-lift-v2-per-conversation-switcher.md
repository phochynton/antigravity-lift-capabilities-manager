# Antigravity Lift v2 — Per-Conversation Hierarchical Switcher Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Lift v2's dual-track hierarchical capability switcher (Desktop ShadowDOM topbar button left of `...` + identical `/lift` MCP App) backed by per-conversation Lifecycle Hooks and a fail-closed Lift MCP Router Proxy, with Global-only Plugins/MCPs, Global-or-Project Skills, and Project Default → Conversation Override inheritance.

**Architecture:** Task 0B validates the 4 live Echo-MCP + Log-Hook runtime contracts before Task 2 & Task 3 begin; Task 1 (pure lockfile-safe policy engine without `activeContext`) can execute immediately. Runtime isolation uses Path B (`lift_mcp_discover` + `lift_mcp_call` + `PreToolUse` unconditional `_lift*` overwrite + fail-closed Router), while a shared React `CapabilitySwitcher` builds into both the ShadowDOM CDP Popover (using `Runtime.addBinding`) and `ui://lift/switcher.html`.

**Tech Stack:** TypeScript 5.8 (Node >= 22 ESM), React 19 + Vite, esbuild, Vitest 3.1, `@modelcontextprotocol/ext-apps`, native Node HTTP/WebSocket for Electron CDP.

**Spec:** [2026-12-26-lift-v2-per-conversation-switcher.md](../specs/2026-12-26-lift-v2-per-conversation-switcher.md)  
**Feasibility Gate:** [2026-12-26-task0-feasibility-report.md](./2026-12-26-task0-feasibility-report.md)

## Global Constraints

- **Node & Module Format:** Node `>=22.0.0`, ESM (`"type": "module"`).
- **Context Budget Cap:** `20,000` tokens; enabled `auto` Skills + enabled MCP servers; never double-count plugin-bundled items; report standby vs. discovered MCP schema tokens honestly.
- **System Isolation:** Keep `/opt/antigravity/` strictly read-only; hide internal `local-mcps` from Plugin lists.
- **Route Parity & Local Auth:** `sidecars/panel/main.mjs` `ROUTES` must stay 1:1 synced with `sidecars/panel/src/backend.ts` (verified by `tests/core/backend.test.ts`); Sidecar `/api/switcher/*`, `/api/migration/*`, `/api/cdp/*` require ephemeral `X-Lift-Token` + loopback `Origin`/`Host`.
- **Gate Discipline:** Task 1 may proceed now; **Task 2 & Task 3 MUST NOT start until Task 0B probes 1–4 pass live**.

## Review Focus

1. **Cross-process write race, corrupted JSON backup & stale IDs:** Concurrent writes serialize via lockfile (`updatePolicyState`); corrupt JSON is backed up to `policy.corrupt.<ts>.json`; stale IDs absent from live inventory never trigger `isDirty` (pinned in Task 1).
2. **Draft misbinding, subagent inheritance, `_lift*` forgery & multi-tool Skill guardrail:** Existing/resumed conversations or expired drafts (> 5 min) never consume a draft; subagents inherit `rootConversationId`; `PreToolUse` unconditionally overwrites model-supplied `_lift*` args and blocks `read_file`/`view_file`/`grep_search`/`find_by_name`/`run_command` on `off` Skill paths (pinned in Task 2).
3. **Fail-closed Router, Global + Plugin MCP takeover & crash isolation:** `lift-router` rejects calls missing `_liftRootConversationId`; takeover backs up and relocates Global & opted-in Plugin MCPs while excluding `lift-router`; crashed/hung upstreams never hang `discover` (pinned in Task 3).
4. **Legacy migration safety:** `migrateProjectAssetsToGlobal(projectId, projectDir, opts)` requires explicit `projectId`, backs up before moving with `rollbackMigration`, flags `globalConflict`/`hasRelativePaths`/`gitTracked`, and never silently overwrites Global conflicts (pinned in Task 4).
5. **CDP opt-in security, ShadowDOM CSP safety & real DOM idempotency:** Unreachable or disabled CDP silently degrades; ShadowDOM Popover communicates via `Runtime.addBinding('__liftTopbarRpc')` (no host iframe); DOM harness verifies 1 button on double-mount, safe no-op on missing `...`, auto-open only on blank new chat, auto-close on typing/outside click (pinned in Task 7).

---

### Task 0B: Live Echo-MCP + Log-Hook Probe Gate (Blocks Task 2 & Task 3)

**Files:**
- Scratch probe kit (outside repo): `<artifactDir>/scratch/task0b-probe/echo-mcp.mjs` & `log-hook.mjs`
- Modify: `docs/superpowers/plans/2026-12-26-task0-feasibility-report.md` (flip Gate Status from `CONDITIONAL PASS` to `PASSED`)

- [ ] **Step 1: Register temporary Echo MCP server + Log Hook and start a NEW conversation**
- [ ] **Step 2: Call Echo MCP tool in main conversation AND via a subagent; verify all 4 criteria**
  1. `PreToolUse` fires on MCP tool call and logs exact `toolCall.name`.
  2. `PreToolUse` `overwrite` mutates MCP args (and overwrites model-supplied `_liftRootConversationId`).
  3. Payload reliably identifies root conversation in both main conversation and subagent.
  4. `lift_open_switcher` receives injected `_liftRootConversationId` and passes it via `structuredContent` to MCP App UI.
- [ ] **Step 3: Clean up temporary probe entries, record raw verified evidence in Task 0 report, and commit**

---

### Task 1: Cross-Process-Safe Two-Layer Policy & Draft State Engine (Ready Now)

**Files:**
- Create: `src/core/policy.ts`
- Test: `tests/core/policy.test.ts`

**Interfaces:**
- Produces:
  - `export type SkillPolicyState = 'auto' | 'manual' | 'off';`
  - `export type TogglePolicyState = 'on' | 'off';`
  - `export interface PolicyLayer { skills: Record<string, SkillPolicyState>; plugins: Record<string, TogglePolicyState>; mcps: Record<string, TogglePolicyState>; }`
  - `export interface DraftEntry { layer: PolicyLayer; createdAt: string; ttlMs: number; }`
  - `export interface PolicyStateFile { version: 1; projectDefaults: Record<string, PolicyLayer>; draftOverrides: Record<string, DraftEntry>; conversationOverrides: Record<string, PolicyLayer>; }` *(no `activeContext`)*
  - `export function loadPolicyState(statePath?: string): PolicyStateFile`
  - `export function updatePolicyState<T>(mutator: (state: PolicyStateFile) => { state: PolicyStateFile; result: T }, statePath?: string): T`
  - `export function resolveEffectivePolicy(state: PolicyStateFile, projectId: string, conversationId: string | null, inventory: PolicyInventory): EffectivePolicyResult`
  - `export function setTargetItemState(...)`, `applyConversationToProjectDefault(...)`, `resetConversationToProjectDefault(...)`, `bindDraftToConversation(...)`

- [ ] **Step 1: Write failing unit tests in `tests/core/policy.test.ts`** (inheritance, stale ID ignored, corrupt JSON backup + lockfile serialization, draft anti-misbinding for prior-turn/existing/expired, reset).
- [ ] **Step 2: Run `npx vitest run tests/core/policy.test.ts`** (verify FAIL).
- [ ] **Step 3: Implement `src/core/policy.ts`** (exclusive `wx` lockfile with backoff & stale-lock recovery, corrupt-file backup before fresh init, atomic temp+rename write, immutable transforms).
- [ ] **Step 4: Run `npx vitest run tests/core/policy.test.ts`** (verify PASS).
- [ ] **Step 5: Commit** `feat(core): add lockfile-safe two-layer policy engine with draft TTL and corrupt backup`.

---

### Task 2: Canonical Tool Naming & Lifecycle Hook Runtime *(Blocked by Task 0B)*

**Files:**
- Create: `src/core/tool-naming.ts`, `src/hooks/runtime.ts`, `src/hooks/cli.ts`, `hooks.json`
- Test: `tests/core/tool-naming.test.ts`, `tests/core/hooks-runtime.test.ts`

- [ ] **Step 1–5 (TDD)**: Implement canonical `parseMcpToolCall` using Task 0B's verified MCP tool prefix; `SessionStart` draft binding (only on 0-prior-turn conversations) + `auto` Skill injection; `PreToolUse` unconditional `_liftRootConversationId`/`_liftProjectId` `overwrite` on `lift_mcp_discover`, `lift_mcp_call`, and `lift_open_switcher`, `decision: "deny"` on disabled servers/plugins/Skill paths (`read_file`/`view_file`/`grep_search`/`find_by_name`/`run_command`), and optional per-tool `decision: "ask"` granularity; fail-open CLI wrapper.

---

### Task 3: Fail-Closed Lift MCP Router Proxy & MCP App Server *(Blocked by Task 0B)*

**Files:**
- Create: `src/core/mcp-proxy.ts`, `src/mcp/server.ts`, `mcp_config.json`
- Test: `tests/core/mcp-proxy.test.ts`

- [ ] **Step 1–5 (TDD)**: Implement `takeoverGlobalMcpConfig` / `restoreGlobalMcpConfig` (covering Global `mcp_config.json` + opted-in Plugin `mcp_config.json`, excluding `lift-router`), fail-closed `McpRouterProxy` (rejects calls missing `_liftRootConversationId`, isolates crashed/timed-out upstreams), and `src/mcp/server.ts` serving `ui://lift/switcher.html`, `lift_open_switcher` (returning `rootConversationId` in `structuredContent`), app-only `lift_app_*` tools, and `lift_mcp_discover` / `lift_mcp_call`.

---

### Task 4: Backup-Protected Legacy Project Plugin/MCP Migration

**Files:**
- Create: `src/core/migration.ts`
- Test: `tests/core/migration.test.ts`

- [ ] **Step 1–5 (TDD)**: Implement `scanLegacyProjectAssets(projectId, projectDir, globalConfigDir)` (flagging `globalConflict`, `hasRelativePaths`, `gitTracked`), `migrateProjectAssetsToGlobal(projectId, projectDir, opts)` (with backup snapshot + `projectDefaults[projectId]` update via `updatePolicyState`), and `rollbackMigration(backupPath)`.

---

### Task 5: Sidecar Backend API, Internal Auth Middleware & Route Parity

**Files:**
- Modify: `src/core/settings.ts`, `sidecars/panel/src/backend.ts`, `sidecars/panel/main.mjs`, `tests/core/backend.test.ts`

- [ ] **Step 1–5 (TDD)**: Add `autoOpenOnNewChat` (`true`), `cdpEnabled` (`false`), `cdpPort` (`9222`); guard `/api/switcher/*`, `/api/migration/*`, `/api/cdp/*` with per-boot ephemeral `X-Lift-Token` + loopback `Origin`/`Host` (Sidecar internal only; Topbar uses CDP binding instead of HTTP); maintain 1:1 `ROUTES` parity.

---

### Task 6: Shared Hierarchical Switcher UI & Dual Targets (MCP App + ShadowDOM Bundle)

**Files:**
- Create: `web/src/components/CapabilitySwitcher.tsx`, `web/src/switcher-app.tsx`, `web/switcher.html`, `web/vite.switcher.config.ts`, `web/src/topbar-shadow.tsx`, `web/vite.topbar.config.ts`
- Modify: `web/package.json`, `web/src/i18n.ts`

- [ ] **Step 1–4**: Build `CapabilitySwitcher` into (a) single-file `mcp/switcher.html` (`@modelcontextprotocol/ext-apps`, receiving `rootConversationId` from `lift_open_switcher`'s `structuredContent` and persisting eagerly via `app.callServerTool`), and (b) `cdp/topbar-bundle.js` for ShadowDOM mounting via `__liftTopbarRpc`.

---

### Task 7: Opt-In Electron CDP ShadowDOM Topbar Bridge

**Files:**
- Create: `src/cdp/topbar-bridge.ts`, `src/cdp/injected-topbar.js`
- Modify: `sidecars/panel/main.mjs`
- Test: `tests/core/cdp-bridge.test.ts`

- [ ] **Step 1–5 (TDD)**: Implement loopback-only `TopbarBridge` (`cdpEnabled: false` default, silent fallback to `'unavailable'`), CDP `Runtime.addBinding('__liftTopbarRpc')`, and `mountLiftTopbar(doc, opts)` tested in a DOM harness for 1-button idempotency, missing `...` no-op, blank new-chat auto-open, and typing/outside-click auto-close.

---

### Task 8: Sidecar Admin Console Updates & `/lift` Skill Integration

**Files:**
- Modify: `web/src/App.tsx`, `web/src/components/SettingsTab.tsx`, `web/src/api.ts`, `skills/lift/SKILL.md`

- [ ] **Step 1–4**: Add guarded migration banner (showing conflicts/relative-paths/Git warnings + rollback), opt-in CDP settings card (with explicit local-security warning), and update `skills/lift/SKILL.md` for `lift_open_switcher` + CLI fallback.

---

### Task 9: Unified Build Pipeline & Full Verification

**Files:**
- Modify: `package.json` (`scripts.build`)

- [ ] **Step 1–3**: Wire unified build (`tsc`, Sidecar Vite, MCP App Vite, ShadowDOM Topbar Vite, esbuild for `backend.mjs`, `hooks/cli.mjs`, `mcp/lift_server.mjs`), run `npm run build` and `npm test` with 0 failures, and commit.

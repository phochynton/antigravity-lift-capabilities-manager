# Antigravity Lift 8-Capability Ecosystem Upgrade Implementation Plan (Rev 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade `antigravity-lift-capabilities-manager` across 3 phases with sensitive-path guards, lock-safe crash-recoverable `plugin.json`-last updates, dual-entry Sidecar (`AUX_PANE` `/` + `SIDEBAR` `/full`), native conversation/LS detection, read-only live telemetry, Remote SSH/WSL2 degradation, authenticated `lift serve` + SSE, and fail-closed mobile `/lift` commands.

**Architecture:** Four pure zero-UI domain modules (`src/core/guard.ts`, `src/core/environment.ts`, `src/core/ls-client.ts`, `src/core/telemetry.ts`) feed a single shared backend dispatcher (`sidecars/panel/src/backend.ts` → built `sidecars/panel/backend.mjs`), one Vite frontend bundle (`web/` switching between `AuxQuickPane` at `/` and full `App` at `/full`), and an authenticated `node:http` standalone server (`src/cli/serve.ts` loading `sidecars/panel/backend.mjs` dynamically to respect `tsconfig.json` `rootDir: "src"`).

**Tech Stack:** TypeScript 5.8 (`rootDir: "src"`), Node.js `>=22.0.0` (native `node:http`, `node:crypto`, optional dynamic `node:sqlite`), React 19 + Vite 6, esbuild, Vitest 3. Zero new runtime npm dependencies.

**Spec:** [2026-12-27-lift-ref-upgrades-design.md](file:///c:/Users/tungl/.gemini/antigravity/scratch/antigravity-lift-capabilities-manager/docs/superpowers/specs/2026-12-27-lift-ref-upgrades-design.md) (Rev 3)

## Global Constraints

- `package.json` keeps `engines.node >= 22.0.0` with zero new runtime npm dependencies; `"files"` includes `"sidecars/panel"` so `lift serve` works in published packages.
- `src/core/*` must have zero imports from `web/`, `sidecars/`, `react`, or `sidecar_sdk` (enforced by `tests/architecture/invariants.test.ts`).
- `src/cli/*` must compile under `tsconfig.json` (`rootDir: "src"`); `src/cli/serve.ts` loads `sidecars/panel/backend.mjs` via dynamic `import(pathToFileURL(...).href)` at runtime.
- `sidecars/panel/main.mjs` `ROUTES` array and `sidecars/panel/src/backend.ts` `switch (pathname)` cases must stay in 1:1 parity for all `/api/*` routes.
- Never write to `/opt/antigravity/` or open Antigravity conversation SQLite DBs in read-write mode (`readOnly: true` only).
- `lift-router` 3-tool MCP surface (`KDD-001`) and fail-closed `_meta` isolation (`KDD-002`) remain unchanged.
- All code changes must pass `npm run verify` (`tsc --noEmit && npm run build && npm test`) on Windows and Ubuntu with 0 failures.

## Review Focus

1. **Windows junction / symlink TOCTOU & per-file archive escape**: A symlink or junction inside a skill/plugin directory or at the final write destination pointing to `~/.ssh` or `.env` must be caught both pre-flight (case-insensitively on ALL OSes) and immediately before write (pinned in Task 1).
2. **Concurrent or killed mid-update process**: A live update holds `.git/lift-update.lock` (PID-checked) so `/api/init` never resets an active update; a killed update with stale `.git/index.lock` or untracked staged files recovers cleanly without clobbering subsequent user commits or unrelated untracked files (pinned in Task 2).
3. **Host `conversationId` runtime contract & spoofed URL IDs**: Verify `app.config.conversationId` vs. `window.sidecar.conversationId` live behavior before wiring write gating; protect `/api/command/run`; determine chat/panel/CLI caller context server-side only (pinned in Tasks 6 & 9).
4. **Cross-device `rc~` collision & huge/corrupt transcript**: Two devices sharing `<sessionId>` (`rc~phoneA~sess1` vs `rc~phoneB~sess1`) must never leak each other's telemetry; >2 MB transcripts and missing `node:sqlite` must degrade cleanly (pinned in Task 5).
5. **Unauthenticated `lift serve` HTML/API/SSE, TTL expiry & DNS rebinding**: Unauthenticated requests get `401` with `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, zero token leakage; expired/restarted sessions fail `401`; wrong `Host`/`Origin` get `403`, while SSH `-L` and `--allowed-host` pass (pinned in Task 8).

---

## Phase 1: Security Guard & Lock-Safe Crash-Recoverable Update

### Task 1: Symlink-Aware Sensitive-Path Guard + Hook Confirmation Gate (`src/core/guard.ts`)

**Files:**
- Create: `src/core/guard.ts`
- Modify: `src/core/skills.ts` (`installSkillFromLocal`)
- Modify: `src/core/plugins.ts` (`installPluginFromSource`, add `allowPluginHooks?: boolean`)
- Modify: `src/core/agents-sync.ts` (`syncAgentsDirectory`)
- Modify: `src/cli/index.ts` (add `--allow-hooks` option on `lift add plugin`)
- Modify: `sidecars/panel/src/backend.ts` (`/api/commands/drop-install`, `/api/plugins/install`)
- Test: `tests/core/guard.test.ts`

**Interfaces:**
- Produces:
  - `export interface SafePathOptions { allowPluginHooks?: boolean; pluginTargetRoot?: string; liftPluginRoot?: string }`
  - `export function assertSafeTargetPath(targetPath: string, allowedRoots: string[], opts?: SafePathOptions): string`
  - `export function assertSafeWriteDestination(targetPath: string, allowedRoots: string[], opts?: SafePathOptions): string`
  - `export function assertSafeDirectoryTree(srcDir: string, destRoot: string, allowedRoots: string[], opts?: SafePathOptions): { hookFiles: string[] }`

- [ ] **Step 1: Write failing tests in `tests/core/guard.test.ts`**

Test ALL of the following:
1. Blocks traversal (`../outside`), case-insensitive sensitive segments on ALL platforms (`.SSH`, `.ENV.local`, `id_rsa`, `id_ed25519`, `.git/hooks/pre-commit`, `hooks.json`).
2. Blocks symlink/Windows junction directory escaping `allowedRoots`.
3. Blocks final write destination that is itself a symlink pointing outside `allowedRoots` (`symlinkSync(outsideFile, destFileLink)` → `assertSafeWriteDestination(destFileLink, [allowed])` throws!).
4. Blocks parent-directory symlink swap before write.
5. `assertSafeDirectoryTree` walks every file in a skill/plugin source tree, rejecting hidden `.env` or escaping symlinks inside subdirectories; returns `hookFiles` and rejects hooks unless `allowPluginHooks: true` AND target is strictly inside `pluginTargetRoot`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/core/guard.test.ts`
Expected: FAIL with module not found `../../src/core/guard.js`

- [ ] **Step 3: Implement `src/core/guard.ts` and wire into write entrypoints + `--allow-hooks` gate**

- Sensitive segment matching is **case-insensitive on all platforms** (`.toLowerCase()`).
- Canonicalize existing ancestor via `realpathSync`; verify containment inside `realpathSync`-normalized `allowedRoots` and never under `/opt/antigravity/`.
- `assertSafeWriteDestination` performs `lstatSync` on target (if present) and throws if `isSymbolicLink()`, and re-verifies parent `realpathSync` containment right before atomic write.
- `allowPluginHooks: true` ONLY permits `hooks/` / `hooks.json` strictly inside `opts.pluginTargetRoot` (never in host `~/.gemini/config/` or arbitrary dirs).
- Wire `assertSafeDirectoryTree` / `assertSafeWriteDestination` into `/api/commands/drop-install`, `installSkillFromLocal`, `installPluginFromSource` (**stage into temp dir first**, scan with `assertSafeDirectoryTree`; if `hookFiles.length > 0 && !opts.allowPluginHooks`, delete temp dir with zero writes to target and throw/return `{ needsConfirmHooks: true, hookFiles }`; only replace target after confirmation), `lift add plugin --allow-hooks` (when installing from source), and `syncAgentsDirectory`.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/core/guard.test.ts tests/core/skills.test.ts tests/core/plugins-mcp.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/core/guard.ts src/core/skills.ts src/core/plugins.ts src/core/agents-sync.ts src/cli/index.ts sidecars/panel/src/backend.ts tests/core/guard.test.ts
git commit -m "feat(guard): add cross-platform symlink-aware sensitive-path guard and plugin hook gate"
```

---

### Task 2: Lock-Safe Crash-Recoverable Staged `applyPluginUpdate` (`src/core/settings.ts`)

**Files:**
- Modify: `src/core/settings.ts` (`applyPluginUpdate`, `recoverInterruptedPluginUpdate`)
- Test: `tests/core/settings.test.ts`

**Interfaces:**
- Produces:
  - `export interface UpdateRecoveryResult { recovered: boolean; reason?: 'no-marker' | 'in-progress' | 'already-applied' | 'completed-advancing' | 'head-diverged' | 'user-modified' | 'index-locked' | 'restored' | 'error'; restoredCommit?: string; error?: string }`
  - `export async function recoverInterruptedPluginUpdate(repoDir: string, opts?: { isPidAlive?: (pid: number) => boolean }): Promise<UpdateRecoveryResult>`
  - `export async function applyPluginUpdate(opts: { repoDir: string; liftHome: string }): Promise<UpdateCheckResult>`

- [ ] **Step 1: Write failing tests in `tests/core/settings.test.ts`**

Using temp local bare + cloned git repos, test:
1. Clean fast-forward with upstream additions, modifications, **file renames**, and deletions succeeds, writes `plugin.json` last, advances `HEAD` to `targetSha`, and removes `.git/lift-update-in-progress.json` + `.git/lift-update.lock`.
2. Dirty working tree or diverged branch aborts cleanly without touching tracked files.
3. Active update lock (live PID in `.git/lift-update.lock`): `recoverInterruptedPluginUpdate` returns `{ recovered: false, reason: 'in-progress' }`; dead-PID stale lock is reclaimed safely.
4. Killed mid-update (`phase: 'staging'`, `HEAD == origHead`, dead PID, **CRLF `core.autocrlf=true`**, renamed/added file matching `targetSha` via `git hash-object --path`, plus unrelated user untracked file `notes.tmp`): `recoverInterruptedPluginUpdate` removes ONLY `addedPaths` whose `git hash-object --path=<p> <p>` matches `git rev-parse <targetSha>:<p>`, runs `git reset --hard <origHead>`, preserves `notes.tmp`, and deletes the marker.
5. Manual user edit after crash (a tracked file's `git hash-object` matches neither `origHead` nor `targetSha`): `recoverInterruptedPluginUpdate` aborts (`reason: 'user-modified'`), preserves marker, and does NOT clobber the user's edit.
6. Crash right after `plugin.json` write before `reset --soft` (`phase: 'advancing'`, `HEAD == origHead`, all changed files match `targetSha`): `recoverInterruptedPluginUpdate` cleanly completes `git reset --soft <targetSha>` (`reason: 'completed-advancing'`) and deletes marker.
7. Killed after `reset --soft` (`HEAD == targetSha`): deletes marker only (`reason: 'already-applied'`).
8. User made new commits after crash (`HEAD !== origHead && HEAD !== targetSha`): refuses reset (`reason: 'head-diverged'`).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/core/settings.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement lock-safe staged `applyPluginUpdate` and re-entrant `recoverInterruptedPluginUpdate` in `src/core/settings.ts`**

- Shared `acquireUpdateLock(repoDir, isPidAlive)` acquires `.git/lift-update.lock` (`wx` with `{ pid, startedAt }`), reclaiming ONLY if existing lock PID is dead; used by BOTH `applyPluginUpdate` and `recoverInterruptedPluginUpdate`.
- `applyPluginUpdate` invokes `recoverInterruptedPluginUpdate` at the very start before pre-flight.
- Compute `addedPaths` via `git diff --no-renames --name-only --diff-filter=A <origHead> <targetSha>` (captures renamed destinations!).
- Compare file contents via `git hash-object --path=<p> <p>` vs `git rev-parse <targetSha>:<p>` / `<origHead>:<p>` (CRLF-safe on Windows!).
- Before `git reset --hard <origHead>`: verify every modified tracked file matches either `<origHead>` or `<targetSha>`; if any does not, abort with `reason: 'user-modified'` and keep marker.
- Only unlink `.git/index.lock` if its mtime is <= marker `startedAt + 60s` and lock PID is dead; otherwise abort with `reason: 'index-locked'` and keep marker.
- On `phase === 'advancing'` where all changed files already match `<targetSha>`, complete `git reset --soft <targetSha>` cleanly.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/core/settings.test.ts`
Expected: PASS

- [ ] **Step 5: Commit (and pause for Task 2 dedicated review if using Subagent-driven)**

```bash
git add src/core/settings.ts tests/core/settings.test.ts
git commit -m "feat(update): add lock-safe crash-recoverable staged git update with plugin.json last"
```

---

## Phase 2: Dual-Entry Sidecar, Native Detection, Remote Env & Live Telemetry

### Task 3: Environment Detection, URI Parsing & Strict `conversationId` Allowlist (`src/core/environment.ts`)

**Files:**
- Create: `src/core/environment.ts`
- Modify: `src/hooks/runtime.ts` (validate & preserve `rc~` IDs)
- Test: `tests/core/environment.test.ts`

**Interfaces:**
- Produces:
  - `export interface RuntimeEnvironment { isRemoteSsh: boolean; isWsl: boolean; cdpProvisionSupported: boolean; cdpProbeSupported: boolean }`
  - `export function detectRuntimeEnvironment(env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform): RuntimeEnvironment`
  - `export function validateConversationId(id: unknown): string | null`
  - `export interface ConversationIdInfo { raw: string; isRemoteControl: boolean; device?: string; sessionId?: string }`
  - `export function parseConversationIdInfo(id: unknown): ConversationIdInfo | null`
  - `export interface ParsedWorkspaceUri { raw: string; localPath?: string; remoteAuthority?: string; scheme: string }`
  - `export function parseWorkspaceUri(uri: string): ParsedWorkspaceUri`

- [ ] **Step 1: Write failing tests in `tests/core/environment.test.ts`**

Test standard & `rc~` allowlist acceptance/rejection, `detectRuntimeEnvironment` for Remote SSH (`SSH_CONNECTION`, `VSCODE_IPC_HOOK_CLI` + `REMOTE_CONTAINERS`), WSL (`WSL_DISTRO_NAME`), and `parseWorkspaceUri` (`file://`, `vscode-remote://ssh-remote+...`, `vscode-remote://wsl+...`, `antigravity://`).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/core/environment.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `src/core/environment.ts` and update `src/hooks/runtime.ts`**

Implement exact regexes (`STANDARD_ID_RE`, `REMOTE_CONTROL_ID_RE`), `detectRuntimeEnvironment`, `parseWorkspaceUri`, and preserve validated `rc~` IDs in `resolveRootConversationId`.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/core/environment.test.ts tests/core/hooks-runtime.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/core/environment.ts src/hooks/runtime.ts tests/core/environment.test.ts
git commit -m "feat(env): add Remote SSH/WSL detection, URI parser, and strict conversationId allowlist"
```

---

### Task 4: Read-Only Language Server Plugin Verification (`src/core/ls-client.ts`)

**Files:**
- Create: `src/core/ls-client.ts`
- Test: `tests/core/ls-client.test.ts`

**Interfaces:**
- Produces:
  - `export interface LsPluginSummary { name: string; path?: string; enabled?: boolean }`
  - `export async function fetchLsPlugins(workspaceUris?: string[], opts?: { env?: NodeJS.ProcessEnv; timeoutMs?: number; ttlMs?: number; now?: () => number; fetchFn?: typeof fetch }): Promise<LsPluginSummary[] | null>`
  - `export function clearLsPluginsCache(): void`
- Consumed by (in Task 6 `/api/resources`): cross-references scanned plugins to attach `lsVerified?: boolean` on each `PluginResource` (omitted when LS is unavailable).

- [ ] **Step 1: Write failing tests in `tests/core/ls-client.test.ts`**

Test mock HTTP LS endpoint (`POST /exa.language_server_pb.LanguageServerService/GetAllPlugins`, `x-codeium-csrf-token`), redacted fixture parsing, 10s TTL cache hit, and silent `null` fallback on missing env / HTTP 500 / timeout / malformed JSON.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/core/ls-client.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `src/core/ls-client.ts`**

Implement `fetchLsPlugins` and `clearLsPluginsCache` per Spec §5.2.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/core/ls-client.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/core/ls-client.ts tests/core/ls-client.test.ts
git commit -m "feat(ls): add read-only Language Server GetAllPlugins client with TTL cache"
```

---

### Task 5: Strictly Read-Only Live Conversation Telemetry (`src/core/telemetry.ts`)

**Files:**
- Create: `src/core/telemetry.ts`
- Test: `tests/core/telemetry.test.ts`

**Interfaces:**
- Consumes: `parseConversationIdInfo`, `validateConversationId` (`src/core/environment.ts`); `estimateTokens` (`src/core/budget.ts`).
- Produces:
  - `export interface ConversationTelemetry { conversationId: string; source: 'sqlite' | 'transcript' | 'unavailable'; estimated: boolean; currentContextTokens: number | null; cumulativeTokens: number | null; cacheHitRate: number | null; turnCount: number }`
  - `export async function readConversationTelemetry(opts: { conversationId: string; geminiHome: string; appDataDir?: string; maxTranscriptBytes?: number; disableSqlite?: boolean }): Promise<ConversationTelemetry>`

- [ ] **Step 1: Write failing tests in `tests/core/telemetry.test.ts`**

Test:
1. Invalid/traversal `conversationId` (`../evil`) throws validation error.
2. Inclusive cache fixture (`inputTokens: 1000, cachedInputTokens: 600, outputTokens: 200`) → `currentContextTokens: 1000, cacheHitRate: 0.6, estimated: false`.
3. Separate cache fixture (`uncachedInputTokens: 400, cachedInputTokens: 600, outputTokens: 100`) → `currentContextTokens: 1000, cacheHitRate: 0.6, estimated: false`.
4. Deduplicates repeated `stepId` / `turnId` entries.
5. Text-only transcript without usage fields → `estimated: true`.
6. >2 MB transcript uses bounded tail-read without OOM.
7. Cross-device `rc~` collision guard: `brain/sess1/.../transcript.jsonl` has metadata `remoteControlId: "rc~phoneA~sess1"`. Requesting `rc~phoneA~sess1` succeeds; requesting `rc~phoneB~sess1` returns `{ source: 'unavailable' }` (never leaks `phoneA`'s data!).
8. Missing `node:sqlite` (`disableSqlite: true`), locked DB, or unknown schema degrades cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/core/telemetry.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `src/core/telemetry.ts`**

- For `rc~<device>~<sessionId>`, check exact path first; only accept `<sessionId>` fallback when the file's structured metadata fields (`conversationId`, `rootConversationId`, `remoteControlId`, `conversation_id`, `remote_control_id`) explicitly contain the exact `rc~<device>~<sessionId>` string.
- Load `node:sqlite` via dynamic `import('node:sqlite')` in `try/catch` (`readOnly: true`).
- Bound `transcript.jsonl` reads to the last 2 MB.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/core/telemetry.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/core/telemetry.ts tests/core/telemetry.test.ts
git commit -m "feat(telemetry): add read-only SQLite and bounded transcript telemetry with rc~ ownership check"
```

---

### Task 6: Host Identity Verification, Dual-Entry Sidecar Backend & `/api/revision`

**Files:**
- Modify: `sidecars/panel/sidecar.json`
- Modify: `sidecars/panel/main.mjs`
- Modify: `sidecars/panel/src/backend.ts`
- Test: `tests/core/backend.test.ts`, `tests/architecture/invariants.test.ts`

**Interfaces:**
- Consumes: `detectRuntimeEnvironment`, `validateConversationId` (`environment.ts`); `fetchLsPlugins` (`ls-client.ts`); `readConversationTelemetry` (`telemetry.ts`); `recoverInterruptedPluginUpdate` (`settings.ts`).
- Produces:
  - `sidecar.json` dual views: `/` (`AUX_PANE`) and `/full` (`SIDEBAR`).
  - Protected routes (`PROTECTED_API_PREFIXES`): add `/api/telemetry/`, `/api/command/run`.
  - 1:1 `ROUTES` additions in `main.mjs` & `backend.ts`: `/api/telemetry/conversation`, `/api/revision`.
  - `export interface ApiCallerContext { source: 'sidecar' | 'serve' | 'cli'; trustedConversationId?: string }`
  - `dispatchApi(pathname, payload, acceptLanguage, caller?: ApiCallerContext)`
  - `export async function computeBackendRevision(paths, projectDir?): Promise<string>`

- [ ] **Step 1: Verify `sidecar_sdk` `app.config` runtime contract before wiring write gate**

Inspect `sidecar_sdk` / `lift-ref/agy-context/sidecars/context_panel/main.mjs` to confirm whether `app.config.conversationId` is populated per-window/request or static per-boot; record finding in `main.mjs` comment. If `app.config.conversationId` is unavailable or static, **do not silently downgrade the trust boundary** — keep Sidecar per-conversation writes fail-closed (`403`) and direct chat/mobile per-conversation toggles to the host-verified `_meta` `lift-router` MCP tool (`lift_open_switcher`, `KDD-002`). Also verify `web/src/api.ts` `postApi` sends `x-lift-token` on `/api/command/run`.

- [ ] **Step 2: Write failing tests in `tests/core/backend.test.ts`**

Test:
1. `/api/telemetry/conversation` rejects traversal `conversationId` (`400`) and prioritizes `caller.trustedConversationId` over untrusted `payload.conversationId`.
2. `/api/switcher/toggle` with `targetMode: 'conversation'` rejects (`403`) when `caller.trustedConversationId` is missing (e.g. `source: 'serve'`), while `projectDefault` succeeds.
3. `/api/command/run` enforces `validateLocalRequestAuth` (`X-Lift-Token` + loopback `Origin`) and ignores untrusted `payload.source`.
4. `/api/resources` integrates `fetchLsPlugins` (attaching `lsVerified: true` when mock LS confirms plugin, omitting when LS unavailable).
5. `/api/revision` returns `{ revision, unchanged: true }` when matching, and invalidates when external skills/plugins/MCP/policy files change.
6. `/api/init` returns `runtimeEnvironment` and runs `recoverInterruptedPluginUpdate` safely.

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/core/backend.test.ts tests/architecture/invariants.test.ts`
Expected: FAIL

- [ ] **Step 4: Implement changes in `sidecar.json`, `main.mjs`, and `backend.ts`**

Wire dual views, `ApiCallerContext`, protected `/api/command/run` + `/api/telemetry/conversation`, `/api/revision`, `lsVerified` cross-check, and `detectRuntimeEnvironment()` CDP gating.

- [ ] **Step 5: Run tests to verify pass**

Run: `npx vitest run tests/core/backend.test.ts tests/architecture/invariants.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add sidecars/panel/sidecar.json sidecars/panel/main.mjs sidecars/panel/src/backend.ts tests/core/backend.test.ts
git commit -m "feat(sidecar): add dual-entry views, revision ETag, LS verification, and host identity boundary"
```

---

### Task 7: Dual-Entry Frontend (`AuxQuickPane` at `/` & Full Console at `/full`) + Frontend Unit Tests

**Files:**
- Create: `web/src/routing.ts` (pure testable route/identity/sync helpers)
- Create: `web/src/components/AuxQuickPane.tsx`
- Modify: `web/src/api.ts`, `web/src/types.ts`, `web/src/main.tsx`, `web/src/App.tsx`, `web/src/components/SettingsTab.tsx`, `web/src/components/PluginsTab.tsx`
- Test: `tests/core/web-routing.test.ts`

**Interfaces:**
- Produces:
  - `resolvePanelView(pathname: string, search: string): 'aux' | 'full'`
  - `resolveDisplayConversationId(hostId?: string, sidecarId?: string, search?: string): string | undefined` (display-only; mutations never read URL search)

- [ ] **Step 1: Write failing tests in `tests/core/web-routing.test.ts`**

Test:
- `resolvePanelView('/', '')` → `'aux'`; `resolvePanelView('/full', '')` → `'full'`; `resolvePanelView('/', '?view=full')` → `'full'`; `resolvePanelView('/full', '?view=aux')` → `'aux'`.
- `resolveDisplayConversationId('host-1', 'sidecar-2', '?conversationId=url-3')` → `'host-1'` (URL never overrides host!).
- Verify `buildMutationPayload` helper strips any URL-derived `conversationId`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/core/web-routing.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `web/src/routing.ts`, `AuxQuickPane.tsx`, and update `api.ts`, `main.tsx`, `App.tsx`, `SettingsTab.tsx`, `PluginsTab.tsx`**

- `/` renders `AuxQuickPane` (active conversation badge, Dual Budget Bar with `(估算)` / `"即時用量不可用"`, compact toggles, `openFileInHost`, link/hint to `/full`).
- `/full` renders full `App` Console.
- `App.tsx` checks `/api/revision` every 5s (skipping full rescan on `unchanged: true`), runs 30s fallback rescan, and subscribes to `EventSource('/events')` with reconnect handling when in standalone browser mode.
- `SettingsTab.tsx` hides CDP shortcut provisioning buttons when `runtimeEnvironment?.cdpProvisionSupported === false`.
- `PluginsTab.tsx` shows subtle `LS Verified` badge when `plugin.lsVerified === true`, and plugin install UI handles `needsConfirmHooks` by showing a confirmation dialog listing `hookFiles` and re-submitting with `allowPluginHooks: true` (cancel = zero writes).

- [ ] **Step 4: Run tests and full build**

Run: `npm run verify`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/ sidecars/panel/app.js sidecars/panel/index.html sidecars/panel/styles.css sidecars/panel/backend.mjs tests/core/web-routing.test.ts
git commit -m "feat(web): add AuxQuickPane at / and full console at /full with revision and SSE sync"
```

---

## Phase 3: Standalone Web (`lift serve`), SSE & Mobile `/lift` Commands

### Task 8: Authenticated Standalone Server `lift serve` + SSE (`src/cli/serve.ts`)

**Files:**
- Create: `src/cli/serve.ts`
- Modify: `src/cli/index.ts` (register `lift serve [--port 4173] [--host 127.0.0.1] [--allowed-host <host...>]`)
- Modify: `package.json` (add `"sidecars/panel"` to `"files"`)
- Test: `tests/cli/serve.test.ts`

**Interfaces:**
- Consumes (dynamically loaded at runtime from `sidecars/panel/backend.mjs` via `pathToFileURL`): `dispatchApi`, `computeBackendRevision`.
- Produces:
  - `export interface ServeOptions { host?: string; port?: number; allowedHosts?: string[]; panelDir?: string; revisionPollMs?: number; sessionTtlMs?: number; now?: () => number }`
  - `export async function startLiftServe(opts?: ServeOptions): Promise<{ url: string; bootstrapToken: string; port: number; close: () => Promise<void> }>`

- [ ] **Step 1: Write failing tests in `tests/cli/serve.test.ts`**

Test against live ephemeral-port `startLiftServe({ port: 0, ... })`:
1. Unauthenticated `GET /`, `GET /full`, `POST /api/init`, `GET /events` return `401` with `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, and zero leaked tokens.
2. Wrong `Host` (`evil.example`) returns `403`; wrong `Origin` on `POST /api/*` returns `403`; SSH `-L` forwarded `Host: 127.0.0.1:8080` + `Origin: http://127.0.0.1:8080` and `--allowed-host mybox.ts.net` pass.
3. Bootstrap `GET /?token=<bootstrapToken>` returns `302 /full` with `Set-Cookie: lift_session=...; HttpOnly; SameSite=Strict; Path=/`.
4. Authenticated `GET /full` injects per-session `csrfToken` (`!== bootstrapToken`); `POST /api/init` succeeds with Cookie + `X-Lift-Token: <csrfToken>` and fails `403` without `X-Lift-Token`.
5. Expired session (injectable `now()` advancing >12h) returns `401` AND actively closes any open `GET /events` SSE stream (`res.end()`); restarted server invalidates previous cookie (`401`).
6. Non-loopback `--host` emits explicit plaintext-HTTP tunnel warning.
7. Authenticated `GET /events` SSE connects with Cookie only and emits `event: refresh` when an external file modification changes the revision hash.
8. Packaging check: `npm pack --dry-run` (or tarball check) includes `sidecars/panel/backend.mjs` and `dist/cli/serve.js`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/cli/serve.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `src/cli/serve.ts`, register in `src/cli/index.ts`, and update `package.json` `"files"`**

Ensure `src/cli/serve.ts` dynamically imports `sidecars/panel/backend.mjs` via `pathToFileURL` so `tsc --noEmit` stays 100% clean under `rootDir: "src"`, and passes `{ source: 'serve' }` (no `trustedConversationId`) into `dispatchApi`.

- [ ] **Step 4: Run tests and verify `tsc --noEmit`**

Run: `npx tsc --noEmit && npx vitest run tests/cli/serve.test.ts tests/cli/cli.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/cli/serve.ts src/cli/index.ts package.json tests/cli/serve.test.ts
git commit -m "feat(serve): add authenticated lift serve with HttpOnly session, CSRF, Host/Origin guard, and SSE"
```

---

### Task 9: Fail-Closed Mobile `/lift` Commands, CLI Registration & `skills/lift/SKILL.md`

**Files:**
- Modify: `sidecars/panel/src/marketplace-and-commands.ts`
- Modify: `sidecars/panel/src/backend.ts` (`/api/command/run` passes server-determined `caller` context)
- Modify: `src/cli/index.ts` (register `lift budget`, `lift skills`, `lift skill`, `lift mcp`, and `--apply`/`--dry-run` on `lift sync`)
- Modify: `skills/lift/SKILL.md` (document `/full` SIDEBAR pill, `lift serve`, and fail-closed `/lift` commands)
- Test: `tests/core/commands.test.ts`, `tests/cli/cli.test.ts`

**Interfaces:**
- Consumes: `setTargetItemState`, `loadPolicyState`, `updatePolicyState` (`policy.ts`); `syncProject` (`bundle.ts`); `readConversationTelemetry` (`telemetry.ts`).
- Produces:
  - `executeLiftCommand(opts)` supporting `lift budget`, `lift skills`, `lift skill <name> <auto|manual|on|off> [--global|--project]`, `lift mcp <name> <on|off> [--global|--project]`, `lift sync [--apply] [--additive] [--project <path>]`.

- [ ] **Step 1: Write failing tests in `tests/core/commands.test.ts` and `tests/cli/cli.test.ts`**

Test:
1. `lift budget` and `lift skills` return concise markdown summaries.
2. Server-side `caller.source === 'sidecar'` (chat/panel) without `trustedConversationId`: `lift skill foo off` fails closed (`ok: false`, zero disk/global mutations) even if payload tries to spoof `source: 'cli'`.
3. With `trustedConversationId`: `lift skill foo off` writes per-conversation override only.
4. `lift sync` with no `--apply` runs read-only dry-run preview (zero disk writes); `lift sync --apply --additive --project <dir>` executes additive sync; chat context rejects global disk mutation.
5. CLI `lift budget` and `lift skills` execute cleanly via `src/cli/index.ts`; CLI `lift skill <name> off` / `lift mcp <name> off` WITHOUT explicit `--global` or `--project` fail closed (refuse to write!).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/core/commands.test.ts tests/cli/cli.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement subcommands in `marketplace-and-commands.ts`, wire in `backend.ts` & `src/cli/index.ts`, and update `skills/lift/SKILL.md`**

- [ ] **Step 4: Run full verification pipeline**

Run: `npm run verify`
Expected: PASS (`tsc --noEmit && npm run build && npm test` with 0 failures across all test files and architecture invariants, and all built artifacts `sidecars/panel/`, `hooks/cli.mjs`, `mcp/lift_server.mjs`, `mcp/switcher.html` synced).

- [ ] **Step 5: Commit**

```bash
git add sidecars/panel/src/marketplace-and-commands.ts sidecars/panel/src/backend.ts src/cli/index.ts skills/lift/SKILL.md sidecars/panel/backend.mjs hooks/cli.mjs mcp/lift_server.mjs mcp/switcher.html tests/core/commands.test.ts tests/cli/cli.test.ts
git commit -m "feat(commands): add fail-closed mobile /lift subcommands, CLI wiring, and updated SKILL.md"
```

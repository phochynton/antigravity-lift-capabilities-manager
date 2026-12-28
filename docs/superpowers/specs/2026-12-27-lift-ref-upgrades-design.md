# Design Spec: Antigravity Lift 8-Capability Ecosystem Upgrade (Rev 3)

**Date**: 2026-12-27  
**Branch**: `develop`  
**Status**: Revised (Rev 3) — Pending Final Approval

---

## 1. Intent & Why

Based on a 23-project Antigravity 2.0 ecosystem review (`lift-ref-report.html`), `antigravity-lift-capabilities-manager` currently has three structural gaps:

1. **Overcrowded single-pane UI & CDP reliance**: All capability management is crammed into the narrow `AUX_PANE` (`/`), while current-conversation awareness relies on optional Electron CDP instead of Antigravity's native `app.config.conversationId` and `window.sidecar.conversationId`.
2. **Static-only budget estimation & desktop-only assumptions**: `src/core/budget.ts` only estimates static standby token costs without comparing against live conversation telemetry (`conversations/<id>.db` / `transcript.jsonl`), and the panel does not degrade cleanly in Remote SSH / WSL2 or provide a Standalone Web entry (`lift serve`) / mobile `/lift` commands.
3. **Polling overhead & mutation safety**: The panel runs a full `rescanProjects()` every 5 seconds, `applyPluginUpdate` uses raw `git pull --ff-only` which can overwrite `plugin.json` before built artifacts (triggering mid-update host reload), and file-write paths lack a symlink-aware sensitive-path guard.

This upgrade closes all three gaps across **3 incremental phases** using **official Antigravity 2.0 APIs, Node built-ins (`node:http`, `node:crypto`, optional `node:sqlite`), and zero new runtime npm dependencies**.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
1. **Safety Guards & Crash-Recoverable Staged Updates (Phase 1)**:
   - Symlink-, junction-, and case-aware sensitive-path guard (`src/core/guard.ts`) blocking `.ssh`, `.env` / `.env.*`, `id_rsa`, `id_ed25519`, `.git/hooks`, and host `hooks/` / `hooks.json` writes, while allowing legitimate plugin-owned hooks during plugin install only with explicit confirmation.
   - Pinned-SHA staged `applyPluginUpdate` with clean-tree + ancestry pre-check, crash-recovery marker in `.git/`, explicit `plugin.json`-last write ordering, and safe rollback without `git clean -fd`.
2. **Dual-Entry Sidecar, Native Detection & Live Telemetry (Phase 2)**:
   - `/` (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`): Strictly focused narrow **Current-Conversation Quick Switcher + Static vs. Live Budget bar**.
   - `/full` (`SIDECAR_UI_ENTRYPOINT_SIDEBAR`): Full **Admin Console** (Projects, Skills, Plugins, MCPs, Commands, Sync/Bundles/Profiles, Settings).
   - Strict separation between Display Identity (`hostConversationId > window.sidecar.conversationId > ?conversationId=`) and Write Identity (backend-verified host identity only, fail-closed otherwise).
   - Read-only Language Server active-plugin verification via `ANTIGRAVITY_LS_ADDRESS` + `ANTIGRAVITY_CSRF_TOKEN` (`GetAllPlugins`) with silent fallback; Project discovery remains anchored on `window.sidecar.getWorkspaceUris()` + `~/.gemini/config/projects/*.json`.
   - Remote SSH / WSL2 detection (`src/core/environment.ts`), `vscode-remote://` / `antigravity://` URI parsing, and `rc~<device>~<sessionId>` Remote Control ID support.
   - Read-only live conversation telemetry (`src/core/telemetry.ts`) using optional `node:sqlite` + bounded 2 MB `transcript.jsonl` tail-read with explicit field mapping, deduplication, and `(估算)` labeling.
   - `/api/revision` ETag short-circuiting with defined immediate vs. 30s eventual sync guarantees.
3. **Standalone Web (`lift serve`), SSE & Mobile `/lift` Commands (Phase 3)**:
   - `lift serve [--port 4173] [--host 127.0.0.1] [--allowed-host <name>]` with separate bootstrap token & per-session CSRF token, `HttpOnly; SameSite=Strict` session cookie, `Host`/`Origin` validation (supporting SSH `-L` port forwarding and Tailscale), and `GET /events` SSE pushing both API mutations and external file changes.
   - Mobile/CLI `/lift` text commands (`lift budget`, `lift skills`, `lift skill`, `lift mcp`, `lift sync`) with fail-closed chat scoping and safe dry-run-by-default `lift sync`.

### Non-Goals
- No `app.asar` patching, binary unlocking, or Electron internal Fiber/V8 debugger injection.
- No native iOS/Android app or external cloud relay server.
- No breaking changes to `lift-router`'s 3-tool MCP surface (`KDD-001`, `KDD-002`) or fail-closed `_meta` isolation.

### Anti-Goals
- Must **never** write to `/opt/antigravity/` or mutate Antigravity's conversation SQLite DB (strictly `readOnly: true`).
- Must **never** break `tests/architecture/invariants.test.ts` (`src/core/` zero UI imports, 1:1 `ROUTES` parity between `main.mjs` and `backend.ts`, single-source `tool-naming.ts`, self-contained `mcp/switcher.html`).
- Must **never** serve token-bearing HTML or API/SSE data to unauthenticated requests in `lift serve`, trust frontend URL params for policy writes, or delete unrelated user files during update rollback.

---

## 3. Constraints

- **Runtime & `node:sqlite` Compatibility**:
  - `package.json` keeps `engines.node >= 22.0.0`.
  - `node:sqlite` was introduced in Node `22.5.0` and unflagged in `22.13.0`. `src/core/telemetry.ts` loads `node:sqlite` via dynamic `await import('node:sqlite')` inside `try/catch`, degrading cleanly to bounded `transcript.jsonl` parsing (and `{ source: 'unavailable' }` if neither exists) on Node `22.0–22.12`, locked DBs, or unknown schemas.
- **Zero New Runtime Dependencies**: Only Node built-ins and existing dependencies.
- **Architecture Guards**:
  - Every new `/api/*` POST route (`/api/telemetry/conversation`, `/api/revision`) MUST be registered 1:1 in both `sidecars/panel/main.mjs` (`ROUTES`) and `sidecars/panel/src/backend.ts` (`switch`).
  - `lift serve` exposes SSE on `GET /events` (outside `/api/`).
- **Cross-Platform CI**: `npm run verify` (`tsc --noEmit && npm run build && npm test`) must pass with 0 failures on both Windows and Ubuntu.

---

## 4. Approaches Considered

### Approach 1 (Selected): Single-Core Layered Modules + Shared Backend Dispatcher
- Add four pure domain modules in `src/core/`: `guard.ts`, `environment.ts`, `ls-client.ts`, `telemetry.ts`.
- Keep one Vite frontend bundle (`web/`) rendering `AuxQuickPane` on `/` and Full `App` Console on `/full`.
- Reuse `dispatchApi` + built `sidecars/panel/` assets inside `lift serve` (`src/cli/serve.ts`).
- **Why selected**: Preserves `src/core/` purity, zero new runtime deps, zero extra daemon processes on Windows, and 100% shared logic across Sidecar, `lift serve`, CLI, and Hooks.

### Approach 2 (Rejected): Separate Dual Frontend Bundles + Standalone Background Daemon
- Split `/` and `/full` into two Vite builds and run a separate persistent `lift-daemon` IPC process.
- **Why rejected**: Adds cross-process lifecycle/port/lockfile complexity on Windows and heavier CI builds for negligible local-asset savings.

---

## 5. Detailed Component Design

### 5.1 Dual-Entry Sidecar, Identity Trust Boundary & Revision Sync (`sidecars/panel/`, `web/`)
- **`sidecar.json`**: Register two views:
  1. `{ "path": "/", "entrypoint": "SIDECAR_UI_ENTRYPOINT_AUX_PANE", "title": "Antigravity Lift" }`
  2. `{ "path": "/full", "entrypoint": "SIDECAR_UI_ENTRYPOINT_SIDEBAR", "title": "Antigravity Lift Console" }`
- **Strict Role Separation**:
  - `/` (`AUX_PANE`) renders `AuxQuickPane` ONLY: active conversation badge, Dual Budget Bar (static standby vs. live telemetry), compact capability toggles, direct file-open button (`window.sidecar?.ui?.toggleAuxPane({ tabType: 'fileView', uri })`), and a footer hint pointing to **Plugins → Antigravity Lift Console** (`/full` `SIDEBAR`; in `lift serve` browser mode, a direct `<a href="/full">` link).
  - `/full` (`SIDEBAR`) renders the full Admin Console (`App`).
- **Backend-Verified Identity Trust Boundary**:
  - **Display / Telemetry identity** (read-only): `app.config?.conversationId` (backend host) > `window.sidecar?.conversationId` > URL `?conversationId=`. URL param never overrides a trusted host ID.
  - **Policy Write identity** (mutating per-conversation overrides): MUST come from a backend-trusted host source (`app.config?.conversationId` injected by Antigravity into `main.mjs`, host `_meta` in `lift-router`, or Hook `stdin`).
    - Frontend MUST NEVER send URL `?conversationId=` in mutation payloads.
    - When backend has no trusted host `conversationId` (including `lift serve` standalone browser mode), per-conversation override mutations are **rejected fail-closed (`403`)**; `lift serve` edits **Project Defaults** and authenticated Global/Project disk settings only.
- **Revision / ETag Sync Guarantees (`/api/revision`)**:
  - Revision hash combines: monotonic API mutation counter + `mtimeMs`/`size` of `~/.lift/policy-state.json`, `~/.lift/settings.json`, `~/.gemini/config/mcp_config.json`, `~/.gemini/config/config.json`, top-level `~/.gemini/config/{skills,plugins,projects}`, and active project `.agents/{skills,plugins,disabled-skills}`.
  - **Sync SLA**:
    - *Immediate (next 5s check or instant after mutation)*: All API mutations, config JSON edits, and top-level skill/plugin/project additions or removals.
    - *Eventual (within 30s)*: Nested file edits inside existing skill/plugin subdirectories (e.g. manually editing `SKILL.md` in an external editor) are caught by the 30s fallback full rescan.

### 5.2 Language Server Plugin Verification (`src/core/ls-client.ts`)
- **Explicit Scope**: Strictly **live active-plugin verification** from the running Antigravity Language Server. Project discovery continues to use `window.sidecar.getWorkspaceUris()` + `~/.gemini/config/projects/*.json`.
- **Wire Contract** (Antigravity 2.0 `exa.language_server_pb.LanguageServerService`):
  - Endpoint: `POST http://${ANTIGRAVITY_LS_ADDRESS}/exa.language_server_pb.LanguageServerService/GetAllPlugins`
  - Headers: `Content-Type: application/json`, `x-codeium-csrf-token: ${ANTIGRAVITY_CSRF_TOKEN}`
  - Request body: `{ workspaceUris?: string[] }`
  - Redacted response fixture: `{ "plugins": [{ "name": "superpowers", "path": "/path/to/plugin", "enabled": true }] }`
  - Timeout: 1500ms; 10s TTL cache keyed by sorted `workspaceUris`; any error/timeout/invalid shape silently returns `null` (filesystem scan remains authoritative).

### 5.3 Live Conversation Telemetry (`src/core/telemetry.ts`)
- **Strict `conversationId` Allowlist** (enforced before ANY path join):
  - Standard ID: `/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/`
  - Remote Control ID: `/^rc~([A-Za-z0-9_-]{1,64})~([A-Za-z0-9_-]{1,120})$/`
  - Reject any non-matching ID with HTTP `400`.
  - **Safe `rc~` lookup**: First look up the exact validated `rc~...` ID. Only fall back to `<sessionId>` if the candidate DB/transcript file's own metadata explicitly confirms ownership (contains the matching `rc~...` ID or matching `conversationId`); otherwise return `{ source: 'unavailable' }` so we never read another device/session's data.
- **Data Source Priority & Explicit Field Mapping**:
  1. `source: 'sqlite'` — Dynamic `import('node:sqlite')` opening `<appDataDir>/conversations/<id>.db` with `{ readOnly: true }`, inspecting `sqlite_master` dynamically.
  2. `source: 'transcript'` — Bounded tail-read of at most the **last 2 MB** of `<geminiHome>/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl`.
     - Deduplicates repeated step/turn records by `stepId`/`turnId` (keeping latest).
     - Maps explicit usage fields when present (`inputTokens ?? promptTokens`, `cachedInputTokens ?? cacheReadInputTokens`, `outputTokens ?? completionTokens`) → `estimated: false`.
     - If no usage fields exist, estimates from recent turn text via `estimateTokens` → `estimated: true` (UI explicitly badges `(估算)`).
  3. `source: 'unavailable'` — UI shows `"即時用量不可用"` and displays static standby budget only.
- **Cache Hit Rate & Context Occupancy Semantics**:
  - `currentContextTokens`: Latest turn's reported total input tokens (`input + cached` when provider reports uncached input separately, or `input` when `cached <= input` and `input` is already inclusive — determined by explicit field name: `prompt_tokens` / `inputTokens` with `cachedTokens <= inputTokens` treated as inclusive; `uncachedInputTokens` + `cachedInputTokens` summed).
  - `cacheHitRate`: `cached / totalInput` when `totalInput > 0 && cached >= 0 && cached <= totalInput`, else `null`.
  - `cumulativeTokens`: Sum of deduplicated turn `totalInput + outputTokens` (secondary stat).
- Exposed via protected route `POST /api/telemetry/conversation` (1:1 in `main.mjs` & `backend.ts`).

### 5.4 Remote SSH / WSL2 & `rc~` Support (`src/core/environment.ts`)
- `detectRuntimeEnvironment(env, platform)`:
  - `isRemoteSsh`: true when `SSH_CONNECTION`, `SSH_CLIENT`, `SSH_TTY`, `ANTIGRAVITY_REMOTE_SSH === '1'`, or (`VSCODE_IPC_HOOK_CLI` paired with `REMOTE_CONTAINERS` / `SSH_*`).
  - `isWsl`: true when `WSL_DISTRO_NAME` or `WSL_INTEROP` is set.
  - `cdpProvisionSupported`: `false` when `isRemoteSsh || isWsl`.
  - `cdpProbeSupported`: `false` when `isRemoteSsh` (WSL may still probe loopback if user explicitly enables CDP).
- `parseWorkspaceUri(uri)`: Handles `file://`, `vscode-remote://ssh-remote+<host>/path`, `vscode-remote://wsl+<distro>/path`, and `antigravity://`.
- `parseConversationIdInfo(id)`: Uses the strict `rc~` regex; `policy-state.json` keys by raw validated `rc~...` ID.

### 5.5 Standalone Web (`lift serve`), SSE & Mobile `/lift` Commands
- **`lift serve [--port 4173] [--host 127.0.0.1] [--allowed-host <name>]` (`src/cli/serve.ts`)**:
  - **Separate Secrets & Session Lifecycle**:
    - `LIFT_SERVE_BOOTSTRAP_TOKEN` (32-byte random, printed once at startup) is ONLY for initial login.
    - Each authenticated session gets an in-memory `sessionId` (stored in `Set-Cookie: lift_session=<sid>; HttpOnly; SameSite=Strict; Path=/`) and a **separate** per-session `csrfToken` (injected into authenticated HTML `<meta name="lift-token">` ONLY — never into unauthenticated responses).
    - Sessions expire after 12 hours (sliding/absolute TTL) and are automatically invalidated on server restart.
    - Login/401 HTML responses set `Referrer-Policy: no-referrer` and `Cache-Control: no-store`.
  - **Auth Enforcement**:
    - Unauthenticated `/`, `/full`, `/api/*`, `/events` return `401` (HTML routes show a minimal token login form with zero leaked tokens/data).
    - `GET /?token=<bootstrap>` or `POST /auth` validates bootstrap token via `crypto.timingSafeEqual`, sets `HttpOnly` cookie, and `302` redirects to `/full` (stripping `?token=`).
    - `POST /api/*` requires BOTH valid `lift_session` cookie AND matching `X-Lift-Token: <csrfToken>`.
    - `GET /events` (SSE) authenticates via `lift_session` cookie + `Host` allowlist (browser `EventSource` cannot send custom headers).
  - **Host & Origin Guard (Supports `--host 0.0.0.0`, Tailscale & SSH `-L`)**:
    - Allowed hostnames = `127.0.0.1`, `localhost`, `[::1]`, explicit `--host` (excluding `0.0.0.0`/`::`), plus all `--allowed-host` entries.
    - Request `Host` header hostname MUST be in allowed hostnames (blocks DNS rebinding).
    - On `POST /api/*`, `Origin` header (when present) MUST match the request's `Host` (both hostname and port, naturally supporting SSH `-L 8080:127.0.0.1:4173`).
  - **Transport Security Notice**: Non-loopback `--host` logs an explicit warning that `lift serve` uses plaintext HTTP and MUST ONLY be accessed over an encrypted tunnel (Tailscale, WireGuard, or SSH port forwarding) to prevent session cookie interception; never expose directly on untrusted networks.
  - **SSE (`GET /events`)**: Pushes `event: refresh` on API mutations AND polls the backend revision hash every 5s while ≥1 SSE client is connected so external CLI / manual disk edits push live updates to the browser (30s keepalive heartbeat).
  - **`/` Default**: Authenticated `GET /` redirects to `/full` (`/?view=aux` renders `AuxQuickPane`).
- **Mobile `/lift` & CLI Commands (`marketplace-and-commands.ts` & `src/cli/index.ts`)**:
  - `lift budget` — Static standby budget + live telemetry summary (markdown).
  - `lift skills` — List active/disabled skills & modes.
  - `lift skill <name> <auto|manual|on|off> [--global|--project]`
  - `lift mcp <name> <on|off> [--global|--project]`
  - `lift sync [--apply] [--additive] [--project <path>]`:
    - **Default (no `--apply`)**: Read-only dry-run preview (zero disk writes), printing planned additions/stashes.
    - **With `--apply`**: Executes sync (additive if `--additive` passed; requires explicit `--project <path>` in chat context and never silently mutates Global).
  - **Fail-Closed Chat Scope**: In chat context (`source: 'chat'`), mutating `skill`/`mcp` commands without a backend-verified `conversationId` **fail closed** (refuse write); with verified `conversationId`, write per-conversation override only.

### 5.6 Sensitive-Path Guard & Crash-Recoverable Staged Update (`src/core/guard.ts` & `src/core/settings.ts`)
- **`assertSafeTargetPath(targetPath, allowedRoots, opts)` (`src/core/guard.ts`)**:
  - Canonicalizes via `realpathSync` (on target or nearest existing ancestor) to defeat symlinks and Windows junctions; case-insensitive on `win32`; enforces containment in `allowedRoots` and blocks `/opt/antigravity/`.
  - **Hook distinction**:
    - Always rejects `.ssh`, `.env`, `.env.*`, `id_rsa`, `id_ed25519`, `.git/hooks`, and any host/existing `hooks/` or `hooks.json` outside Lift's own plugin root.
    - During `installPluginFromSource`, a legitimate plugin's own `hooks/` or `hooks.json` inside its newly created plugin target dir is permitted ONLY when `opts.allowPluginHooks === true` (after explicit user confirmation in UI/CLI).
  - **Write-time TOCTOU mitigation**: Before final write/rename, re-check parent `realpathSync` containment and `lstatSync` the final destination path (refuse write if final destination is an unexpected symlink/junction).
  - Wired into `/api/commands/drop-install`, `installSkillFromLocal`, `installPluginFromSource`, and `syncAgentsDirectory`.
- **Crash-Recoverable Staged `applyPluginUpdate` (`src/core/settings.ts`)**:
  1. **Startup / Pre-check Recovery**: If `.git/lift-update-in-progress.json` exists from a previously killed update, read `origHead`, run `git reset --hard <origHead>` (NO `git clean -fd`, so unrelated untracked user files are never deleted), and remove the marker file.
  2. **Pre-flight**: Verify clean working tree (`git status --porcelain` is empty); capture `origHead = git rev-parse HEAD`. If dirty, abort cleanly.
  3. **Fetch & Pin SHA**: `git fetch origin <branch> --quiet`; pin `targetSha = git rev-parse origin/<branch>`.
  4. **Ancestry Check**: `git merge-base --is-ancestor <origHead> <targetSha>`. If diverged, abort before modifying disk.
  5. **Write Crash Marker**: Write `.git/lift-update-in-progress.json` (`{ origHead, targetSha, startedAt }`).
  6. **Stage Non-Manifest Files First**: `git checkout --no-overlay <targetSha> -- . ':(exclude)plugin.json'` (handles additions, edits, and upstream deletions while leaving `plugin.json` untouched).
  7. **Write `plugin.json` Explicitly Last**: `git checkout <targetSha> -- plugin.json`, then advance branch ref cleanly with `git reset --soft <targetSha>` (moves `HEAD` without rewriting any already-staged worktree file), then delete `.git/lift-update-in-progress.json`.
  8. **Failure Rollback**: On any error in Steps 6–7, run `git reset --hard <origHead>` (never `git clean -fd`) and delete `.git/lift-update-in-progress.json`.

---

## 6. Phased Delivery & Acceptance Criteria

### Phase 1: Security Guard & Crash-Recoverable Staged Update
- **Modules**: `src/core/guard.ts`, `src/core/settings.ts`, `src/core/skills.ts`, `src/core/plugins.ts`, `src/core/agents-sync.ts`, `sidecars/panel/src/backend.ts`.
- **Acceptance Criteria**:
  1. Path guard blocks traversal (`../`), symlinks/Windows junctions escaping `allowedRoots`, case variants (`.SSH`, `.ENV`), host `hooks.json`/`.git/hooks`, and symlink destinations at write time; allows plugin-bundled hooks during `installPluginFromSource` only with `allowPluginHooks: true`.
  2. `applyPluginUpdate` succeeds on clean fast-forward with upstream additions & deletions, explicitly writing `plugin.json` last.
  3. `applyPluginUpdate` refuses dirty trees & diverged branches without touching disk; rolls back via `git reset --hard <origHead>` (preserving untracked user files) both on in-process failure AND on next-boot recovery when `.git/lift-update-in-progress.json` is left behind by a killed process.

### Phase 2: Dual-Entry Sidecar, Native Detection, Remote Env & Live Telemetry
- **Modules**: `src/core/environment.ts`, `src/core/ls-client.ts`, `src/core/telemetry.ts`, `src/hooks/runtime.ts`, `sidecars/panel/sidecar.json`, `sidecars/panel/main.mjs`, `sidecars/panel/src/backend.ts`, `web/src/components/AuxQuickPane.tsx`, `web/src/main.tsx`, `web/src/api.ts`.
- **Acceptance Criteria**:
  1. `sidecar.json` registers `/` (`AUX_PANE` compact switcher) and `/full` (`SIDEBAR` full console).
  2. Invalid/traversal `conversationId` values return `400`; URL `?conversationId=` cannot override `hostConversationId` and cannot trigger per-conversation policy writes (fail-closed `403` when backend lacks trusted host ID).
  3. `telemetry.ts` degrades cleanly on missing `node:sqlite`, locked DB, unknown schema, and >2 MB transcripts; verifies `rc~` ownership before falling back to `<sessionId>`; unit-tested with inclusive & separate cache token fixtures.
  4. `ls-client.ts` parses `{ plugins: [...] }`, enforces 1.5s timeout & 10s cache, and silently returns `null` on failure.
  5. `detectRuntimeEnvironment` disables CDP shortcut provisioning on Remote SSH & WSL, and parses `vscode-remote://` / `antigravity://` URIs.
  6. `/api/revision` immediately invalidates on API mutations & top-level config/dir changes, returns `unchanged: true` when idle, and syncs nested file edits within 30s.

### Phase 3: Standalone Web (`lift serve`), SSE & Mobile `/lift` Commands
- **Modules**: `src/cli/serve.ts`, `src/cli/index.ts`, `sidecars/panel/src/marketplace-and-commands.ts`.
- **Acceptance Criteria**:
  1. Unauthenticated `/`, `/full`, `/api/*`, `/events` return `401` with `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, and zero leaked tokens; wrong `Host` or mismatched `Origin` return `403`.
  2. Bootstrap `?token=` sets `HttpOnly; SameSite=Strict` cookie and redirects to `/full`; per-session CSRF token is separate from bootstrap token; `--allowed-host` and SSH `-L` port forwarding pass Host/Origin checks.
  3. Authenticated `GET /events` SSE pushes `refresh` on both API mutations AND external CLI/manual disk changes (via 5s server-side revision check).
  4. Chat `/lift skill` / `/lift mcp` without trusted `conversationId` fail closed; `lift sync` is dry-run preview by default and requires `--apply` to write.
  5. Full `npm run verify` (`tsc --noEmit && npm run build && npm test`) passes with 0 failures on Windows and Ubuntu.

---

## 7. What's Left to the Builder

- Visual styling details of `AuxQuickPane.tsx` and the `lift serve` 401 login form (matching existing `web/src/styles.css` variables).
- Exact SQLite column-probing queries inside `src/core/telemetry.ts` (dynamic `sqlite_master` inspection with graceful degradation).
- Deferring `GLOSSARY.md` / `KNOWN_DESIGN_DECISIONS.md` updates until after implementation (with user approval per `AGENTS.md`).

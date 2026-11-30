# Lift (`antigravity-lift`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `antigravity-lift` (`lift` CLI/TUI + bundled Web Dashboard) to manage Antigravity Skills, Plugins, and MCP servers across local projects and remote Antigravity VMs via `.antigravity/bundle.json`.

**Architecture:** A shared TypeScript Core Engine (`src/core/`) handles Skill, Plugin, MCP, Profile, and strict Sync operations against `~/.gemini/`, `/opt/antigravity/plugins/`, `~/.lift/`, and `<project>/.antigravity/bundle.json`. Both the CLI/TUI (`src/cli/`) and the local HTTP API + React Web Dashboard (`src/server/`, `web/`) consume this same core.

**Tech Stack:** Node.js 22 (ESM), TypeScript, `commander`, `@clack/prompts`, `hono` (or Node `http`), Vite + React (for bundled Web UI), `vitest`.

**Spec:** `docs/superpowers/specs/2026-11-29-lift-design.md`

## Global Constraints

- Target runtime: Node.js 22 (ESM); package name `antigravity-lift`, binary `lift`.
- Never commit secrets/tokens into `.antigravity/bundle.json` or tracked files; store secret values only in `~/.lift/secrets.local.json` or project `.env.local`.
- Never permanently delete Skills or MCP entries during toggle or strict `lift sync`; stash them safely in `~/.lift/disabled/`.
- Plugins in `/opt/antigravity/plugins/` are platform-managed and read-only (status & requirement verification only).
- `lift sync` is strict declarative by default (`--additive` opts out of stashing extras; `--allow-missing-env` opts out of failing on missing `envKeys`).

## Review Focus

1. **Corrupt or unrelated existing MCP JSON:** Reading/writing an existing MCP config must preserve unrelated server entries and create a `.bak` backup before mutating; malformed JSON must throw a clear error without overwriting the file.
2. **Secret leakage prevention:** Exporting or adding an MCP with `env` values must never write secret values into `.antigravity/bundle.json` (only `envKeys` are written).
3. **Strict sync safe stashing:** Running `lift sync` in strict mode with extra project-scoped Skills or tracked MCPs must move them to `~/.lift/disabled/` rather than deleting them.
4. **Local-path skill portability:** Exporting a local-directory skill into `.antigravity/bundle.json` must vendor (copy) it into `<project>/.gemini/skills/<name>` with `source: "vendored"` rather than writing an unportable local path.
5. **Non-TTY `lift sync` safety:** Missing `envKeys` or missing `required: true` plugins in a non-TTY environment must never hang on stdin; `lift sync` must exit non-zero with a clear checklist (unless `--allow-missing-env` is passed).

---

### Task 1: Project Scaffolding, Core Types & Local State (`~/.lift/`)

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `src/core/types.ts`
- Create: `src/core/state.ts`
- Test: `tests/core/state.test.ts`

**Interfaces:**
- Consumes: Node.js `fs/promises`, `path`, `os`
- Produces:
  - `BundleManifest`, `SkillEntry`, `PluginEntry`, `McpEntry`, `LiftRegistry`, `LiftProfile`, `SyncReport` in `src/core/types.ts`
  - `getLiftHome(override?: string): string`
  - `readRegistry(liftHome: string): Promise<LiftRegistry>`
  - `registerProject(liftHome: string, projectPath: string): Promise<LiftRegistry>`
  - `saveProfile(liftHome: string, profile: LiftProfile): Promise<void>`
  - `loadProfile(liftHome: string, name: string): Promise<LiftProfile>`
  - `readLocalSecrets(liftHome: string): Promise<Record<string, Record<string, string>>>`
  - `writeLocalSecrets(liftHome: string, projectKey: string, env: Record<string, string>): Promise<void>`

- [ ] **Step 1: Initialize `package.json`, `tsconfig.json`, `vitest.config.ts`**

Configure `"name": "antigravity-lift"`, `"type": "module"`, `"bin": { "lift": "./dist/cli/index.js" }`, `"scripts": { "build": "tsc && npm --prefix web run build", "test": "vitest run" }`, and install `commander`, `@clack/prompts`, `typescript`, `vitest`, `@types/node`.

- [ ] **Step 2: Write the failing test for state store**

```ts
// tests/core/state.test.ts
import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRegistry, registerProject, saveProfile, loadProfile, writeLocalSecrets, readLocalSecrets } from '../../src/core/state.js';

describe('Lift local state', () => {
  it('registers projects without duplicates and saves/loads profiles & secrets', async () => {
    const home = mkdtempSync(join(tmpdir(), 'lift-home-'));
    await registerProject(home, '/tmp/proj-a');
    const reg = await registerProject(home, '/tmp/proj-a');
    expect(reg.projects).toEqual(['/tmp/proj-a']);

    await saveProfile(home, { name: 'py', skills: [], plugins: [], mcps: [] });
    const prof = await loadProfile(home, 'py');
    expect(prof.name).toBe('py');

    await writeLocalSecrets(home, '/tmp/proj-a', { GITHUB_TOKEN: 'secret' });
    const secrets = await readLocalSecrets(home);
    expect(secrets['/tmp/proj-a'].GITHUB_TOKEN).toBe('secret');
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/core/state.test.ts`
Expected: FAIL (modules not found)

- [ ] **Step 4: Implement `src/core/types.ts` and `src/core/state.ts`**

Define all shared interfaces in `src/core/types.ts` and implement atomic JSON read/write helpers in `src/core/state.ts`.

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/core/state.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add package.json tsconfig.json vitest.config.ts src/core/types.ts src/core/state.ts tests/core/state.test.ts
git commit -m "feat: scaffold project, core types, and ~/.lift state store"
```

---

### Task 2: Skill Manager (Scan, GitHub/Local Install, Vendoring & Stash Toggle)

**Files:**
- Create: `src/core/skills.ts`
- Test: `tests/core/skills.test.ts`

**Interfaces:**
- Consumes: `SkillEntry` from `src/core/types.ts`
- Produces:
  - `listSkills(opts: { projectDir?: string; geminiHome: string }): Promise<InstalledSkill[]>`
  - `installSkillFromLocal(opts: { sourceDir: string; targetRoot: string; name?: string }): Promise<InstalledSkill>`
  - `installSkillFromGitHub(opts: { source: string; targetRoot: string; ref?: string; runner?: CommandRunner }): Promise<InstalledSkill>`
  - `vendorSkill(opts: { sourceDir: string; projectDir: string; name?: string }): Promise<InstalledSkill>`
  - `toggleSkill(opts: { name: string; activeRoot: string; liftHome: string; enable: boolean }): Promise<void>`

- [ ] **Step 1: Write the failing tests (including Review Focus #3 & #4)**

```ts
// tests/core/skills.test.ts
// 1. listSkills scans <project>/.gemini/skills, <project>/.agent/skills, and <geminiHome>/skills
// 2. vendorSkill copies a local skill into <project>/.gemini/skills/<name> and rejects missing SKILL.md
// 3. toggleSkill(false) moves skill to <liftHome>/disabled/skills/<name> and toggleSkill(true) restores it
// 4. installSkillFromGitHub parses owner/repo and owner/repo/subpath and invokes runner (gh/git)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/core/skills.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `src/core/skills.ts`**

Validate `SKILL.md` presence on install/vendor; parse `owner/repo` and `owner/repo/path/to/skill` GitHub refs; use `gh` / `git` via injectable `CommandRunner` for testability.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/core/skills.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/core/skills.ts tests/core/skills.test.ts
git commit -m "feat: add Skill Manager with GitHub/local install, vendoring, and stash toggle"
```

---

### Task 3: Plugin Inspector & MCP Manager

**Files:**
- Create: `src/core/plugins.ts`
- Create: `src/core/mcp.ts`
- Test: `tests/core/plugins-mcp.test.ts`

**Interfaces:**
- Consumes: `PluginEntry`, `McpEntry` from `src/core/types.ts`
- Produces:
  - `scanPlugins(pluginsRoot?: string): Promise<InstalledPlugin[]>`
  - `verifyRequiredPlugins(required: PluginEntry[], installed: InstalledPlugin[]): { ok: boolean; missing: string[] }`
  - `readMcpConfig(configPath: string): Promise<Record<string, RawMcpServer>>`
  - `upsertMcpServer(configPath: string, entry: McpEntry, envValues?: Record<string, string>): Promise<{ conflict?: boolean }>`
  - `toggleMcpServer(configPath: string, liftHome: string, name: string, enable: boolean): Promise<void>`

- [ ] **Step 1: Write the failing tests (including Review Focus #1 & #2)**

```ts
// tests/core/plugins-mcp.test.ts
// 1. scanPlugins reads plugin directories and bundled skills without touching tokens
// 2. readMcpConfig throws clearly on malformed JSON without modifying the file
// 3. upsertMcpServer preserves unrelated existing MCP servers and writes a .bak backup
// 4. upsertMcpServer detects collision when existing server has different command/url
// 5. toggleMcpServer(false) stashes server entry to <liftHome>/disabled/mcps/ and removes from active config
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/core/plugins-mcp.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `src/core/plugins.ts` and `src/core/mcp.ts`**

Ensure atomic temp-file-then-rename writes + `.bak` backup on MCP config mutations, and read-only scanning on `/opt/antigravity/plugins/`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/core/plugins-mcp.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/core/plugins.ts src/core/mcp.ts tests/core/plugins-mcp.test.ts
git commit -m "feat: add Plugin Inspector and atomic MCP Manager with collision detection"
```

---

### Task 4: Bundle Manifest & Strict Sync Engine

**Files:**
- Create: `src/core/bundle.ts`
- Test: `tests/core/bundle-sync.test.ts`

**Interfaces:**
- Consumes: `skills.ts`, `plugins.ts`, `mcp.ts`, `state.ts`
- Produces:
  - `readBundle(projectDir: string): Promise<BundleManifest>`
  - `writeBundle(projectDir: string, manifest: BundleManifest): Promise<void>`
  - `exportProjectToBundle(opts: { projectDir: string; geminiHome: string; mcpConfigPath: string }): Promise<BundleManifest>`
  - `syncProject(opts: SyncOptions): Promise<SyncReport>`

- [ ] **Step 1: Write the failing tests (including Review Focus #2, #3, #4, #5)**

```ts
// tests/core/bundle-sync.test.ts
// 1. exportProjectToBundle strips MCP env values into envKeys[] only (never writes secrets)
// 2. exportProjectToBundle vendors local-directory skills into <project>/.gemini/skills/ with source: "vendored"
// 3. syncProject (default strict mode) stashes extra project skills not in bundle.json to ~/.lift/disabled/
// 4. syncProject with additive: true leaves extra project skills untouched
// 5. syncProject in non-TTY fails (ok: false) if required plugin or envKey is missing (unless allowMissingEnv: true)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/core/bundle-sync.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `src/core/bundle.ts`**

Implement `readBundle`, `writeBundle`, `exportProjectToBundle`, and `syncProject` orchestrating Skill, Plugin, and MCP adapters.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/core/bundle-sync.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/core/bundle.ts tests/core/bundle-sync.test.ts
git commit -m "feat: add Bundle manifest export and strict declarative sync engine"
```

---

### Task 5: CLI & Interactive TUI (`lift`)

**Files:**
- Create: `src/cli/index.ts`
- Create: `src/cli/tui.ts`
- Test: `tests/cli/cli.test.ts`

**Interfaces:**
- Consumes: `bundle.ts`, `skills.ts`, `plugins.ts`, `mcp.ts`, `state.ts`, `server/app.ts`
- Produces: Executable `lift` CLI (`init`, `sync`, `ui`, `add`, `remove`, `list`, `status`, `profile save|apply`, and no-arg interactive TUI).

- [ ] **Step 1: Write the failing CLI integration tests**

```ts
// tests/cli/cli.test.ts
// 1. `lift init` creates .antigravity/bundle.json in a temp project dir
// 2. `lift sync` exits 0 when bundle is satisfied and exits non-zero when required plugin/env is missing in non-TTY
// 3. `lift status` outputs installed vs bundle diff cleanly
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/cli/cli.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `src/cli/index.ts` and `src/cli/tui.ts`**

Wire `commander` subcommands and `@clack/prompts` interactive menu when invoked with no arguments.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/cli/cli.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/cli/index.ts src/cli/tui.ts tests/cli/cli.test.ts
git commit -m "feat: add lift CLI subcommands and interactive TUI"
```

---

### Task 6: Local HTTP API & Bundled Web Dashboard (`lift ui`)

**Files:**
- Create: `src/server/app.ts`
- Create: `web/package.json`
- Create: `web/index.html`
- Create: `web/src/App.tsx` (plus clean components for Sidebar, Skills, Plugins, MCP Servers, Sync & Remote)
- Test: `tests/server/api.test.ts`

**Interfaces:**
- Consumes: Core Engine (`skills.ts`, `plugins.ts`, `mcp.ts`, `bundle.ts`, `state.ts`)
- Produces: `startServer(opts: { port: number; liftHome: string; geminiHome: string }): Promise<{ url: string; close: () => Promise<void> }>`

- [ ] **Step 1: Write the failing API tests**

```ts
// tests/server/api.test.ts
// 1. GET /api/projects returns registered projects
// 2. GET /api/resources?project=... returns skills, plugins, and mcps
// 3. POST /api/skills/toggle & POST /api/mcps/secrets update local state without writing secrets to bundle.json
// 4. POST /api/bundle/export generates .antigravity/bundle.json
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/server/api.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `src/server/app.ts` and `web/` SPA**

Build the lightweight API server (serving `dist/web` static assets) and the clean Web Dashboard with project switcher, toggle cards, `SKILL.md` preview, masked MCP env editor, Profile manager, and copyable `npx antigravity-lift sync` command.

- [ ] **Step 4: Run full build & test suite**

Run: `npm run build && npm test`
Expected: Build succeeds and all tests PASS.

- [ ] **Step 5: Commit & push**

```bash
git add src/server/app.ts web/ tests/server/api.test.ts
git commit -m "feat: add local Web Dashboard and API server for lift ui"
git push origin main
```

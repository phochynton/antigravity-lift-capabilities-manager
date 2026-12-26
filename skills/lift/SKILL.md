---
name: lift
description: Use when inspecting, toggling, moving between Global and Project scope, installing, or syncing Antigravity 2.0 Skills, Plugins, MCP servers, Context Budget, Profiles, or .antigravity/bundle.json, or when the Lift sidecar panel is unavailable in a remote VM.
---

# Antigravity Lift (`/lift`)

## 1. Per-Conversation Switcher (Desktop, Remote & Mobile)

- **Primary Interactive Entrypoint (All Platforms):** Call the `lift-router` MCP tool `lift_open_switcher` (passes `{ projectId }` if known). Antigravity renders the identical hierarchical switcher UI (`ui://lift/switcher.html`) inline in chat—supporting Desktop, Remote VM, and Mobile with per-conversation overrides, Project Default apply/reset, and live Context Budget.
- **Antigravity Desktop Sidecar (Admin Console):** Surface a clickable pill to open the full management panel:
  `[Open Antigravity Lift](sidecar://antigravity-lift/panel/)`
- **CLI / Non-UI Fallback:** When MCP App UI is unavailable, use `backend.mjs` (`dispatchApi`) or `lift` CLI below.

## 2. Locating `backend.mjs` & Inspecting State

Resolve `backend.mjs` before running Node one-liners (never assume `process.cwd()` is the Lift repo):

```bash
LIFT_BACKEND=$(
  for p in \
    "./sidecars/panel/backend.mjs" \
    "$HOME/.gemini/config/plugins/antigravity-lift/sidecars/panel/backend.mjs" \
    "$HOME"/*/antigravity-lift-capabilities-manager/sidecars/panel/backend.mjs \
    "$HOME"/*/*/antigravity-lift-capabilities-manager/sidecars/panel/backend.mjs; do
    [ -f "$p" ] && echo "$p" && break
  done
)
```

Inspect current state for a project (`PROJECT_DIR` defaults to `process.cwd()`, or `'global'` for Global-only):

```bash
LIFT_BACKEND="$LIFT_BACKEND" PROJECT_DIR="${PROJECT_DIR:-$PWD}" node -e "
import(process.env.LIFT_BACKEND).then(async ({ dispatchApi }) => {
  const project = process.env.PROJECT_DIR;
  await dispatchApi('/api/init', { workspaceUris: [project] });
  const res = await dispatchApi('/api/resources', { project });
  console.log(JSON.stringify(res.body, null, 2));
});
"
```

## 3. Required Output When `/lift` Is Invoked

When reporting capabilities in chat, ALWAYS include:
1. **Non-builtin Skills** (`~/.gemini/skills/`, `~/.gemini/config/skills/`, `<project>/.agents/skills/`).
2. **Plugins & MCP Servers** (hide internal `local-mcps` container plugin; list **Plugin / MCP 關聯（伴隨）Skills** under their parent Plugin / MCP while still counting them in non-builtin Skills; in VM also check `/opt/antigravity/plugins/<connected>/skills/` for connected plugins such as `github` or `context7`).
3. **Full Standby Context Budget Overview (max 20,000 tokens)** using `res.body.budget.overview`:

| 類別 | 項目數 | 常駐 Standby (tokens) |
|---|---|---|
| 非內建 Skills（`~/.gemini/skills/` 等） | `<nonBuiltinSkills.count>` | `~<standbyTokens>` |
| Plugin / MCP 關聯 Skills（列出名稱） | `<associatedSkills.count>` | `~<standbyTokens>` |
| 系統核心內建 Skills（`/opt/antigravity/builtin/skills/`） | `<systemBuiltinSkills.count>` | `~<standbyTokens>` |
| Lazy / Active MCP（列出名稱） | `<activeMcps.count>` | `~<standbyTokens>` |
| **全部總計** | **`<totalItems>`** | **`~<totalStandbyTokens> tokens（佔上限 <usagePercent>%）`** |

## 4. Safety & Context Budget Rules

- **Global Disable Safety:** Before disabling, removing, or moving (`global` → `project`) any `Global` (`scope: 'global'`) Skill, Plugin, or MCP, **warn the user that it affects all projects** and ask for confirmation—even if the user asks to disable it immediately.
- **Prefer `manual` over Disable for Skills:** Switching a writable Skill to `manual` (`disable-model-invocation: true`) reduces its standby Context Budget to `0` tokens while keeping `/skill-name` callable. User-owned Plugin Skills (`canSwitchMode: true`) can also switch to `manual`, **after warning the user that it may alter the plugin's automatic behavior**.
- **Context Budget Integrity:** Max budget is **20,000 tokens** (enabled `auto` Skills + enabled MCPs + system builtin overview). Report `res.body.budget` sorted descending by token usage; never double-count plugin-bundled items.
- **System-Layer Isolation:** Never mutate `/opt/antigravity/` read-only resources, or toggle/move `writable: false` skills.
- **Secrets:** Store MCP secrets via `/api/mcps/secrets` (`~/.lift/secrets.local.json`); never write raw secrets into `.antigravity/bundle.json` or git.

## 5. `dispatchApi` Route Quick Reference

| Action | Route | Payload |
|---|---|---|
| Toggle Skill | `/api/skills/toggle` | `{ name, scope: 'global'\|'project', project, enable, path }` |
| Skill Mode (`auto`/`manual`) | `/api/skills/invocation-mode` | `{ path, mode: 'auto'\|'manual', writable: true }` |
| Move Skill Scope | `/api/skills/move` | `{ name, path, toScope: 'project'\|'global', project }` → `{ ok, path }` |
| Install Skill (GitHub) | `/api/skills/install` | `{ source, scope, project }` |
| Drop Auto-Install (UI) | `/api/commands/drop-install` | `{ files: [{ name, content, sizeBytes }], scope, project, confirmLargeFile? }` |
| Toggle / Remove Plugin | `/api/plugins/toggle` / `remove` | `{ name, path, enable }` / `{ name, path }` |
| Install / Move Plugin | `/api/plugins/install` / `move` | `{ source, scope, project }` / `{ name, path, toScope, project }` |
| Toggle / Remove MCP | `/api/mcps/toggle` / `remove` | `{ name, enable, configPath }` / `{ name, configPath }` |
| Add MCP | `/api/mcps/add` | `{ name, scope, project, transport, command?, args?, url?, env? }` |
| Move MCP Scope | `/api/mcps/move` | `{ name, configPath, toScope: 'project'\|'global', project }` |
| Save MCP Secrets | `/api/mcps/secrets` | `{ project, env: { KEY: 'val' } }` |
| Bundle Export / Sync | `/api/bundle/export` / `sync` | `{ project }` / `{ project, additive: true, allowMissingEnv: true }` |
| Save / Apply / Delete Profile | `/api/profiles/save` / `apply` / `delete` | `{ name, project, description? }` / `{ name, project }` / `{ name }` |

## 6. CLI & Native Paths

- **CLI** (`lift` on `PATH`; all commands accept `-p <dir>`): `lift list --json`, `lift status --json`, `lift init` (detects legacy `.mcp.json` / `.gemini/mcp_config.json` / `.agents/mcp_config.json` and asks before moving to `.agents/plugins/local-mcps/mcp_config.json`), `lift sync --additive`, `lift add <skill|mcp|plugin> <target> -s <project|global>`, `lift remove <kind> <name>`, `lift profile save <name>`, `lift profile apply <name>`.
- **AGY2 & VM Native Paths:** Global uses `~/.gemini/config/{skills,disabled-skills,plugins,mcp_config.json}` + VM `~/.gemini/skills/`; Project uses `<project>/.agents/{skills,disabled-skills,plugins}` (`local-mcps/` is hidden from Plugin lists).
- **Visual Summary:** When asked for an interactive overview in chat, use `generative_ui` to render an `<agent-embed>` dashboard from `res.body`.

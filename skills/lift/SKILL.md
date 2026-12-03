---
name: lift
description: Use when inspecting, toggling, moving between Global and Project scope, installing, or syncing Antigravity 2.0 Skills, Plugins, MCP servers, Context Budget, Profiles, or .antigravity/bundle.json, or when the Lift sidecar panel is unavailable in a remote VM.
---

# Antigravity Lift (`/lift`)

## 1. Local Desktop vs. Remote VM

- **Antigravity Desktop:** Surface a clickable pill to open the side panel:
  `[Open Antigravity Lift](sidecar://antigravity-lift/panel/)`
- **Remote VM / In-Chat:** Sidecar panes are unavailable. Use the bundled `backend.mjs` (`dispatchApi`) or `lift` CLI.

## 2. Locating `backend.mjs`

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

Inspect current state for a project (`PROJECT_DIR` defaults to `process.cwd()`):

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

## 3. Safety & Context Budget Rules

- **Global Disable Safety:** Before disabling, removing, or moving (`global` → `project`) any `Global` (`scope: 'global'`) Skill, Plugin, or MCP, **warn the user that it affects all projects** and ask for confirmation—even if the user asks to disable it immediately.
- **Prefer `manual` over Disable for Skills:** Switching a writable Skill to `manual` (`disable-model-invocation: true`) reduces its standby Context Budget to `0` tokens while keeping `/skill-name` callable.
- **Context Budget Integrity:** Max budget is **20,000 tokens** (enabled `auto` Skills + enabled MCPs). Report `res.body.budget` directly sorted descending by token usage; never double-count plugin-bundled items.
- **System-Layer Isolation:** Never expose or mutate `/opt/antigravity/` read-only resources, or toggle `writable: false` / `canSwitchMode: false` skills.
- **Secrets:** Store MCP secrets via `/api/mcps/secrets` (`~/.lift/secrets.local.json`); never write raw secrets into `.antigravity/bundle.json` or git.

## 4. `dispatchApi` Route Quick Reference

| Action | Route | Payload |
|---|---|---|
| Toggle Skill | `/api/skills/toggle` | `{ name, scope: 'global'\|'project', project, enable, path }` |
| Skill Mode (`auto`/`manual`) | `/api/skills/invocation-mode` | `{ path, mode: 'auto'\|'manual', writable: true }` |
| Move Skill Scope | `/api/skills/move` | `{ name, path, toScope: 'project'\|'global', project }` → `{ ok, path }` |
| Install Skill (GitHub) | `/api/skills/install` | `{ source, scope, project }` |
| Toggle / Remove Plugin | `/api/plugins/toggle` / `remove` | `{ name, path, enable }` / `{ name, path }` |
| Install / Move Plugin | `/api/plugins/install` / `move` | `{ source, scope, project }` / `{ name, path, toScope, project }` |
| Toggle / Remove MCP | `/api/mcps/toggle` / `remove` | `{ name, enable, configPath }` / `{ name, configPath }` |
| Add MCP | `/api/mcps/add` | `{ name, scope, project, transport, command?, args?, url?, env? }` |
| Move MCP Scope | `/api/mcps/move` | `{ name, configPath, toScope: 'project'\|'global', project }` |
| Save MCP Secrets | `/api/mcps/secrets` | `{ project, env: { KEY: 'val' } }` |
| Bundle Export / Sync | `/api/bundle/export` / `sync` | `{ project }` / `{ project, additive: true, allowMissingEnv: true }` |
| Save / Apply / Delete Profile | `/api/profiles/save` / `apply` / `delete` | `{ name, project, description? }` / `{ name, project }` / `{ name }` |

## 5. CLI & Native Paths

- **CLI** (when `lift` is on `PATH`; all commands accept `-p <dir>`): `lift list --json`, `lift status --json`, `lift init`, `lift sync --additive`, `lift add <skill|mcp|plugin> <target> -s <project|global>`, `lift remove <kind> <name>`, `lift profile save <name>`, `lift profile apply <name>`.
- **AGY2 Native Paths:** Global uses `~/.gemini/config/{skills,disabled-skills,plugins,mcp_config.json}`; Project uses `<project>/.agents/{skills,disabled-skills,plugins}` (Project MCPs live in `.agents/plugins/local-mcps/mcp_config.json`, auto-managed by `/api/mcps/move`).
- **Visual Summary:** When asked for an interactive overview in chat, use `generative_ui` to render an `<agent-embed>` dashboard from `res.body`.

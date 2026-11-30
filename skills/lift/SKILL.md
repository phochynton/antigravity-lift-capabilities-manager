---
name: lift
description: Manage Antigravity 2.0 Skills (auto/manual/built-in), Plugins, MCP servers, and Project Bundles via the Antigravity Lift side panel or CLI/inline chat in remote VMs.
---

# Antigravity Lift (`/lift`)

Use this skill when the user wants to inspect, enable/disable, or sync **Skills**, **Plugins**, **MCP servers**, or **`.antigravity/bundle.json`** — especially in remote Linux VM conversations where the Auxiliary Side Pane is unavailable.

## 1. Quick Side-Pane Launch (Local Antigravity Desktop)

When running in Antigravity Desktop, surface a clickable pill to open the side panel:

`[Open Antigravity Lift](sidecar://antigravity-lift/panel/)`

## 2. Remote VM / In-Chat Management

In cloud/remote VM conversations (where custom sidecar panes are not mounted), manage resources directly using the plugin's bundled backend or CLI:

### Inspect current state (Skills, Plugins, MCPs, Bundle)
Run a quick Node one-liner against the plugin's bundled `backend.mjs` (no `npm install` needed):

```bash
node -e "
import('./sidecars/panel/backend.mjs').then(async ({ dispatchApi }) => {
  const init = await dispatchApi('/api/init', { workspaceUris: [process.cwd()] });
  const res = await dispatchApi('/api/resources', { project: process.cwd() });
  console.log(JSON.stringify({ init: init.body, resources: res.body }, null, 2));
});
"
```

*(If running from a different working directory, replace `./sidecars/panel/backend.mjs` with the installed plugin path, e.g. `~/.gemini/config/plugins/antigravity-lift/sidecars/panel/backend.mjs`.)*

### Toggle Skill / Plugin / MCP
Call `dispatchApi` with the corresponding route:
- **Skill**: `dispatchApi('/api/skills/toggle', { name, scope, project, enable, path })`
- **Skill invocation mode**: `dispatchApi('/api/skills/invocation-mode', { path, mode: 'auto' | 'manual', writable: true })`
- **Plugin**: `dispatchApi('/api/plugins/toggle', { name, path, enable })`
- **MCP**: `dispatchApi('/api/mcps/toggle', { name, enable, configPath })`
- **Bundle Export / Sync**: `dispatchApi('/api/bundle/export', { project })` or `dispatchApi('/api/bundle/sync', { project, additive: true, allowMissingEnv: true })`

### Inline Visual Summary
If the user asks for an interactive overview in chat, use the `generative_ui` skill to render a compact `<agent-embed>` dashboard from the JSON output above.

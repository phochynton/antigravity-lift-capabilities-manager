# Terminology Glossary / 術語詞彙表

This glossary defines the canonical English and Traditional Chinese (Taiwan) terms used across the UI, CLI, documentation, and codebase of **Antigravity Lift — Capabilities Manager**.

| English | 繁體中文（台灣用語） | Definition / 說明 |
| :--- | :--- | :--- |
| **Capabilities** | **擴充能力** | Umbrella term for user-managed **Skills**, **Plugins**, and **MCP Servers**. |
| **Skill** | **Skill（技能）** | A `SKILL.md`-based capability directory that teaches the agent a workflow or domain skill. |
| **Plugin** | **Plugin（外掛）** | An installable extension package (`plugin.json`) that may bundle Skills, MCP servers, or sidecar UIs. |
| **MCP Server** | **MCP 伺服器** | A Model Context Protocol server (`stdio`, `sse`, `http`, `streamable-http`) providing external tools. |
| **Auto-invoked** | **自動觸發** | Skill mode (`disable-model-invocation` unset/false) where metadata is injected into the active context so the agent can invoke it automatically. |
| **Manual (`/cmd`)** | **手動指令 (`/`)** | Skill mode (`disable-model-invocation: true`) that loads on demand only when explicitly invoked via `/command`, consuming `0` active context tokens. |
| **Project Scope** | **專案範圍** | Capabilities stored inside a specific project (`.agents/skills/`, `.agents/plugins/`, `.agents/plugins/*/mcp_config.json`) that apply only to that project. |
| **Global Scope** | **全域範圍** | Capabilities stored in user config (`~/.gemini/config/skills/`, `~/.gemini/config/plugins/`, `~/.gemini/config/mcp_config.json`) that apply across all projects. |
| **Inherits Global** | **繼承全域設定** | State of a project with no independent `.agents/skills/` or `.agents/plugins/` resources that directly inherits Global capabilities. |
| **Change Project Name** | **更改專案名稱** | Action (with warning confirmation) that updates the `name` field in an existing `~/.gemini/config/projects/<id>.json` file. |
| **Move to Project** | **移至專案** | Relocates a Global capability into the currently selected project so other projects no longer load it. |
| **Move to Global** | **移至全域** | Relocates a Project capability into Global scope so it is shared across all projects. |
| **Context Budget** | **Context 預算** | Estimated token overhead of active Capabilities (enabled Auto-invoked Skills + enabled MCP servers) against the 20,000-token cap, sorted highest-usage first. |
| **Stashed / Disabled** | **已停用** | Temporarily disabled capability moved to `~/.gemini/config/disabled-skills/` or `<project>/.agents/disabled-skills/` (Skills) or `~/.lift/disabled/` (Plugins/MCPs). |
| **Project Bundle** | **專案 Bundle** | Portable manifest (`.antigravity/bundle.json`) describing a project's Skills, Plugins, and MCPs for team/remote sync. |
| **Profile** | **設定檔 (Profiles)** | Reusable snapshot of a project's Bundle saved under `~/.lift/profiles/` using the project's name, managed in the **Sync** tab. |
| **Project Default** | **專案預設** | Baseline capability toggle state persisted per Project in `~/.lift/policy-state.json`, inherited automatically by every new conversation. |
| **Conversation Override** | **本對話獨立開關** | Per-conversation capability toggles keyed by `rootConversationId` that override Project Default without affecting concurrent conversations. |
| **New-Chat Draft** | **新對話草稿** | Temporary pre-first-message toggle state (5-minute TTL) automatically bound to `rootConversationId` on `SessionStart` for blank new chats. |
| **Lift MCP Router** | **Lift MCP 路由代理** | Fail-closed stdio MCP proxy (`lift-router`) exposing `lift_open_switcher`, `lift_mcp_discover`, and `lift_mcp_call` isolated by host `_meta`. |
| **Settings** | **設定** | Panel configuration tab for UI language (`auto` / `zh-TW` / `zh-CN` / `en`), opt-in Electron CDP topbar settings, and weekly/manual GitHub self-update checks. |
| **Quick Switcher (`AUX_PANE`)** | **快速切換面板（窄版）** | Compact right-pane Sidecar view (`/`) focused on active-conversation toggles and Static vs. Live Context Budget. |
| **Admin Console (`SIDEBAR`)** | **完整管理主控台（寬版）** | Full-width Sidebar view (`/full`) for managing Projects, Skills, Plugins, MCPs, Commands, Sync/Bundles/Profiles, and Settings. |
| **Live Conversation Telemetry** | **即時對話用量** | Strictly read-only current-conversation token and cache-hit metrics read from local SQLite / `transcript.jsonl` (badged `(估算)` when estimated). |
| **Standalone Web (`lift serve`)** | **獨立網頁模式 (`lift serve`)** | Authenticated local HTTP + SSE dashboard server for headless VMs, SSH port forwarding, or Tailscale/mobile browsers. |

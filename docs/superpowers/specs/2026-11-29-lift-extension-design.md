# Lift (`antigravity-lift`) — IDE Extension & Antigravity 2.0 Design

**Date:** 2026-11-29  
**Repository:** `phochynton/antigravity-lift`  
**Status:** Approved

---

## 1. Intent & Why

Previously, `antigravity-lift` exposed a CLI/TUI and a browser-based Web Dashboard (`lift ui` + `src/server/`). Opening an external browser tab and manually registering project paths created unnecessary friction, and the scanner did not cover Antigravity 2.0 paths, global inheritance visibility, Skill invocation-mode classification/toggling, or system-locale i18n (Traditional Chinese).

**Lift** is redesigned as a **CLI + IDE Extension (Plugin)** sharing a unified Core Engine (`src/core/`):
- **IDE Extension (`extension/`):** Runs directly inside the Antigravity / VS Code IDE **Secondary Side Bar (右側輔助面板)** via `WebviewViewProvider`, calling `src/core/` directly in the Extension Host without any local HTTP server or browser window.
- **CLI (`src/cli/`):** Preserves `lift sync`, `lift list`, `lift status`, `lift init`, `lift add/remove`, `lift profile`, and interactive TUI for terminal and remote VM automation.
- **Removed:** `src/server/`, `tests/server/`, and `lift ui` are completely removed.

---

## 2. Approaches Considered

| Approach | Summary | Trade-offs | Verdict |
|---|---|---|---|
| **A. Keep `lift ui` HTTP server + iframe** | Embed `http://127.0.0.1:4173` inside an IDE panel. | Still requires port management, server lifecycle, and auth/CORS handling. | Rejected |
| **B. CLI + Native VS Code / Antigravity Extension (`WebviewViewProvider`)** | Extension Host calls `src/core/` directly; React UI runs inside a VS Code Webview in `secondarySideBar` communicating via `postMessage`. | Zero HTTP server, native IDE theme/locale integration, automatic workspace discovery, clean separation of Core vs. UI. | **Selected** |

---

## 3. Architecture & Core Features

### 3.1 Antigravity 2.0 Path Discovery & Global Inheritance
1. **Skill Roots:**
   - **Project-level:** `<project>/.agents/skills/` (Antigravity 2.0 standard), `<project>/.agent/skills/`, `<project>/.gemini/skills/`, plus legacy workflows `<project>/.agents/workflows/*.md` and `<project>/.agent/workflows/*.md`.
   - **Global-level:** `~/.gemini/antigravity/skills/`, `~/.gemini/antigravity-cli/skills/`, `~/.agents/skills/`, `~/.gemini/skills/`.
   - **Built-in & Plugin-bundled:** `/opt/antigravity/builtin/skills/` and `/opt/antigravity/plugins/*/skills/`.
2. **MCP Config Discovery:**
   - `~/.gemini/antigravity/mcp_config.json` (IDE), `~/.gemini/antigravity-cli/mcp_config.json` (CLI), and project-level `<project>/.agents/mcp_config.json` or `<project>/.mcp.json` when present.
3. **Global Inheritance Visibility:**
   - When a project has no project-level skill/config directory (`.agents/`, `.agent/`, `.gemini/`), Lift explicitly marks the project as **Inherits Global (`繼承全域設定`)** and continues to display all effective Global and Built-in skills with clear origin badges (`Project`, `Global`, `Built-in`, `Plugin`).

### 3.2 Skill Classification & Invocation Mode Toggling
1. **Three Categories:**
   - **`auto` (進入 Token / Agent 自動呼叫):** Writable/installed skills where `disable-model-invocation` is not `true`. Loaded into the agent's skill catalog/token budget for automatic invocation.
   - **`manual` (使用者主動呼叫):** Skills with `disable-model-invocation: true` in `SKILL.md` YAML frontmatter, plus workflow files (`*.md` under `.agents/workflows/` or `.agent/workflows/`). Excluded from agent auto-invocation tokens; invoked explicitly by the user via `/skill-name`.
   - **`builtin` (Built-in 系統內建):** Skills from `/opt/antigravity/builtin/skills/` or `/opt/antigravity/plugins/*/skills/`. Read-only.
2. **Toggling Invocation Mode (`auto` ↔ `manual`):**
   - For any writable `SKILL.md` (Project or Global), Lift safely parses and updates the YAML frontmatter:
     - Switching `auto` → `manual` sets `disable-model-invocation: true`.
     - Switching `manual` → `auto` removes `disable-model-invocation` (or sets it to `false` / deletes the key), preserving all other frontmatter keys and the Markdown body verbatim.

### 3.3 Automatic Project Scanning
- **In IDE Extension:** Automatically includes all open `vscode.workspace.workspaceFolders`, plus scans common local project roots (`~`, `~/projects`, `~/workspace`, `~/code`, `~/dev`, `~/Documents`, and user-configured `lift.scanRoots` setting) up to depth 2 for directories containing `.antigravity/`, `.agents/`, `.agent/`, `.gemini/`, or `.git/`, merged with `~/.lift/registry.json`.
- **In Core (`src/core/projects.ts`):** Reusable `scanLocalProjects()` utility with deduplication and fast directory filtering (skipping `node_modules`, `.git`, `dist`, hidden cache dirs).

### 3.4 IDE Extension (`extension/`)
- **Contributes:**
  - `viewsContainers.secondarySideBar` (and `views.antigravity-lift-panel`) so Lift opens directly in the **Right Auxiliary Panel (右側輔助面板)**.
  - Command `antigravity-lift.openPanel` to focus the right-side panel.
  - Configuration settings: `lift.scanRoots` (string[]), `lift.language` (`"auto" | "zh-TW" | "en"`).
- **Webview UI (`web/`):** Built with Vite + React into `extension/media/webview/`, using a transport abstraction (`vscode.postMessage` bridge) instead of `fetch('/api/...')`.

### 3.5 Internationalization (i18n)
- **Locale Detection:** Uses `vscode.env.language` (in Extension) or `LC_ALL` / `LANG` / `Intl` (in CLI), mapping `zh-Hant` / `zh-TW` / `zh-HK` / `zh` → `zh-TW`, others → `en`.
- **Supported Locales:** **Traditional Chinese (`zh-TW`)** provided first-class alongside **English (`en`)**, with a language switcher in the panel header.

---

## 4. Verification Plan
- `npm test` (Vitest unit & integration tests for core Antigravity 2.0 scanning, frontmatter toggling, project auto-scan, global inheritance metadata, i18n, and CLI without `lift ui`).
- `npm run build` (Core + CLI TypeScript build, Webview Vite build, Extension TypeScript/esbuild bundle).
- Package `.vsix` verification (if `@vscode/vsce` or extension manifest validation is available).

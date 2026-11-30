# Lift (`antigravity-lift`) — Design Document

**Date:** 2026-11-29  
**Repository:** `phochynton/antigravity-toolkits-management-lift`  
**Status:** Approved

---

## 1. Intent & Why

Managing **Skills**, **Plugins**, and **MCP servers** across multiple Antigravity projects—both on a local machine and inside remote Antigravity project VMs—currently requires manual file copying, editing JSON configs by hand, and re-configuring each remote environment from scratch.

**Lift** solves this by providing an **easy-to-use, unified manager** with both a **visual Web Dashboard** (for effortless browsing, toggling, and configuring) and a **CLI + interactive TUI** (for fast terminal and remote VM workflows), backed by a portable project manifest that keeps local and remote environments in sync via Git.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Effortless UX ("容易使用"):** Non-experts can manage Skills, Plugins, and MCPs without hand-editing JSON or remembering complex paths.
- **Unified Resource Model:** Manage all three Antigravity extension types—**Skills**, **Plugins**, and **MCP servers**—in one place.
- **Dual Interface (A + B):**
  - **Web UI (`lift ui`)** for visual management, browsing, toggling, Profile editing, and MCP parameter setup.
  - **CLI + Interactive TUI (`lift`)** for terminal workflows and one-command remote VM provisioning (`lift sync`).
- **Local ↔ Remote Parity:** A declarative project bundle (`.antigravity/bundle.json`) committed to the project's Git repo lets any remote Antigravity VM reproduce the exact project setup in one command.
- **Reusable Profiles:** Save and apply curated sets of Skills, Plugins, and MCPs across projects (e.g., `frontend`, `python-ml`).

### Non-Goals
- **Not a live remote-control daemon / SSH multiplexer:** Lift does not maintain persistent WebSocket/tunnel agents inside remote VMs or push changes over SSH. Sync happens declaratively through Git + `lift sync`.
- **Not a public SaaS marketplace:** Lift installs from GitHub repos, local directories, or built-in/user-added registries without requiring a central hosted backend.
- **Not a secret vault:** Lift does not store or sync API keys/tokens in Git.

### Anti-Goals
- **Never commit secrets to Git:** MCP tokens, API keys, and credentials must never be written into `.antigravity/bundle.json` or any tracked file.
- **Never break existing Antigravity configs:** Lift must preserve unrelated comments/entries in existing user configs and back up before modifying shared files.
- **Never require heavy runtime dependencies in remote VMs:** Remote sync must work out of the box with standard Node.js (already preinstalled in Antigravity VMs).

---

## 3. Environment & Constraints

Based on inspection of the Antigravity remote VM environment:
1. **Skills:** User/global skills reside in `~/.gemini/skills/<skill-name>/` (containing `SKILL.md` and optional `scripts/`, `references/`, `assets/`). Project-scoped skills can live in `<project>/.gemini/skills/` or `<project>/.agent/skills/`.
2. **Plugins:** In Antigravity remote VMs, plugins are mounted at `/opt/antigravity/plugins/<plugin>/` (with `skills/` and `scripts/`), and CLIs are on `PATH` via `/opt/antigravity/bin`. Local machines may have different plugin availability; Lift should detect connected/installed plugins and clearly report any missing plugins rather than faking or bypassing platform plugin auth.
3. **MCP Servers:** Configured via JSON (e.g., Antigravity / Gemini MCP config files) specifying `command`, `args`, `env`, or `url`.
4. **Remote VM Connectivity:** Antigravity remote VMs do not expose inbound SSH from the user's laptop, but they natively clone connected GitHub repositories and have Node.js 22 and `git`/`gh` preinstalled.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Verdict |
|---|---|---|---|
| **A. Web UI + Project Manifest** | Local Web Dashboard + `.antigravity/bundle.json` synced via Git. | Very intuitive and visual; requires browser, less handy inside headless remote VMs. | Partial fit |
| **B. CLI + Interactive TUI** | Terminal-only tool (`lift`) with arrow-key menus and `lift sync`. | Works identically locally and in remote VMs; harder to browse rich skill docs or edit complex MCP forms. | Partial fit |
| **C. Hub & Spoke Live Agent** | Local Web UI + background agent in every remote VM over tunnels. | Real-time remote control; high complexity (NAT traversal, auth, VM sleep/reconnect). | Rejected (overkill) |
| **A + B Hybrid (Chosen)** | **Shared Core Engine** powering both **CLI/TUI (`lift`)** and a **local Web Dashboard (`lift ui`)**, synced via `.antigravity/bundle.json`. | Best of both worlds: visual ease locally, zero-friction one-command sync in remote VMs, simple Git-based sync. | **Selected** |

---

## 5. Architecture & Key Design Decisions

> **Note:** Decisions marked *(Proposed Call)* were chosen as sensible defaults for ease of use and zero-friction remote compatibility, and are open for user confirmation.

### 5.1 Distribution & Tech Stack *(User Confirmed + Proposed Call)*
- **Distribution:** Published to the public **npm** registry as `antigravity-lift` (exposing the `lift` CLI binary and bundling the pre-built Web UI static assets), so `npx antigravity-lift sync` works out of the box in remote VMs. During pre-publish development, `npx github:phochynton/antigravity-toolkits-management-lift sync` is also supported via a `prepare` script / pre-built `dist/`.
- **Language & Runtime *(Proposed Call)*:** TypeScript on **Node.js 22** (ESM), matching the runtime preinstalled in Antigravity remote VMs.

### 5.2 Core Engine (`src/core/`)
All business logic lives in a shared core consumed by both the CLI/TUI and the Web UI's local API server:
1. **Adapters / Scanners:**
   - **Skill Manager *(Proposed Call)*:** Reads/writes `<project>/.gemini/skills/` (project-scoped default, also reading `<project>/.agent/skills/` if present) and `~/.gemini/skills/` (global). Installs from GitHub using `git` / `gh` CLI when available (supporting private repos seamlessly) with HTTPS fallback. If a user adds a skill from a local directory and exports to `bundle.json`, Lift vendors (copies) it into `<project>/.gemini/skills/<name>` (`source: "vendored"`) so it travels with Git to remote VMs.
   - **Plugin Inspector *(Proposed Call)*:** Scans `/opt/antigravity/plugins/` and `/opt/antigravity/bin/` (and configurable local paths) to show installed/connected plugins and their bundled skills. Because platform plugins are read-only/platform-managed, the Plugins view is **status-and-requirements only** (no broken delete/disable toggle).
   - **MCP Manager *(Proposed Call)*:** Reads/writes project-level and global Antigravity MCP JSON configs safely (atomic write + `.bak` backup). Separates structural config (`command`, `args`, `url`, `envKeys`) from secret values. If a global MCP server name collides with another project's definition, Lift detects the conflict and prompts (or warns in non-TTY) rather than silently overwriting.
   - **Toggling / Stash State Machine *(Proposed Call)*:** Because Antigravity has no native `disabled` flag for skill directories, toggling a Skill or MCP off moves it safely into `~/.lift/disabled/` (and restores it when toggled back on), rather than deleting files.
2. **Project Manifest (`.antigravity/bundle.json`):**
   - Committed to each project repo. Declares:
     - `skills`: list of `{ name, source, scope: "project" | "global", ref? }` (where `source` is a GitHub ref, `"vendored"`, or `"builtin"`)
     - `plugins`: list of `{ name, required: boolean }`
     - `mcps`: list of `{ name, scope: "project" | "global", transport, command?, args?, url?, envKeys?: string[] }`
3. **Local State (`~/.lift/`):**
   - `registry.json`: list of known local project paths for the Web UI project switcher.
   - `profiles/<name>.json`: saved reusable templates.
   - `disabled/`: stashed Skills and MCP entries that are toggled off or pruned during strict sync.
   - `secrets.local.json` (or `.env.local` per project, gitignored): stores user-entered MCP env values locally only.

### 5.3 CLI & Interactive TUI (`lift`)
- `lift` (no args): Launches an interactive TUI menu (select project, browse/toggle Skills/Plugins/MCPs, run sync, or launch Web UI).
- `lift ui [--port 4173]`: Starts the local HTTP API + Web Dashboard and opens the browser.
- `lift init`: Initializes `.antigravity/bundle.json` in the current project (optionally importing currently active Skills/MCPs or applying a Profile).
- `lift sync` **(Strict Declarative Mode — User Confirmed):**
  1. Reads `.antigravity/bundle.json` in the current directory.
  2. Installs/updates all declared Skills and MCPs.
  3. **Strict alignment:** Any extra project-scoped Skills or project-tracked MCPs not listed in `bundle.json` are safely stashed into `~/.lift/disabled/` (never permanently deleted; `--additive` flag available to opt out of stashing).
  4. Verifies `required: true` Plugins are present/connected; exits non-zero if a required plugin is missing or an installation fails.
  5. Resolves `envKeys` from shell env / `.env.local` (or prompts in a TTY); in non-TTY environments, exits non-zero with a clear missing-env checklist unless `--allow-missing-env` is passed.
- `lift add <skill|mcp|plugin> <source>` / `lift remove <name>` / `lift list` / `lift status`
- `lift profile save <name>` / `lift profile apply <name>`

### 5.4 Web Dashboard (`lift ui`)
- **Left Sidebar:** Global scope, registered Local Projects (with "+ Add Project" folder picker/input), and Saved Profiles.
- **Main Workspace:**
  - **Tabs:** `Skills` | `Plugins` | `MCP Servers` | `Sync & Remote`
  - **Cards & Toggles:** Enable/disable Skills and MCPs, inspect `SKILL.md` preview, view Plugin status & requirements, add from GitHub URL or local path, edit MCP env vars safely (masked inputs saved only to local storage).
  - **Sync & Remote Tab:** Shows diff between current environment and `.antigravity/bundle.json`, one-click "Export to Bundle", and a copyable `npx antigravity-lift sync` command for remote VMs.

---

## 6. What's Left to the Builder

- Exact choice of CLI/TUI libraries (e.g., `commander` + `@clack/prompts` or `ink`).
- Exact frontend stack for the bundled Web UI (e.g., Vite + React + Tailwind or lightweight vanilla/Preact).
- Exact Antigravity MCP config file path discovery across macOS/Linux/Windows local setups vs. Antigravity remote VM.
- Unit and integration test suite structure (e.g., `vitest` with temp-dir fixtures for `~/.gemini` and project repos).

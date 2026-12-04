<a id="en"></a>
<div align="center">
  <img src="./assets/logo.svg" alt="Antigravity Lift Logo" width="72" height="72" />
  <h1>Antigravity Lift — Capabilities Manager <code>v1.0.0</code></h1>
  <p>
    <strong>Antigravity 2.0 Native Plugin, CLI &amp; <code>/lift</code> Skill</strong> — Manage your <strong>Capabilities</strong> (Skills, Plugins, and MCP Servers), monitor <strong>Context Budget</strong>, sync <strong>Project Bundles &amp; Profiles</strong>, and relocate capabilities between <strong>Global</strong> and <strong>Project</strong> scopes directly from the Antigravity Auxiliary Pane or in remote VMs.
  </p>
  <p>
    <a href="#en">English</a> |
    <a href="#zh-tw">繁體中文</a>
  </p>
</div>

## Sound Familiar? (Pain Points → Solutions)

- **Have you ever wondered why your agent hits context limits before you even start?**
  → **Context Budget Breakdown** calculates token overhead across enabled **Auto-invoked** Skills and **MCP Servers** against the **20,000-token Context Budget cap** (sorted highest-usage first, with zero double-counting for plugin-bundled items). Switch heavy Skills to **Manual (`/cmd`)** in one click to drop their standby footprint to `0` tokens.
- **Have you ever installed a Skill or MCP Server for one repo, only for every other project to load it too?**
  → **Project vs. Global Scope Relocation** lets you **Move to Project** or **Move to Global** in one click (automatically managing `.agents/plugins/local-mcps/` for Project MCPs), and warns you before disabling any **Global** capability so you never break other workspaces by accident.
- **Have you ever had two Antigravity projects in the same folder collapse into one, or struggled to rename a project?**
  → **UUID-Keyed Antigravity Project Discovery** reads `~/.gemini/config/projects/*.json` by `id` (UUID) and `name`—preserving multiple projects sharing the same folder as well as empty-resource projects (**Inherits Global**)—and lets you **Change Project Name** safely (with confirmation warning) directly in the existing project JSON.
- **Have you ever wasted time rebuilding your Skills, Plugins, and MCP setup on a new machine or remote VM?**
  → **Project Bundles &amp; Profiles** export portable `.antigravity/bundle.json` manifests, save reusable **Profiles** under your project's name, and restore everything with `lift sync`—plus the built-in **`/lift` Skill** lets agents inspect and manage capabilities directly in remote VMs where the sidecar pane is unavailable.

## Key Features

- **Context Budget Breakdown**: Estimates active context token consumption across enabled **Auto-invoked** Skills and **MCP Servers** (sorted highest usage first) against the **20,000-token** Context Budget cap, with percentage share and zero double-counting for plugin-bundled capabilities.
- **Capability-Focused Sidebar &amp; Mounted Folders**: Automatically discovers Antigravity projects from `~/.gemini/config/projects/*.json` (excluding `sidecar` and `outside-of-project`), `state.vscdb` / `storage.json` / `workspaceStorage`, and persistent **History Folders**. Displays 3-color capability badges (Skill / Plugin / MCP counts + Context Budget %) and supports conflict-safe folder mounting onto projects.
- **Safe Project Rename**: **Change Project Name** updates the `name` field in existing `~/.gemini/config/projects/<id>.json` files after a confirmation warning (rejecting missing configs without creating stray files).
- **Project vs. Global Scope Relocation**: Groups capabilities by **Project Scope** and **Global Scope** with one-click **Move to Project** and **Move to Global**. Pathless projects remain safely read-only for capability writes.
- **Global Disable Warning**: Prompts with a clear warning before disabling a **Global** capability, reminding you it affects all projects.
- **System-Layer Isolation**: Automatically excludes read-only system-layer resources (`/opt/antigravity/`) so you only manage capabilities you own.
- **Skill Mode Switching**: Filter between **Auto-invoked** and **Manual (`/cmd`)** skills, and toggle `disable-model-invocation: true` in one click.
- **Remote VM `/lift` Skill &amp; CLI**: Manage Skills, Plugins, MCPs, Bundles, and Profiles from chat in remote VMs via the bundled `/lift` skill (`sidecars/panel/backend.mjs`) or via the `lift` CLI/TUI.
- **Sync &amp; Profiles**: Save reusable **Profiles** (stored under `~/.lift/profiles/`), keep MCP secrets local (`~/.lift/secrets.local.json`), and export/sync `.antigravity/bundle.json` inside the **Sync** tab.
- **Settings, Theme Sync &amp; Self-Update**: Syncs with host Antigravity theme and font size (`12px`/`14px`/`16px`), switches between **Auto**, **English**, **繁體中文 (`zh-TW`)**, and **简体中文 (`zh-CN`)**, and checks/applies GitHub updates manually or weekly.

## Installation

Clone into `~/.gemini/config/plugins/antigravity-lift` (no `npm install` required for the prebuilt sidecar):

```bash
# macOS / Linux
git clone --filter=blob:none --single-branch https://github.com/phochynton/antigravity-lift-capabilities-manager.git ~/.gemini/config/plugins/antigravity-lift
```

```powershell
# Windows (PowerShell)
git clone --filter=blob:none --single-branch https://github.com/phochynton/antigravity-lift-capabilities-manager.git "$env:USERPROFILE\.gemini\config\plugins\antigravity-lift"
```

Enable `antigravity-lift` in Antigravity **Customizations / Plugins** to open it in the Auxiliary Pane.

## CLI &amp; Native Paths

```bash
lift                                   # Launch interactive TUI
lift list --json                       # List Skills, Plugins, and MCPs
lift status --json                     # Diff installed capabilities vs .antigravity/bundle.json
lift init                              # Export project bundle to .antigravity/bundle.json
lift sync --additive                   # Restore capabilities from .antigravity/bundle.json
lift add <skill|mcp|plugin> <target>   # Add capability (-s project|global)
lift remove <skill|mcp|plugin> <name>  # Stash/remove capability (-s project|global)
lift profile save <name>               # Save current bundle as a reusable Profile
lift profile apply <name>              # Apply a saved Profile to the current project
```

| Scope | Skills | Plugins | MCP Servers |
| :--- | :--- | :--- | :--- |
| **Global Scope** | `~/.gemini/config/skills/` (`disabled-skills/`) | `~/.gemini/config/plugins/` | `~/.gemini/config/mcp_config.json` &amp; active Global plugins |
| **Project Scope** | `<project>/.agents/skills/` (`disabled-skills/`) | `<project>/.agents/plugins/` | `<project>/.agents/plugins/*/mcp_config.json` (`local-mcps/`) |

## Known Limitations

- **Remote VM Conversations**: Antigravity's Auxiliary Side Pane is only mounted in Antigravity Desktop; in cloud/remote VM sessions, manage capabilities via the `/lift` Skill or `lift` CLI instead.
- **Context Budget Estimation**: Token counts are CJK-aware heuristic estimates (`500` tokens baseline per MCP server when tool schemas are unavailable), not exact model tokenizer counts.
- **Read-Only Capabilities & Pathless Projects**: `/opt/antigravity/` system resources, plugin-bundled items, `skills.json` entries (`writable: false`), and pathless Antigravity projects cannot be modified or moved.
- **`movePlugin` File Collision**: `movePlugin` checks for an existing directory at the destination; if a regular file with the same name exists there, the move will not be blocked upfront.
- **Custom `LIFT_MCP_CONFIG`**: Setting `LIFT_MCP_CONFIG` to a custom path outside `~/.gemini` or `~/.agents` will not be auto-classified as Global Scope.
- **Self-Update**: Built-in GitHub self-update requires `git` and a cloned repository.

## License &amp; Disclaimer

Copyright 2026 phochynton. Licensed under the [Apache License, Version 2.0](./LICENSE).

Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an **"AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND**, either express or implied. See the [LICENSE](./LICENSE) and [NOTICE](./NOTICE) files for details.

---

<a id="zh-tw"></a>
# Antigravity Lift — 擴充能力管理 <code>v1.0.0</code>（繁體中文）

**Antigravity 2.0 原生外掛、CLI 與 `/lift` Skill** — 在 Antigravity 右側輔助面板或遠端 VM 對話中直接管理你的**擴充能力（Capabilities：Skills、Plugins、MCP 伺服器）**、監控 **Context 預算**、同步 **專案 Bundle 與設定檔 (Profiles)**，並在**全域範圍（Global Scope）**與**專案範圍（Project Scope）**之間自由搬移設定。

## 您是不是也遇過這些困擾？（痛點 → 解決方案）

- **您是不是常覺得還沒開始問問題，Agent 的 Context 就已經被塞滿、反應越來越慢？**
  → **Context 預算明細**即時算出所有「自動觸發」Skill 與已啟用 MCP 伺服器對 **20,000 tokens 上限**的佔用（**由高到低排序**，外掛內建項目不重複計算）。太佔空間的 Skill 一鍵切換成**手動指令（`/cmd`）**，常駐消耗立刻歸 `0`！
- **您是不是只為了某個專案裝了 MCP 伺服器或 Skill，結果所有其他專案都被迫一起載入？**
  → **全域／專案一鍵搬移**支援**移至專案**與**移至全域**（專案 MCP 自動透過 `.agents/plugins/local-mcps/` 管理）；停用全域項目時也會先跳出警告，避免手滑影響所有專案。
- **您是不是遇過同一個資料夾建了兩個 Antigravity 專案卻被合併成一個，或是想改專案名稱卻無從下手？**
  → **UUID 主鍵專案探索**直接讀取 `~/.gemini/config/projects/*.json` 的 `id` 與 `name`，同資料夾的多個專案與已清空資源的專案（標記為**繼承全域設定**）都能完整列出；點選**更改專案名稱**並確認警告後，即可直接安全更新對應專案 JSON 的 `name`。
- **您是不是每次換電腦或開新的遠端 VM，都要重新一個個裝回 Skills、Plugins 和 MCP？**
  → **專案 Bundle 與設定檔 (Profiles)** 可將專案設定以專案名稱存成設定檔，或匯出可攜式 `.antigravity/bundle.json`，在新環境一行 `lift sync` 全部還原；在無側邊欄的遠端 VM 中，也能透過內建 **`/lift` Skill** 直接於對話中檢視與操作。

## 功能特色

- **Context 預算明細**：即時估算已啟用且為「自動觸發」的 Skills 與 MCP 伺服器對 **20,000 tokens** 上限的消耗，**用量高者排在最上方**，並顯示佔比（外掛內建項目不重複計算）。
- **擴充能力側邊欄與資料夾掛載**：自動探索 `~/.gemini/config/projects/*.json`（排除 `sidecar` 與 `outside-of-project`）、`state.vscdb` / `storage.json` / `workspaceStorage` 及歷史紀錄資料夾，顯示三色能力徽章（Skill / Plugin / MCP 數量與 Context 預算 %），並支援衝突保護的專案資料夾掛載。
- **安全更改專案名稱**：點選**更改專案名稱**並確認警告後，直接更新現有 `~/.gemini/config/projects/<id>.json` 的 `name` 欄位（找不到對應 JSON 時回報錯誤，不主動新建檔案）。
- **全域／專案分區與雙向搬移**：依**專案範圍**與**全域範圍**分區顯示，支援一鍵**移至專案**或**移至全域**；無本地資料夾路徑的專案僅保留檢視，防止誤改全域設定。
- **全域停用提醒**：停用全域項目時顯示明確警告，提醒此操作會影響所有專案，避免誤關。
- **隱藏系統層唯讀資源**：自動過濾 `/opt/antigravity/` 下的系統內建項目，只顯示使用者可控管的擴充能力。
- **Skill 呼叫模式切換**：區分**自動觸發（Auto-invoked）**與**手動指令（`/cmd`）**，支援一鍵切換 `disable-model-invocation: true`。
- **遠端 VM `/lift` Skill 與 CLI**：在遠端 VM 對話中可透過 `/lift` Skill 呼叫預先建置的 `sidecars/panel/backend.mjs`，或在終端機使用 `lift` CLI / TUI 管理所有能力。
- **同步與設定檔 (Profiles)**：設定檔功能整合於「同步」分頁（儲存於 `~/.lift/profiles/`），MCP 金鑰安全存放於本地 `~/.lift/secrets.local.json`，並支援 `.antigravity/bundle.json` 匯出與同步。
- **設定、主題同步與自動更新**：自動同步 Antigravity 宿主主題與字體大小（`12px`/`14px`/`16px`），支援**自動偵測**、**繁體中文（台灣）**、**简体中文**與 **English** 語系切換，並支援手動或每週自動從 GitHub 檢查與套用更新。

## 安裝方式（免 `npm install`）

將專案 clone 至 `~/.gemini/config/plugins/antigravity-lift` 即可使用（已預先建置完成）：

```bash
# macOS / Linux
git clone --filter=blob:none --single-branch https://github.com/phochynton/antigravity-lift-capabilities-manager.git ~/.gemini/config/plugins/antigravity-lift
```

```powershell
# Windows (PowerShell)
git clone --filter=blob:none --single-branch https://github.com/phochynton/antigravity-lift-capabilities-manager.git "$env:USERPROFILE\.gemini\config\plugins\antigravity-lift"
```

安裝完成後，於 Antigravity 的 **Customizations / Plugins** 中啟用 `antigravity-lift` 即可在右側輔助面板開啟。

## CLI 指令與原生路徑

```bash
lift                                   # 啟動互動式 TUI
lift list --json                       # 列出 Skills、Plugins 與 MCP 伺服器
lift status --json                     # 比對已安裝項目與 .antigravity/bundle.json
lift init                              # 匯出專案 Bundle 至 .antigravity/bundle.json
lift sync --additive                   # 依 .antigravity/bundle.json 同步環境
lift add <skill|mcp|plugin> <target>   # 新增擴充能力（-s project|global）
lift remove <skill|mcp|plugin> <name>  # 停用/移除擴充能力（-s project|global）
lift profile save <name>               # 將目前設定存為可重複使用的設定檔
lift profile apply <name>              # 將設定檔套用至目前專案
```

| 範圍 | Skills | Plugins | MCP 伺服器 |
| :--- | :--- | :--- | :--- |
| **全域範圍** | `~/.gemini/config/skills/`（`disabled-skills/`） | `~/.gemini/config/plugins/` | `~/.gemini/config/mcp_config.json` 與已啟用全域外掛 |
| **專案範圍** | `<project>/.agents/skills/`（`disabled-skills/`） | `<project>/.agents/plugins/` | `<project>/.agents/plugins/*/mcp_config.json`（`local-mcps/`） |

## 已知限制

- **遠端 VM 對話環境**：Antigravity 右側輔助面板僅於桌面版掛載；在雲端／遠端 VM 對話中，請改用 `/lift` Skill 或 `lift` CLI 管理擴充能力。
- **Context 預算為估算值**：Token 數採用支援 CJK 的啟發式估算（MCP 伺服器缺少工具 Schema 時預設以 `500` tokens 計），並非模型實際 Tokenizer 精確值。
- **唯讀項目與無路徑專案**：`/opt/antigravity/` 系統資源、外掛內建項目、`skills.json` 唯讀條目（`writable: false`）以及無本地資料夾路徑的專案不支援寫入或搬移。
- **`movePlugin` 同名檔案檢查**：`movePlugin` 僅檢查目標路徑是否已有同名目錄；若目標位置存在同名一般檔案，不會預先擋下搬移。
- **自訂 `LIFT_MCP_CONFIG` 範圍歸類**：若透過環境變數 `LIFT_MCP_CONFIG` 將 MCP 設定檔指定在 `~/.gemini` 與 `~/.agents` 之外的路徑，該檔案不會自動歸類為全域範圍。
- **內建自動更新**：透過 GitHub 檢查與套用更新需具備 `git` 且插件目錄為 Git clone（靜態複製安裝不適用）。

## 授權與免責聲明

Copyright 2026 phochynton。本專案採用 [Apache License 2.0](./LICENSE) 授權。

除非適用法律要求或書面同意，本軟體係依**「現況」（"AS IS"）提供，不附帶任何明示或默示之擔保或條件**（包含但不限於適售性、特定用途適用性及未侵權之擔保）。詳細條款請參閱 [LICENSE](./LICENSE) 與 [NOTICE](./NOTICE) 檔案。

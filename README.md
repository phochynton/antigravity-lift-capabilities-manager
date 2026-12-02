<a id="en"></a>
<div align="center">
  <img src="./assets/logo.svg" alt="Antigravity Lift Logo" width="72" height="72" />
  <h1>Antigravity Lift — Capabilities Manager</h1>
  <p>
    <strong>Antigravity 2.0 Native Plugin &amp; CLI</strong> — Manage your <strong>Capabilities</strong> (Skills, Plugins, and MCP Servers), monitor <strong>Context Budget</strong>, sync <strong>Project Bundles &amp; Profiles</strong>, and relocate capabilities between <strong>Global</strong> and <strong>Project</strong> scopes directly from the Antigravity Auxiliary Pane.
  </p>
  <p>
    <a href="#en">English</a> |
    <a href="#zh-tw">繁體中文</a>
  </p>
</div>

## Sound Familiar? (Pain Points → Solutions)

- **Have you ever wondered why your agent hits context limits before you even start?**
  → **Context Budget Breakdown** calculates token overhead across enabled **Auto-invoked** Skills and **MCP Servers** (sorted highest-usage first, with zero double-counting for plugin-bundled items). Switch heavy Skills to **Manual (`/cmd`)** in one click to drop their active footprint to `0` tokens.
- **Have you ever installed a Skill or MCP for one repo, only for every other project to load it too?**
  → **Project vs. Global Scope Relocation** lets you **Move to Project** or **Move to Global** in one click, and warns you before disabling any **Global** capability so you never break other workspaces by accident.
- **Have you ever had two Antigravity projects in the same folder collapse into one, or struggled to rename a project?**
  → **UUID-Keyed Antigravity Project Discovery** reads `~/.gemini/config/projects/*.json` by `id` (UUID) and `name`—preserving multiple projects sharing the same folder as well as empty-resource projects (**Inherits Global**)—and lets you **Change Project Name** safely (with confirmation warning) directly in the existing project JSON.
- **Have you ever wasted time rebuilding your Skills, Plugins, and MCP setup on a new machine or remote VM?**
  → **Sync &amp; Profiles** exports portable `.antigravity/bundle.json` manifests, saves reusable **Profiles** directly under your project's name, and restores everything with a single `sync` command.

## Preview

<!-- Drop your demo GIF or screenshots into ./assets/ and uncomment below:
![Antigravity Lift Auxiliary Pane Demo](./assets/preview-demo.gif)

| Context Budget Breakdown | Project vs. Global Relocation |
| :---: | :---: |
| ![Context Budget](./assets/screenshot-budget.png) | ![Scope Relocation](./assets/screenshot-scope.png) |
-->
> 💡 *Tip: Record a 15-second GIF of the Context Budget bar and one-click Move to Project, save it to `assets/preview-demo.gif`, and uncomment the block above.*

## Key Features

- **Context Budget Breakdown**: Estimates active context token consumption across Auto-invoked Skills and enabled MCP servers (sorted highest usage first), with percentage share of total overhead and the 200k context window.
- **UUID-Keyed Project Sidebar**: Automatically discovers Antigravity projects from `~/.gemini/config/projects/*.json` (excluding `sidecar` and `outside-of-project`), `state.vscdb` / `storage.json` / `workspaceStorage`, and active conversation workspaces. Shows 4 items (Global + 3 projects, always keeping the active selection visible) with an expand/collapse toggle (`>>`) for full-list viewing without scrollbars.
- **Safe Project Rename**: **Change Project Name** updates the `name` field in existing `~/.gemini/config/projects/<id>.json` files after a confirmation warning (rejecting missing configs without creating stray files).
- **Project vs. Global Scope & Relocation**: Groups capabilities by **Project** and **Global** scope, and lets you **Move to Project** or **Move to Global** in one click. Pathless projects remain safely read-only for capability writes.
- **Global Disable Warning**: Prompts with a clear warning before disabling a Global capability, reminding you it affects all projects.
- **User-Owned Capabilities Only**: Automatically hides read-only system-layer resources (`/opt/antigravity/`) so you only manage capabilities you control.
- **Skill Mode Switching**: Filter between **Auto-invoked** and **Manual (`/cmd`)** skills, and toggle `disable-model-invocation: true` in one click.
- **Sync &amp; Profiles**: Manage reusable **Profiles** (saved directly under the selected project's name) and export/sync `.antigravity/bundle.json` inside the **Sync** tab.
- **Settings &amp; Self-Update**: Switch between **Auto**, **English**, **繁體中文 (`zh-TW`)**, and **简体中文 (`zh-CN`)**, view the current version, and check/apply GitHub updates manually or weekly.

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

## Known Limitations

- `movePlugin` checks for an existing directory at the destination; if a regular file with the same name exists there, the move will not be blocked upfront.
- Setting `LIFT_MCP_CONFIG` to a custom path outside `~/.gemini` or `~/.agents` will not be auto-classified as Global scope.

## License & Disclaimer

Copyright 2026 phochynton. Licensed under the [Apache License, Version 2.0](./LICENSE).

Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an **"AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND**, either express or implied. See the [LICENSE](./LICENSE) and [NOTICE](./NOTICE) files for details.

---

<a id="zh-tw"></a>
# Antigravity Lift — 擴充能力管理（繁體中文）

**Antigravity 2.0 原生外掛與 CLI** — 在 Antigravity 右側輔助面板直接管理你的**擴充能力（Capabilities：Skills、Plugins、MCP 伺服器）**、監控 **Context 預算**、同步 **專案 Bundle 與設定檔**，並在**全域（Global）**與**專案（Project）**範圍之間自由搬移設定。

## 您是不是也遇過這些困擾？（痛點 → 解決方案）

- **您是不是常覺得還沒開始問問題，Agent 的 Context 就已經被塞滿、反應越來越慢？**
  → **Context 預算明細**即時算出所有「自動觸發」Skill 與已啟用 MCP 伺服器的 Token 消耗（**由高到低排序**，外掛內建項目不重複計算）。太佔空間的 Skill 一鍵切換成**手動指令（`/cmd`）**，常駐消耗立刻歸 `0`！
- **您是不是只為了某個專案裝了 MCP 或 Skill，結果所有其他專案都被迫一起載入？**
  → **全域／專案一鍵搬移**支援**移至專案**與**移至全域**，把特定能力精準收斂到單一專案；停用全域項目時也會先跳出警告，避免手滑影響所有專案。
- **您是不是遇過同一個資料夾建了兩個 Antigravity 專案卻被合併成一個，或是想改專案名稱卻無從下手？**
  → **UUID 主鍵專案探索**直接讀取 `~/.gemini/config/projects/*.json` 的 `id` 與 `name`，同資料夾的多個專案與已清空資源的專案（標記為**繼承全域設定**）都能完整列出；點選**更改專案名稱**並確認警告後，即可直接安全更新對應專案 JSON 的 `name`。
- **您是不是每次換電腦或開新的遠端 VM，都要重新一個個裝回 Skills、Plugins 和 MCP？**
  → **同步與設定檔（Profiles）**可將專案設定直接以專案名稱存成設定檔，或匯出可攜式 `.antigravity/bundle.json`，在新環境一行 `sync` 指令全部還原。

## 介面預覽

<!-- 將錄製的 GIF 或截圖放到 ./assets/ 後取消註解即可顯示：
![Antigravity Lift 右側面板操作示範](./assets/preview-demo.gif)

| Context 預算明細 | 全域／專案一鍵搬移 |
| :---: | :---: |
| ![Context 預算](./assets/screenshot-budget.png) | ![範圍搬移](./assets/screenshot-scope.png) |
-->
> 💡 *小提醒：建議錄製一段 15 秒操作 GIF（展示 Context 預算條與一鍵「移至專案」）存成 `assets/preview-demo.gif` 後取消註解，能大幅提升安裝轉換率。*

## 功能特色

- **Context 預算明細**：即時估算已啟用且為「自動觸發」的 Skills 與 MCP 伺服器 Token 消耗，**用量高者排在最上方**，並顯示佔總預算與 200k 視窗的百分比。
- **精簡側邊欄與 UUID 專案列表**：自動探索 `~/.gemini/config/projects/*.json`（排除 `sidecar` 與 `outside-of-project`）、`state.vscdb` / `storage.json` / `workspaceStorage` 及目前對話工作區。預設顯示 4 筆（全域 + 前 3 個專案，並保留目前選取項目），超過時下方提供無捲軸條的全展開／收起切換（`>>`）。
- **安全更改專案名稱**：點選「更改專案名稱」並確認警告後，直接更新現有 `~/.gemini/config/projects/<id>.json` 的 `name` 欄位（找不到對應 JSON 時回報錯誤，不主動新建檔案）。
- **全域／專案分區與雙向搬移**：依「專案範圍」與「全域範圍」分區顯示，支援一鍵**移至專案**或**移至全域**；無本地資料夾路徑的專案僅保留檢視，防止誤改全域設定。
- **全域停用提醒**：停用全域項目時顯示明確警告，提醒此操作會影響所有專案，避免誤關。
- **隱藏系統層唯讀資源**：自動過濾 `/opt/antigravity/` 下的系統內建項目，只顯示使用者可控管的擴充能力。
- **Skill 呼叫模式切換**：區分「自動觸發（Auto-invoked）」與「手動指令（`/cmd`）」，支援一鍵切換 `disable-model-invocation: true`。
- **同步與設定檔 (Profiles)**：設定檔功能整合於「同步」分頁，儲存時直接抓取目前選取專案名稱，並支援 `.antigravity/bundle.json` 匯出與同步。
- **設定與自動更新**：支援**自動偵測**、**繁體中文（台灣）**、**简体中文**與 **English** 語系切換，顯示目前版本，並支援手動或每週自動從 GitHub 檢查與套用更新。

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

## 已知限制

- `movePlugin` 僅檢查目標路徑是否已有同名目錄；若目標位置存在同名一般檔案，不會預先擋下搬移。
- 若透過環境變數 `LIFT_MCP_CONFIG` 將 MCP 設定檔指定在 `~/.gemini` 與 `~/.agents` 之外的路徑，該檔案不會自動歸類為全域範圍。

## 授權與免責聲明

Copyright 2026 phochynton。本專案採用 [Apache License 2.0](./LICENSE) 授權。

除非適用法律要求或書面同意，本軟體係依**「現況」（"AS IS"）提供，不附帶任何明示或默示之擔保或條件**（包含但不限於適售性、特定用途適用性及未侵權之擔保）。詳細條款請參閱 [LICENSE](./LICENSE) 與 [NOTICE](./NOTICE) 檔案。

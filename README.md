# Antigravity Lift — Capabilities Manager

**Antigravity 2.0 Native Plugin & CLI** — Manage your **Capabilities** (Skills, Plugins, and MCP Servers), monitor **Context Budget**, and relocate capabilities between **Global** and **Project** scopes directly from the Antigravity Auxiliary Pane.

## Key Features

- **Context Budget Breakdown**: Estimates active context token consumption across Auto-invoked Skills and enabled MCP servers (sorted highest usage first), with percentage share of total overhead and the 200k context window.
- **Project vs. Global Scope & Relocation**: Groups capabilities by **Project** and **Global** scope, and lets you **Move to Project** or **Move to Global** in one click—isolating capabilities to a single project without fighting Antigravity's additive global loader.
- **Global Disable Warning**: Prompts with a clear warning before disabling a Global capability, reminding you it affects all projects.
- **User-Owned Capabilities Only**: Automatically hides read-only system-layer resources (`/opt/antigravity/`) so you only see capabilities you control.
- **Skill Mode Switching**: Filter between **Auto-invoked** and **Manual (`/cmd`)** skills, and toggle `disable-model-invocation: true` in one click.
- **Bilingual UI**: Automatically follows system/IDE locale (**English** and **Traditional Chinese `zh-TW`**).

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

## Documentation

- [GLOSSARY.md](./GLOSSARY.md) — Canonical EN / zh-TW terminology
- [ARCHITECTURE.md](./ARCHITECTURE.md) — System architecture & build pipeline
- [AGENTS.md](./AGENTS.md) — AI coding agent guidelines

## License & Disclaimer

Copyright 2026 phochynton. Licensed under the [Apache License, Version 2.0](./LICENSE).

Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on an **"AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND**, either express or implied. See the [LICENSE](./LICENSE) and [NOTICE](./NOTICE) files for details.

---

# Antigravity Lift — 擴充能力管理（繁體中文）

**Antigravity 2.0 原生外掛與 CLI** — 在 Antigravity 右側輔助面板直接管理你的**擴充能力（Capabilities：Skills、Plugins、MCP 伺服器）**、監控 **Context 預算**，並在**全域（Global）**與**專案（Project）**範圍之間自由搬移設定。

## 功能特色

- **Context 預算明細**：即時估算已啟用且為「自動觸發」的 Skills 與 MCP 伺服器 Token 消耗，**用量高者排在最上方**，並顯示佔總預算與 200k 視窗的百分比。
- **全域／專案分區與雙向搬移**：依「專案範圍」與「全域範圍」分區顯示，支援一鍵**移至專案**或**移至全域**，讓原本全域的項目可獨立收斂到單一專案使用。
- **全域停用提醒**：停用全域項目時顯示明確警告，提醒此操作會影響所有專案，避免誤關。
- **隱藏系統層唯讀資源**：自動過濾 `/opt/antigravity/` 下的系統內建項目，只顯示使用者可控管的擴充能力。
- **Skill 呼叫模式切換**：區分「自動觸發（Auto-invoked）」與「手動指令（`/cmd`）」，支援一鍵切換 `disable-model-invocation: true`。
- **雙語介面**：自動偵測系統／IDE 語系，內建 **English** 與**繁體中文（台灣用語）**。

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

## 相關文件

- [GLOSSARY.md](./GLOSSARY.md) — 中／英標準術語詞彙表
- [ARCHITECTURE.md](./ARCHITECTURE.md) — 系統架構與建置流程
- [AGENTS.md](./AGENTS.md) — AI 協作開發規範

## 授權與免責聲明

Copyright 2026 phochynton。本專案採用 [Apache License 2.0](./LICENSE) 授權。

除非適用法律要求或書面同意，本軟體係依**「現況」（"AS IS"）提供，不附帶任何明示或默示之擔保或條件**（包含但不限於適售性、特定用途適用性及未侵權之擔保）。詳細條款請參閱 [LICENSE](./LICENSE) 與 [NOTICE](./NOTICE)。

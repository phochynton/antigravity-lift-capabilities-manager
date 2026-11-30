# Antigravity Lift

**Antigravity 2.0 Native Plugin & CLI** — 在 Antigravity 右側輔助面板（Auxiliary Pane）中直接管理 Skills、Plugins、MCP servers 與 Project Bundles。

## 功能特色

- **右側輔助面板原生整合**：透過 Antigravity Sidecar (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`) 在右側輔助面板開啟，不需啟動獨立網站。
- **自動掃描專案與全域繼承顯示**：自動載入本機專案與 Workspace；若專案無獨立設定目錄（`.agents/`、`.gemini/`），會明確標示「繼承全域設定」。
- **Antigravity 2.0 完整支援**：掃描 `.agents/skills/`、`~/.gemini/antigravity/skills/`、`~/.gemini/antigravity-cli/skills/`、`~/.agents/skills/`、`.agents/workflows/`、`/opt/antigravity/builtin/skills/` 與外掛內建 Skills。
- **Skill 三分類與呼叫模式切換**：依「進入 Token（Agent 自動呼叫）」、「使用者主動呼叫（`/指令`）」與「Built-in（系統內建）」分類，並支援一鍵切換 `disable-model-invocation: true`。
- **跟隨系統語系**：自動偵測系統／IDE 語系，內建**繁體中文（`zh-TW`）**與 **English（`en`）**。

## 安裝方式（免 `npm install`）

資料夾名稱請保留為 `antigravity-lift`，直接放到 `~/.gemini/config/plugins/antigravity-lift` 即可：

### Git Clone

```bash
# macOS / Linux
git clone --filter=blob:none --single-branch https://github.com/phochynton/antigravity-lift.git ~/.gemini/config/plugins/antigravity-lift
```

```powershell
# Windows (PowerShell)
git clone --filter=blob:none --single-branch https://github.com/phochynton/antigravity-lift.git "$env:USERPROFILE\.gemini\config\plugins\antigravity-lift"
```

安裝完成後，於 Antigravity 的 **Customizations / Plugins** 中啟用 `antigravity-lift` 即可在右側輔助面板開啟。

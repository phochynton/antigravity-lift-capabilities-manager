export type SupportedLocale = 'zh-TW' | 'en';

export interface Messages {
  brandTitle: string;
  brandSub: string;
  globalScope: string;
  projects: string;
  rescanProjects: string;
  addProject: string;
  addProjectPlaceholder: string;
  addBtn: string;
  profiles: string;
  saveProfilePlaceholder: string;
  saveBtn: string;
  applyBtn: string;
  noProjects: string;
  noProfiles: string;
  inheritsGlobalBadge: string;
  inheritsGlobalHint: string;
  projectConfigBadge: string;
  sourceWorkspace: string;
  sourceRegistered: string;
  sourceScanned: string;
  tabSkills: string;
  tabPlugins: string;
  tabMcps: string;
  tabSync: string;
  tabMarketplace: string;
  tabCommands: string;
  deleteBtn: string;
  confirmDeleteBtn: string;
  toastPluginRemoved: string;
  toastMcpRemoved: string;
  toastInstalled: string;
  toastSentToChat: string;
  loading: string;
  skillFilterAll: string;
  skillFilterAuto: string;
  skillFilterManual: string;
  skillFilterBuiltin: string;
  skillModeAuto: string;
  skillModeManual: string;
  skillModeBuiltin: string;
  originProject: string;
  originGlobal: string;
  originBuiltin: string;
  originPlugin: string;
  originWorkflow: string;
  enabled: string;
  stashed: string;
  previewSkillMd: string;
  switchToManual: string;
  switchToAuto: string;
  readOnlyBuiltin: string;
  noSkillsInFilter: string;
  noPlugins: string;
  installed: string;
  noMcps: string;
  editSecrets: string;
  closeSecrets: string;
  saveSecrets: string;
  newKeyPlaceholder: string;
  newValPlaceholder: string;
  unset: string;
  syncSelectProject: string;
  remoteSyncTitle: string;
  remoteSyncDesc: string;
  copy: string;
  copied: string;
  bundleActionsTitle: string;
  exportBundle: string;
  runSync: string;
  additiveSync: string;
  noBundleYet: string;
  syncComplete: string;
  syncWarnings: string;
  toastProjectAdded: string;
  toastProjectsRescanned: string;
  toastModeUpdated: string;
  toastSecretsSaved: string;
  toastBundleExported: string;
  langLabel: string;
}

export const MESSAGES: Record<SupportedLocale, Messages> = {
  'zh-TW': {
    brandTitle: 'Antigravity Lift',
    brandSub: 'Antigravity 2.0 輔助管理面板',
    globalScope: '全域設定 (Global)',
    projects: '專案列表',
    rescanProjects: '重新掃描專案',
    addProject: '手動加入專案',
    addProjectPlaceholder: '/path/to/project',
    addBtn: '加入',
    profiles: '設定檔 (Profiles)',
    saveProfilePlaceholder: '設定檔名稱',
    saveBtn: '儲存',
    applyBtn: '套用',
    noProjects: '尚未偵測到專案',
    noProfiles: '尚無已儲存的設定檔',
    inheritsGlobalBadge: '繼承全域設定',
    inheritsGlobalHint: '此專案無獨立設定目錄（.agents / .gemini），目前直接套用全域與內建設定。',
    projectConfigBadge: '獨立專案設定',
    sourceWorkspace: '目前工作區',
    sourceRegistered: '已註冊',
    sourceScanned: '自動掃描',
    tabSkills: 'Skills',
    tabPlugins: 'Plugins',
    tabMcps: 'MCP',
    tabSync: '同步',
    tabMarketplace: '市集',
    tabCommands: '指令',
    deleteBtn: '刪除',
    confirmDeleteBtn: '確認刪除？',
    toastPluginRemoved: '已刪除 Plugin',
    toastMcpRemoved: '已刪除 MCP',
    toastInstalled: '安裝完成',
    toastSentToChat: '已送出指令到對話',
    loading: '正在載入 Lift 面板…',
    skillFilterAll: '全部',
    skillFilterAuto: '進入 Token（Agent 自動呼叫）',
    skillFilterManual: '使用者主動呼叫（/指令）',
    skillFilterBuiltin: 'Built-in（系統內建）',
    skillModeAuto: '進 Token・自動呼叫',
    skillModeManual: '僅使用者主動呼叫',
    skillModeBuiltin: 'Built-in 內建',
    originProject: '專案',
    originGlobal: '全域',
    originBuiltin: '內建',
    originPlugin: '外掛',
    originWorkflow: 'Workflow',
    enabled: '已啟用',
    stashed: '已暫存停用',
    previewSkillMd: '檢視 SKILL.md',
    switchToManual: '改為使用者主動呼叫',
    switchToAuto: '改為 Agent 自動呼叫',
    readOnlyBuiltin: '系統／外掛內建（唯讀）',
    noSkillsInFilter: '此分類下沒有找到符合的 Skill。',
    noPlugins: '在 /opt/antigravity/plugins 未偵測到已安裝的外掛。',
    installed: '已安裝',
    noMcps: '尚未在 mcp_config.json 或 ~/.lift/disabled/mcps/ 設定任何 MCP 伺服器。',
    editSecrets: '設定環境變數 / 金鑰',
    closeSecrets: '關閉金鑰設定',
    saveSecrets: '儲存至本機',
    newKeyPlaceholder: '新環境變數名稱',
    newValPlaceholder: '變數值',
    unset: '未設定',
    syncSelectProject: '請先選擇一個專案，即可匯出或同步 .antigravity/bundle.json。',
    remoteSyncTitle: '遠端與團隊同步指令',
    remoteSyncDesc: '在任何本機或遠端開發環境的專案根目錄執行，即可依 .antigravity/bundle.json 還原 Skills、驗證 Plugins 並設定 MCP。',
    copy: '複製',
    copied: '已複製',
    bundleActionsTitle: '專案 Bundle 操作',
    exportBundle: '匯出 bundle.json',
    runSync: '執行同步 (Sync)',
    additiveSync: '僅新增不暫存多餘項目（--additive）',
    noBundleYet: '此專案尚未建立 .antigravity/bundle.json。請點擊「匯出 bundle.json」建立，或從上方套用 Profile。',
    syncComplete: '同步完成',
    syncWarnings: '同步完成（含警告）',
    toastProjectAdded: '已加入專案',
    toastProjectsRescanned: '已完成專案自動掃描',
    toastModeUpdated: '已更新 Skill 呼叫模式',
    toastSecretsSaved: '金鑰已安全儲存至 ~/.lift/secrets.local.json',
    toastBundleExported: '已匯出 .antigravity/bundle.json',
    langLabel: '語系',
  },
  en: {
    brandTitle: 'Antigravity Lift',
    brandSub: 'Antigravity 2.0 Auxiliary Panel',
    globalScope: 'Global Scope',
    projects: 'Projects',
    rescanProjects: 'Rescan projects',
    addProject: 'Add project path',
    addProjectPlaceholder: '/path/to/project',
    addBtn: 'Add',
    profiles: 'Profiles',
    saveProfilePlaceholder: 'profile-name',
    saveBtn: 'Save',
    applyBtn: 'Apply',
    noProjects: 'No projects detected',
    noProfiles: 'No saved profiles',
    inheritsGlobalBadge: 'Inherits Global',
    inheritsGlobalHint: 'No project-level (.agents / .gemini) config directory found; inheriting Global & Built-in settings.',
    projectConfigBadge: 'Project Config',
    sourceWorkspace: 'Workspace',
    sourceRegistered: 'Registered',
    sourceScanned: 'Auto-scanned',
    tabSkills: 'Skills',
    tabPlugins: 'Plugins',
    tabMcps: 'MCP',
    tabSync: 'Sync',
    tabMarketplace: 'Market',
    tabCommands: 'Command',
    deleteBtn: 'Delete',
    confirmDeleteBtn: 'Confirm?',
    toastPluginRemoved: 'Plugin removed',
    toastMcpRemoved: 'MCP removed',
    toastInstalled: 'Installed successfully',
    toastSentToChat: 'Sent to Agent chat',
    loading: 'Loading Lift panel…',
    skillFilterAll: 'All',
    skillFilterAuto: 'In Token (Agent Auto)',
    skillFilterManual: 'User-Invoked (/cmd)',
    skillFilterBuiltin: 'Built-in',
    skillModeAuto: 'In Token · Auto',
    skillModeManual: 'Manual Only',
    skillModeBuiltin: 'Built-in',
    originProject: 'Project',
    originGlobal: 'Global',
    originBuiltin: 'Built-in',
    originPlugin: 'Plugin',
    originWorkflow: 'Workflow',
    enabled: 'Enabled',
    stashed: 'Stashed',
    previewSkillMd: 'Preview SKILL.md',
    switchToManual: 'Set Manual-Only',
    switchToAuto: 'Set Auto (In Token)',
    readOnlyBuiltin: 'Built-in / Plugin (Read-only)',
    noSkillsInFilter: 'No skills found in this category.',
    noPlugins: 'No official plugins detected in /opt/antigravity/plugins.',
    installed: 'Installed',
    noMcps: 'No MCP servers configured in mcp_config.json or ~/.lift/disabled/mcps/.',
    editSecrets: 'Configure Env / Secrets',
    closeSecrets: 'Close Secrets',
    saveSecrets: 'Save Locally',
    newKeyPlaceholder: 'NEW_ENV_KEY',
    newValPlaceholder: 'Value',
    unset: 'unset',
    syncSelectProject: 'Select a project to export or sync its .antigravity/bundle.json.',
    remoteSyncTitle: 'Remote & Team Sync Command',
    remoteSyncDesc: 'Run in your project root on any machine or remote devbox to hydrate Skills, verify Plugins, and configure MCPs from .antigravity/bundle.json.',
    copy: 'Copy',
    copied: 'Copied',
    bundleActionsTitle: 'Project Bundle Actions',
    exportBundle: 'Export bundle.json',
    runSync: 'Run Sync',
    additiveSync: 'Additive sync (do not stash extra project resources)',
    noBundleYet: 'No .antigravity/bundle.json found in this project yet. Click Export bundle.json or apply a Profile.',
    syncComplete: 'Sync completed',
    syncWarnings: 'Sync completed with warnings',
    toastProjectAdded: 'Project registered',
    toastProjectsRescanned: 'Project scan completed',
    toastModeUpdated: 'Updated Skill invocation mode',
    toastSecretsSaved: 'Secrets saved to ~/.lift/secrets.local.json',
    toastBundleExported: 'Exported .antigravity/bundle.json',
    langLabel: 'Lang',
  },
};

export function detectBrowserLocale(): SupportedLocale {
  const nav = typeof navigator !== 'undefined' ? navigator.language : 'en';
  const lower = nav.toLowerCase();
  if (lower.startsWith('zh-tw') || lower.startsWith('zh-hant') || lower.startsWith('zh-hk') || lower === 'zh') {
    return 'zh-TW';
  }
  return 'en';
}

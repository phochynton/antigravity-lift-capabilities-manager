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
  toastMovedToProject: string;
  toastMovedToGlobal: string;
  loading: string;
  skillFilterAll: string;
  skillFilterAuto: string;
  skillFilterManual: string;
  skillModeAuto: string;
  skillModeManual: string;
  originProject: string;
  originGlobal: string;
  originPlugin: string;
  originWorkflow: string;
  sectionProject: string;
  sectionGlobal: string;
  moveToProject: string;
  moveToGlobal: string;
  globalDisableTitle: string;
  globalDisableWarning: string;
  confirmDisableBtn: string;
  cancelBtn: string;
  contextBudgetTitle: string;
  contextBudgetSub: string;
  contextBudgetEmpty: string;
  contextBudgetBreakdown: string;
  tokensUnit: string;
  tokensEstUnit: string;
  onDemandZeroTokens: string;
  pluginBudgetNote: string;
  managedByPlugin: string;
  enabled: string;
  stashed: string;
  previewSkillMd: string;
  switchToManual: string;
  switchToAuto: string;
  noSkillsInFilter: string;
  noPlugins: string;
  installed: string;
  disabled: string;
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
    brandSub: '擴充能力管理（Capabilities）',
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
    inheritsGlobalHint: '此專案無獨立設定目錄（.agents / .gemini），目前直接套用全域設定。',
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
    toastMovedToProject: '已移至專案範圍',
    toastMovedToGlobal: '已移至全域範圍',
    loading: '正在載入擴充能力面板…',
    skillFilterAll: '全部',
    skillFilterAuto: '自動觸發 (Auto-invoked)',
    skillFilterManual: '手動指令 (/cmd)',
    skillModeAuto: '自動觸發',
    skillModeManual: '手動指令 (/)',
    originProject: '專案',
    originGlobal: '全域',
    originPlugin: '外掛',
    originWorkflow: 'Workflow',
    sectionProject: '專案範圍 (Project)',
    sectionGlobal: '全域範圍 (Global)',
    moveToProject: '移至專案',
    moveToGlobal: '移至全域',
    globalDisableTitle: '全域停用提醒',
    globalDisableWarning: '停用全域項目將影響所有專案。若只想在此專案停用，建議改用「移至專案」。',
    confirmDisableBtn: '確認全域停用',
    cancelBtn: '取消',
    contextBudgetTitle: 'Context 預算',
    contextBudgetSub: '常駐擴充能力估算（由高到低）',
    contextBudgetEmpty: '目前沒有常駐 Context 消耗（皆為手動觸發或已停用）。',
    contextBudgetBreakdown: '用量明細',
    tokensUnit: 'tokens',
    tokensEstUnit: 'tokens (估算)',
    onDemandZeroTokens: '0 tokens · 按需載入',
    pluginBudgetNote: '含內建技能與 MCP 估算（已併入對應分類計算，不重複計入總預算）',
    managedByPlugin: '由外掛管理',
    enabled: '已啟用',
    stashed: '已停用',
    previewSkillMd: '檢視 SKILL.md',
    switchToManual: '改為手動指令 (/)',
    switchToAuto: '改為自動觸發',
    noSkillsInFilter: '此分類下沒有找到符合的 Skill。',
    noPlugins: '尚未安裝任何使用者外掛。',
    installed: '已安裝',
    disabled: '已停用',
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
    brandSub: 'Capabilities Manager',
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
    inheritsGlobalHint: 'No project-level (.agents / .gemini) config directory found; inheriting Global settings.',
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
    toastMovedToProject: 'Moved to Project scope',
    toastMovedToGlobal: 'Moved to Global scope',
    loading: 'Loading Capabilities Manager…',
    skillFilterAll: 'All',
    skillFilterAuto: 'Auto-invoked',
    skillFilterManual: 'Manual (/cmd)',
    skillModeAuto: 'Auto-invoked',
    skillModeManual: 'Manual (/cmd)',
    originProject: 'Project',
    originGlobal: 'Global',
    originPlugin: 'Plugin',
    originWorkflow: 'Workflow',
    sectionProject: 'Project Scope',
    sectionGlobal: 'Global Scope',
    moveToProject: 'Move to Project',
    moveToGlobal: 'Move to Global',
    globalDisableTitle: 'Global Disable Warning',
    globalDisableWarning: 'Disabling a global capability turns it off across all projects. To disable it only here, use "Move to Project" instead.',
    confirmDisableBtn: 'Disable Globally',
    cancelBtn: 'Cancel',
    contextBudgetTitle: 'Context Budget',
    contextBudgetSub: 'Active overhead estimate (highest first)',
    contextBudgetEmpty: 'No active context overhead (all capabilities are manual-only or disabled).',
    contextBudgetBreakdown: 'Breakdown',
    tokensUnit: 'tokens',
    tokensEstUnit: 'tokens (est.)',
    onDemandZeroTokens: '0 tokens · on-demand',
    pluginBudgetNote: 'Sum of bundled skills & MCPs (already counted in Skills/MCP totals)',
    managedByPlugin: 'Managed by plugin',
    enabled: 'Enabled',
    stashed: 'Disabled',
    previewSkillMd: 'Preview SKILL.md',
    switchToManual: 'Set Manual (/cmd)',
    switchToAuto: 'Set Auto-invoked',
    noSkillsInFilter: 'No skills found in this category.',
    noPlugins: 'No user-installed plugins detected.',
    installed: 'Installed',
    disabled: 'Disabled',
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
  if (typeof navigator === 'undefined') return 'en';
  const lang = navigator.language || '';
  return lang.toLowerCase().startsWith('zh') ? 'zh-TW' : 'en';
}

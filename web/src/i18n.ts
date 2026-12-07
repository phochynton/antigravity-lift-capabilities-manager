export type SupportedLocale = 'zh-TW' | 'zh-CN' | 'en';

export interface Messages {
  brandTitle: string;
  brandSub: string;
  globalScope: string;
  projects: string;
  readChatProjectHint: string;
  rescanProjects: string;
  addProject: string;
  addProjectPlaceholder: string;
  addBtn: string;
  renameProjectTitle: string;
  renameProjectPlaceholder: string;
  renameProjectWarning: string;
  toastProjectRenamed: string;
  removeProjectTitle: string;
  toastProjectRemoved: string;
  expandProjects: string;
  collapseProjects: string;
  profiles: string;
  saveProfilePlaceholder: string;
  saveCurrentProjectProfile: string;
  saveBtn: string;
  applyBtn: string;
  noProjects: string;
  noProfiles: string;
  noFolderPathHint: string;
  inheritsGlobalBadge: string;
  inheritsGlobalHint: string;
  projectConfigBadge: string;
  sourceWorkspace: string;
  sourceAntigravity: string;
  sourceRegistered: string;
  tabSkills: string;
  tabPlugins: string;
  tabMcps: string;
  tabSync: string;
  tabSettings: string;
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
  pluginSkillModeWarning: string;
  confirmSwitchBtn: string;
  associatedSkillsLabel: string;
  dropZoneTitle: string;
  dropZoneHint: string;
  dropLargeFileWarning: string;
  dropConfirmInstallBtn: string;
  blockedByGlobalBadge: string;
  unblockGlobalBtn: string;
  unblockGlobalWarning: string;
  syncFromMainTitle: string;
  syncFromMainBtn: string;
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
  disableSkillBtn: string;
  enableSkillBtn: string;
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
  // Expand / collapse cards
  expandDetails: string;
  collapseDetails: string;
  closeModal: string;
  // Settings tab
  settingsLanguageTitle: string;
  settingsLanguageDesc: string;
  langAuto: string;
  settingsUpdateTitle: string;
  settingsUpdateDesc: string;
  currentVersion: string;
  weeklyAutoUpdate: string;
  weeklyAutoUpdateDesc: string;
  checkUpdateBtn: string;
  checkingUpdate: string;
  applyUpdateBtn: string;
  updatingNow: string;
  lastChecked: string;
  neverChecked: string;
  toastSettingsSaved: string;
  relationCurrent: string;
  relationSame: string;
  relationSuperset: string;
  relationSubset: string;
  extraFoldersLabel: string;
  missingFoldersLabel: string;
  settingsAppearanceTitle: string;
  settingsAppearanceDesc: string;
  themeAuto: string;
  themeLight: string;
  themeDark: string;
  fontSizeLabel: string;
  fontSizeSm: string;
  fontSizeMd: string;
  fontSizeLg: string;
  settingsHistoryTitle: string;
  settingsHistoryDesc: string;
  settingsHistoryEmpty: string;
  inspectFolderBtn: string;
  removeHistoryBtn: string;
  budgetResizeHint: string;
  budgetUnitTokens: string;
  budgetStatusStandby: string;
  budgetStatusExpanded: string;
  budgetStatusIndex: string;
  budgetStatusSpec: string;
  budgetStatusDisconnected: string;
  budgetStatusEstimated: string;
  // Commands tab
  sendToAgentTitle: string;
  sendToAgentDesc: string;
  bridgeReady: string;
  sidePaneOnly: string;
  agentPromptPlaceholder: string;
  sendBtn: string;
  quickRunnerTitle: string;
  quickRunnerDesc: string;
  runnerInputPlaceholder: string;
  runBtn: string;
  // Project settings & folder mount
  projectSettingsTitle: string;
  mountedFoldersLabel: string;
  noMountedFolders: string;
  unmountBtn: string;
  mountUsedFolderLabel: string;
  mountUsedFolderPlaceholder: string;
  mountNewFolderLabel: string;
  mountNewFolderPlaceholder: string;
  mountBtn: string;
  toastFolderMounted: string;
  toastFolderUnmounted: string;
  globalConflictNotice: string;
  promoteToGlobalBtn: string;
  folderConflictTitle: string;
  folderConflictDesc: string;
  keepExistingBtn: string;
  keepIncomingBtn: string;
  versionLabel: string;
  toastConflictResolved: string;
  profilesDesc: string;
  profileDescPlaceholder: string;
  profileOverwriteConfirm: string;
  toastProfileDeleted: string;
}

export const MESSAGES: Record<SupportedLocale, Messages> = {
  'zh-TW': {
    brandTitle: 'Antigravity Lift',
    brandSub: '擴充能力管理',
    globalScope: '全域設定 (Global)',
    projects: '專案列表',
    readChatProjectHint: '讀取專案內對話以載入專案',
    rescanProjects: '重新偵測對話專案',
    addProject: '手動加入專案',
    addProjectPlaceholder: '/path/to/project',
    addBtn: '加入',
    renameProjectTitle: '更改專案名稱',
    renameProjectPlaceholder: '輸入新的專案名稱',
    renameProjectWarning: '警告：這將直接修改 Antigravity 專案設定檔（config/projects）中的 name 欄位。確定要更改嗎？',
    toastProjectRenamed: '已更新專案名稱',
    removeProjectTitle: '從列表移除專案',
    toastProjectRemoved: '已移除專案',
    expandProjects: '展開全部',
    collapseProjects: '收起',
    profiles: '設定檔 (Profiles)',
    saveProfilePlaceholder: '設定檔名稱',
    saveCurrentProjectProfile: '儲存目前專案為設定檔',
    saveBtn: '儲存',
    applyBtn: '套用',
    noProjects: '尚未偵測到專案',
    noProfiles: '尚無已儲存的設定檔',
    noFolderPathHint: '此專案目前沒有本地資料夾路徑，僅可檢視全域繼承狀態，無法寫入專案設定。',
    inheritsGlobalBadge: '繼承全域設定',
    inheritsGlobalHint: '此專案無獨立設定目錄（.agents / .gemini），目前直接套用全域設定。',
    projectConfigBadge: '獨立專案設定',
    sourceWorkspace: '目前對話',
    sourceAntigravity: 'Antigravity 列表',
    sourceRegistered: '已註冊',
    tabSkills: 'Skills',
    tabPlugins: 'Plugins',
    tabMcps: 'MCP',
    tabSync: '同步',
    tabSettings: '設定',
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
    pluginSkillModeWarning: '將外掛 Skill 切換為手動指令（/）可能會改變此外掛的自動觸發效果，確定繼續？',
    confirmSwitchBtn: '確認切換',
    associatedSkillsLabel: '關聯 Skills',
    dropZoneTitle: '拖曳檔案自動安裝 Skill / Plugin / MCP',
    dropZoneHint: '支援拖曳或點選 SKILL.md、plugin.json、mcp_config.json（.mcp.json）',
    dropLargeFileWarning: '偵測到大檔案（超過 512 KB 或 5,000 tokens），安裝後可能佔用較多 Context 預算或磁碟空間，確定繼續？',
    dropConfirmInstallBtn: '確認安裝',
    blockedByGlobalBadge: '全域 config.json 停用',
    unblockGlobalBtn: '一鍵解除全域停用',
    unblockGlobalWarning: '解除全域 config.json 的停用設定將影響所有專案，確定繼續？',
    syncFromMainTitle: '從主倉庫同步 .agents/',
    syncFromMainBtn: '一鍵同步',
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
    disableSkillBtn: '停用',
    enableSkillBtn: '啟用',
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
    toastProjectsRescanned: '已更新對話專案與資料夾設定',
    toastModeUpdated: '已更新 Skill 呼叫模式',
    toastSecretsSaved: '金鑰已安全儲存至 ~/.lift/secrets.local.json',
    toastBundleExported: '已匯出 .antigravity/bundle.json',
    langLabel: '語系',
    expandDetails: '展開詳情',
    collapseDetails: '收合詳情',
    closeModal: '關閉預覽',
    settingsLanguageTitle: '介面語言',
    settingsLanguageDesc: '選擇面板顯示語系，或自動跟隨 Antigravity / 系統語系。',
    langAuto: '自動偵測 (Auto)',
    settingsUpdateTitle: '外掛更新',
    settingsUpdateDesc: '從 GitHub 遠端檢查並套用 Antigravity Lift 最新版本。',
    currentVersion: '目前版本',
    weeklyAutoUpdate: '每週自動更新',
    weeklyAutoUpdateDesc: '每 7 天開啟面板時自動檢查並拉取最新更新。',
    checkUpdateBtn: '手動檢查更新',
    checkingUpdate: '檢查中…',
    applyUpdateBtn: '立即更新',
    updatingNow: '更新中…',
    lastChecked: '上次檢查',
    neverChecked: '尚未檢查',
    toastSettingsSaved: '設定已儲存',
    relationCurrent: '目前專案',
    relationSame: '相同工作區',
    relationSuperset: '相同工作區+',
    relationSubset: '相同工作區-',
    extraFoldersLabel: '多出的資料夾',
    missingFoldersLabel: '缺少的資料夾',
    settingsAppearanceTitle: '外觀設定',
    settingsAppearanceDesc: '跟隨 Antigravity 主題，或指定淺色 / 深色主題與字體大小。',
    themeAuto: '跟隨 Antigravity 設定',
    themeLight: '淺色主題 (Light)',
    themeDark: '深色主題 (Dark)',
    fontSizeLabel: '字體大小',
    fontSizeSm: '小 (12px)',
    fontSizeMd: '標準 (14px)',
    fontSizeLg: '大 (16px)',
    settingsHistoryTitle: '近期使用資料夾',
    settingsHistoryDesc: '由本機 IDE 歷史紀錄偵測到的資料夾，可檢視能力設定或從清單移除（不會改動 Antigravity 原生紀錄）。',
    settingsHistoryEmpty: '目前沒有其他歷史資料夾紀錄。',
    inspectFolderBtn: '檢視',
    removeHistoryBtn: '刪除',
    budgetResizeHint: '↗ 拖曳列表右下角可調整高度',
    budgetUnitTokens: '單位：tokens',
    budgetStatusStandby: '待機',
    budgetStatusExpanded: '展開',
    budgetStatusIndex: '索引',
    budgetStatusSpec: '規格',
    budgetStatusDisconnected: '尚未連線',
    budgetStatusEstimated: '估算',
    sendToAgentTitle: '傳送至 Agent 對話',
    sendToAgentDesc: '透過側邊面板橋接將斜線指令或提示詞直接送入目前對話。',
    bridgeReady: '橋接已就緒',
    sidePaneOnly: '僅限側邊面板',
    agentPromptPlaceholder: '/using-superpowers 或輸入自訂提示詞…',
    sendBtn: '傳送',
    quickRunnerTitle: 'Lift 快速指令執行器',
    quickRunnerDesc: '直接執行 Lift CLI 指令（例如 skill enable ...、plugin install owner/repo、bundle sync）。',
    runnerInputPlaceholder: 'help | status | skill enable <name> | mcp remove <name>',
    runBtn: '執行',
    projectSettingsTitle: '專案設定',
    mountedFoldersLabel: '目前掛載資料夾',
    noMountedFolders: '尚未掛載資料夾',
    unmountBtn: '卸載',
    mountUsedFolderLabel: '掛載用過資料夾',
    mountUsedFolderPlaceholder: '選擇曾使用過的資料夾…',
    mountNewFolderLabel: '掛載新資料夾',
    mountNewFolderPlaceholder: '/path/to/folder',
    mountBtn: '掛載',
    toastFolderMounted: '已掛載資料夾',
    toastFolderUnmounted: '已卸載資料夾',
    globalConflictNotice: '掛載資料夾中有與全域設定衝突的擴充能力，已自動以全域為主並停用資料夾內同名項目：',
    promoteToGlobalBtn: '移至全域（更新全域版本）',
    folderConflictTitle: '掛載資料夾擴充能力衝突',
    folderConflictDesc: '新掛載資料夾與原掛載資料夾有同名擴充能力，請比較版本並選擇要保留哪一個（另一方將停用）：',
    keepExistingBtn: '保留原資料夾',
    keepIncomingBtn: '保留新資料夾',
    versionLabel: '版本',
    toastConflictResolved: '已解決衝突',
    profilesDesc: '將目前專案的 Skills、Plugins 與 MCPs 啟用狀態儲存為設定檔，方便快速套用到其他專案。',
    profileDescPlaceholder: '選填：輸入此設定檔的用途說明',
    profileOverwriteConfirm: '已存在同名設定檔，確定要覆蓋嗎？',
    toastProfileDeleted: '已刪除設定檔',
  },
  'zh-CN': {
    brandTitle: 'Antigravity Lift',
    brandSub: '扩展能力管理',
    globalScope: '全局配置 (Global)',
    projects: '项目列表',
    readChatProjectHint: '读取项目内对话以加载项目',
    rescanProjects: '重新检测对话项目',
    addProject: '手动添加项目',
    addProjectPlaceholder: '/path/to/project',
    addBtn: '添加',
    renameProjectTitle: '更改项目名称',
    renameProjectPlaceholder: '输入新的项目名称',
    renameProjectWarning: '警告：这将直接修改 Antigravity 项目配置文件（config/projects）中的 name 字段。确定要更改吗？',
    toastProjectRenamed: '已更新项目名称',
    removeProjectTitle: '从列表移除项目',
    toastProjectRemoved: '已移除项目',
    expandProjects: '展开全部',
    collapseProjects: '收起',
    profiles: '配置文件 (Profiles)',
    saveProfilePlaceholder: '配置文件名称',
    saveCurrentProjectProfile: '保存当前项目为配置文件',
    saveBtn: '保存',
    applyBtn: '应用',
    noProjects: '尚未检测到项目',
    noProfiles: '暂无已保存的配置文件',
    noFolderPathHint: '此项目当前没有本地文件夹路径，仅可查看全局继承状态，无法写入项目配置。',
    inheritsGlobalBadge: '继承全局配置',
    inheritsGlobalHint: '此项目无独立配置目录（.agents / .gemini），当前直接继承全局配置。',
    projectConfigBadge: '独立项目配置',
    sourceWorkspace: '当前对话',
    sourceAntigravity: 'Antigravity 列表',
    sourceRegistered: '已注册',
    tabSkills: 'Skills',
    tabPlugins: 'Plugins',
    tabMcps: 'MCP',
    tabSync: '同步',
    tabSettings: '设置',
    tabCommands: '指令',
    deleteBtn: '删除',
    confirmDeleteBtn: '确认删除？',
    toastPluginRemoved: '已删除 Plugin',
    toastMcpRemoved: '已删除 MCP',
    toastInstalled: '安装完成',
    toastSentToChat: '已发送指令到对话',
    toastMovedToProject: '已移至项目范围',
    toastMovedToGlobal: '已移至全局范围',
    loading: '正在加载扩展能力面板…',
    skillFilterAll: '全部',
    skillFilterAuto: '自动触发 (Auto-invoked)',
    skillFilterManual: '手动指令 (/cmd)',
    skillModeAuto: '自动触发',
    skillModeManual: '手动指令 (/)',
    originProject: '项目',
    originGlobal: '全局',
    originPlugin: '插件',
    originWorkflow: 'Workflow',
    sectionProject: '项目范围 (Project)',
    sectionGlobal: '全局范围 (Global)',
    moveToProject: '移至项目',
    moveToGlobal: '移至全局',
    globalDisableTitle: '全局停用提醒',
    globalDisableWarning: '停用全局项目将影响所有项目。若只想在此项目停用，建议改用“移至项目”。',
    pluginSkillModeWarning: '将插件 Skill 切换为手动指令（/）可能会改变此插件的自动触发效果，确定继续？',
    confirmSwitchBtn: '确认切换',
    associatedSkillsLabel: '关联 Skills',
    dropZoneTitle: '拖拽文件自动安装 Skill / Plugin / MCP',
    dropZoneHint: '支持拖拽或点选 SKILL.md、plugin.json、mcp_config.json（.mcp.json）',
    dropLargeFileWarning: '检测到大文件（超过 512 KB 或 5,000 tokens），安装后可能占用较多 Context 预算或磁盘空间，确定继续？',
    dropConfirmInstallBtn: '确认安装',
    blockedByGlobalBadge: '全局 config.json 停用',
    unblockGlobalBtn: '一键解除全局停用',
    unblockGlobalWarning: '解除全局 config.json 的停用设置将影响所有项目，确定继续？',
    syncFromMainTitle: '从主仓库同步 .agents/',
    syncFromMainBtn: '一键同步',
    confirmDisableBtn: '确认全局停用',
    cancelBtn: '取消',
    contextBudgetTitle: 'Context 预算',
    contextBudgetSub: '常驻扩展能力估算（由高到低）',
    contextBudgetEmpty: '当前没有常驻 Context 消耗（均为手动触发或已停用）。',
    contextBudgetBreakdown: '用量明细',
    tokensUnit: 'tokens',
    tokensEstUnit: 'tokens (估算)',
    onDemandZeroTokens: '0 tokens · 按需加载',
    pluginBudgetNote: '含内置技能与 MCP 估算（已并入对应分类计算，不重复计入总预算）',
    managedByPlugin: '由插件管理',
    enabled: '已启用',
    stashed: '已停用',
    previewSkillMd: '查看 SKILL.md',
    switchToManual: '改为手动指令 (/)',
    switchToAuto: '改为自动触发',
    disableSkillBtn: '停用',
    enableSkillBtn: '启用',
    noSkillsInFilter: '此分类下未找到匹配的 Skill。',
    noPlugins: '尚未安装任何用户插件。',
    installed: '已安装',
    disabled: '已停用',
    noMcps: '尚未在 mcp_config.json 或 ~/.lift/disabled/mcps/ 配置任何 MCP 服务器。',
    editSecrets: '配置环境变量 / 密钥',
    closeSecrets: '关闭密钥配置',
    saveSecrets: '保存至本地',
    newKeyPlaceholder: '新环境变量名称',
    newValPlaceholder: '变量值',
    unset: '未设置',
    syncSelectProject: '请先选择一个项目，即可导出或同步 .antigravity/bundle.json。',
    remoteSyncTitle: '远程与团队同步指令',
    remoteSyncDesc: '在任何本地或远程开发环境的项目根目录执行，即可按 .antigravity/bundle.json 还原 Skills、校验 Plugins 并配置 MCP。',
    copy: '复制',
    copied: '已复制',
    bundleActionsTitle: '项目 Bundle 操作',
    exportBundle: '导出 bundle.json',
    runSync: '执行同步 (Sync)',
    additiveSync: '仅新增不暂存多余项目（--additive）',
    noBundleYet: '此项目尚未创建 .antigravity/bundle.json。请点击“导出 bundle.json”创建，或从上方应用 Profile。',
    syncComplete: '同步完成',
    syncWarnings: '同步完成（含警告）',
    toastProjectAdded: '已添加项目',
    toastProjectsRescanned: '已更新对话项目与文件夹配置',
    toastModeUpdated: '已更新 Skill 调用模式',
    toastSecretsSaved: '密钥已安全保存至 ~/.lift/secrets.local.json',
    toastBundleExported: '已导出 .antigravity/bundle.json',
    langLabel: '语言',
    expandDetails: '展开详情',
    collapseDetails: '收起详情',
    closeModal: '关闭预览',
    settingsLanguageTitle: '界面语言',
    settingsLanguageDesc: '选择面板显示语言，或自动跟随 Antigravity / 系统语言。',
    langAuto: '自动检测 (Auto)',
    settingsUpdateTitle: '插件更新',
    settingsUpdateDesc: '从 GitHub 远程检查并应用 Antigravity Lift 最新版本。',
    currentVersion: '当前版本',
    weeklyAutoUpdate: '每周自动更新',
    weeklyAutoUpdateDesc: '每 7 天打开面板时自动检查并拉取最新更新。',
    checkUpdateBtn: '手动检查更新',
    checkingUpdate: '检查中…',
    applyUpdateBtn: '立即更新',
    updatingNow: '更新中…',
    lastChecked: '上次检查',
    neverChecked: '尚未检查',
    toastSettingsSaved: '设置已保存',
    relationCurrent: '当前项目',
    relationSame: '相同工作区',
    relationSuperset: '相同工作区+',
    relationSubset: '相同工作区-',
    extraFoldersLabel: '多出的文件夹',
    missingFoldersLabel: '缺少的文件夹',
    settingsAppearanceTitle: '外观设置',
    settingsAppearanceDesc: '跟随 Antigravity 主题，或指定浅色 / 深色主题与字体大小。',
    themeAuto: '跟随 Antigravity 设置',
    themeLight: '浅色主题 (Light)',
    themeDark: '深色主题 (Dark)',
    fontSizeLabel: '字体大小',
    fontSizeSm: '小 (12px)',
    fontSizeMd: '标准 (14px)',
    fontSizeLg: '大 (16px)',
    settingsHistoryTitle: '近期使用文件夹',
    settingsHistoryDesc: '由本地 IDE 历史记录检测到的文件夹，可查看能力配置或从列表移除（不会改动 Antigravity 原生记录）。',
    settingsHistoryEmpty: '当前没有其他历史文件夹记录。',
    inspectFolderBtn: '查看',
    removeHistoryBtn: '删除',
    budgetResizeHint: '↗ 拖拽列表右下角可调整高度',
    budgetUnitTokens: '单位：tokens',
    budgetStatusStandby: '待机',
    budgetStatusExpanded: '展开',
    budgetStatusIndex: '索引',
    budgetStatusSpec: '规格',
    budgetStatusDisconnected: '尚未连接',
    budgetStatusEstimated: '估算',
    sendToAgentTitle: '发送至 Agent 对话',
    sendToAgentDesc: '通过侧边面板桥接将斜线指令或提示词直接发送至当前对话。',
    bridgeReady: '桥接已就绪',
    sidePaneOnly: '仅限侧边面板',
    agentPromptPlaceholder: '/using-superpowers 或输入自定义提示词…',
    sendBtn: '发送',
    quickRunnerTitle: 'Lift 快速指令执行器',
    quickRunnerDesc: '直接运行 Lift CLI 指令（如 skill enable ...、plugin install owner/repo、bundle sync）。',
    runnerInputPlaceholder: 'help | status | skill enable <name> | mcp remove <name>',
    runBtn: '运行',
    projectSettingsTitle: '项目设置',
    mountedFoldersLabel: '当前挂载文件夹',
    noMountedFolders: '尚未挂载文件夹',
    unmountBtn: '卸载',
    mountUsedFolderLabel: '挂载用过的文件夹',
    mountUsedFolderPlaceholder: '选择曾使用过的文件夹…',
    mountNewFolderLabel: '挂载新文件夹',
    mountNewFolderPlaceholder: '/path/to/folder',
    mountBtn: '挂载',
    toastFolderMounted: '已挂载文件夹',
    toastFolderUnmounted: '已卸载文件夹',
    globalConflictNotice: '挂载文件夹中有与全局设置冲突的扩展能力，已自动以全局为主并停用文件夹内同名项目：',
    promoteToGlobalBtn: '移至全局（更新全局版本）',
    folderConflictTitle: '挂载文件夹扩展能力冲突',
    folderConflictDesc: '新挂载文件夹与原挂载文件夹有同名扩展能力，请比较版本并选择保留哪一个（另一方将停用）：',
    keepExistingBtn: '保留原文件夹',
    keepIncomingBtn: '保留新文件夹',
    versionLabel: '版本',
    toastConflictResolved: '已解决冲突',
    profilesDesc: '将当前项目的 Skills、Plugins 与 MCPs 启用状态保存为配置文件，方便快速应用到其他项目。',
    profileDescPlaceholder: '选填：输入此配置文件的用途说明',
    profileOverwriteConfirm: '已存在同名配置文件，确定要覆盖吗？',
    toastProfileDeleted: '已删除配置文件',
  },
  en: {
    brandTitle: 'Antigravity Lift',
    brandSub: 'Capabilities Manager',
    globalScope: 'Global Scope',
    projects: 'Projects',
    readChatProjectHint: 'Open a conversation inside a project to load it',
    rescanProjects: 'Refresh conversation projects',
    addProject: 'Add project path',
    addProjectPlaceholder: '/path/to/project',
    addBtn: 'Add',
    renameProjectTitle: 'Change project name',
    renameProjectPlaceholder: 'Enter new project name',
    renameProjectWarning: 'Warning: This directly modifies the name field in Antigravity project config JSON (config/projects). Continue?',
    toastProjectRenamed: 'Project name updated',
    removeProjectTitle: 'Remove project from list',
    toastProjectRemoved: 'Project removed',
    expandProjects: 'Show all',
    collapseProjects: 'Collapse',
    profiles: 'Profiles',
    saveProfilePlaceholder: 'profile-name',
    saveCurrentProjectProfile: 'Save current project as profile',
    saveBtn: 'Save',
    applyBtn: 'Apply',
    noProjects: 'No projects detected',
    noProfiles: 'No saved profiles',
    noFolderPathHint: 'This project has no local folder path; only inherited global status can be viewed.',
    inheritsGlobalBadge: 'Inherits Global',
    inheritsGlobalHint: 'No project-level (.agents / .gemini) config directory found; inheriting Global settings.',
    projectConfigBadge: 'Project Config',
    sourceWorkspace: 'Active Chat',
    sourceAntigravity: 'Antigravity',
    sourceRegistered: 'Registered',
    tabSkills: 'Skills',
    tabPlugins: 'Plugins',
    tabMcps: 'MCP',
    tabSync: 'Sync',
    tabSettings: 'Settings',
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
    pluginSkillModeWarning: 'Changing a plugin skill to manual (/cmd) may alter how this plugin behaves automatically. Continue?',
    confirmSwitchBtn: 'Continue',
    associatedSkillsLabel: 'Associated Skills',
    dropZoneTitle: 'Drop files to auto-install Skill / Plugin / MCP',
    dropZoneHint: 'Drop or select SKILL.md, plugin.json, or mcp_config.json (.mcp.json)',
    dropLargeFileWarning: 'Large file detected (> 512 KB or > 5,000 tokens). Installing may consume significant Context Budget or disk space. Continue?',
    dropConfirmInstallBtn: 'Install anyway',
    blockedByGlobalBadge: 'Blocked by global config.json',
    unblockGlobalBtn: 'Unblock Globally',
    unblockGlobalWarning: 'Unblocking this plugin in global config.json affects all projects. Continue?',
    syncFromMainTitle: 'Sync .agents/ from Main Repo',
    syncFromMainBtn: 'Sync Now',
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
    disableSkillBtn: 'Disable',
    enableSkillBtn: 'Enable',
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
    toastProjectsRescanned: 'Updated conversation project & folder settings',
    toastModeUpdated: 'Updated Skill invocation mode',
    toastSecretsSaved: 'Secrets saved to ~/.lift/secrets.local.json',
    toastBundleExported: 'Exported .antigravity/bundle.json',
    langLabel: 'Lang',
    expandDetails: 'Expand details',
    collapseDetails: 'Collapse details',
    closeModal: 'Close preview',
    settingsLanguageTitle: 'Language',
    settingsLanguageDesc: 'Choose panel display language, or follow Antigravity / system locale automatically.',
    langAuto: 'Auto-detect',
    settingsUpdateTitle: 'Plugin Updates',
    settingsUpdateDesc: 'Check for and apply the latest Antigravity Lift updates from GitHub.',
    currentVersion: 'Current version',
    weeklyAutoUpdate: 'Weekly auto-update',
    weeklyAutoUpdateDesc: 'Automatically check and pull updates every 7 days when opening the panel.',
    checkUpdateBtn: 'Check for Updates',
    checkingUpdate: 'Checking…',
    applyUpdateBtn: 'Update Now',
    updatingNow: 'Updating…',
    lastChecked: 'Last checked',
    neverChecked: 'Never checked',
    toastSettingsSaved: 'Settings saved',
    relationCurrent: 'Current Project',
    relationSame: 'Same Workspace',
    relationSuperset: 'Same Workspace+',
    relationSubset: 'Same Workspace-',
    extraFoldersLabel: 'Extra folders',
    missingFoldersLabel: 'Missing folders',
    settingsAppearanceTitle: 'Appearance',
    settingsAppearanceDesc: 'Follow Antigravity theme, or choose Light / Dark theme and font size.',
    themeAuto: 'Follow Antigravity',
    themeLight: 'Light Theme',
    themeDark: 'Dark Theme',
    fontSizeLabel: 'Font size',
    fontSizeSm: 'Small (12px)',
    fontSizeMd: 'Medium (14px)',
    fontSizeLg: 'Large (16px)',
    settingsHistoryTitle: 'Recent IDE Folders',
    settingsHistoryDesc: 'Folders discovered from local IDE history. Inspect capabilities or remove from this list (never modifies Antigravity native history).',
    settingsHistoryEmpty: 'No previously used folders found.',
    inspectFolderBtn: 'Inspect',
    removeHistoryBtn: 'Remove',
    budgetResizeHint: '↗ Drag list bottom-right to resize',
    budgetUnitTokens: 'Unit: tokens',
    budgetStatusStandby: 'Standby',
    budgetStatusExpanded: 'Full',
    budgetStatusIndex: 'Index',
    budgetStatusSpec: 'Spec',
    budgetStatusDisconnected: 'Offline',
    budgetStatusEstimated: 'Est.',
    sendToAgentTitle: 'A. Send to Agent Chat',
    sendToAgentDesc: 'Send slash commands or prompts directly into the active Antigravity conversation via sidecar bridge.',
    bridgeReady: 'Bridge Ready',
    sidePaneOnly: 'Side Pane Only',
    agentPromptPlaceholder: '/using-superpowers or custom prompt...',
    sendBtn: 'Send',
    quickRunnerTitle: 'Lift Quick Command Runner',
    quickRunnerDesc: 'Run Lift CLI-style commands directly (e.g. skill enable ..., plugin install owner/repo, bundle sync).',
    runnerInputPlaceholder: 'help | status | skill enable <name> | mcp remove <name>',
    runBtn: 'Run',
    projectSettingsTitle: 'Project Settings',
    mountedFoldersLabel: 'Mounted Folders',
    noMountedFolders: 'No mounted folders',
    unmountBtn: 'Unmount',
    mountUsedFolderLabel: 'Mount Used Folder',
    mountUsedFolderPlaceholder: 'Select a previously used folder…',
    mountNewFolderLabel: 'Mount New Folder',
    mountNewFolderPlaceholder: '/path/to/folder',
    mountBtn: 'Mount',
    toastFolderMounted: 'Folder mounted',
    toastFolderUnmounted: 'Folder unmounted',
    globalConflictNotice: 'Some capabilities in the mounted folder conflict with Global Scope. Global takes precedence and folder items were disabled:',
    promoteToGlobalBtn: 'Move to Global (Update Global)',
    folderConflictTitle: 'Mounted Folder Capability Conflicts',
    folderConflictDesc: 'The newly mounted folder shares capability names with an existing mounted folder. Compare versions and choose which one to keep (the other will be disabled):',
    keepExistingBtn: 'Keep Existing',
    keepIncomingBtn: 'Keep New',
    versionLabel: 'Version',
    toastConflictResolved: 'Conflict resolved',
    profilesDesc: 'Save the current project’s Skills, Plugins, and MCPs snapshot as a reusable Profile to apply across projects.',
    profileDescPlaceholder: 'Optional: describe what this profile is for',
    profileOverwriteConfirm: 'A profile with this name already exists. Overwrite it?',
    toastProfileDeleted: 'Profile deleted',
  },
};

export function detectBrowserLocale(): SupportedLocale {
  if (typeof navigator === 'undefined') return 'en';
  const lang = (navigator.language || '').toLowerCase();
  if (lang.startsWith('zh-cn') || lang.startsWith('zh-sg') || lang.startsWith('zh-hans')) {
    return 'zh-CN';
  }
  return lang.startsWith('zh') ? 'zh-TW' : 'en';
}

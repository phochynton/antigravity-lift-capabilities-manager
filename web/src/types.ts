export type ResourceScope = 'project' | 'global';
export type McpTransport = 'stdio' | 'sse' | 'http' | 'streamable-http';
export type SkillInvocationMode = 'auto' | 'manual' | 'builtin';
export type SkillOrigin = 'project' | 'global' | 'builtin' | 'plugin' | 'workflow';

export interface CapabilitySummary {
  skillCount: number;
  pluginCount: number;
  mcpCount: number;
  totalTokens: number;
  windowPercent: number;
}

export interface GlobalConflictItem {
  kind: 'skill' | 'plugin' | 'mcp';
  name: string;
  folderPath: string;
  itemPath: string;
  configPath?: string;
  folderVersion?: string;
  globalVersion?: string;
  newerInFolder: boolean;
}

export interface FolderConflictItem {
  kind: 'skill' | 'plugin' | 'mcp';
  name: string;
  existing: { folderPath: string; itemPath: string; configPath?: string; version?: string };
  incoming: { folderPath: string; itemPath: string; configPath?: string; version?: string };
}

export interface WorktreeInfo {
  isWorktree: boolean;
  mainRepoPath?: string;
  mainHasAgents?: boolean;
}

export interface ApplySyncItem {
  kind: 'skill' | 'plugin' | 'mcp';
  name: string;
  reason?: string;
  error?: string;
}

export interface ApplySyncReport {
  ok: boolean;
  dryRun?: boolean;
  added: ApplySyncItem[];
  skipped: ApplySyncItem[];
  conflicts: ApplySyncItem[];
  errors: ApplySyncItem[];
  blockedPlugins?: string[];
  warnings?: string[];
}

export interface ProjectInfo {
  id: string;
  path: string;
  paths?: string[];
  name: string;
  hasProjectConfig: boolean;
  inheritsGlobal: boolean;
  detectedDirs: string[];
  source: 'workspace' | 'antigravity' | 'registered';
  configJsonPath?: string;
  isScheduled?: boolean;
  summary?: CapabilitySummary;
  folderSummaries?: Record<string, CapabilitySummary>;
  worktreeInfo?: WorktreeInfo;
}

export interface AssociatedSkillSummary {
  name: string;
  path: string;
  scope: ResourceScope;
  invocationMode: SkillInvocationMode;
  estimatedTokens: number;
  canSwitchMode?: boolean;
  enabled: boolean;
}

export interface SkillResource {
  name: string;
  path: string;
  scope: ResourceScope;
  hasSkillMd: boolean;
  enabled: boolean;
  origin?: SkillOrigin;
  invocationMode?: SkillInvocationMode;
  description?: string;
  writable?: boolean;
  canSwitchMode?: boolean;
  pluginName?: string;
  associatedPlugin?: string;
  associatedMcp?: string;
  disableModelInvocation?: boolean;
  userInvocable?: boolean;
  estimatedTokens?: number;
  expandedTokens?: number;
  budgetPercent?: number;
}

export interface PluginResource {
  name: string;
  path: string;
  skills: string[];
  scope?: ResourceScope;
  displayName?: string;
  version?: string;
  description?: string;
  writable?: boolean;
  enabled?: boolean;
  estimatedTokens?: number;
  budgetPercent?: number;
  bundledMcpCount?: number;
  blockedByGlobalConfig?: boolean;
  lsVerified?: boolean;
  associatedSkills?: AssociatedSkillSummary[];
}

export interface McpResource {
  name: string;
  scope: ResourceScope;
  transport: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  configPath?: string;
  envKeys: string[];
  maskedEnv: Record<string, string>;
  enabled: boolean;
  pluginName?: string;
  estimatedTokens?: number;
  budgetPercent?: number;
  associatedSkills?: AssociatedSkillSummary[];
}

export interface ContextBudgetItem {
  kind: 'skill' | 'mcp';
  name: string;
  scope: ResourceScope;
  tokens: number;
  percentOfTotal: number;
  percentOfWindow: number;
  estimated: boolean;
  pluginName?: string;
  expandedTokens?: number;
  specTokens?: number;
}

export interface ContextBudgetSummary {
  totalTokens: number;
  windowTokens: number;
  windowPercent: number;
  breakdown: ContextBudgetItem[];
}

export interface BundleManifest {
  version?: number;
  name?: string;
  skills: Array<{ name: string; source: string; scope: ResourceScope; ref?: string }>;
  plugins: Array<{ name: string; required: boolean }>;
  mcps: Array<{
    name: string;
    scope: ResourceScope;
    transport: McpTransport;
    command?: string;
    args?: string[];
    url?: string;
    envKeys?: string[];
  }>;
}

export interface LiftProfile {
  name: string;
  description?: string;
  skills: BundleManifest['skills'];
  plugins: BundleManifest['plugins'];
  mcps: BundleManifest['mcps'];
}

export interface ResourcesResponse {
  project: string | null;
  projectInfo: ProjectInfo | null;
  skills: SkillResource[];
  plugins: PluginResource[];
  mcps: McpResource[];
  bundle: BundleManifest | null;
  budget?: ContextBudgetSummary;
}

export interface SyncReport {
  ok: boolean;
  installedSkills: string[];
  stashedSkills: string[];
  installedMcps: string[];
  stashedMcps: string[];
  missingPlugins: string[];
  missingEnvKeys: Array<{ mcp: string; keys: string[] }>;
  conflicts: string[];
  errors: string[];
}

export type MarketplaceCategory = 'all' | 'plugin' | 'skill' | 'mcp';

export interface MarketplaceItem {
  id: string;
  kind: 'plugin' | 'skill' | 'mcp';
  name: string;
  title: string;
  description: string;
  source: string;
  tags: string[];
  stars?: number;
  mcpCommand?: string;
  mcpArgs?: string[];
  mcpUrl?: string;
  mcpTransport?: McpTransport;
}

export type ThemePreference = 'auto' | 'light' | 'dark';
export type FontSizePreference = 'auto' | 'sm' | 'md' | 'lg';

export interface HostAppearance {
  theme?: 'light' | 'dark';
  fontSize: FontSizePreference;
}

export interface LiftSettings {
  locale: 'auto' | 'zh-TW' | 'zh-CN' | 'en';
  autoUpdateWeekly: boolean;
  theme?: ThemePreference;
  fontSize?: FontSizePreference;
  autoOpenOnNewChat?: boolean;
  cdpEnabled?: boolean;
  cdpPort?: number;
  dismissedHistoryPaths?: string[];
  lastUpdateCheckAt?: string;
  lastUpdateStatus?: 'up-to-date' | 'update-available' | 'updated' | 'error';
  lastUpdateMessage?: string;
}

export interface HistoryFolderEntry {
  path: string;
  name: string;
  exists: boolean;
  summary?: CapabilitySummary;
}

export interface ConversationTelemetry {
  conversationId: string;
  source: 'sqlite' | 'transcript' | 'unavailable';
  estimated: boolean;
  currentContextTokens: number | null;
  cumulativeTokens: number | null;
  cacheHitRate: number | null;
  turnCount: number;
}

export interface RuntimeEnvironment {
  isRemoteSsh: boolean;
  isWsl: boolean;
  cdpProvisionSupported: boolean;
  cdpProbeSupported: boolean;
}

export interface UpdateCheckResult {
  ok: boolean;
  status: 'up-to-date' | 'update-available' | 'updated' | 'error';
  currentCommit?: string;
  remoteCommit?: string;
  commitsBehind: number;
  version?: string;
  checkedAt: string;
  message: string;
}

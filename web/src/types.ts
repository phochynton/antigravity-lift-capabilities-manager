export type ResourceScope = 'project' | 'global';
export type McpTransport = 'stdio' | 'sse' | 'http' | 'streamable-http';
export type SkillInvocationMode = 'auto' | 'manual' | 'builtin';
export type SkillOrigin = 'project' | 'global' | 'builtin' | 'plugin' | 'workflow';

export interface ProjectInfo {
  path: string;
  name: string;
  hasProjectConfig: boolean;
  inheritsGlobal: boolean;
  detectedDirs: string[];
  source: 'workspace' | 'registered' | 'scanned';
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
  pluginName?: string;
  disableModelInvocation?: boolean;
  userInvocable?: boolean;
}

export interface PluginResource {
  name: string;
  path: string;
  skills: string[];
  displayName?: string;
  version?: string;
  description?: string;
  writable?: boolean;
  enabled?: boolean;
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

export type ResourceScope = 'project' | 'global';

export type SkillInvocationMode = 'auto' | 'manual' | 'builtin';

export type SkillOrigin = 'project' | 'global' | 'builtin' | 'plugin' | 'workflow';

export interface SkillEntry {
  name: string;
  source: string;
  scope: ResourceScope;
  ref?: string;
}

export interface PluginEntry {
  name: string;
  required: boolean;
}

export type McpTransport = 'stdio' | 'sse' | 'http' | 'streamable-http';

export interface McpEntry {
  name: string;
  scope: ResourceScope;
  transport: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  envKeys?: string[];
}

export interface BundleManifest {
  version?: number;
  name?: string;
  appliedProfile?: string;
  skills: SkillEntry[];
  plugins: PluginEntry[];
  mcps: McpEntry[];
}

export interface SavedProjectMeta {
  path: string;
  name: string;
  customName?: string;
  hasProjectConfig: boolean;
  inheritsGlobal: boolean;
  detectedDirs: string[];
  source: 'workspace' | 'antigravity' | 'registered';
  updatedAt: string;
}

export interface LiftRegistry {
  projects: string[];
  projectDetails?: Record<string, SavedProjectMeta>;
  dismissedProjects?: string[];
}

export interface LiftProfile {
  name: string;
  description?: string;
  sourceProjectDir?: string;
  hasMaskedSecrets?: boolean;
  skills: SkillEntry[];
  plugins: PluginEntry[];
  mcps: McpEntry[];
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

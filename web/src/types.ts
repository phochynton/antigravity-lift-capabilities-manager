export type ResourceScope = 'project' | 'global';
export type McpTransport = 'stdio' | 'sse' | 'http' | 'streamable-http';

export interface SkillResource {
  name: string;
  path: string;
  scope: ResourceScope;
  hasSkillMd: boolean;
  enabled: boolean;
}

export interface PluginResource {
  name: string;
  path: string;
  skills: string[];
  displayName?: string;
  version?: string;
  description?: string;
}

export interface McpResource {
  name: string;
  scope: ResourceScope;
  transport: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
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

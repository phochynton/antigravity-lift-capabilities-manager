import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import {
  applyConversationToProjectDefault,
  getDefaultPolicyStatePath,
  setTargetItemState,
  updatePolicyState,
} from './policy.js';

export interface LegacyPluginInfo {
  name: string;
  path: string;
  globalConflict: boolean;
  gitTracked: boolean;
}

export interface LegacyMcpInfo {
  name: string;
  configPath: string;
  globalConflict: boolean;
  hasRelativePaths: boolean;
  gitTracked: boolean;
}

export interface LegacyProjectAssets {
  projectId: string;
  projectDir: string;
  plugins: LegacyPluginInfo[];
  mcps: LegacyMcpInfo[];
}

export interface MigrationOptions {
  globalConfigDir?: string;
  statePath?: string;
  backupRoot?: string;
  conflictStrategy?: 'skip' | 'overwrite';
}

export interface MigrationResult {
  backupPath: string;
  movedPlugins: string[];
  movedMcps: string[];
  skippedConflicts: string[];
  warnings: string[];
  errors: string[];
}

interface RollbackManifest {
  version: 1;
  createdAt: string;
  projectId: string;
  projectDir: string;
  globalConfigDir: string;
  hadProjectPluginsDir: boolean;
  hadGlobalMcpConfig: boolean;
  addedGlobalPlugins: string[];
  overwrittenGlobalPlugins: string[];
}

export function getDefaultGlobalConfigDir(): string {
  return join(homedir(), '.gemini', 'config');
}

export function getDefaultBackupRoot(): string {
  return join(homedir(), '.lift', 'backups');
}

function readMcpServersMap(configPath: string): Record<string, Record<string, unknown>> {
  if (!existsSync(configPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const servers = parsed.mcpServers;
    if (servers && typeof servers === 'object' && !Array.isArray(servers)) {
      return servers as Record<string, Record<string, unknown>>;
    }
    return {};
  } catch {
    return {};
  }
}

function writeMcpServersMap(configPath: string, servers: Record<string, Record<string, unknown>>): void {
  mkdirSync(join(configPath, '..'), { recursive: true });
  let root: Record<string, unknown> = { mcpServers: servers };
  if (existsSync(configPath)) {
    try {
      const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        root = { ...(parsed as Record<string, unknown>), mcpServers: servers };
      }
    } catch {
      // Fall back to clean wrapper if existing file was malformed
    }
  }
  const tmpPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(root, null, 2) + '\n', 'utf8');
  renameSync(tmpPath, configPath);
}

function detectRelativePathsInMcp(entry: Record<string, unknown>): boolean {
  const candidates: string[] = [];
  if (typeof entry.command === 'string') candidates.push(entry.command);
  if (Array.isArray(entry.args)) {
    for (const arg of entry.args) {
      if (typeof arg === 'string') candidates.push(arg);
    }
  }

  for (const val of candidates) {
    const trimmed = val.trim();
    if (!trimmed || trimmed.startsWith('-')) continue;
    if (trimmed.startsWith('./') || trimmed.startsWith('../') || trimmed.startsWith('.\\') || trimmed.startsWith('..\\')) {
      return true;
    }
    // Relative subpath like "scripts/server.js" (contains slash, not URL, not scoped npm pkg, not absolute)
    if (
      (trimmed.includes('/') || trimmed.includes('\\')) &&
      !trimmed.startsWith('@') &&
      !/^[a-zA-Z]+:\/\//.test(trimmed) &&
      !isAbsolute(trimmed)
    ) {
      return true;
    }
  }
  return false;
}

function isPathGitTracked(projectDir: string, targetPath: string): boolean {
  try {
    const rel = relative(projectDir, targetPath).replace(/\\/g, '/');
    const out = execFileSync('git', ['ls-files', '--', rel], {
      cwd: projectDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    });
    return out.trim().length > 0;
  } catch {
    return false;
  }
}

export function scanLegacyProjectAssets(
  projectId: string,
  projectDir: string,
  globalConfigDir: string = getDefaultGlobalConfigDir(),
): LegacyProjectAssets {
  if (!projectId || !projectId.trim()) {
    throw new Error('projectId is required');
  }

  const projectPluginsDir = join(projectDir, '.agents', 'plugins');
  const globalPluginsDir = join(globalConfigDir, 'plugins');
  const globalMcpPath = join(globalConfigDir, 'mcp_config.json');
  const globalServers = readMcpServersMap(globalMcpPath);

  const plugins: LegacyPluginInfo[] = [];
  const mcps: LegacyMcpInfo[] = [];

  if (existsSync(projectPluginsDir)) {
    for (const entry of readdirSync(projectPluginsDir).sort()) {
      if (entry.startsWith('.')) continue;
      const fullPath = join(projectPluginsDir, entry);
      try {
        if (!statSync(fullPath).isDirectory()) continue;
      } catch {
        continue;
      }

      if (entry === 'local-mcps') {
        const localMcpPath = join(fullPath, 'mcp_config.json');
        const localServers = readMcpServersMap(localMcpPath);
        const tracked = isPathGitTracked(projectDir, localMcpPath);
        for (const [serverName, serverDef] of Object.entries(localServers)) {
          mcps.push({
            name: serverName,
            configPath: localMcpPath,
            globalConflict: Object.prototype.hasOwnProperty.call(globalServers, serverName),
            hasRelativePaths: detectRelativePathsInMcp(serverDef),
            gitTracked: tracked,
          });
        }
        continue;
      }

      plugins.push({
        name: entry,
        path: fullPath,
        globalConflict: existsSync(join(globalPluginsDir, entry)),
        gitTracked: isPathGitTracked(projectDir, fullPath),
      });
    }
  }

  return { projectId, projectDir, plugins, mcps };
}

export function migrateProjectAssetsToGlobal(
  projectId: string,
  projectDir: string,
  opts: MigrationOptions = {},
): MigrationResult {
  if (!projectId || !projectId.trim()) {
    throw new Error('projectId is required for migrateProjectAssetsToGlobal');
  }

  const globalConfigDir = opts.globalConfigDir ?? getDefaultGlobalConfigDir();
  const statePath = opts.statePath ?? getDefaultPolicyStatePath();
  const backupRoot = opts.backupRoot ?? getDefaultBackupRoot();
  const conflictStrategy = opts.conflictStrategy ?? 'skip';

  const scan = scanLegacyProjectAssets(projectId, projectDir, globalConfigDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeProjId = projectId.replace(/[^A-Za-z0-9._-]/g, '_');
  const backupPath = join(backupRoot, `migration-${safeProjId}-${stamp}`);
  mkdirSync(backupPath, { recursive: true });

  const projectPluginsDir = join(projectDir, '.agents', 'plugins');
  const globalPluginsDir = join(globalConfigDir, 'plugins');
  const globalMcpPath = join(globalConfigDir, 'mcp_config.json');

  const hadProjectPluginsDir = existsSync(projectPluginsDir);
  const hadGlobalMcpConfig = existsSync(globalMcpPath);

  if (hadProjectPluginsDir) {
    cpSync(projectPluginsDir, join(backupPath, 'project-plugins'), { recursive: true });
  }
  if (hadGlobalMcpConfig) {
    cpSync(globalMcpPath, join(backupPath, 'global-mcp_config.json'));
  }

  const movedPlugins: string[] = [];
  const movedMcps: string[] = [];
  const skippedConflicts: string[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const addedGlobalPlugins: string[] = [];
  const overwrittenGlobalPlugins: string[] = [];

  mkdirSync(globalPluginsDir, { recursive: true });

  // 1. Migrate Plugins
  for (const plugin of scan.plugins) {
    if (plugin.gitTracked) {
      warnings.push(`Plugin "${plugin.name}" was tracked in Git; review git status after migration.`);
    }
    const destDir = join(globalPluginsDir, plugin.name);
    if (plugin.globalConflict) {
      if (conflictStrategy === 'skip') {
        skippedConflicts.push(`plugin:${plugin.name}`);
        continue;
      }
      cpSync(destDir, join(backupPath, 'overwritten-global-plugins', plugin.name), { recursive: true });
      overwrittenGlobalPlugins.push(plugin.name);
      rmSync(destDir, { recursive: true, force: true });
    } else {
      addedGlobalPlugins.push(plugin.name);
    }

    try {
      cpSync(plugin.path, destDir, { recursive: true });
      rmSync(plugin.path, { recursive: true, force: true });
      movedPlugins.push(plugin.name);
    } catch (err) {
      errors.push(`Failed to move plugin "${plugin.name}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 2. Migrate local-mcps
  if (scan.mcps.length > 0) {
    const localMcpsDir = join(projectPluginsDir, 'local-mcps');
    const localMcpPath = join(localMcpsDir, 'mcp_config.json');
    const localServers = readMcpServersMap(localMcpPath);
    const globalServers = readMcpServersMap(globalMcpPath);
    const remainingLocal: Record<string, Record<string, unknown>> = {};

    for (const mcp of scan.mcps) {
      if (mcp.hasRelativePaths) {
        warnings.push(`MCP "${mcp.name}" contains relative paths that may need updating after moving to Global.`);
      }
      if (mcp.gitTracked) {
        warnings.push(`MCP "${mcp.name}" config was tracked in Git; review git status after migration.`);
      }
      if (mcp.globalConflict && conflictStrategy === 'skip') {
        skippedConflicts.push(`mcp:${mcp.name}`);
        remainingLocal[mcp.name] = localServers[mcp.name];
        continue;
      }
      globalServers[mcp.name] = localServers[mcp.name];
      movedMcps.push(mcp.name);
    }

    if (movedMcps.length > 0) {
      writeMcpServersMap(globalMcpPath, globalServers);
    }

    if (Object.keys(remainingLocal).length === 0) {
      rmSync(localMcpsDir, { recursive: true, force: true });
    } else {
      writeMcpServersMap(localMcpPath, remainingLocal);
    }
  }

  // 3. Persist rollback manifest
  const manifest: RollbackManifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    projectId,
    projectDir,
    globalConfigDir,
    hadProjectPluginsDir,
    hadGlobalMcpConfig,
    addedGlobalPlugins,
    overwrittenGlobalPlugins,
  };
  writeFileSync(join(backupPath, 'rollback-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // 4. Record migrated capabilities in projectDefaults[projectId]
  if (movedPlugins.length > 0 || movedMcps.length > 0) {
    const syntheticConv = `__migration_${Date.now()}`;
    updatePolicyState((state) => {
      let next = state;
      for (const name of movedPlugins) {
        next = setTargetItemState(next, { projectId, conversationId: syntheticConv }, { kind: 'plugin', id: name, value: 'on' });
      }
      for (const name of movedMcps) {
        next = setTargetItemState(next, { projectId, conversationId: syntheticConv }, { kind: 'mcp', id: name, value: 'on' });
      }
      next = applyConversationToProjectDefault(next, projectId, syntheticConv);
      return { state: next, result: null };
    }, statePath);
  }

  return { backupPath, movedPlugins, movedMcps, skippedConflicts, warnings, errors };
}

export function rollbackMigration(backupPath: string): { restored: boolean; errors: string[] } {
  const manifestPath = join(backupPath, 'rollback-manifest.json');
  if (!existsSync(manifestPath)) {
    return { restored: false, errors: [`Missing rollback manifest: ${manifestPath}`] };
  }

  const errors: string[] = [];
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as RollbackManifest;
  const projectPluginsDir = join(manifest.projectDir, '.agents', 'plugins');
  const globalPluginsDir = join(manifest.globalConfigDir, 'plugins');
  const globalMcpPath = join(manifest.globalConfigDir, 'mcp_config.json');

  try {
    // 1. Remove newly added Global plugins
    for (const name of manifest.addedGlobalPlugins) {
      rmSync(join(globalPluginsDir, name), { recursive: true, force: true });
    }
    // 2. Restore overwritten Global plugins
    for (const name of manifest.overwrittenGlobalPlugins) {
      const saved = join(backupPath, 'overwritten-global-plugins', name);
      if (existsSync(saved)) {
        const dest = join(globalPluginsDir, name);
        rmSync(dest, { recursive: true, force: true });
        cpSync(saved, dest, { recursive: true });
      }
    }
    // 3. Restore Global mcp_config.json
    const savedGlobalMcp = join(backupPath, 'global-mcp_config.json');
    if (manifest.hadGlobalMcpConfig && existsSync(savedGlobalMcp)) {
      cpSync(savedGlobalMcp, globalMcpPath);
    } else if (!manifest.hadGlobalMcpConfig && existsSync(globalMcpPath)) {
      rmSync(globalMcpPath, { force: true });
    }
    // 4. Restore project .agents/plugins
    const savedProjPlugins = join(backupPath, 'project-plugins');
    rmSync(projectPluginsDir, { recursive: true, force: true });
    if (manifest.hadProjectPluginsDir && existsSync(savedProjPlugins)) {
      mkdirSync(join(manifest.projectDir, '.agents'), { recursive: true });
      cpSync(savedProjPlugins, projectPluginsDir, { recursive: true });
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  return { restored: errors.length === 0, errors };
}

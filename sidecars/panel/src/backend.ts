import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  buildContextBudget,
  estimateMcpTokens,
  estimateSkillTokens,
  estimateTokens,
} from '../../../src/core/budget.js';
import {
  exportProjectToBundle,
  readBundle,
  resolvePathWithTilde,
  syncProject,
  writeBundle,
} from '../../../src/core/bundle.js';
import { resolveLocale, type SupportedLocale } from '../../../src/core/i18n.js';
import {
  moveMcpServer,
  readMcpConfig,
  readMergedMcpConfigWithSource,
  removeMcpServer,
  resolveMcpConfigPaths,
  toggleMcpServer,
  upsertMcpServer,
  type RawMcpServer,
} from '../../../src/core/mcp.js';
import {
  detectGitWorktree,
  getProfileSnapshotDir,
  snapshotProjectAgentsToProfile,
  syncAgentsDirectory,
} from '../../../src/core/agents-sync.js';
import {
  assertSafeWriteDestination,
  isPluginHooksConfirmationError,
} from '../../../src/core/guard.js';
import {
  DEFAULT_PLUGINS_ROOT,
  installPluginFromSource,
  listDisabledPlugins,
  movePlugin,
  readGlobalConfigDisabledPlugins,
  removePlugin,
  resolvePluginRoots,
  resolveScopedPluginRoots,
  scanPluginsFromRoots,
  togglePlugin,
  unblockPluginInGlobalConfig,
  type ScopedPluginRoot,
} from '../../../src/core/plugins.js';
import {
  compareVersions,
  getAntigravityProjectConfigDir,
  inspectProjectConfig,
  mergeDetectedProjectDirs,
  listAntigravityHistoryFolders,
  mountFolderToAntigravityProjectJson,
  normalizePath,
  readAntigravityProjectConfigs,
  readAntigravityRecentProjectEntries,
  renameAntigravityProjectJson,
  scanLocalProjects,
  unmountFolderFromAntigravityProjectJson,
  uriToLocalPath,
  type ProjectInfo,
} from '../../../src/core/projects.js';
import {
  applyPluginUpdate,
  checkPluginUpdate,
  isWeeklyUpdateDue,
  readHostAppearance,
  readLiftSettings,
  readPluginVersion,
  recordHistoryFolders,
  recoverInterruptedPluginUpdate,
  writeLiftSettings,
} from '../../../src/core/settings.js';
import {
  detectRuntimeEnvironment,
  validateConversationId,
} from '../../../src/core/environment.js';
import { fetchLsPlugins } from '../../../src/core/ls-client.js';
import { readConversationTelemetry } from '../../../src/core/telemetry.js';
import {
  DEFAULT_BUILTIN_SKILLS_ROOT,
  getSkillStashRoot,
  installSkillFromGitHub,
  listAllCallableSkills,
  listSystemBuiltinSkills,
  moveSkill,
  parseSkillFrontmatter,
  setSkillInvocationMode,
  toggleSkill,
  validateSkillName,
} from '../../../src/core/skills.js';
import {
  deleteProfile,
  getLiftHome,
  loadProfile,
  readLocalSecrets,
  readRegistry,
  registerProject,
  renameProject,
  saveProfile,
  unregisterProject,
  writeLocalSecrets,
} from '../../../src/core/state.js';
import type {
  BundleManifest,
  LiftProfile,
  McpEntry,
  McpTransport,
  ResourceScope,
} from '../../../src/core/types.js';
import {
  executeLiftCommand,
  searchMarketplace,
  type MarketplaceCategory,
} from './marketplace-and-commands.js';
import {
  applyConversationToProjectDefault,
  loadPolicyState,
  resetConversationToProjectDefault,
  resolveEffectivePolicy,
  setTargetItemState,
  updatePolicyState,
  type PolicyInventory,
  type PolicyItemMutation,
} from '../../../src/core/policy.js';
import {
  migrateProjectAssetsToGlobal,
  rollbackMigration,
  scanLegacyProjectAssets,
} from '../../../src/core/migration.js';
import {
  TopbarBridge,
  type TopbarBridgeState,
} from '../../../src/cdp/topbar-bridge.js';
import { provisionCdpLaunch } from '../../../src/cdp/provision.js';

let activeTopbarBridge: TopbarBridge | null = null;
let activeTopbarConfigKey = '';

async function syncTopbarBridge(settings: {
  cdpEnabled?: boolean;
  cdpPort?: number;
  autoOpenOnNewChat?: boolean;
}): Promise<TopbarBridgeState> {
  const cdpEnabled = Boolean(settings.cdpEnabled);
  const port = settings.cdpPort ?? 9222;
  const autoOpenOnNewChat = settings.autoOpenOnNewChat ?? true;
  const nextKey = `${cdpEnabled}:${port}:${autoOpenOnNewChat}`;

  if (!cdpEnabled) {
    if (activeTopbarBridge) {
      await activeTopbarBridge.stop().catch(() => {});
      activeTopbarBridge = null;
    }
    activeTopbarConfigKey = nextKey;
    return { status: 'disabled', port, autoOpenOnNewChat, injected: false };
  }

  if (activeTopbarBridge && activeTopbarConfigKey === nextKey) {
    const current = activeTopbarBridge.getStatus();
    if (current.status === 'connected' && current.injected) {
      return current;
    }
    await activeTopbarBridge.start();
    return activeTopbarBridge.getStatus();
  }

  if (activeTopbarBridge) {
    await activeTopbarBridge.stop().catch(() => {});
    activeTopbarBridge = null;
  }

  const bridge = new TopbarBridge({
    cdpEnabled: true,
    port,
    autoOpenOnNewChat,
    probeTimeoutMs: 900,
    autoReconnect: true,
    reconnectIntervalMs: 5000,
    onRpc: async (method, params) => {
      if (method === 'state') {
        const r = await dispatchApi('/api/switcher/state', params);
        return r.body;
      }
      if (method === 'toggle') {
        const r = await dispatchApi('/api/switcher/toggle', params);
        return r.body;
      }
      if (method === 'applyDefault') {
        const r = await dispatchApi('/api/switcher/apply-default', params);
        return r.body;
      }
      if (method === 'resetDefault') {
        const r = await dispatchApi('/api/switcher/reset-default', params);
        return r.body;
      }
      return { error: `Unknown topbar RPC method: ${method}` };
    },
  });
  activeTopbarBridge = bridge;
  activeTopbarConfigKey = nextKey;
  await bridge.start();
  return bridge.getStatus();
}

export async function initBackgroundServices(): Promise<void> {
  try {
    const runtimeEnv = detectRuntimeEnvironment();
    if (!runtimeEnv.cdpProbeSupported) return;
    const paths = getEnvPaths();
    const settings = await readLiftSettings(paths.liftHome);
    if (settings.cdpEnabled) {
      await syncTopbarBridge(settings);
    }
  } catch {
    // Silent background fallback
  }
}

export interface ApiCallerContext {
  source: 'sidecar' | 'serve' | 'cli';
  trustedConversationId?: string;
}

const PROTECTED_API_PREFIXES = [
  '/api/switcher/',
  '/api/migration/',
  '/api/cdp/',
  '/api/command/run',
  '/api/telemetry/conversation',
];

let mutationCounter = 0;

const READ_ONLY_ROUTES = new Set<string>([
  '/api/init',
  '/api/projects/rescan',
  '/api/settings/get',
  '/api/history/list',
  '/api/update/check',
  '/api/resources',
  '/api/skills/content',
  '/api/marketplace/search',
  '/api/switcher/state',
  '/api/migration/scan',
  '/api/cdp/status',
  '/api/cdp/guide',
  '/api/telemetry/conversation',
  '/api/revision',
]);

async function statFingerprint(targetPath: string): Promise<string> {
  try {
    const st = await stat(targetPath);
    return `${targetPath}:${Math.trunc(st.mtimeMs)}:${st.size}`;
  } catch {
    return `${targetPath}:missing`;
  }
}

async function dirFingerprint(dirPath: string, keyFiles: string[] = []): Promise<string> {
  const parts: string[] = [await statFingerprint(dirPath)];
  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const childPath = join(dirPath, entry.name);
      parts.push(await statFingerprint(childPath));
      if (entry.isDirectory() && keyFiles.length > 0) {
        for (const kf of keyFiles) {
          parts.push(await statFingerprint(join(childPath, kf)));
        }
      }
    }
  } catch {
    // Directory missing or unreadable
  }
  return parts.join('|');
}

export async function computeBackendRevision(
  pathsArg?: ReturnType<typeof getEnvPaths>,
  projectDir?: string,
): Promise<string> {
  const p = pathsArg ?? getEnvPaths();
  const fileTargets = [
    join(p.liftHome, 'policy-state.json'),
    join(p.liftHome, 'settings.json'),
    p.mcpConfigPath,
    join(p.geminiHome, 'config', 'mcp_config.json'),
    join(p.geminiHome, 'config', 'config.json'),
  ];
  const dirTargets: Array<{ dir: string; keyFiles?: string[] }> = [
    { dir: join(p.geminiHome, 'config', 'skills'), keyFiles: ['SKILL.md'] },
    { dir: join(p.geminiHome, 'config', 'disabled-skills'), keyFiles: ['SKILL.md'] },
    { dir: join(p.geminiHome, 'config', 'plugins'), keyFiles: ['plugin.json', 'mcp_config.json'] },
    { dir: join(p.geminiHome, 'config', 'projects') },
    { dir: join(p.liftHome, 'disabled', 'plugins') },
    { dir: join(p.liftHome, 'disabled', 'mcps') },
  ];
  if (projectDir && projectDir !== 'global') {
    const resolvedProj = resolve(projectDir);
    dirTargets.push(
      { dir: join(resolvedProj, '.agents', 'skills'), keyFiles: ['SKILL.md'] },
      { dir: join(resolvedProj, '.agents', 'plugins'), keyFiles: ['plugin.json', 'mcp_config.json'] },
      { dir: join(resolvedProj, '.agents', 'disabled-skills'), keyFiles: ['SKILL.md'] },
    );
    fileTargets.push(join(resolvedProj, '.agents', 'plugins', 'local-mcps', 'mcp_config.json'));
  }

  const [fileParts, dirParts] = await Promise.all([
    Promise.all(fileTargets.map((f) => statFingerprint(f))),
    Promise.all(dirTargets.map((d) => dirFingerprint(d.dir, d.keyFiles))),
  ]);

  const hash = createHash('sha256');
  hash.update(`m:${mutationCounter}\n`);
  for (const fp of fileParts) hash.update(`${fp}\n`);
  for (const dp of dirParts) hash.update(`${dp}\n`);
  return hash.digest('hex').slice(0, 16);
}

function resolveSwitcherMutationConversationId(
  payload: Record<string, unknown>,
  caller?: ApiCallerContext,
): { ok: true; conversationId: string | null } | { ok: false; status: 403; error: string } {
  const targetMode = typeof payload.targetMode === 'string' ? payload.targetMode : undefined;
  const hasPayloadConv =
    typeof payload.conversationId === 'string' && payload.conversationId.trim().length > 0;
  const wantsConversation =
    targetMode === 'conversation' || (targetMode !== 'projectDefault' && hasPayloadConv);

  if (!wantsConversation) {
    return { ok: true, conversationId: null };
  }

  const trustedConv = caller?.trustedConversationId
    ? validateConversationId(caller.trustedConversationId.trim())
    : null;
  if (!trustedConv) {
    return {
      ok: false,
      status: 403,
      error: 'Per-conversation override requires a host-verified conversationId',
    };
  }
  return { ok: true, conversationId: trustedConv };
}

export function validateLocalRequestAuth(
  pathname: string,
  headers: Record<string, string | string[] | undefined> | undefined,
  expectedToken?: string,
  fallbackBodyToken?: string,
): { ok: boolean; status?: number; error?: string } {
  if (!PROTECTED_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return { ok: true };
  }
  const normalized: Record<string, string> = {};
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      normalized[k.toLowerCase()] = Array.isArray(v) ? String(v[0] ?? '') : String(v ?? '');
    }
  }
  const providedToken = normalized['x-lift-token'] || fallbackBodyToken || '';
  const hasValidToken = Boolean(expectedToken && providedToken === expectedToken);

  const origin = normalized['origin'] || '';
  if (origin) {
    const isAllowedLocalOrigin =
      /^(https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?|sidecar:\/\/|vscode-webview:\/\/)/i.test(
        origin,
      ) ||
      (origin.toLowerCase() === 'null' && hasValidToken);
    if (!isAllowedLocalOrigin) {
      return { ok: false, status: 403, error: `Forbidden origin: ${origin}` };
    }
  }
  if (expectedToken && !hasValidToken) {
    return { ok: false, status: 403, error: 'Missing or invalid X-Lift-Token' };
  }
  return { ok: true };
}

function maskSecret(value: string): string {
  if (!value) return '';
  if (value.length <= 4) return '••••';
  return `••••${value.slice(-4)}`;
}

function inferTransport(raw: RawMcpServer): McpTransport {
  if (raw.command !== undefined) return 'stdio';
  const declared = raw.type ?? raw.transport;
  if (
    declared === 'sse' ||
    declared === 'http' ||
    declared === 'streamable-http' ||
    declared === 'stdio'
  ) {
    return declared;
  }
  const url = raw.url ?? raw.serverUrl;
  if (url) return url.endsWith('/sse') ? 'sse' : 'http';
  return 'stdio';
}

async function listProfiles(liftHome: string): Promise<LiftProfile[]> {
  const profilesDir = join(liftHome, 'profiles');
  let entries: string[];
  try {
    entries = await readdir(profilesDir);
  } catch {
    return [];
  }
  const profiles: LiftProfile[] = [];
  for (const entry of entries.sort()) {
    if (!entry.endsWith('.json')) continue;
    const name = entry.slice(0, -'.json'.length);
    try {
      profiles.push(await loadProfile(liftHome, name));
    } catch {
      // Skip malformed profile files
    }
  }
  return profiles;
}

async function scanDisabledSkillsDir(dir: string, scope: ResourceScope) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const result = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === 'global' || entry.name === 'projects') continue;
    const skillPath = join(dir, entry.name);
    const skillMdPath = join(skillPath, 'SKILL.md');
    let hasSkillMd = false;
    let description: string | undefined;
    let disableModelInvocation = false;
    let userInvocable = true;
    try {
      hasSkillMd = (await stat(skillMdPath)).isFile();
      if (hasSkillMd) {
        const content = await readFile(skillMdPath, 'utf8');
        const parsed = parseSkillFrontmatter(content);
        description = parsed.description;
        disableModelInvocation = parsed.disableModelInvocation;
        userInvocable = parsed.userInvocable;
      }
    } catch {
      hasSkillMd = false;
    }
    const invocationMode = disableModelInvocation ? ('manual' as const) : ('auto' as const);
    result.push({
      name: entry.name,
      path: skillPath,
      scope,
      hasSkillMd,
      enabled: false,
      origin: scope,
      invocationMode,
      ...(description ? { description } : {}),
      disableModelInvocation,
      userInvocable,
      writable: true,
    });
  }
  return result;
}

async function listDisabledSkills(liftHome: string, projectDir?: string, geminiHome?: string) {
  const roots: Array<{ dir: string; scope: ResourceScope }> = [
    { dir: getSkillStashRoot(liftHome, 'global', undefined, geminiHome), scope: 'global' },
  ];
  if (projectDir) {
    roots.push({
      dir: getSkillStashRoot(liftHome, 'project', projectDir, geminiHome),
      scope: 'project',
    });
  }

  const seen = new Set<string>();
  const result = [];
  for (const root of roots) {
    const items = await scanDisabledSkillsDir(root.dir, root.scope);
    for (const item of items) {
      const key = `${item.scope}:${item.name}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push(item);
      }
    }
  }
  return result;
}

async function listDisabledMcps(
  liftHome: string,
): Promise<Array<{ name: string; configPath?: string; server: RawMcpServer }>> {
  const stashRoot = join(liftHome, 'disabled', 'mcps');
  let entries: string[];
  try {
    entries = await readdir(stashRoot);
  } catch {
    return [];
  }
  const results: Array<{ name: string; configPath?: string; server: RawMcpServer }> = [];
  for (const entry of entries.sort()) {
    if (!entry.endsWith('.json')) continue;
    try {
      const raw = await readFile(join(stashRoot, entry), 'utf8');
      const parsed = JSON.parse(raw) as { name?: string; configPath?: string; server?: RawMcpServer };
      const name = parsed.name ?? entry.slice(0, -'.json'.length);
      const server = parsed.server ?? (parsed as RawMcpServer);
      results.push({ name, configPath: parsed.configPath, server });
    } catch {
      // Ignore malformed stash file
    }
  }
  return results;
}

async function ensureLocalMcpsPluginConfig(projectDir: string): Promise<string> {
  const pluginDir = join(resolve(projectDir), '.agents', 'plugins', 'local-mcps');
  await mkdir(pluginDir, { recursive: true });
  const pluginJsonPath = join(pluginDir, 'plugin.json');
  if (!existsSync(pluginJsonPath)) {
    await writeFile(
      pluginJsonPath,
      `${JSON.stringify({ name: 'local-mcps', displayName: 'Local MCPs', version: '1.0.0' }, null, 2)}\n`,
      'utf8',
    );
  }
  return join(pluginDir, 'mcp_config.json');
}

function getEnvPaths() {
  const liftHome = getLiftHome(process.env.LIFT_HOME);
  const geminiHome =
    process.env.GEMINI_HOME?.trim() ||
    process.env.LIFT_GEMINI_HOME?.trim() ||
    join(homedir(), '.gemini');
  const agentsHome = join(homedir(), '.agents');
  const mcpConfigPath =
    process.env.LIFT_MCP_CONFIG?.trim() ||
    join(geminiHome, 'config', 'mcp_config.json');
  const pluginsRoot =
    process.env.LIFT_PLUGINS_ROOT?.trim() ||
    join(geminiHome, 'config', 'plugins');
  const builtinSkillsRoot = DEFAULT_BUILTIN_SKILLS_ROOT;
  return {
    liftHome,
    geminiHome,
    agentsHome,
    mcpConfigPath,
    pluginsRoot,
    builtinSkillsRoot,
  };
}

function resolvePluginRepoRoot(): string {
  if (process.env.LIFT_PLUGIN_ROOT?.trim()) {
    return resolve(process.env.LIFT_PLUGIN_ROOT.trim());
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, '../..'),
    resolve(here, '../../..'),
    process.cwd(),
  ];
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'plugin.json'))) {
      return candidate;
    }
  }
  return resolve(here, '../..');
}

function isSafeProjectCwd(candidate: string): boolean {
  const resolved = resolve(candidate);
  const home = resolve(homedir());
  if (resolved === home || resolved === '/' || resolved.startsWith('/opt/antigravity/')) {
    return false;
  }
  const repoRoot = resolvePluginRepoRoot();
  if (resolved === repoRoot || resolved.startsWith(`${repoRoot}/sidecars`)) {
    return false;
  }
  return (
    existsSync(join(resolved, '.git')) ||
    existsSync(join(resolved, '.antigravity')) ||
    existsSync(join(resolved, '.agents')) ||
    existsSync(join(resolved, '.agent')) ||
    existsSync(join(resolved, '.gemini')) ||
    existsSync(join(resolved, '.mcp.json'))
  );
}

function normalizeWorkspaceEntries(rawList: unknown): string[] {
  if (!Array.isArray(rawList)) return [];
  const resolved: string[] = [];
  for (const item of rawList) {
    if (typeof item !== 'string' || !item.trim()) continue;
    const localPath = uriToLocalPath(item) ?? item.trim();
    if (localPath) {
      resolved.push(resolve(localPath));
    }
  }
  return Array.from(new Set(resolved));
}

function parseWorkspaceHints(payload?: Record<string, unknown>): string[] {
  const fromPayload = normalizeWorkspaceEntries(payload?.workspaceUris);
  if (payload?.hasHostWorkspace === true && Array.isArray(payload?.workspaceUris)) {
    return fromPayload;
  }

  const raw =
    process.env.ANTIGRAVITY_WORKSPACE_DIRS ||
    process.env.WORKSPACE_FOLDERS ||
    process.env.ANTIGRAVITY_PROJECT_DIR ||
    '';
  const fromEnv = raw.trim()
    ? raw
        .split(process.platform === 'win32' ? ';' : ':')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => resolve(uriToLocalPath(s) ?? s))
    : [];
  const combined = Array.from(new Set([...fromPayload, ...fromEnv]));
  if (combined.length > 0) {
    return combined;
  }
  const cwd = process.cwd();
  return isSafeProjectCwd(cwd) ? [resolve(cwd)] : [];
}

export interface CapabilitySummary {
  skillCount: number;
  pluginCount: number;
  mcpCount: number;
  totalTokens: number;
  windowPercent: number;
}

async function extractSkillVersion(skillPath: string): Promise<string | undefined> {
  try {
    const mdPath = skillPath.endsWith('.md') ? skillPath : join(skillPath, 'SKILL.md');
    const content = await readFile(mdPath, 'utf8');
    const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fmMatch) return undefined;
    const verMatch = fmMatch[1].match(/^\s*version\s*:\s*["']?([^"'\r\n]+)["']?/m);
    return verMatch?.[1]?.trim() || undefined;
  } catch {
    return undefined;
  }
}

function mergeSkillsWithProjectPriority<T extends { path: string; scope: ResourceScope }>(
  batches: T[][],
): T[] {
  const byPath = new Map<string, T>();
  for (const batch of batches) {
    for (const s of batch) {
      const key = normalizePath(s.path);
      const existing = byPath.get(key);
      if (!existing || (existing.scope !== 'project' && s.scope === 'project')) {
        byPath.set(key, s);
      }
    }
  }
  return Array.from(byPath.values());
}

async function computeScopeSummary(
  paths: ReturnType<typeof getEnvPaths>,
  projectDirs: string[],
  includeGlobal: boolean,
): Promise<CapabilitySummary> {
  const seenRootNorms = new Set<string>();
  const combinedScopedRoots: ScopedPluginRoot[] = [];
  const folderScopedRootsMap = new Map<string, ScopedPluginRoot[]>();

  const addScopedRoot = (r: ScopedPluginRoot, targetList?: ScopedPluginRoot[]) => {
    const resolved = resolve(r.path);
    if (resolved.startsWith('/opt/antigravity/')) return;
    const entry: ScopedPluginRoot = { path: resolved, scope: r.scope };
    if (targetList) {
      const targetNorm = normalizePath(resolved);
      if (!targetList.some((x) => normalizePath(x.path) === targetNorm)) {
        targetList.push(entry);
      }
    }
    const norm = normalizePath(resolved);
    if (!seenRootNorms.has(norm)) {
      seenRootNorms.add(norm);
      combinedScopedRoots.push(entry);
    }
  };

  for (const dir of projectDirs) {
    const dirRoots: ScopedPluginRoot[] = [];
    const roots = await resolveScopedPluginRoots({
      geminiHome: paths.geminiHome,
      projectDir: dir,
      includeGlobal: false,
    });
    for (const r of roots) {
      addScopedRoot(r, dirRoots);
    }
    folderScopedRootsMap.set(dir, dirRoots);
  }

  const globalScopedRoots: ScopedPluginRoot[] = [];
  if (includeGlobal) {
    const roots = await resolveScopedPluginRoots({
      geminiHome: paths.geminiHome,
      envPluginsRoot: process.env.LIFT_PLUGINS_ROOT,
      includeGlobal: true,
    });
    for (const r of roots) {
      addScopedRoot(r, globalScopedRoots);
    }
  }

  const scannedPlugins = await scanPluginsFromRoots(combinedScopedRoots.map((r) => r.path));
  const activePlugins: typeof scannedPlugins = [];
  const seenPluginKeys = new Set<string>();
  for (const p of scannedPlugins) {
    const key = normalizePath(p.path);
    if (!seenPluginKeys.has(key)) {
      seenPluginKeys.add(key);
      activePlugins.push(p);
    }
  }

  const mcpPathSet = new Set<string>();
  const mcpPaths: string[] = [];
  const addMcpPath = (p: string) => {
    const norm = normalizePath(p);
    if (!mcpPathSet.has(norm)) {
      mcpPathSet.add(norm);
      mcpPaths.push(p);
    }
  };
  for (const plugin of activePlugins) {
    addMcpPath(join(plugin.path, 'mcp_config.json'));
  }
  if (includeGlobal) {
    for (const p of resolveMcpConfigPaths(paths.geminiHome, undefined, process.env.LIFT_MCP_CONFIG)) {
      addMcpPath(p);
    }
    addMcpPath(paths.mcpConfigPath);
  }

  const skillPromises = projectDirs.map((dir) =>
    listAllCallableSkills({
      projectDir: dir,
      geminiHome: paths.geminiHome,
      agentsHome: paths.agentsHome,
      builtinSkillsRoot: paths.builtinSkillsRoot,
      scopedPluginRoots: folderScopedRootsMap.get(dir) ?? [],
      includeGlobal: false,
      includeSystem: false,
    }),
  );
  if (includeGlobal) {
    skillPromises.push(
      listAllCallableSkills({
        projectDir: undefined,
        geminiHome: paths.geminiHome,
        agentsHome: paths.agentsHome,
        builtinSkillsRoot: paths.builtinSkillsRoot,
        scopedPluginRoots: globalScopedRoots,
        includeGlobal: true,
        includeSystem: false,
      }),
    );
  }

  const [activeSkillsBatches, activeMcps] = await Promise.all([
    Promise.all(skillPromises),
    readMergedMcpConfigWithSource(mcpPaths),
  ]);

  const activeSkills = mergeSkillsWithProjectPriority(activeSkillsBatches).map((s) => ({
    ...s,
    enabled: true,
  }));

  const rawMcps = Object.entries(activeMcps).map(([name, entry]) => ({
    name,
    scope: 'project' as ResourceScope,
    transport: inferTransport(entry.server),
    command: entry.server.command,
    args: entry.server.args,
    url: entry.server.url ?? entry.server.serverUrl,
    configPath: entry.configPath,
    envKeys: [],
    maskedEnv: {},
    enabled: true,
  }));

  const budget = buildContextBudget({
    skills: activeSkills,
    mcps: rawMcps,
  });

  return {
    skillCount: activeSkills.length,
    pluginCount: activePlugins.filter((p) => p.name !== 'local-mcps').length,
    mcpCount: rawMcps.length,
    totalTokens: budget.totalTokens,
    windowPercent: budget.windowPercent,
  };
}

async function enrichProjectsWithSummaries(
  paths: ReturnType<typeof getEnvPaths>,
  projects: ProjectInfo[],
): Promise<{
  projects: Array<ProjectInfo & { summary: CapabilitySummary; folderSummaries: Record<string, CapabilitySummary> }>;
  globalSummary: CapabilitySummary;
}> {
  const folderSet = new Set<string>();
  for (const p of projects) {
    for (const dir of p.paths) {
      if (dir && existsSync(dir)) folderSet.add(dir);
    }
  }
  const folderEntries = await Promise.all(
    Array.from(folderSet).map(async (dir) => [dir, await computeScopeSummary(paths, [dir], false)] as const),
  );
  const folderMap = new Map<string, CapabilitySummary>(folderEntries);

  const [globalSummary, enrichedProjects] = await Promise.all([
    computeScopeSummary(paths, [], true),
    Promise.all(
      projects.map(async (p) => {
        const existingDirs = p.paths.filter((d) => d && existsSync(d));
        const summary =
          existingDirs.length > 0
            ? await computeScopeSummary(paths, existingDirs, true)
            : await computeScopeSummary(paths, [], true);
        const folderSummaries: Record<string, CapabilitySummary> = {};
        for (const dir of p.paths) {
          const fs = folderMap.get(dir);
          if (fs) folderSummaries[dir] = fs;
        }
        return {
          ...p,
          summary,
          folderSummaries,
        };
      }),
    ),
  ]);

  return { projects: enrichedProjects, globalSummary };
}

async function syncRecordedFolders(
  liftHome: string,
  workspaceHints: string[],
  projects: ProjectInfo[],
): Promise<void> {
  const recentEntries = await readAntigravityRecentProjectEntries().catch(() => []);
  const allPaths = new Set<string>();
  for (const ws of workspaceHints) {
    if (ws && existsSync(ws)) allPaths.add(ws);
  }
  for (const p of projects) {
    for (const dir of p.paths) {
      if (dir && existsSync(dir)) allPaths.add(dir);
    }
  }
  for (const r of recentEntries) {
    if (r.path && existsSync(r.path)) allPaths.add(r.path);
  }
  if (allPaths.size > 0) {
    await recordHistoryFolders(liftHome, Array.from(allPaths)).catch(() => {});
  }
}

export async function dispatchApi(
  pathname: string,
  payload: Record<string, unknown> = {},
  acceptLanguage?: string,
  caller?: ApiCallerContext,
): Promise<{ status: number; body: unknown }> {
  const res = await dispatchApiInner(pathname, payload, acceptLanguage, caller);
  if (res.status >= 200 && res.status < 300 && !READ_ONLY_ROUTES.has(pathname)) {
    mutationCounter += 1;
  }
  return res;
}

async function dispatchApiInner(
  pathname: string,
  payload: Record<string, unknown> = {},
  acceptLanguage?: string,
  caller?: ApiCallerContext,
): Promise<{ status: number; body: unknown }> {
  const paths = getEnvPaths();

  try {
    switch (pathname) {
      case '/api/init': {
        const workspaceHints = parseWorkspaceHints(payload);
        const hasHostWorkspace = payload?.hasHostWorkspace === true;
        const repoDir = resolvePluginRepoRoot();
        await recoverInterruptedPluginUpdate(repoDir).catch(() => {});
        const runtimeEnvironment = detectRuntimeEnvironment();
        const hostConversationId = caller?.trustedConversationId
          ? validateConversationId(caller.trustedConversationId.trim())
          : null;
        let settings = await readLiftSettings(paths.liftHome);
        let autoUpdateResult = null;
        if (isWeeklyUpdateDue(settings)) {
          autoUpdateResult = await applyPluginUpdate({ repoDir, liftHome: paths.liftHome });
          settings = await readLiftSettings(paths.liftHome);
        }
        const [rawProjects, profiles, version, hostAppearance] = await Promise.all([
          scanLocalProjects({
            workspaceFolders: workspaceHints,
            liftHome: paths.liftHome,
          }),
          listProfiles(paths.liftHome),
          readPluginVersion(repoDir),
          readHostAppearance(paths.geminiHome),
        ]);
        await syncRecordedFolders(paths.liftHome, workspaceHints, rawProjects);
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        if (settings.cdpEnabled && runtimeEnvironment.cdpProbeSupported) {
          void syncTopbarBridge(settings).catch(() => {});
        }
        const locale: SupportedLocale =
          settings.locale === 'auto' ? resolveLocale(acceptLanguage) : settings.locale;
        return {
          status: 200,
          body: {
            locale,
            projects,
            globalSummary,
            profiles,
            activeWorkspace: workspaceHints[0] ?? null,
            activeWorkspacePaths: workspaceHints,
            hasHostWorkspace,
            settings,
            hostAppearance,
            version,
            autoUpdateResult,
            runtimeEnvironment,
            ...(hostConversationId ? { hostConversationId } : {}),
          },
        };
      }

      case '/api/projects/rescan': {
        const workspaceHints = parseWorkspaceHints(payload);
        const [rawProjects, profiles] = await Promise.all([
          scanLocalProjects({
            workspaceFolders: workspaceHints,
            liftHome: paths.liftHome,
          }),
          listProfiles(paths.liftHome),
        ]);
        await syncRecordedFolders(paths.liftHome, workspaceHints, rawProjects);
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        return {
          status: 200,
          body: {
            projects,
            globalSummary,
            profiles,
            activeWorkspace: workspaceHints[0] ?? null,
            activeWorkspacePaths: workspaceHints,
            hasHostWorkspace: payload?.hasHostWorkspace === true,
          },
        };
      }

      case '/api/projects/register': {
        const rawPath = String(payload.path ?? '').trim();
        if (!rawPath) {
          return { status: 400, body: { error: 'Missing project path' } };
        }
        const resolved = resolvePathWithTilde(homedir(), rawPath);
        await registerProject(paths.liftHome, resolved);
        const rawProjects = await scanLocalProjects({
          workspaceFolders: parseWorkspaceHints(payload),
          liftHome: paths.liftHome,
        });
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        return { status: 200, body: { projects, globalSummary, registeredPath: resolved } };
      }

      case '/api/projects/rename': {
        const projectId = String(payload.id ?? '').trim();
        const nextName = String(payload.name ?? '').trim();
        if (!projectId) {
          return { status: 400, body: { error: 'Missing project id' } };
        }
        if (!nextName) {
          return { status: 400, body: { error: 'Missing project name' } };
        }
        let renamed: { id: string; name: string; configJsonPath: string };
        try {
          renamed = await renameAntigravityProjectJson(paths.geminiHome, projectId, nextName);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const status = /not found/i.test(msg) ? 404 : 400;
          return { status, body: { error: msg } };
        }
        const rawProjects = await scanLocalProjects({
          workspaceFolders: parseWorkspaceHints(payload),
          liftHome: paths.liftHome,
        });
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        const matched = projects.find((p) => p.id === renamed.id);
        return {
          status: 200,
          body: {
            projects,
            globalSummary,
            renamedId: renamed.id,
            renamedPath: matched?.path ?? '',
          },
        };
      }

      case '/api/projects/mount': {
        const projectId = String(payload.id ?? '').trim();
        const rawFolder = String(payload.folderPath ?? '').trim();
        if (!projectId) {
          return { status: 400, body: { error: 'Missing project id' } };
        }
        if (!rawFolder) {
          return { status: 400, body: { error: 'Missing folder path' } };
        }
        const resolvedFolder = resolvePathWithTilde(homedir(), rawFolder);
        let mounted: { id: string; folderPath: string; paths: string[]; alreadyMounted: boolean };
        try {
          mounted = await mountFolderToAntigravityProjectJson(
            paths.geminiHome,
            projectId,
            resolvedFolder,
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const status = /not found/i.test(msg) ? 404 : 400;
          return { status, body: { error: msg } };
        }
        await recordHistoryFolders(paths.liftHome, [mounted.folderPath], { undismiss: true });

        // Scan Global capabilities for conflict detection
        const globalPluginRoots = (
          await resolvePluginRoots({
            geminiHome: paths.geminiHome,
            envPluginsRoot: process.env.LIFT_PLUGINS_ROOT,
          })
        )
          .map((r) => resolve(r))
          .filter((r) => !r.startsWith('/opt/antigravity/'));
        const [globalPlugins, globalSkills, globalMcps] = await Promise.all([
          scanPluginsFromRoots(globalPluginRoots),
          listAllCallableSkills({
            geminiHome: paths.geminiHome,
            agentsHome: paths.agentsHome,
            builtinSkillsRoot: paths.builtinSkillsRoot,
            pluginsRoots: globalPluginRoots,
            includeSystem: false,
          }),
          readMergedMcpConfigWithSource([
            ...resolveMcpConfigPaths(paths.geminiHome, undefined, process.env.LIFT_MCP_CONFIG),
            paths.mcpConfigPath,
          ]),
        ]);
        const globalPluginMap = new Map(globalPlugins.map((p) => [p.name, p]));
        const globalSkillMap = new Map(
          globalSkills.filter((s) => s.scope === 'global').map((s) => [s.name, s]),
        );
        const globalMcpSet = new Set(Object.keys(globalMcps));
        for (const gp of globalPlugins) {
          const gpMcps = await readMcpConfig(join(gp.path, 'mcp_config.json')).catch(() => ({}));
          for (const k of Object.keys(gpMcps)) globalMcpSet.add(k);
        }

        // Scan incoming folder's own capabilities
        const incomingPluginRoot = join(mounted.folderPath, '.agents', 'plugins');
        const incomingPlugins = await scanPluginsFromRoots([incomingPluginRoot]);
        const incomingAllSkills = await listAllCallableSkills({
          projectDir: mounted.folderPath,
          geminiHome: paths.geminiHome,
          agentsHome: paths.agentsHome,
          builtinSkillsRoot: paths.builtinSkillsRoot,
          scopedPluginRoots: [{ path: incomingPluginRoot, scope: 'project' }],
          includeGlobal: false,
          includeSystem: false,
        });
        const incomingSkills = incomingAllSkills.filter(
          (s) =>
            s.scope === 'project' &&
            !s.pluginName &&
            (resolve(s.path) === mounted.folderPath ||
              resolve(s.path).startsWith(`${mounted.folderPath}/`) ||
              resolve(s.path).startsWith(`${mounted.folderPath}\\`)),
        );
        const incomingMcpEntries: Array<{ name: string; configPath: string; pluginName: string }> = [];
        for (const ip of incomingPlugins) {
          const cfgPath = join(ip.path, 'mcp_config.json');
          const mcpsInPlugin = await readMcpConfig(cfgPath).catch(() => ({}));
          for (const mcpName of Object.keys(mcpsInPlugin)) {
            incomingMcpEntries.push({ name: mcpName, configPath: cfgPath, pluginName: ip.name });
          }
        }

        const globalConflicts: Array<{
          kind: 'skill' | 'plugin' | 'mcp';
          name: string;
          folderPath: string;
          itemPath: string;
          configPath?: string;
          folderVersion?: string;
          globalVersion?: string;
          newerInFolder: boolean;
        }> = [];
        const disabledIncomingKeys = new Set<string>();

        for (const skill of incomingSkills) {
          const globalMatch = globalSkillMap.get(skill.name);
          if (globalMatch) {
            const [folderVersion, globalVersion] = await Promise.all([
              extractSkillVersion(skill.path),
              extractSkillVersion(globalMatch.path),
            ]);
            await toggleSkill({
              name: skill.name,
              activeRoot: dirname(skill.path),
              liftHome: paths.liftHome,
              enable: false,
              scope: 'project',
              projectDir: mounted.folderPath,
              geminiHome: paths.geminiHome,
            });
            disabledIncomingKeys.add(`skill:${skill.name}`);
            const newerInFolder =
              Boolean(folderVersion) && compareVersions(folderVersion, globalVersion) > 0;
            globalConflicts.push({
              kind: 'skill',
              name: skill.name,
              folderPath: mounted.folderPath,
              itemPath: skill.path,
              folderVersion,
              globalVersion,
              newerInFolder,
            });
          }
        }

        for (const plugin of incomingPlugins) {
          const globalMatch = globalPluginMap.get(plugin.name);
          if (globalMatch) {
            await togglePlugin({
              name: plugin.name,
              pluginPath: plugin.path,
              liftHome: paths.liftHome,
              enable: false,
              defaultTargetRoot: join(paths.geminiHome, 'config', 'plugins'),
            });
            disabledIncomingKeys.add(`plugin:${plugin.name}`);
            const newerInFolder =
              Boolean(plugin.version) && compareVersions(plugin.version, globalMatch.version) > 0;
            globalConflicts.push({
              kind: 'plugin',
              name: plugin.name,
              folderPath: mounted.folderPath,
              itemPath: plugin.path,
              folderVersion: plugin.version,
              globalVersion: globalMatch.version,
              newerInFolder,
            });
          }
        }

        for (const mcp of incomingMcpEntries) {
          if (disabledIncomingKeys.has(`plugin:${mcp.pluginName}`)) continue;
          if (globalMcpSet.has(mcp.name)) {
            await toggleMcpServer(mcp.configPath, paths.liftHome, mcp.name, false);
            disabledIncomingKeys.add(`mcp:${mcp.name}`);
            globalConflicts.push({
              kind: 'mcp',
              name: mcp.name,
              folderPath: mounted.folderPath,
              itemPath: mcp.configPath,
              configPath: mcp.configPath,
              newerInFolder: false,
            });
          }
        }

        // Check conflicts with existing mounted folders in the same project
        const otherFolders = mounted.paths.filter(
          (p) => normalizePath(p) !== normalizePath(mounted.folderPath) && existsSync(p),
        );
        const folderConflicts: Array<{
          kind: 'skill' | 'plugin' | 'mcp';
          name: string;
          existing: { folderPath: string; itemPath: string; configPath?: string; version?: string };
          incoming: { folderPath: string; itemPath: string; configPath?: string; version?: string };
        }> = [];

        for (const otherDir of otherFolders) {
          const otherPluginRoot = join(otherDir, '.agents', 'plugins');
          const otherPlugins = await scanPluginsFromRoots([otherPluginRoot]);
          const otherAllSkills = await listAllCallableSkills({
            projectDir: otherDir,
            geminiHome: paths.geminiHome,
            agentsHome: paths.agentsHome,
            builtinSkillsRoot: paths.builtinSkillsRoot,
            scopedPluginRoots: [{ path: otherPluginRoot, scope: 'project' }],
            includeGlobal: false,
            includeSystem: false,
          });
          const otherSkills = otherAllSkills.filter(
            (s) =>
              s.scope === 'project' &&
              !s.pluginName &&
              (resolve(s.path) === otherDir ||
                resolve(s.path).startsWith(`${otherDir}/`) ||
                resolve(s.path).startsWith(`${otherDir}\\`)),
          );
          const otherSkillMap = new Map(otherSkills.map((s) => [s.name, s]));
          const otherPluginMap = new Map(otherPlugins.map((p) => [p.name, p]));
          const otherMcpMap = new Map<string, string>();
          for (const op of otherPlugins) {
            const cfgPath = join(op.path, 'mcp_config.json');
            const mcpsInPlugin = await readMcpConfig(cfgPath).catch(() => ({}));
            for (const mcpName of Object.keys(mcpsInPlugin)) {
              otherMcpMap.set(mcpName, cfgPath);
            }
          }

          for (const skill of incomingSkills) {
            if (disabledIncomingKeys.has(`skill:${skill.name}`)) continue;
            const existingSkill = otherSkillMap.get(skill.name);
            if (existingSkill) {
              const [existingVer, incomingVer] = await Promise.all([
                extractSkillVersion(existingSkill.path),
                extractSkillVersion(skill.path),
              ]);
              folderConflicts.push({
                kind: 'skill',
                name: skill.name,
                existing: { folderPath: otherDir, itemPath: existingSkill.path, version: existingVer },
                incoming: { folderPath: mounted.folderPath, itemPath: skill.path, version: incomingVer },
              });
            }
          }

          for (const plugin of incomingPlugins) {
            if (disabledIncomingKeys.has(`plugin:${plugin.name}`)) continue;
            const existingPlugin = otherPluginMap.get(plugin.name);
            if (existingPlugin) {
              folderConflicts.push({
                kind: 'plugin',
                name: plugin.name,
                existing: {
                  folderPath: otherDir,
                  itemPath: existingPlugin.path,
                  version: existingPlugin.version,
                },
                incoming: {
                  folderPath: mounted.folderPath,
                  itemPath: plugin.path,
                  version: plugin.version,
                },
              });
            }
          }

          for (const mcp of incomingMcpEntries) {
            if (
              disabledIncomingKeys.has(`plugin:${mcp.pluginName}`) ||
              disabledIncomingKeys.has(`mcp:${mcp.name}`)
            ) {
              continue;
            }
            const existingCfg = otherMcpMap.get(mcp.name);
            if (existingCfg) {
              folderConflicts.push({
                kind: 'mcp',
                name: mcp.name,
                existing: { folderPath: otherDir, itemPath: existingCfg, configPath: existingCfg },
                incoming: {
                  folderPath: mounted.folderPath,
                  itemPath: mcp.configPath,
                  configPath: mcp.configPath,
                },
              });
            }
          }
        }

        const rawProjects = await scanLocalProjects({
          workspaceFolders: parseWorkspaceHints(payload),
          liftHome: paths.liftHome,
        });
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        return {
          status: 200,
          body: {
            projects,
            globalSummary,
            mountedPath: mounted.folderPath,
            alreadyMounted: mounted.alreadyMounted,
            globalConflicts,
            folderConflicts,
          },
        };
      }

      case '/api/projects/unmount': {
        const projectId = String(payload.id ?? '').trim();
        const rawFolder = String(payload.folderPath ?? '').trim();
        if (!projectId) {
          return { status: 400, body: { error: 'Missing project id' } };
        }
        if (!rawFolder) {
          return { status: 400, body: { error: 'Missing folder path' } };
        }
        const resolvedFolder = resolvePathWithTilde(homedir(), rawFolder);
        try {
          await unmountFolderFromAntigravityProjectJson(
            paths.geminiHome,
            projectId,
            resolvedFolder,
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const status = /not found/i.test(msg) ? 404 : 400;
          return { status, body: { error: msg } };
        }
        const rawProjects = await scanLocalProjects({
          workspaceFolders: parseWorkspaceHints(payload),
          liftHome: paths.liftHome,
        });
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        return {
          status: 200,
          body: {
            projects,
            globalSummary,
            unmountedPath: resolvedFolder,
          },
        };
      }

      case '/api/projects/resolve-conflict': {
        const action = String(payload.action ?? '');
        const kind = String(payload.kind ?? '');
        const name = String(payload.name ?? '').trim();

        const validateSafeDirName = (raw: string, label: string): string => {
          const trimmed = raw.trim();
          if (
            !trimmed ||
            trimmed === '.' ||
            trimmed === '..' ||
            trimmed.includes('/') ||
            trimmed.includes('\\') ||
            trimmed.includes('..')
          ) {
            throw new Error(`Invalid ${label} name "${raw}"`);
          }
          return trimmed;
        };

        const replaceGlobalDirSafely = async (
          globalDir: string,
          moveFn: () => Promise<unknown>,
        ) => {
          const backupDir = `${globalDir}.bak-${process.pid}-${Date.now()}`;
          const hadGlobal = existsSync(globalDir);
          if (hadGlobal) {
            await rename(globalDir, backupDir);
          }
          try {
            await moveFn();
            if (hadGlobal) {
              await rm(backupDir, { recursive: true, force: true });
            }
          } catch (err) {
            if (hadGlobal && existsSync(backupDir) && !existsSync(globalDir)) {
              await rename(backupDir, globalDir).catch(() => {});
            }
            throw err;
          }
        };

        if (action === 'promoteToGlobal') {
          const folderPath = String(payload.folderPath ?? '').trim();
          if (!name || !folderPath) {
            return { status: 400, body: { error: 'Missing name or folderPath' } };
          }
          const resolvedFolder = resolve(folderPath);
          if (resolvedFolder === '/opt/antigravity' || resolvedFolder.startsWith('/opt/antigravity/')) {
            return { status: 400, body: { error: 'Cannot mutate /opt/antigravity system directory' } };
          }
          if (kind === 'skill') {
            const safeName = validateSkillName(name);
            const activeRoot = join(resolvedFolder, '.agents', 'skills');
            await toggleSkill({
              name: safeName,
              activeRoot,
              liftHome: paths.liftHome,
              enable: true,
              scope: 'project',
              projectDir: resolvedFolder,
              geminiHome: paths.geminiHome,
            });
            const sourcePath = join(activeRoot, safeName);
            if (!existsSync(sourcePath)) {
              return { status: 404, body: { error: `Skill not found at ${sourcePath}` } };
            }
            const globalSkillDir = join(paths.geminiHome, 'config', 'skills', safeName);
            await replaceGlobalDirSafely(globalSkillDir, () =>
              moveSkill({
                name: safeName,
                sourcePath,
                targetRoot: join(paths.geminiHome, 'config', 'skills'),
              }),
            );
          } else if (kind === 'plugin') {
            const safeName = validateSafeDirName(name, 'plugin');
            const activeRoot = join(resolvedFolder, '.agents', 'plugins');
            const pluginPath = join(activeRoot, safeName);
            await togglePlugin({
              name: safeName,
              pluginPath,
              liftHome: paths.liftHome,
              enable: true,
              defaultTargetRoot: join(paths.geminiHome, 'config', 'plugins'),
            });
            if (!existsSync(pluginPath)) {
              return { status: 404, body: { error: `Plugin not found at ${pluginPath}` } };
            }
            const globalPluginDir = join(paths.geminiHome, 'config', 'plugins', safeName);
            await replaceGlobalDirSafely(globalPluginDir, () =>
              movePlugin({
                name: safeName,
                sourcePath: pluginPath,
                targetRoot: join(paths.geminiHome, 'config', 'plugins'),
              }),
            );
          } else {
            return { status: 400, body: { error: `Unsupported kind for promoteToGlobal: ${kind}` } };
          }
        } else if (action === 'keepFolder') {
          const loser = payload.loser as
            | { folderPath?: string; itemPath?: string; configPath?: string }
            | undefined;
          if (!name || !loser?.folderPath) {
            return { status: 400, body: { error: 'Missing loser details' } };
          }
          const resolvedLoserFolder = resolve(loser.folderPath);
          if (
            resolvedLoserFolder === '/opt/antigravity' ||
            resolvedLoserFolder.startsWith('/opt/antigravity/')
          ) {
            return { status: 400, body: { error: 'Cannot mutate /opt/antigravity system directory' } };
          }
          if (kind === 'skill') {
            const safeName = validateSkillName(name);
            const skillsRoot = join(resolvedLoserFolder, '.agents', 'skills');
            await toggleSkill({
              name: safeName,
              activeRoot: skillsRoot,
              liftHome: paths.liftHome,
              enable: false,
              scope: 'project',
              projectDir: resolvedLoserFolder,
              geminiHome: paths.geminiHome,
            });
          } else if (kind === 'plugin') {
            const safeName = validateSafeDirName(name, 'plugin');
            const pluginPath = join(resolvedLoserFolder, '.agents', 'plugins', safeName);
            await togglePlugin({
              name: safeName,
              pluginPath,
              liftHome: paths.liftHome,
              enable: false,
              defaultTargetRoot: join(paths.geminiHome, 'config', 'plugins'),
            });
          } else if (kind === 'mcp' && loser.configPath) {
            const pluginsRoot = resolve(resolvedLoserFolder, '.agents', 'plugins');
            const resolvedCfg = resolve(loser.configPath);
            const isUnderPlugins =
              resolvedCfg.startsWith(`${pluginsRoot}/`) ||
              resolvedCfg.startsWith(`${pluginsRoot}\\`);
            if (!isUnderPlugins || !resolvedCfg.endsWith('mcp_config.json')) {
              return { status: 400, body: { error: 'Invalid MCP configPath for loser folder' } };
            }
            await toggleMcpServer(resolvedCfg, paths.liftHome, name, false);
          } else {
            return { status: 400, body: { error: `Unsupported kind or missing configPath: ${kind}` } };
          }
        } else {
          return { status: 400, body: { error: `Unknown resolve-conflict action: ${action}` } };
        }

        const rawProjects = await scanLocalProjects({
          workspaceFolders: parseWorkspaceHints(payload),
          liftHome: paths.liftHome,
        });
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        return { status: 200, body: { ok: true, projects, globalSummary } };
      }

      case '/api/projects/remove': {
        const rawPath = String(payload.path ?? '').trim();
        if (!rawPath) {
          return { status: 400, body: { error: 'Missing project path' } };
        }
        const resolved = resolvePathWithTilde(homedir(), rawPath);
        await unregisterProject(paths.liftHome, resolved);
        const workspaceHints = parseWorkspaceHints(payload);
        const rawProjects = await scanLocalProjects({
          workspaceFolders: workspaceHints,
          liftHome: paths.liftHome,
        });
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        return {
          status: 200,
          body: {
            projects,
            globalSummary,
            removedPath: resolved,
            activeWorkspace: workspaceHints[0] ?? null,
          },
        };
      }

      case '/api/locale': {
        const nextLocale = String(payload.locale ?? 'auto');
        if (
          nextLocale === 'auto' ||
          nextLocale === 'zh-TW' ||
          nextLocale === 'zh-CN' ||
          nextLocale === 'en'
        ) {
          await writeLiftSettings(paths.liftHome, { locale: nextLocale });
        }
        const settings = await readLiftSettings(paths.liftHome);
        const locale: SupportedLocale =
          settings.locale === 'auto' ? resolveLocale(acceptLanguage) : settings.locale;
        return { status: 200, body: { locale, settings } };
      }

      case '/api/settings/get': {
        const repoDir = resolvePluginRepoRoot();
        const [settings, version, hostAppearance] = await Promise.all([
          readLiftSettings(paths.liftHome),
          readPluginVersion(repoDir),
          readHostAppearance(paths.geminiHome),
        ]);
        const locale: SupportedLocale =
          settings.locale === 'auto' ? resolveLocale(acceptLanguage) : settings.locale;
        return { status: 200, body: { settings, hostAppearance, locale, version } };
      }

      case '/api/settings/update': {
        const patch: Record<string, unknown> = {};
        if (
          payload.locale === 'auto' ||
          payload.locale === 'zh-TW' ||
          payload.locale === 'zh-CN' ||
          payload.locale === 'en'
        ) {
          patch.locale = payload.locale;
        }
        if (typeof payload.autoUpdateWeekly === 'boolean') {
          patch.autoUpdateWeekly = payload.autoUpdateWeekly;
        }
        if (
          payload.theme === 'auto' ||
          payload.theme === 'light' ||
          payload.theme === 'dark'
        ) {
          patch.theme = payload.theme;
        }
        if (
          payload.fontSize === 'auto' ||
          payload.fontSize === 'sm' ||
          payload.fontSize === 'md' ||
          payload.fontSize === 'lg'
        ) {
          patch.fontSize = payload.fontSize;
        }
        if (typeof payload.autoOpenOnNewChat === 'boolean') {
          patch.autoOpenOnNewChat = payload.autoOpenOnNewChat;
        }
        if (typeof payload.cdpEnabled === 'boolean') {
          patch.cdpEnabled = payload.cdpEnabled;
        }
        if (
          typeof payload.cdpPort === 'number' &&
          Number.isFinite(payload.cdpPort) &&
          payload.cdpPort >= 1024 &&
          payload.cdpPort <= 65535
        ) {
          patch.cdpPort = Math.floor(payload.cdpPort);
        }
        const settings = await writeLiftSettings(paths.liftHome, patch);
        if (
          patch.cdpEnabled !== undefined ||
          patch.cdpPort !== undefined ||
          patch.autoOpenOnNewChat !== undefined
        ) {
          if (detectRuntimeEnvironment().cdpProbeSupported) {
            await syncTopbarBridge(settings).catch(() => {});
          }
        }
        const locale: SupportedLocale =
          settings.locale === 'auto' ? resolveLocale(acceptLanguage) : settings.locale;
        return { status: 200, body: { settings, locale } };
      }

      case '/api/history/list': {
        const settings = await readLiftSettings(paths.liftHome);
        const rawFolders = await listAntigravityHistoryFolders({
          dismissedPaths: settings.dismissedHistoryPaths,
          recordedPaths: settings.recordedHistoryPaths,
        });
        const folders = await Promise.all(
          rawFolders.map(async (f) => ({
            ...f,
            summary: f.exists
              ? await computeScopeSummary(paths, [f.path], false)
              : { skillCount: 0, pluginCount: 0, mcpCount: 0, totalTokens: 0, windowPercent: 0 },
          })),
        );
        return { status: 200, body: { folders } };
      }

      case '/api/history/remove': {
        const rawPath = String(payload.path ?? '').trim();
        if (!rawPath) {
          return { status: 400, body: { error: 'Missing folder path' } };
        }
        const settings = await readLiftSettings(paths.liftHome);
        const currentFolders = await listAntigravityHistoryFolders({
          dismissedPaths: settings.dismissedHistoryPaths,
          recordedPaths: settings.recordedHistoryPaths,
        });
        const targetKey = normalizePath(rawPath);
        const matched = currentFolders.find((f) => normalizePath(f.path) === targetKey);
        if (!matched) {
          return { status: 400, body: { error: 'Folder path is not in history list' } };
        }
        const nextDismissed = Array.from(
          new Set([...(settings.dismissedHistoryPaths ?? []), matched.path]),
        );
        const nextRecorded = (settings.recordedHistoryPaths ?? []).filter(
          (p) => normalizePath(p) !== targetKey,
        );
        await writeLiftSettings(paths.liftHome, {
          dismissedHistoryPaths: nextDismissed,
          recordedHistoryPaths: nextRecorded,
        });
        const rawFolders = await listAntigravityHistoryFolders({
          dismissedPaths: nextDismissed,
          recordedPaths: nextRecorded,
        });
        const folders = await Promise.all(
          rawFolders.map(async (f) => ({
            ...f,
            summary: f.exists
              ? await computeScopeSummary(paths, [f.path], false)
              : { skillCount: 0, pluginCount: 0, mcpCount: 0, totalTokens: 0, windowPercent: 0 },
          })),
        );
        return { status: 200, body: { folders } };
      }

      case '/api/update/check': {
        const repoDir = resolvePluginRepoRoot();
        const result = await checkPluginUpdate({ repoDir, liftHome: paths.liftHome });
        const settings = await readLiftSettings(paths.liftHome);
        return { status: 200, body: { result, settings } };
      }

      case '/api/update/apply': {
        const repoDir = resolvePluginRepoRoot();
        const result = await applyPluginUpdate({ repoDir, liftHome: paths.liftHome });
        const settings = await readLiftSettings(paths.liftHome);
        return { status: 200, body: { result, settings } };
      }

      case '/api/resources': {
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        const projectId =
          typeof payload.projectId === 'string' && payload.projectId.trim()
            ? payload.projectId.trim()
            : null;
        const cfgEntries = await readAntigravityProjectConfigs(
          getAntigravityProjectConfigDir(paths.geminiHome),
        );
        const matchedCfg = projectId
          ? cfgEntries.find((c) => c.id === projectId)
          : undefined;

        const allowedKeys = new Set<string>();
        for (const cfg of cfgEntries) {
          for (const p of cfg.paths) allowedKeys.add(normalizePath(p));
        }
        for (const ws of parseWorkspaceHints(payload)) {
          allowedKeys.add(normalizePath(ws));
        }
        const settingsForHistory = await readLiftSettings(paths.liftHome);
        const histFolders = await listAntigravityHistoryFolders({
          dismissedPaths: settingsForHistory.dismissedHistoryPaths,
          recordedPaths: settingsForHistory.recordedHistoryPaths,
        });
        for (const h of histFolders) {
          allowedKeys.add(normalizePath(h.path));
        }

        const rawCandidateDirs: string[] = [];
        if (Array.isArray(payload.projectPaths)) {
          for (const p of payload.projectPaths) {
            if (typeof p === 'string' && p.trim()) {
              const resolved = resolve(p.trim());
              if (allowedKeys.has(normalizePath(resolved))) {
                rawCandidateDirs.push(resolved);
              }
            }
          }
        } else if (matchedCfg && matchedCfg.paths.length > 0) {
          rawCandidateDirs.push(...matchedCfg.paths);
        } else if (
          projectParam &&
          projectParam !== 'global' &&
          projectParam.trim().length > 0
        ) {
          const resolved = resolve(projectParam.trim());
          if (!resolved.startsWith('/opt/antigravity/')) {
            rawCandidateDirs.push(resolved);
          }
        }

        const projectDirs: string[] = [];
        const seenProjectKeys = new Set<string>();
        for (const dir of rawCandidateDirs) {
          const key = normalizePath(dir);
          if (key && !seenProjectKeys.has(key)) {
            seenProjectKeys.add(key);
            projectDirs.push(dir);
          }
        }
        const projectDir = projectDirs[0];

        const isUnderDir = (targetPath: string, baseDir: string): boolean => {
          const resolvedTarget =
            process.platform === 'win32' ? resolve(targetPath).toLowerCase() : resolve(targetPath);
          const resolvedBase =
            process.platform === 'win32' ? resolve(baseDir).toLowerCase() : resolve(baseDir);
          return (
            resolvedTarget === resolvedBase ||
            resolvedTarget.startsWith(`${resolvedBase}/`) ||
            resolvedTarget.startsWith(`${resolvedBase}\\`)
          );
        };

        const isUnderAnyProjectDir = (targetPath: string): boolean =>
          projectDirs.some((dir) => isUnderDir(targetPath, dir));

        const isGlobalResourcePath = (targetPath: string): boolean => {
          const resolvedTarget = resolve(targetPath);
          return (
            isUnderDir(resolvedTarget, paths.geminiHome) ||
            isUnderDir(resolvedTarget, paths.agentsHome)
          );
        };

        const seenRootNorms = new Set<string>();
        const combinedScopedRoots: ScopedPluginRoot[] = [];
        const folderScopedRootsMap = new Map<string, ScopedPluginRoot[]>();
        const projectPluginRootSet = new Set<string>();

        const addScopedRoot = (r: ScopedPluginRoot, targetList?: ScopedPluginRoot[]) => {
          const resolved = resolve(r.path);
          if (resolved.startsWith('/opt/antigravity/')) return;
          const entry: ScopedPluginRoot = { path: resolved, scope: r.scope };
          const norm = normalizePath(resolved);
          if (r.scope === 'project') {
            projectPluginRootSet.add(norm);
          }
          if (targetList && !targetList.some((x) => normalizePath(x.path) === norm)) {
            targetList.push(entry);
          }
          if (!seenRootNorms.has(norm)) {
            seenRootNorms.add(norm);
            combinedScopedRoots.push(entry);
          }
        };

        for (const dir of projectDirs) {
          const dirRoots: ScopedPluginRoot[] = [];
          const roots = await resolveScopedPluginRoots({
            geminiHome: paths.geminiHome,
            projectDir: dir,
            includeGlobal: false,
          });
          for (const r of roots) {
            addScopedRoot(r, dirRoots);
          }
          folderScopedRootsMap.set(dir, dirRoots);
        }

        const globalScopedRoots: ScopedPluginRoot[] = [];
        {
          const roots = await resolveScopedPluginRoots({
            geminiHome: paths.geminiHome,
            envPluginsRoot: process.env.LIFT_PLUGINS_ROOT,
            includeGlobal: true,
          });
          for (const r of roots) {
            addScopedRoot(r, globalScopedRoots);
          }
        }

        const scannedPlugins = await scanPluginsFromRoots(combinedScopedRoots.map((r) => r.path));
        const activePlugins: typeof scannedPlugins = [];
        const seenPluginKeys = new Set<string>();
        for (const p of scannedPlugins) {
          const key = normalizePath(p.path);
          if (!seenPluginKeys.has(key)) {
            seenPluginKeys.add(key);
            activePlugins.push(p);
          }
        }

        const allDisabledPlugins = await listDisabledPlugins(paths.liftHome);
        const scopedDisabledPlugins = allDisabledPlugins.filter((p) => {
          if (isUnderAnyProjectDir(p.path)) return true;
          return isGlobalResourcePath(p.path);
        });
        const activePluginNames = new Set(activePlugins.map((p) => p.name));
        const rawPlugins = [
          ...activePlugins,
          ...scopedDisabledPlugins.filter((p) => !activePluginNames.has(p.name)),
        ].map((p) => ({
          ...p,
          scope: (isUnderAnyProjectDir(p.path) ||
          projectPluginRootSet.has(normalizePath(dirname(p.path)))
            ? 'project'
            : 'global') as ResourceScope,
        }));

        const mcpPathSet = new Set<string>();
        const mcpPaths: string[] = [];
        const addMcpPath = (p: string) => {
          const norm = normalizePath(p);
          if (!mcpPathSet.has(norm)) {
            mcpPathSet.add(norm);
            mcpPaths.push(p);
          }
        };
        const pluginMcpConfigMap = new Map<string, string>();
        for (const plugin of activePlugins) {
          const pluginMcpPath = join(plugin.path, 'mcp_config.json');
          pluginMcpConfigMap.set(normalizePath(pluginMcpPath), plugin.name);
          addMcpPath(pluginMcpPath);
        }
        for (const p of resolveMcpConfigPaths(paths.geminiHome, undefined, process.env.LIFT_MCP_CONFIG)) {
          addMcpPath(p);
        }
        addMcpPath(paths.mcpConfigPath);

        const activeSkillPromises = projectDirs.map((dir) =>
          listAllCallableSkills({
            projectDir: dir,
            geminiHome: paths.geminiHome,
            agentsHome: paths.agentsHome,
            builtinSkillsRoot: paths.builtinSkillsRoot,
            scopedPluginRoots: folderScopedRootsMap.get(dir) ?? [],
            includeGlobal: false,
            includeSystem: false,
          }),
        );
        activeSkillPromises.push(
          listAllCallableSkills({
            projectDir: undefined,
            geminiHome: paths.geminiHome,
            agentsHome: paths.agentsHome,
            builtinSkillsRoot: paths.builtinSkillsRoot,
            scopedPluginRoots: globalScopedRoots,
            includeGlobal: true,
            includeSystem: false,
          }),
        );

        const dirsForDisabledScan = projectDirs.length > 0 ? projectDirs : [undefined];

        const [
          activeSkillsBatches,
          disabledSkillsBatches,
          activeMcps,
          allDisabledMcps,
          allSecrets,
          projectInfo,
        ] = await Promise.all([
          Promise.all(activeSkillPromises),
          Promise.all(
            dirsForDisabledScan.map((dir) => listDisabledSkills(paths.liftHome, dir, paths.geminiHome)),
          ),
          readMergedMcpConfigWithSource(mcpPaths),
          listDisabledMcps(paths.liftHome),
          readLocalSecrets(paths.liftHome),
          (async () => {
            if (!projectDir) {
              if (matchedCfg) {
                return {
                  id: matchedCfg.id,
                  path: matchedCfg.path,
                  paths: matchedCfg.paths,
                  name: matchedCfg.name,
                  hasProjectConfig: false,
                  inheritsGlobal: true,
                  detectedDirs: [],
                  source: 'antigravity' as const,
                  configJsonPath: matchedCfg.configJsonPath,
                  ...(matchedCfg.isScheduled ? { isScheduled: true } : {}),
                };
              }
              return null;
            }

            const [reg, agEntries] = await Promise.all([
              readRegistry(paths.liftHome),
              matchedCfg ? Promise.resolve([]) : readAntigravityRecentProjectEntries(),
            ]);
            const saved = reg.projectDetails?.[projectDir];
            const agLabel = agEntries.find((e) => e.path === projectDir)?.label;
            const customName = matchedCfg?.name || saved?.customName?.trim() || undefined;
            const envProjectName = process.env.ANTIGRAVITY_PROJECT_NAME?.trim() || undefined;

            const existingDirs = projectDirs.filter((d) => existsSync(d));
            const baseInfo =
              existingDirs.length > 0
                ? await inspectProjectConfig(existingDirs[0], 'workspace', {
                    customName,
                    antigravityLabel: agLabel,
                    envProjectName,
                  })
                : saved
                  ? {
                      id: projectDir,
                      path: projectDir,
                      paths: projectDirs,
                      name: customName || agLabel || saved.name || projectDir,
                      hasProjectConfig: saved.hasProjectConfig,
                      inheritsGlobal: saved.inheritsGlobal,
                      detectedDirs: saved.detectedDirs,
                      source: saved.source,
                    }
                  : await inspectProjectConfig(projectDir, 'workspace', {
                      customName,
                      antigravityLabel: agLabel,
                      envProjectName,
                    });

            const detectedDirs =
              existingDirs.length > 0
                ? await mergeDetectedProjectDirs(existingDirs, 'workspace')
                : baseInfo.detectedDirs;
            const hasProjectConfig = detectedDirs.length > 0;
            const info = {
              ...baseInfo,
              hasProjectConfig,
              inheritsGlobal: !hasProjectConfig,
              detectedDirs,
            };

            if (matchedCfg) {
              return {
                ...info,
                id: matchedCfg.id,
                paths: matchedCfg.paths,
                name: matchedCfg.name,
                configJsonPath: matchedCfg.configJsonPath,
                ...(matchedCfg.isScheduled ? { isScheduled: true } : {}),
              };
            }
            return { ...info, paths: projectDirs };
          })(),
        ]);

        const activeSkills = mergeSkillsWithProjectPriority(activeSkillsBatches);

        const disabledSkills: (typeof disabledSkillsBatches)[number] = [];
        const seenDisabledSkillKeys = new Set<string>();
        for (const batch of disabledSkillsBatches) {
          for (const d of batch) {
            const key = `${d.scope}:${normalizePath(d.path)}`;
            if (!seenDisabledSkillKeys.has(key)) {
              seenDisabledSkillKeys.add(key);
              disabledSkills.push(d);
            }
          }
        }

        let bundle: BundleManifest | null = null;
        if (projectDir) {
          try {
            bundle = await readBundle(projectDir);
          } catch {
            bundle = null;
          }
        }

        const activeKeys = new Set(activeSkills.map((s) => `${s.scope}:${s.name}`));
        const combinedSkills = [
          ...activeSkills.map((s) => ({ ...s, enabled: true })),
          ...disabledSkills.filter((d) => !activeKeys.has(`${d.scope}:${d.name}`)),
        ];
        const rawSkills = await Promise.all(
          combinedSkills.map(async (s) => {
            if (!s.hasSkillMd || !s.path) return s;
            try {
              const mdPath = s.path.endsWith('.md') ? s.path : join(s.path, 'SKILL.md');
              const content = await readFile(mdPath, 'utf8');
              return { ...s, expandedTokens: estimateTokens(content) };
            } catch {
              return s;
            }
          }),
        );

        const projectKey = projectDir ? resolve(projectDir) : 'global';
        const localSecrets = allSecrets[projectKey] ?? {};

        const bundleMcpMap = new Map<string, McpEntry>();
        for (const m of bundle?.mcps ?? []) {
          bundleMcpMap.set(m.name, m);
        }

        const isProjectPluginMcp = (configPath: string): boolean =>
          projectPluginRootSet.has(normalizePath(dirname(dirname(configPath))));

        const inferMcpScope = (configPath?: string, fallback?: ResourceScope): ResourceScope => {
          if (configPath && (isUnderAnyProjectDir(configPath) || isProjectPluginMcp(configPath))) {
            return 'project';
          }
          if (configPath && isGlobalResourcePath(configPath)) {
            return 'global';
          }
          return fallback ?? 'global';
        };

        const formatMcp = (
          name: string,
          raw: RawMcpServer,
          enabled: boolean,
          configPath?: string,
        ) => {
          const bundleEntry = bundleMcpMap.get(name);
          const rawEnv = raw.env && typeof raw.env === 'object' ? raw.env : {};
          const keySet = new Set<string>([
            ...Object.keys(rawEnv),
            ...(bundleEntry?.envKeys ?? []),
          ]);
          const maskedEnv: Record<string, string> = {};
          for (const key of keySet) {
            const val = rawEnv[key] ?? localSecrets[key];
            if (val !== undefined) maskedEnv[key] = maskSecret(val);
          }
          const pluginName = configPath
            ? pluginMcpConfigMap.get(normalizePath(configPath))
            : undefined;
          return {
            name,
            scope: inferMcpScope(configPath, bundleEntry?.scope),
            transport: bundleEntry?.transport ?? inferTransport(raw),
            command: raw.command,
            args: raw.args,
            url: raw.url ?? raw.serverUrl,
            configPath,
            envKeys: Array.from(keySet).sort(),
            maskedEnv,
            enabled,
            ...(pluginName ? { pluginName } : {}),
          };
        };

        const scopedDisabledMcps = allDisabledMcps.filter(({ configPath }) => {
          if (!configPath) return true;
          if (isUnderAnyProjectDir(configPath) || isProjectPluginMcp(configPath)) return true;
          return isGlobalResourcePath(configPath);
        });

        const rawMcps = [
          ...Object.entries(activeMcps).map(([name, entry]) =>
            formatMcp(name, entry.server, true, entry.configPath),
          ),
          ...scopedDisabledMcps
            .filter(({ name }) => !(name in activeMcps))
            .map(({ name, configPath, server }) => formatMcp(name, server, false, configPath)),
        ];

        const systemBuiltinSkills = await listSystemBuiltinSkills(paths.builtinSkillsRoot);
        const budget = buildContextBudget({
          skills: rawSkills,
          mcps: rawMcps,
        });

        const toPct = (tokens: number): number =>
          budget.totalTokens > 0 ? Math.round((tokens / budget.totalTokens) * 1000) / 10 : 0;

        const pluginToMcpNames = new Map<string, string[]>();
        for (const m of rawMcps) {
          if (m.pluginName) {
            const list = pluginToMcpNames.get(m.pluginName) ?? [];
            list.push(m.name);
            pluginToMcpNames.set(m.pluginName, list);
          }
        }

        const skills = rawSkills
          .map((s) => {
            const estimatedTokens = estimateSkillTokens(s);
            const isSystemPath = resolve(s.path).startsWith('/opt/antigravity/');
            const canSwitchMode =
              Boolean(s.hasSkillMd) &&
              s.origin !== 'builtin' &&
              s.origin !== 'workflow' &&
              !isSystemPath &&
              (s.writable !== false || s.origin === 'plugin');
            const associatedPlugin = s.pluginName;
            const mcpMatches = s.pluginName ? pluginToMcpNames.get(s.pluginName) : undefined;
            const associatedMcp = mcpMatches?.[0];
            return {
              ...s,
              estimatedTokens,
              budgetPercent: toPct(estimatedTokens),
              canSwitchMode,
              ...(associatedPlugin ? { associatedPlugin } : {}),
              ...(associatedMcp ? { associatedMcp } : {}),
            };
          })
          .sort((a, b) => b.estimatedTokens - a.estimatedTokens || a.name.localeCompare(b.name));

        const toAssociatedSummary = (s: (typeof skills)[number]) => ({
          name: s.name,
          path: s.path,
          scope: s.scope,
          invocationMode: s.invocationMode ?? 'auto',
          estimatedTokens: s.estimatedTokens,
          canSwitchMode: s.canSwitchMode,
          enabled: s.enabled !== false,
        });

        const mcps = rawMcps
          .map((m) => {
            const estimatedTokens = estimateMcpTokens(m);
            const associatedSkills = m.pluginName
              ? skills.filter((s) => s.pluginName === m.pluginName).map(toAssociatedSummary)
              : [];
            return {
              ...m,
              estimatedTokens,
              budgetPercent: toPct(estimatedTokens),
              ...(associatedSkills.length > 0 ? { associatedSkills } : {}),
            };
          })
          .sort((a, b) => b.estimatedTokens - a.estimatedTokens || a.name.localeCompare(b.name));

        const lsWorkspaceUris =
          projectDirs.length > 0 ? projectDirs.map((d) => pathToFileURL(d).href) : undefined;
        const [globalDisabledPlugins, worktreeInfo, lsPlugins] = await Promise.all([
          readGlobalConfigDisabledPlugins(paths.geminiHome),
          projectDir && existsSync(projectDir)
            ? detectGitWorktree(projectDir)
            : Promise.resolve(undefined),
          fetchLsPlugins(lsWorkspaceUris).catch(() => null),
        ]);

        const lsVerifiedNames = new Set<string>();
        const lsVerifiedPaths = new Set<string>();
        if (lsPlugins) {
          for (const lp of lsPlugins) {
            if (lp.enabled === false) continue;
            lsVerifiedNames.add(lp.name);
            if (lp.path) lsVerifiedPaths.add(normalizePath(lp.path));
          }
        }

        const enrichedProjectInfo =
          projectInfo && worktreeInfo?.isWorktree
            ? { ...projectInfo, worktreeInfo }
            : projectInfo;

        const plugins = rawPlugins
          .filter((p) => p.name !== 'local-mcps')
          .map((p) => {
            const blockedByGlobalConfig = globalDisabledPlugins.has(p.name);
            const isEffectivelyDisabled =
              p.enabled === false || (p.scope !== 'project' && blockedByGlobalConfig);
            const isLsVerified =
              lsPlugins !== null &&
              !isEffectivelyDisabled &&
              (lsVerifiedNames.has(p.name) || lsVerifiedPaths.has(normalizePath(p.path)));
            const associatedSkills = skills
              .filter((s) => s.pluginName === p.name)
              .map(toAssociatedSummary);
            if (isEffectivelyDisabled) {
              return {
                ...p,
                enabled: false,
                estimatedTokens: 0,
                budgetPercent: 0,
                bundledMcpCount: 0,
                associatedSkills,
                ...(blockedByGlobalConfig ? { blockedByGlobalConfig: true } : {}),
              };
            }
            const skillTokens = skills
              .filter((s) => s.pluginName === p.name)
              .reduce((sum, s) => sum + s.estimatedTokens, 0);
            const bundledMcps = mcps.filter((m) => m.pluginName === p.name);
            const mcpTokens = bundledMcps.reduce((sum, m) => sum + m.estimatedTokens, 0);
            const estimatedTokens = skillTokens + mcpTokens;
            return {
              ...p,
              estimatedTokens,
              budgetPercent: toPct(estimatedTokens),
              bundledMcpCount: bundledMcps.length,
              associatedSkills,
              ...(blockedByGlobalConfig ? { blockedByGlobalConfig: true } : {}),
              ...(isLsVerified ? { lsVerified: true } : {}),
            };
          })
          .sort((a, b) => b.estimatedTokens - a.estimatedTokens || a.name.localeCompare(b.name));

        const activeAutoSkills = skills.filter(
          (s) => s.enabled !== false && (s.invocationMode ?? 'auto') === 'auto',
        );
        const nonBuiltinAuto = activeAutoSkills.filter((s) => s.origin !== 'plugin');
        const assocAuto = activeAutoSkills.filter((s) => s.origin === 'plugin');
        const activeMcpItems = mcps.filter((m) => m.enabled);

        const nonBuiltinTokens = nonBuiltinAuto.reduce((sum, s) => sum + s.estimatedTokens, 0);
        const assocTokens = assocAuto.reduce((sum, s) => sum + s.estimatedTokens, 0);
        const systemBuiltinTokens = systemBuiltinSkills.reduce(
          (sum, s) => sum + estimateSkillTokens({ ...s, invocationMode: 'auto', enabled: true }),
          0,
        );
        const activeMcpTokens = activeMcpItems.reduce((sum, m) => sum + m.estimatedTokens, 0);
        const totalStandbyTokens =
          nonBuiltinTokens + assocTokens + systemBuiltinTokens + activeMcpTokens;
        const totalItems =
          nonBuiltinAuto.length +
          assocAuto.length +
          systemBuiltinSkills.length +
          activeMcpItems.length;

        const budgetWithOverview = {
          ...budget,
          overview: {
            maxTokens: budget.windowTokens,
            nonBuiltinSkills: { count: nonBuiltinAuto.length, standbyTokens: nonBuiltinTokens },
            associatedSkills: { count: assocAuto.length, standbyTokens: assocTokens },
            systemBuiltinSkills: {
              count: systemBuiltinSkills.length,
              standbyTokens: systemBuiltinTokens,
            },
            activeMcps: { count: activeMcpItems.length, standbyTokens: activeMcpTokens },
            totalItems,
            totalStandbyTokens,
            usagePercent: Math.round((totalStandbyTokens / budget.windowTokens) * 10000) / 100,
          },
        };

        return {
          status: 200,
          body: {
            project: projectDir ?? null,
            projectInfo: enrichedProjectInfo,
            skills,
            plugins,
            mcps,
            bundle,
            budget: budgetWithOverview,
          },
        };
      }

      case '/api/skills/content': {
        const skillPath = typeof payload.path === 'string' ? payload.path : undefined;
        if (skillPath) {
          const targetFile = skillPath.endsWith('.md') ? skillPath : join(skillPath, 'SKILL.md');
          const content = await readFile(targetFile, 'utf8');
          return { status: 200, body: { name: String(payload.name ?? ''), content } };
        }
        const safeName = validateSkillName(String(payload.name ?? ''));
        const candidates = [
          join(paths.geminiHome, 'antigravity', 'skills', safeName, 'SKILL.md'),
          join(paths.geminiHome, 'skills', safeName, 'SKILL.md'),
          join(paths.agentsHome, 'skills', safeName, 'SKILL.md'),
        ];
        for (const c of candidates) {
          try {
            return { status: 200, body: { name: safeName, content: await readFile(c, 'utf8') } };
          } catch {
            // Try next
          }
        }
        return { status: 404, body: { error: `SKILL.md not found for "${safeName}"` } };
      }

      case '/api/skills/toggle': {
        const safeName = validateSkillName(String(payload.name ?? ''));
        const enable = Boolean(payload.enable);
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        const hasProject = Boolean(projectParam && projectParam !== 'global');
        const scope: ResourceScope =
          payload.scope === 'global' || !hasProject ? 'global' : 'project';
        const resolvedProject = hasProject ? resolve(projectParam!) : undefined;

        let activeRoot =
          scope === 'project' && resolvedProject
            ? join(resolvedProject, '.agents', 'skills')
            : join(paths.geminiHome, 'config', 'skills');

        if (!enable && typeof payload.path === 'string') {
          activeRoot = resolve(payload.path, '..');
        }

        await toggleSkill({
          name: safeName,
          activeRoot,
          liftHome: paths.liftHome,
          enable,
          scope,
          projectDir: scope === 'project' ? resolvedProject : undefined,
          geminiHome: paths.geminiHome,
        });
        return { status: 200, body: { ok: true } };
      }

      case '/api/skills/invocation-mode': {
        const skillPath = String(payload.path ?? '');
        const mode = payload.mode === 'manual' ? 'manual' : 'auto';
        const writable = payload.writable !== false;
        if (!skillPath) {
          return { status: 400, body: { error: 'Missing skill path' } };
        }
        await setSkillInvocationMode({ skillPath, mode, writable });
        return { status: 200, body: { ok: true } };
      }

      case '/api/plugins/toggle': {
        const name = String(payload.name ?? '');
        const pluginPath = String(payload.path ?? '');
        const enable = Boolean(payload.enable);
        if (!name || !pluginPath) {
          return { status: 400, body: { error: 'Missing plugin name or path' } };
        }
        await togglePlugin({
          name,
          pluginPath,
          liftHome: paths.liftHome,
          enable,
          defaultTargetRoot: join(paths.geminiHome, 'config', 'plugins'),
          geminiHome: paths.geminiHome,
        });
        return { status: 200, body: { ok: true } };
      }

      case '/api/plugins/install': {
        const source = String(payload.source ?? '').trim();
        if (!source) {
          return { status: 400, body: { error: 'Missing plugin source' } };
        }
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        const hasProject = Boolean(projectParam && projectParam !== 'global');
        const targetRoot =
          payload.scope === 'project' && hasProject
            ? join(resolve(projectParam!), '.agents', 'plugins')
            : join(paths.geminiHome, 'config', 'plugins');
        try {
          const plugin = await installPluginFromSource({
            source,
            targetRoot,
            name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : undefined,
            allowPluginHooks: Boolean(payload.allowPluginHooks),
          });
          return { status: 200, body: { ok: true, plugin } };
        } catch (err) {
          if (isPluginHooksConfirmationError(err)) {
            return {
              status: 200,
              body: { ok: false, needsConfirmHooks: true, hookFiles: err.hookFiles },
            };
          }
          throw err;
        }
      }

      case '/api/plugins/remove': {
        const name = String(payload.name ?? '').trim();
        const pluginPath = typeof payload.path === 'string' ? payload.path : undefined;
        if (!name) {
          return { status: 400, body: { error: 'Missing plugin name' } };
        }
        await removePlugin({
          name,
          pluginPath,
          liftHome: paths.liftHome,
        });
        return { status: 200, body: { ok: true } };
      }

      case '/api/skills/install': {
        const source = String(payload.source ?? '').trim();
        if (!source) return { status: 400, body: { error: 'Missing skill repository' } };
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        const hasProject = Boolean(projectParam && projectParam !== 'global');
        const scope: ResourceScope =
          payload.scope === 'project' && hasProject ? 'project' : 'global';
        const targetRoot =
          scope === 'project'
            ? join(resolve(projectParam!), '.agents', 'skills')
            : join(paths.geminiHome, 'config', 'skills');
        const installed = await installSkillFromGitHub({
          source,
          targetRoot,
          scope,
        });
        return { status: 200, body: { ok: true, skill: installed } };
      }

      case '/api/mcps/toggle': {
        const name = String(payload.name ?? '');
        const enable = Boolean(payload.enable);
        const configPath =
          typeof payload.configPath === 'string' && payload.configPath.trim().length > 0
            ? payload.configPath.trim()
            : paths.mcpConfigPath;
        if (!name) return { status: 400, body: { error: 'Missing MCP name' } };
        await toggleMcpServer(configPath, paths.liftHome, name, enable);
        return { status: 200, body: { ok: true } };
      }

      case '/api/mcps/add': {
        const name = String(payload.name ?? '').trim();
        if (!name) return { status: 400, body: { error: 'Missing MCP name' } };
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        const hasProject = Boolean(projectParam && projectParam !== 'global');
        const scope: ResourceScope =
          payload.scope === 'project' && hasProject ? 'project' : 'global';
        const configPath =
          scope === 'project'
            ? await ensureLocalMcpsPluginConfig(projectParam!)
            : paths.mcpConfigPath;
        const transport = (payload.transport as McpTransport) ?? (payload.url ? 'http' : 'stdio');
        const entry: McpEntry = {
          name,
          scope,
          transport,
          command: typeof payload.command === 'string' && payload.command.trim() ? payload.command.trim() : undefined,
          args: Array.isArray(payload.args) ? payload.args.map(String) : undefined,
          url: typeof payload.url === 'string' && payload.url.trim() ? payload.url.trim() : undefined,
        };
        const env =
          payload.env && typeof payload.env === 'object'
            ? (payload.env as Record<string, string>)
            : undefined;
        const result = await upsertMcpServer(configPath, entry, env);
        if (result.conflict) {
          return { status: 409, body: { error: `MCP "${name}" already exists with a different definition` } };
        }
        return { status: 200, body: { ok: true } };
      }

      case '/api/mcps/remove': {
        const name = String(payload.name ?? '').trim();
        const configPath =
          typeof payload.configPath === 'string' && payload.configPath.trim().length > 0
            ? payload.configPath.trim()
            : paths.mcpConfigPath;
        if (!name) return { status: 400, body: { error: 'Missing MCP name' } };
        await removeMcpServer(configPath, paths.liftHome, name);
        return { status: 200, body: { ok: true } };
      }

      case '/api/skills/move': {
        const name = validateSkillName(String(payload.name ?? ''));
        const sourcePath = String(payload.path ?? '').trim();
        const toScope = payload.toScope === 'project' ? 'project' : 'global';
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        if (!sourcePath) return { status: 400, body: { error: 'Missing skill path' } };
        if (toScope === 'project' && (!projectParam || projectParam === 'global')) {
          return { status: 400, body: { error: 'Project is required to move to project scope' } };
        }
        const targetRoot =
          toScope === 'project' && projectParam
            ? join(resolve(projectParam), '.agents', 'skills')
            : join(paths.geminiHome, 'config', 'skills');
        const result = await moveSkill({ name, sourcePath, targetRoot });
        return { status: 200, body: { ok: true, path: result.path } };
      }

      case '/api/plugins/move': {
        const name = String(payload.name ?? '').trim();
        const sourcePath = String(payload.path ?? '').trim();
        const toScope = payload.toScope === 'project' ? 'project' : 'global';
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        if (!name || !sourcePath) {
          return { status: 400, body: { error: 'Missing plugin name or path' } };
        }
        if (toScope === 'project' && (!projectParam || projectParam === 'global')) {
          return { status: 400, body: { error: 'Project is required to move to project scope' } };
        }
        const targetRoot =
          toScope === 'project' && projectParam
            ? join(resolve(projectParam), '.agents', 'plugins')
            : join(paths.geminiHome, 'config', 'plugins');
        const result = await movePlugin({ name, sourcePath, targetRoot });
        return { status: 200, body: { ok: true, path: result.path } };
      }

      case '/api/mcps/move': {
        const name = String(payload.name ?? '').trim();
        const sourceConfigPath = String(payload.configPath ?? '').trim();
        const toScope = payload.toScope === 'project' ? 'project' : 'global';
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        if (!name || !sourceConfigPath) {
          return { status: 400, body: { error: 'Missing MCP name or configPath' } };
        }
        if (toScope === 'project' && (!projectParam || projectParam === 'global')) {
          return { status: 400, body: { error: 'Project is required to move to project scope' } };
        }
        const targetConfigPath =
          toScope === 'project' && projectParam
            ? await ensureLocalMcpsPluginConfig(projectParam)
            : paths.mcpConfigPath;
        await moveMcpServer({ name, sourceConfigPath, targetConfigPath });
        if (toScope === 'global' && projectParam) {
          const localMcpsConfig = join(resolve(projectParam), '.agents', 'plugins', 'local-mcps', 'mcp_config.json');
          if (normalizePath(sourceConfigPath) === normalizePath(localMcpsConfig)) {
            const remaining = await readMcpConfig(sourceConfigPath).catch(() => ({}));
            if (Object.keys(remaining).length === 0) {
              await rm(dirname(localMcpsConfig), { recursive: true, force: true });
            }
          }
        }
        return { status: 200, body: { ok: true, configPath: targetConfigPath } };
      }

      case '/api/marketplace/search': {
        const result = await searchMarketplace({
          query: typeof payload.query === 'string' ? payload.query : '',
          category: (payload.category as MarketplaceCategory) ?? 'all',
          registryUrl: typeof payload.registryUrl === 'string' ? payload.registryUrl : undefined,
        });
        return { status: 200, body: result };
      }

      case '/api/command/run': {
        const command = String(payload.command ?? '');
        const project = typeof payload.project === 'string' ? payload.project : null;
        // Always derive caller from server-verified context; NEVER trust payload.source or payload.conversationId
        const effectiveCaller: ApiCallerContext = caller ?? { source: 'sidecar' };
        const result = await executeLiftCommand({
          command,
          project,
          caller: effectiveCaller,
          dispatch: (nextPath, nextPayload) =>
            dispatchApi(nextPath, nextPayload ?? {}, acceptLanguage, effectiveCaller),
        });
        return { status: 200, body: result };
      }

      case '/api/commands/drop-install': {
        const rawFiles = Array.isArray(payload.files) ? payload.files : [];
        if (rawFiles.length === 0) {
          return { status: 400, body: { error: 'No files provided' } };
        }
        const project = typeof payload.project === 'string' && payload.project.trim() ? payload.project.trim() : null;
        const scope: ResourceScope = payload.scope === 'project' && project ? 'project' : 'global';
        const confirmLargeFile = Boolean(payload.confirmLargeFile);

        const LARGE_FILE_BYTES = 512 * 1024;
        const LARGE_FILE_TOKENS = 5_000;

        const parsedFiles = rawFiles.map((f) => {
          const item = (f ?? {}) as Record<string, unknown>;
          const name = String(item.name ?? 'file');
          const content = String(item.content ?? '');
          const sizeBytes = typeof item.sizeBytes === 'number' ? item.sizeBytes : Buffer.byteLength(content, 'utf8');
          const estimatedTokens = estimateTokens(content);
          return { name, content, sizeBytes, estimatedTokens };
        });

        const largeFiles = parsedFiles.filter(
          (f) => f.sizeBytes > LARGE_FILE_BYTES || f.estimatedTokens > LARGE_FILE_TOKENS,
        );
        if (largeFiles.length > 0 && !confirmLargeFile) {
          return {
            status: 200,
            body: {
              ok: false,
              needsConfirm: true,
              largeFiles: largeFiles.map((f) => ({
                name: f.name,
                sizeBytes: f.sizeBytes,
                estimatedTokens: f.estimatedTokens,
              })),
            },
          };
        }

        const installed: Array<{ kind: 'skill' | 'plugin' | 'mcp'; name: string; scope: ResourceScope }> = [];
        for (const file of parsedFiles) {
          const lower = file.name.toLowerCase();
          if (lower === 'skill.md' || lower.endsWith('.md')) {
            const fm = parseSkillFrontmatter(file.content);
            const fallbackName = file.name.replace(/\.md$/i, '') || 'dropped-skill';
            const skillName = validateSkillName(fm.name?.trim() || fallbackName);
            const skillsRoot =
              scope === 'project' && project
                ? join(resolve(project), '.agents', 'skills')
                : join(paths.geminiHome, 'config', 'skills');
            const targetDir = join(skillsRoot, skillName);
            const targetFile = join(targetDir, 'SKILL.md');
            assertSafeWriteDestination(targetFile, [skillsRoot]);
            await mkdir(targetDir, { recursive: true });
            assertSafeWriteDestination(targetFile, [skillsRoot]);
            await writeFile(targetFile, file.content, 'utf8');
            installed.push({ kind: 'skill', name: skillName, scope });
            continue;
          }

          if (lower.endsWith('.json')) {
            let json: Record<string, unknown>;
            try {
              json = JSON.parse(file.content) as Record<string, unknown>;
            } catch {
              return {
                status: 400,
                body: { error: `Invalid JSON in ${file.name}` },
              };
            }
            if (json.mcpServers && typeof json.mcpServers === 'object' && !Array.isArray(json.mcpServers)) {
              let targetConfigPath: string;
              if (scope === 'project' && project) {
                const pluginsAllowedRoot = join(resolve(project), '.agents', 'plugins');
                const localMcpsDir = join(pluginsAllowedRoot, 'local-mcps');
                const localMcpsConfig = join(localMcpsDir, 'mcp_config.json');
                assertSafeWriteDestination(localMcpsDir, [pluginsAllowedRoot]);
                assertSafeWriteDestination(localMcpsConfig, [pluginsAllowedRoot]);
                targetConfigPath = await ensureLocalMcpsPluginConfig(project);
                assertSafeWriteDestination(targetConfigPath, [pluginsAllowedRoot]);
              } else {
                targetConfigPath = paths.mcpConfigPath;
                assertSafeWriteDestination(targetConfigPath, [dirname(paths.mcpConfigPath)]);
              }
              for (const [srvName, srvDef] of Object.entries(json.mcpServers as Record<string, RawMcpServer>)) {
                await upsertMcpServer(
                  targetConfigPath,
                  {
                    name: srvName,
                    scope,
                    transport: inferTransport(srvDef),
                    command: srvDef.command,
                    args: srvDef.args,
                    url: srvDef.url ?? srvDef.serverUrl,
                    envKeys: srvDef.env ? Object.keys(srvDef.env) : undefined,
                  },
                  srvDef.env,
                );
                installed.push({ kind: 'mcp', name: srvName, scope });
              }
              continue;
            }
            if (typeof json.name === 'string' && json.name.trim()) {
              const pluginName = validateSkillName(json.name.trim());
              const pluginsRoot =
                scope === 'project' && project
                  ? join(resolve(project), '.agents', 'plugins')
                  : join(paths.geminiHome, 'config', 'plugins');
              const pluginDir = join(pluginsRoot, pluginName);
              const pluginJsonPath = join(pluginDir, 'plugin.json');
              assertSafeWriteDestination(pluginJsonPath, [pluginsRoot]);
              await mkdir(pluginDir, { recursive: true });
              assertSafeWriteDestination(pluginJsonPath, [pluginsRoot]);
              await writeFile(pluginJsonPath, file.content, 'utf8');
              installed.push({ kind: 'plugin', name: pluginName, scope });
              continue;
            }
          }

          return {
            status: 400,
            body: { error: `Unsupported file type for auto-install: ${file.name}` },
          };
        }

        return { status: 200, body: { ok: true, installed } };
      }

      case '/api/mcps/secrets': {
        const env = (payload.env ?? {}) as Record<string, string>;
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        const projectKey =
          projectParam && projectParam !== 'global' ? resolve(projectParam) : 'global';
        await writeLocalSecrets(paths.liftHome, projectKey, env);
        return { status: 200, body: { ok: true } };
      }

      case '/api/bundle/export': {
        const projectParam = String(payload.project ?? '');
        if (!projectParam || projectParam === 'global') {
          return { status: 400, body: { error: 'Missing project directory' } };
        }
        const bundle = await exportProjectToBundle({
          projectDir: resolve(projectParam),
          geminiHome: paths.geminiHome,
          mcpConfigPath: paths.mcpConfigPath,
          pluginsRoot: paths.pluginsRoot,
          name: typeof payload.name === 'string' ? payload.name : undefined,
        });
        return { status: 200, body: { ok: true, bundle } };
      }

      case '/api/bundle/sync': {
        const projectParam = String(payload.project ?? '');
        if (!projectParam || projectParam === 'global') {
          return { status: 400, body: { error: 'Missing project directory' } };
        }
        const report = await syncProject({
          projectDir: resolve(projectParam),
          geminiHome: paths.geminiHome,
          mcpConfigPath: paths.mcpConfigPath,
          liftHome: paths.liftHome,
          pluginsRoot: paths.pluginsRoot,
          additive: Boolean(payload.additive),
          allowMissingEnv: payload.allowMissingEnv !== false,
          isTTY: false,
        });
        return { status: 200, body: { ok: report.ok, report } };
      }

      case '/api/plugins/unblock-global': {
        const name = String(payload.name ?? '').trim();
        if (!name) {
          return { status: 400, body: { error: 'Missing plugin name' } };
        }
        const res = await unblockPluginInGlobalConfig(paths.geminiHome, name);
        return { status: 200, body: { ok: true, ...res } };
      }

      case '/api/projects/sync-from-main': {
        const projectParam = String(payload.project ?? '').trim();
        if (!projectParam || projectParam === 'global') {
          return { status: 400, body: { error: 'Missing project directory' } };
        }
        const resolvedProject = resolve(projectParam);
        const wt = await detectGitWorktree(resolvedProject);
        if (!wt.isWorktree || !wt.mainRepoPath) {
          return { status: 400, body: { error: 'Target project is not a linked git worktree' } };
        }
        const sourceAgentsDir = join(wt.mainRepoPath, '.agents');
        const report = await syncAgentsDirectory({
          sourceAgentsDir,
          targetProjectDir: resolvedProject,
          sourceProjectDir: wt.mainRepoPath,
          overwrite: Boolean(payload.overwrite),
          dryRun: Boolean(payload.dryRun),
          geminiHome: paths.geminiHome,
          unblockGlobal: Boolean(payload.unblockGlobal),
        });
        return {
          status: 200,
          body: { ok: report.ok, mainRepoPath: wt.mainRepoPath, report },
        };
      }

      case '/api/profiles/save': {
        const rawName = String(payload.name ?? payload.projectName ?? '').trim();
        const sanitizedName = rawName
          .replace(/\.\./g, '-')
          .replace(/[\s/\\:*?"<>|]+/g, '-')
          .replace(/-+/g, '-')
          .replace(/^-|-$/g, '')
          .trim();
        const name = sanitizedName;
        if (!name) return { status: 400, body: { error: 'Missing profile name' } };
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        const rawDesc = typeof payload.description === 'string' ? payload.description.trim() : '';

        let profile: LiftProfile;
        if (projectParam && projectParam !== 'global') {
          const resolvedProject = resolve(projectParam);
          const snap = await snapshotProjectAgentsToProfile({
            projectDir: resolvedProject,
            liftHome: paths.liftHome,
            profileName: name,
          });
          profile = {
            name,
            ...(rawDesc ? { description: rawDesc } : {}),
            sourceProjectDir: resolvedProject,
            ...(snap.hasMaskedSecrets ? { hasMaskedSecrets: true } : {}),
            skills: snap.skills,
            plugins: snap.plugins,
            mcps: snap.mcps,
          };
        } else {
          profile = {
            name,
            ...(rawDesc ? { description: rawDesc } : {}),
            skills: [],
            plugins: [],
            mcps: [],
          };
        }
        await saveProfile(paths.liftHome, profile);
        return { status: 200, body: { ok: true, profile } };
      }

      case '/api/profiles/apply': {
        const name = String(payload.name ?? '').trim();
        const projectParam = String(payload.project ?? '');
        if (!name || !projectParam || projectParam === 'global') {
          return { status: 400, body: { error: 'Missing profile name or project' } };
        }
        const resolvedProject = resolve(projectParam);
        const profile = await loadProfile(paths.liftHome, name);
        const existingBundle = await readBundle(resolvedProject).catch(() => null);
        const bundle: BundleManifest = {
          version: 1,
          ...(existingBundle?.name ? { name: existingBundle.name } : {}),
          appliedProfile: profile.name,
          skills: profile.skills,
          plugins: profile.plugins,
          mcps: profile.mcps,
        };
        const dryRun = Boolean(payload.dryRun);
        if (!dryRun) {
          await writeBundle(resolvedProject, bundle);
        }
        const snapshotDir = getProfileSnapshotDir(paths.liftHome, profile.name);
        const report = await syncAgentsDirectory({
          sourceAgentsDir: snapshotDir,
          targetProjectDir: resolvedProject,
          sourceProjectDir: profile.sourceProjectDir,
          overwrite: Boolean(payload.overwrite),
          dryRun,
          geminiHome: paths.geminiHome,
          unblockGlobal: Boolean(payload.unblockGlobal),
        });
        return { status: 200, body: { ok: report.ok, bundle, report } };
      }

      case '/api/profiles/delete': {
        const name = String(payload.name ?? '').trim();
        if (!name) {
          return { status: 400, body: { error: 'Missing profile name' } };
        }
        const res = await deleteProfile(paths.liftHome, name);
        return { status: 200, body: { ok: true, deleted: res.deleted } };
      }

      case '/api/switcher/state':
      case '/api/switcher/toggle':
      case '/api/switcher/apply-default':
      case '/api/switcher/reset-default': {
        const projectId = String(payload.projectId ?? payload.project ?? 'global').trim() || 'global';
        const policyPath = join(paths.liftHome, 'policy-state.json');

        let conversationId: string | null = null;
        if (pathname === '/api/switcher/state') {
          const trustedConv = caller?.trustedConversationId
            ? validateConversationId(caller.trustedConversationId.trim())
            : null;
          const payloadConv =
            typeof payload.conversationId === 'string' && payload.conversationId.trim()
              ? validateConversationId(payload.conversationId.trim())
              : null;
          conversationId = trustedConv ?? payloadConv;
        } else {
          const convAuth = resolveSwitcherMutationConversationId(payload, caller);
          if (!convAuth.ok) {
            return { status: convAuth.status, body: { error: convAuth.error } };
          }
          conversationId = convAuth.conversationId;
        }

        let state = loadPolicyState(policyPath);

        if (pathname === '/api/switcher/toggle') {
          const kind = String(payload.kind ?? '');
          let id = String(payload.id ?? '').trim();
          let value = String(payload.value ?? '').trim();
          if (!id && typeof payload.name === 'string' && payload.name.trim()) {
            const rawName = payload.name.trim();
            id = kind === 'skill' && !rawName.includes(':') ? `global:${rawName}` : rawName;
          }
          if (!value && typeof payload.enabled === 'boolean') {
            value = payload.enabled ? (kind === 'skill' ? 'auto' : 'on') : 'off';
          }
          if (!id || !value || (kind !== 'skill' && kind !== 'plugin' && kind !== 'mcp')) {
            return { status: 400, body: { error: 'Invalid toggle payload (requires kind, id, value)' } };
          }
          state = updatePolicyState(
            (s) => {
              const updated = setTargetItemState(
                s,
                { projectId, conversationId },
                { kind, id, value } as PolicyItemMutation,
              );
              return { state: updated, result: updated };
            },
            policyPath,
          );
        } else if (pathname === '/api/switcher/apply-default') {
          state = updatePolicyState(
            (s) => {
              const updated = applyConversationToProjectDefault(s, projectId, conversationId);
              return { state: updated, result: updated };
            },
            policyPath,
          );
        } else if (pathname === '/api/switcher/reset-default') {
          state = updatePolicyState(
            (s) => {
              const updated = resetConversationToProjectDefault(s, projectId, conversationId);
              return { state: updated, result: updated };
            },
            policyPath,
          );
        }

        let rawInv: PolicyInventory;
        let skillMeta = new Map<string, { name: string; scope: 'project' | 'global'; tokens: number; pluginId?: string }>();
        let pluginMeta = new Map<string, { name: string }>();
        let mcpMeta = new Map<string, { name: string; tokens: number; pluginId?: string }>();

        if (payload.inventory && typeof payload.inventory === 'object') {
          rawInv = payload.inventory as PolicyInventory;
          for (const sk of rawInv.skills ?? []) {
            const scope = sk.id.startsWith('project:') ? 'project' : 'global';
            const name = sk.id.replace(/^(project|global):/, '');
            skillMeta.set(sk.id, { name, scope, tokens: 0 });
          }
          for (const pl of rawInv.plugins ?? []) {
            pluginMeta.set(pl.id, { name: pl.id });
          }
          for (const mc of rawInv.mcps ?? []) {
            mcpMeta.set(mc.id, { name: mc.id, tokens: 0 });
          }
        } else {
          const resData = await dispatchApi('/api/resources', {
            project: typeof payload.project === 'string' ? payload.project : null,
            projectId: projectId !== 'global' ? projectId : null,
          });
          const resBody = (resData.body ?? {}) as {
            skills?: Array<{
              name: string;
              scope: 'project' | 'global';
              enabled: boolean;
              invocationMode?: 'auto' | 'manual';
              estimatedTokens?: number;
              pluginName?: string;
            }>;
            plugins?: Array<{ name: string; enabled: boolean }>;
            mcps?: Array<{
              name: string;
              enabled: boolean;
              estimatedTokens?: number;
              pluginName?: string;
            }>;
          };
          const invSkills: PolicyInventory['skills'] = [];
          for (const s of resBody.skills ?? []) {
            const id = `${s.scope}:${s.name}`;
            const defaultState = !s.enabled
              ? 'off'
              : s.invocationMode === 'manual'
                ? 'manual'
                : 'auto';
            invSkills.push({ id, defaultState });
            skillMeta.set(id, {
              name: s.name,
              scope: s.scope,
              tokens: s.estimatedTokens ?? 0,
              ...(s.pluginName ? { pluginId: s.pluginName } : {}),
            });
          }
          const invPlugins: PolicyInventory['plugins'] = [];
          for (const p of resBody.plugins ?? []) {
            invPlugins.push({ id: p.name, defaultState: p.enabled ? 'on' : 'off' });
            pluginMeta.set(p.name, { name: p.name });
          }
          const invMcps: PolicyInventory['mcps'] = [];
          for (const m of resBody.mcps ?? []) {
            invMcps.push({ id: m.name, defaultState: m.enabled ? 'on' : 'off' });
            mcpMeta.set(m.name, {
              name: m.name,
              tokens: m.estimatedTokens ?? 0,
              ...(m.pluginName ? { pluginId: m.pluginName } : {}),
            });
          }
          rawInv = { skills: invSkills, plugins: invPlugins, mcps: invMcps };
        }

        const effective = resolveEffectivePolicy(state, projectId, conversationId, rawInv);
        let budgetTokens = 0;

        const allSkills = Object.entries(effective.skills).map(([id, st]) => {
          const meta = skillMeta.get(id) ?? {
            name: id.replace(/^(project|global):/, ''),
            scope: (id.startsWith('project:') ? 'project' : 'global') as 'project' | 'global',
            tokens: 0,
          };
          const pluginOff = meta.pluginId && effective.plugins[meta.pluginId] === 'off';
          const effectiveState = pluginOff ? 'off' : st;
          if (effectiveState === 'auto') {
            budgetTokens += meta.tokens;
          }
          return {
            id,
            name: meta.name,
            scope: meta.scope,
            state: effectiveState,
            tokens: meta.tokens,
            ...(meta.pluginId ? { pluginId: meta.pluginId } : {}),
          };
        });

        const allMcps = Object.entries(effective.mcps).map(([id, st]) => {
          const meta = mcpMeta.get(id) ?? { name: id, tokens: 0 };
          const pluginOff = meta.pluginId && effective.plugins[meta.pluginId] === 'off';
          const effectiveState = pluginOff ? 'off' : st;
          if (effectiveState === 'on') {
            budgetTokens += meta.tokens;
          }
          return {
            id,
            name: meta.name,
            state: effectiveState,
            tokens: meta.tokens,
            ...(meta.pluginId ? { pluginId: meta.pluginId } : {}),
          };
        });

        const plugins = Object.entries(effective.plugins).map(([id, st]) => {
          const meta = pluginMeta.get(id) ?? { name: id };
          return {
            id,
            name: meta.name,
            state: st,
            bundledSkills: allSkills.filter((s) => s.pluginId === id),
            bundledMcps: allMcps.filter((m) => m.pluginId === id),
          };
        });

        const standaloneSkills = allSkills.filter((s) => !s.pluginId);
        const standaloneMcps = allMcps.filter((m) => !m.pluginId);
        const settings =
          pathname === '/api/switcher/state' ? await readLiftSettings(paths.liftHome) : undefined;

        return {
          status: 200,
          body: {
            ok: true,
            projectId,
            conversationId,
            effective,
            isDirty: effective.isDirty,
            budgetTokens,
            budgetCap: 20000,
            skills: standaloneSkills,
            plugins,
            mcps: standaloneMcps,
            ...(settings ? { autoOpenOnNewChat: settings.autoOpenOnNewChat ?? true } : {}),
          },
        };
      }

      case '/api/migration/scan': {
        const projectId = String(payload.projectId ?? payload.project ?? '').trim();
        const projectDir = String(payload.projectDir ?? payload.project ?? '').trim();
        if (!projectId || !projectDir) {
          return { status: 400, body: { error: 'Missing projectId or projectDir' } };
        }
        const scan = scanLegacyProjectAssets(projectId, resolve(projectDir), join(paths.geminiHome, 'config'));
        return { status: 200, body: { ok: true, scan } };
      }

      case '/api/migration/apply': {
        const projectId = String(payload.projectId ?? payload.project ?? '').trim();
        const projectDir = String(payload.projectDir ?? payload.project ?? '').trim();
        if (!projectId || !projectDir) {
          return { status: 400, body: { error: 'Missing projectId or projectDir' } };
        }
        const conflictStrategy = payload.conflictStrategy === 'overwrite' ? 'overwrite' : 'skip';
        const result = migrateProjectAssetsToGlobal(projectId, resolve(projectDir), {
          globalConfigDir: join(paths.geminiHome, 'config'),
          statePath: join(paths.liftHome, 'policy-state.json'),
          backupRoot: join(paths.liftHome, 'backups'),
          conflictStrategy,
        });
        return { status: 200, body: { ok: result.errors.length === 0, result } };
      }

      case '/api/migration/rollback': {
        const backupPath = String(payload.backupPath ?? '').trim();
        if (!backupPath) {
          return { status: 400, body: { error: 'Missing backupPath' } };
        }
        const res = rollbackMigration(backupPath);
        return { status: res.restored ? 200 : 400, body: { ok: res.restored, ...res } };
      }

      case '/api/cdp/status': {
        const settings = await readLiftSettings(paths.liftHome);
        const enabled = Boolean(settings.cdpEnabled);
        const port = settings.cdpPort ?? 9222;
        const runtimeEnv = detectRuntimeEnvironment();
        if (!runtimeEnv.cdpProbeSupported) {
          return {
            status: 200,
            body: {
              ok: true,
              enabled,
              port,
              autoOpenOnNewChat: settings.autoOpenOnNewChat ?? true,
              status: enabled ? 'unavailable' : 'disabled',
              injected: false,
            },
          };
        }
        const bridgeState = await syncTopbarBridge(settings);
        return {
          status: 200,
          body: {
            ok: true,
            enabled,
            port,
            ...(bridgeState.activePort ? { activePort: bridgeState.activePort } : {}),
            autoOpenOnNewChat: settings.autoOpenOnNewChat ?? true,
            status: bridgeState.status,
            injected: Boolean(bridgeState.injected),
            ...(bridgeState.lastError ? { lastError: bridgeState.lastError } : {}),
          },
        };
      }

      case '/api/cdp/provision': {
        const runtimeEnv = detectRuntimeEnvironment();
        if (!runtimeEnv.cdpProvisionSupported) {
          return {
            status: 400,
            body: {
              ok: false,
              error: runtimeEnv.isRemoteSsh
                ? 'CDP provisioning is not supported in Remote SSH environments'
                : 'CDP provisioning is not supported in WSL environments',
              runtimeEnvironment: runtimeEnv,
            },
          };
        }
        const enable = payload.enable !== false;
        const result = await provisionCdpLaunch({ enable });
        const settings = await writeLiftSettings(paths.liftHome, { cdpEnabled: enable });
        const bridgeState = await syncTopbarBridge(settings).catch(() => ({
          status: enable ? ('unavailable' as const) : ('disabled' as const),
          port: settings.cdpPort ?? 9222,
          injected: false,
        }));
        return {
          status: 200,
          body: {
            ...result,
            settings,
            status: bridgeState.status,
            ...('activePort' in bridgeState && bridgeState.activePort
              ? { activePort: bridgeState.activePort }
              : {}),
          },
        };
      }

      case '/api/telemetry/conversation': {
        const rawTrusted = caller?.trustedConversationId;
        const rawId =
          typeof rawTrusted === 'string' && rawTrusted.trim().length > 0
            ? rawTrusted.trim()
            : typeof payload.conversationId === 'string'
              ? payload.conversationId.trim()
              : '';
        const validId = validateConversationId(rawId);
        if (!validId) {
          return {
            status: 400,
            body: { error: 'Invalid or missing conversationId' },
          };
        }
        const appDataDir =
          process.env.LIFT_APPDATA_DIR?.trim() ||
          join(paths.geminiHome, 'antigravity');
        const telemetry = await readConversationTelemetry({
          conversationId: validId,
          geminiHome: paths.geminiHome,
          appDataDir,
        });
        return {
          status: 200,
          body: {
            ok: true,
            ...telemetry,
          },
        };
      }

      case '/api/revision': {
        const projectParam =
          typeof payload.project === 'string' &&
          payload.project.trim().length > 0 &&
          payload.project.trim() !== 'global'
            ? payload.project.trim()
            : Array.isArray(payload.projectPaths) &&
                typeof payload.projectPaths[0] === 'string' &&
                payload.projectPaths[0].trim().length > 0
              ? payload.projectPaths[0].trim()
              : undefined;
        const clientRevision =
          typeof payload.revision === 'string' ? payload.revision.trim() : undefined;
        const revision = await computeBackendRevision(paths, projectParam);
        const unchanged = Boolean(clientRevision && clientRevision === revision);
        return {
          status: 200,
          body: {
            revision,
            unchanged,
          },
        };
      }

      case '/api/cdp/guide': {
        const settings = await readLiftSettings(paths.liftHome);
        const port = settings.cdpPort ?? 9222;
        const flag = `--remote-debugging-port=${port} --remote-allow-origins=http://127.0.0.1`;
        const launchCommand =
          process.platform === 'darwin'
            ? `open -a Antigravity --args ${flag}`
            : process.platform === 'win32'
              ? `Antigravity.exe ${flag}`
              : `antigravity ${flag}`;
        return {
          status: 200,
          body: {
            ok: true,
            port,
            flag,
            launchCommand,
            securityWarning:
              'Enabling Electron CDP binds a local debugging port on 127.0.0.1. Any local process running as your user can inspect or control the Antigravity window while this flag is active. Opt-in only.',
          },
        };
      }

      default:
        return { status: 404, body: { error: `Unknown API route: ${pathname}` } };
    }
  } catch (err) {
    return {
      status: 500,
      body: { error: err instanceof Error ? err.message : String(err) },
    };
  }
}

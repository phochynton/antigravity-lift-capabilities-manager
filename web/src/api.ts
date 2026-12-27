import type { SupportedLocale } from './i18n';
import type {
  BundleManifest,
  CapabilitySummary,
  FolderConflictItem,
  GlobalConflictItem,
  HistoryFolderEntry,
  HostAppearance,
  LiftProfile,
  LiftSettings,
  ProjectInfo,
  ResourceScope,
  ResourcesResponse,
  SyncReport,
  UpdateCheckResult,
} from './types';

type SidecarGlobal = {
  sidecar?: {
    fetch?: (url: string, init?: RequestInit) => Promise<Response | Record<string, unknown>>;
    getWorkspaceUris?: () => Promise<string[]> | string[];
    onWorkspaceChange?: (listener: (uris: string[]) => void) => (() => void) | void;
    agent?: {
      sendMessage?: (message: string) => Promise<unknown> | void;
    };
  };
};

function readSessionToken(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  return document.querySelector('meta[name="lift-token"]')?.getAttribute('content') ?? undefined;
}

async function postApi<T>(
  path: string,
  body: Record<string, unknown> = {},
): Promise<T> {
  const sidecarFetch = (window as unknown as SidecarGlobal).sidecar?.fetch;
  const token = readSessionToken();
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers['x-lift-token'] = token;
  const init: RequestInit = {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  };
  const res = sidecarFetch ? await sidecarFetch(path, init) : await fetch(`.${path}`, init);

  let data: T & { error?: string };
  if (res && typeof (res as Response).json === 'function') {
    const httpRes = res as Response;
    data = (await httpRes.json().catch(() => ({}))) as T & { error?: string };
    if (!httpRes.ok) {
      throw new Error(data.error ?? `Request failed (${httpRes.status})`);
    }
  } else {
    data = (res ?? {}) as T & { error?: string };
  }

  if (data && typeof data === 'object' && 'error' in data && data.error) {
    throw new Error(String(data.error));
  }
  return data;
}

export function subscribeExtensionEvents(
  listener: (event: string, data: Record<string, unknown>) => void,
): () => void {
  const onWorkspaceChange = (window as unknown as SidecarGlobal).sidecar?.onWorkspaceChange;
  if (typeof onWorkspaceChange !== 'function') {
    return () => {};
  }
  try {
    const unsub = onWorkspaceChange((uris) => {
      listener('workspaceChange', { workspaceUris: Array.isArray(uris) ? uris : [] });
    });
    return typeof unsub === 'function' ? unsub : () => {};
  } catch {
    return () => {};
  }
}

function uriToFsPath(uri: string): string {
  const trimmed = uri.trim();
  if (!trimmed.startsWith('file://')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    let pathname = decodeURIComponent(parsed.pathname);
    // Windows file:///C:/foo -> C:/foo
    if (/^\/[A-Za-z]:/.test(pathname)) {
      pathname = pathname.slice(1);
    }
    return pathname;
  } catch {
    return trimmed.replace(/^file:\/\//, '');
  }
}

function hasHostWorkspaceApi(): boolean {
  try {
    return typeof (window as unknown as SidecarGlobal).sidecar?.getWorkspaceUris === 'function';
  } catch {
    return false;
  }
}

async function getHostWorkspaceContext(): Promise<{
  hasHostWorkspace: boolean;
  workspaceUris: string[];
}> {
  const hasHostWorkspace = hasHostWorkspaceApi();
  if (!hasHostWorkspace) {
    return { hasHostWorkspace: false, workspaceUris: [] };
  }
  try {
    const fn = (window as unknown as SidecarGlobal).sidecar?.getWorkspaceUris;
    const uris = typeof fn === 'function' ? await fn() : [];
    const workspaceUris = Array.isArray(uris)
      ? uris
          .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
          .map(uriToFsPath)
      : [];
    return { hasHostWorkspace: true, workspaceUris };
  } catch {
    return { hasHostWorkspace: true, workspaceUris: [] };
  }
}

export async function fetchInitState(): Promise<{
  locale: SupportedLocale;
  projects: ProjectInfo[];
  globalSummary?: CapabilitySummary;
  profiles: LiftProfile[];
  activeWorkspace: string | null;
  activeWorkspacePaths?: string[];
  hasHostWorkspace?: boolean;
  settings?: LiftSettings;
  hostAppearance?: HostAppearance;
  version?: string;
  autoUpdateResult?: UpdateCheckResult | null;
}> {
  const ctx = await getHostWorkspaceContext();
  return postApi('/api/init', ctx);
}

export async function rescanProjects(): Promise<{
  projects: ProjectInfo[];
  globalSummary?: CapabilitySummary;
  profiles: LiftProfile[];
  activeWorkspace?: string | null;
  activeWorkspacePaths?: string[];
  hasHostWorkspace?: boolean;
}> {
  const ctx = await getHostWorkspaceContext();
  return postApi('/api/projects/rescan', ctx);
}

export async function registerProject(
  path: string,
): Promise<{ projects: ProjectInfo[]; globalSummary?: CapabilitySummary; registeredPath: string }> {
  const ctx = await getHostWorkspaceContext();
  return postApi('/api/projects/register', { path, ...ctx });
}

export async function renameProject(
  id: string,
  name: string,
): Promise<{
  projects: ProjectInfo[];
  globalSummary?: CapabilitySummary;
  renamedId: string;
  renamedPath: string;
}> {
  const ctx = await getHostWorkspaceContext();
  return postApi('/api/projects/rename', { id, name, ...ctx });
}

export async function mountProjectFolder(
  id: string,
  folderPath: string,
): Promise<{
  projects: ProjectInfo[];
  globalSummary?: CapabilitySummary;
  mountedPath: string;
  alreadyMounted: boolean;
  globalConflicts: GlobalConflictItem[];
  folderConflicts: FolderConflictItem[];
}> {
  const ctx = await getHostWorkspaceContext();
  return postApi('/api/projects/mount', { id, folderPath, ...ctx });
}

export async function unmountProjectFolder(
  id: string,
  folderPath: string,
): Promise<{
  projects: ProjectInfo[];
  globalSummary?: CapabilitySummary;
  unmountedPath: string;
}> {
  const ctx = await getHostWorkspaceContext();
  return postApi('/api/projects/unmount', { id, folderPath, ...ctx });
}

export async function resolveProjectConflict(params: {
  action: 'promoteToGlobal' | 'keepFolder';
  kind: 'skill' | 'plugin' | 'mcp';
  name: string;
  folderPath?: string;
  loser?: { folderPath: string; itemPath: string; configPath?: string };
}): Promise<{
  ok: boolean;
  projects: ProjectInfo[];
  globalSummary?: CapabilitySummary;
}> {
  const ctx = await getHostWorkspaceContext();
  return postApi('/api/projects/resolve-conflict', { ...params, ...ctx });
}

export async function removeProject(
  path: string,
): Promise<{
  projects: ProjectInfo[];
  globalSummary?: CapabilitySummary;
  removedPath: string;
  activeWorkspace?: string | null;
}> {
  const ctx = await getHostWorkspaceContext();
  return postApi('/api/projects/remove', { path, ...ctx });
}

export async function setLocaleSetting(
  locale: 'auto' | SupportedLocale,
): Promise<{ locale: SupportedLocale; settings?: LiftSettings }> {
  return postApi('/api/locale', { locale });
}

export async function updateSettings(
  patch: Partial<LiftSettings>,
): Promise<{ settings: LiftSettings; locale: SupportedLocale }> {
  return postApi('/api/settings/update', patch as Record<string, unknown>);
}

export async function fetchCdpStatus(): Promise<{
  ok: boolean;
  enabled: boolean;
  port: number;
  activePort?: number;
  autoOpenOnNewChat: boolean;
  status: 'disabled' | 'connected' | 'unavailable' | 'reconnecting';
  injected?: boolean;
  lastError?: string;
}> {
  return postApi('/api/cdp/status', {});
}

export async function fetchCdpGuide(): Promise<{
  ok: boolean;
  port: number;
  flag: string;
  launchCommand: string;
  securityWarning: string;
}> {
  return postApi('/api/cdp/guide', {});
}

export async function provisionCdpShortcut(enable: boolean): Promise<{
  ok: boolean;
  action: 'enable' | 'disable';
  updatedTargets: string[];
  requiresRestart: boolean;
  message: string;
  settings: LiftSettings;
  status: 'disabled' | 'connected' | 'unavailable' | 'reconnecting';
  activePort?: number;
}> {
  return postApi('/api/cdp/provision', { enable });
}

export async function fetchHistoryFolders(): Promise<{ folders: HistoryFolderEntry[] }> {
  return postApi('/api/history/list', {});
}

export async function removeHistoryFolder(
  path: string,
): Promise<{ folders: HistoryFolderEntry[] }> {
  return postApi('/api/history/remove', { path });
}

export async function checkForUpdates(): Promise<{
  result: UpdateCheckResult;
  settings: LiftSettings;
}> {
  return postApi('/api/update/check', {});
}

export async function applyUpdate(): Promise<{
  result: UpdateCheckResult;
  settings: LiftSettings;
}> {
  return postApi('/api/update/apply', {});
}

export async function fetchResources(
  project: string | null,
  projectId?: string | null,
  projectPaths?: string[],
): Promise<ResourcesResponse> {
  return postApi('/api/resources', {
    project: project ?? 'global',
    projectId: projectId ?? null,
    ...(projectPaths ? { projectPaths } : {}),
  });
}

export async function fetchSkillContent(params: {
  name: string;
  scope: ResourceScope;
  project: string | null;
  path?: string;
}): Promise<{ name: string; content: string }> {
  return postApi('/api/skills/content', params);
}

export async function toggleSkill(params: {
  name: string;
  scope: ResourceScope;
  project: string | null;
  enable: boolean;
  path?: string;
}): Promise<{ ok: boolean }> {
  return postApi('/api/skills/toggle', params);
}

export async function setSkillInvocationMode(params: {
  path: string;
  mode: 'auto' | 'manual';
  writable?: boolean;
}): Promise<{ ok: boolean }> {
  return postApi('/api/skills/invocation-mode', params);
}

export async function togglePlugin(params: {
  name: string;
  path: string;
  enable: boolean;
}): Promise<{ ok: boolean }> {
  return postApi('/api/plugins/toggle', params);
}

export async function toggleMcp(params: {
  name: string;
  enable: boolean;
  configPath?: string;
}): Promise<{ ok: boolean }> {
  return postApi('/api/mcps/toggle', params);
}

export async function moveSkill(params: {
  name: string;
  path: string;
  toScope: ResourceScope;
  project: string | null;
}): Promise<{ ok: boolean; path: string }> {
  return postApi('/api/skills/move', params);
}

export async function movePlugin(params: {
  name: string;
  path: string;
  toScope: ResourceScope;
  project: string | null;
}): Promise<{ ok: boolean; path: string }> {
  return postApi('/api/plugins/move', params);
}

export async function moveMcp(params: {
  name: string;
  configPath: string;
  toScope: ResourceScope;
  project: string | null;
}): Promise<{ ok: boolean; configPath: string }> {
  return postApi('/api/mcps/move', params);
}

export async function saveMcpSecrets(params: {
  project: string | null;
  env: Record<string, string>;
}): Promise<{ ok: boolean }> {
  return postApi('/api/mcps/secrets', params);
}

export async function exportBundle(params: {
  project: string;
  name?: string;
}): Promise<{ ok: boolean; bundle: BundleManifest }> {
  return postApi('/api/bundle/export', params);
}

export async function syncBundle(params: {
  project: string;
  additive?: boolean;
  allowMissingEnv?: boolean;
}): Promise<{ ok: boolean; report: SyncReport }> {
  return postApi('/api/bundle/sync', params);
}

export async function saveProfile(params: {
  name?: string;
  projectName?: string;
  description?: string;
  project: string | null;
}): Promise<{ ok: boolean; profile: LiftProfile }> {
  return postApi('/api/profiles/save', params);
}

export async function applyProfile(params: {
  name: string;
  project: string | null;
  overwrite?: boolean;
  dryRun?: boolean;
  unblockGlobal?: boolean;
}): Promise<{ ok: boolean; bundle: BundleManifest; report?: import('./types').ApplySyncReport }> {
  return postApi('/api/profiles/apply', params);
}

export async function unblockPluginGlobal(params: {
  name: string;
}): Promise<{ ok: boolean; unblocked: boolean; configPath: string }> {
  return postApi('/api/plugins/unblock-global', params);
}

export async function syncWorktreeFromMain(params: {
  project: string | null;
  overwrite?: boolean;
  dryRun?: boolean;
  unblockGlobal?: boolean;
}): Promise<{ ok: boolean; mainRepoPath: string; report: import('./types').ApplySyncReport }> {
  return postApi('/api/projects/sync-from-main', params);
}

export async function deleteProfile(params: {
  name: string;
}): Promise<{ ok: boolean; deleted: boolean }> {
  return postApi('/api/profiles/delete', params);
}

export async function installPlugin(params: {
  source: string;
  scope: ResourceScope;
  project: string | null;
  name?: string;
}): Promise<{ ok: boolean }> {
  return postApi('/api/plugins/install', params);
}

export async function removePlugin(params: {
  name: string;
  path?: string;
}): Promise<{ ok: boolean }> {
  return postApi('/api/plugins/remove', params);
}

export async function installSkill(params: {
  source: string;
  scope: ResourceScope;
  project: string | null;
  name?: string;
}): Promise<{ ok: boolean }> {
  return postApi('/api/skills/install', params);
}

export async function addMcp(params: {
  name: string;
  transport: 'stdio' | 'sse' | 'http' | 'streamable-http';
  command?: string;
  args?: string[];
  url?: string;
  scope: ResourceScope;
  project: string | null;
}): Promise<{ ok: boolean }> {
  return postApi('/api/mcps/add', params);
}

export async function removeMcp(params: {
  name: string;
  configPath?: string;
}): Promise<{ ok: boolean }> {
  return postApi('/api/mcps/remove', params);
}

export async function searchMarketplace(params: {
  query?: string;
  category?: 'all' | 'plugin' | 'skill' | 'mcp';
  registryUrl?: string;
}): Promise<{ items: import('./types').MarketplaceItem[]; githubCount: number }> {
  return postApi('/api/marketplace/search', params);
}

export async function runLiftCommand(params: {
  command: string;
  project: string | null;
}): Promise<{ ok: boolean; output: string; refresh: boolean }> {
  return postApi('/api/command/run', params);
}

export async function dropInstallFiles(params: {
  files: Array<{ name: string; content: string; sizeBytes: number }>;
  scope: 'project' | 'global';
  project: string | null;
  confirmLargeFile?: boolean;
}): Promise<{
  ok: boolean;
  needsConfirm?: boolean;
  largeFiles?: Array<{ name: string; sizeBytes: number; estimatedTokens: number }>;
  installed?: Array<{ kind: 'skill' | 'plugin' | 'mcp'; name: string; scope: string }>;
}> {
  return postApi('/api/commands/drop-install', params);
}

export function isAgentBridgeAvailable(): boolean {
  return typeof (window as unknown as SidecarGlobal).sidecar?.agent?.sendMessage === 'function';
}

export async function sendToAgentChat(message: string): Promise<void> {
  const send = (window as unknown as SidecarGlobal).sidecar?.agent?.sendMessage;
  if (typeof send !== 'function') {
    throw new Error('window.sidecar.agent.sendMessage is only available inside Antigravity side pane');
  }
  await send(message);
}

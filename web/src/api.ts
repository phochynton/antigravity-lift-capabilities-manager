import type { SupportedLocale } from './i18n';
import type {
  BundleManifest,
  LiftProfile,
  ProjectInfo,
  ResourceScope,
  ResourcesResponse,
  SyncReport,
} from './types';

type SidecarGlobal = {
  sidecar?: {
    fetch?: (url: string, init?: RequestInit) => Promise<Response | Record<string, unknown>>;
    getWorkspaceUris?: () => Promise<string[]> | string[];
  };
};

async function postApi<T>(
  path: string,
  body: Record<string, unknown> = {},
): Promise<T> {
  const sidecarFetch = (window as unknown as SidecarGlobal).sidecar?.fetch;
  const init: RequestInit = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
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
  _listener: (event: string, data: Record<string, unknown>) => void,
): () => void {
  return () => {};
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

async function getHostWorkspacePaths(): Promise<string[]> {
  try {
    const fn = (window as unknown as SidecarGlobal).sidecar?.getWorkspaceUris;
    if (typeof fn !== 'function') return [];
    const uris = await fn();
    if (!Array.isArray(uris)) return [];
    return uris
      .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
      .map(uriToFsPath);
  } catch {
    return [];
  }
}

export async function fetchInitState(): Promise<{
  locale: SupportedLocale;
  projects: ProjectInfo[];
  profiles: LiftProfile[];
  activeWorkspace: string | null;
}> {
  const workspaceUris = await getHostWorkspacePaths();
  return postApi('/api/init', { workspaceUris });
}

export async function rescanProjects(): Promise<{
  projects: ProjectInfo[];
  profiles: LiftProfile[];
}> {
  const workspaceUris = await getHostWorkspacePaths();
  return postApi('/api/projects/rescan', { workspaceUris });
}

export async function registerProject(
  path: string,
): Promise<{ projects: ProjectInfo[]; registeredPath: string }> {
  return postApi('/api/projects/register', { path });
}

export async function setLocaleSetting(
  locale: 'auto' | SupportedLocale,
): Promise<{ locale: SupportedLocale }> {
  return postApi('/api/locale', { locale });
}

export async function fetchResources(project: string | null): Promise<ResourcesResponse> {
  return postApi('/api/resources', { project: project ?? 'global' });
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

export async function toggleMcp(params: {
  name: string;
  enable: boolean;
}): Promise<{ ok: boolean }> {
  return postApi('/api/mcps/toggle', params);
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
  name: string;
  description?: string;
  project: string | null;
}): Promise<{ ok: boolean; profile: LiftProfile }> {
  return postApi('/api/profiles/save', params);
}

export async function applyProfile(params: {
  name: string;
  project: string;
}): Promise<{ ok: boolean; bundle: BundleManifest }> {
  return postApi('/api/profiles/apply', params);
}

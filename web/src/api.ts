import type { SupportedLocale } from './i18n';
import type {
  BundleManifest,
  LiftProfile,
  ProjectInfo,
  ResourceScope,
  ResourcesResponse,
  SyncReport,
} from './types';

async function postApi<T>(
  path: string,
  body: Record<string, unknown> = {},
): Promise<T> {
  const res = await fetch(`.${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  return data;
}

export function subscribeExtensionEvents(
  _listener: (event: string, data: Record<string, unknown>) => void,
): () => void {
  return () => {};
}

export async function fetchInitState(): Promise<{
  locale: SupportedLocale;
  projects: ProjectInfo[];
  profiles: LiftProfile[];
  activeWorkspace: string | null;
}> {
  return postApi('/api/init');
}

export async function rescanProjects(): Promise<{
  projects: ProjectInfo[];
  profiles: LiftProfile[];
}> {
  return postApi('/api/projects/rescan');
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

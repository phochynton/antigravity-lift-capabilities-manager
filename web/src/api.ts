import type {
  BundleManifest,
  LiftProfile,
  ResourceScope,
  ResourcesResponse,
  SyncReport,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  return data;
}

export function fetchProjects(): Promise<{
  projects: string[];
  profiles: LiftProfile[];
}> {
  return request('/api/projects');
}

export function registerProject(path: string): Promise<{ projects: string[] }> {
  return request('/api/projects', {
    method: 'POST',
    body: JSON.stringify({ path }),
  });
}

export function fetchResources(project: string | null): Promise<ResourcesResponse> {
  const query = project ? `?project=${encodeURIComponent(project)}` : '?project=global';
  return request(`/api/resources${query}`);
}

export function fetchSkillContent(params: {
  name: string;
  scope: ResourceScope;
  project: string | null;
}): Promise<{ name: string; content: string }> {
  const qs = new URLSearchParams({
    name: params.name,
    scope: params.scope,
    ...(params.project ? { project: params.project } : {}),
  });
  return request(`/api/skills/content?${qs.toString()}`);
}

export function toggleSkill(params: {
  name: string;
  scope: ResourceScope;
  project: string | null;
  enable: boolean;
}): Promise<{ ok: boolean }> {
  return request('/api/skills/toggle', {
    method: 'POST',
    body: JSON.stringify({
      name: params.name,
      scope: params.scope,
      project: params.project ?? 'global',
      enable: params.enable,
    }),
  });
}

export function toggleMcp(params: {
  name: string;
  enable: boolean;
}): Promise<{ ok: boolean }> {
  return request('/api/mcps/toggle', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function saveMcpSecrets(params: {
  project: string | null;
  env: Record<string, string>;
}): Promise<{ ok: boolean }> {
  return request('/api/mcps/secrets', {
    method: 'POST',
    body: JSON.stringify({
      project: params.project ?? 'global',
      env: params.env,
    }),
  });
}

export function exportBundle(params: {
  project: string;
  name?: string;
}): Promise<{ ok: boolean; bundle: BundleManifest }> {
  return request('/api/bundle/export', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function syncBundle(params: {
  project: string;
  additive?: boolean;
  allowMissingEnv?: boolean;
}): Promise<{ ok: boolean; report: SyncReport }> {
  return request('/api/bundle/sync', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function saveProfile(params: {
  name: string;
  description?: string;
  project: string | null;
}): Promise<{ ok: boolean; profile: LiftProfile }> {
  return request('/api/profiles/save', {
    method: 'POST',
    body: JSON.stringify({
      name: params.name,
      description: params.description,
      project: params.project ?? 'global',
    }),
  });
}

export function applyProfile(params: {
  name: string;
  project: string;
}): Promise<{ ok: boolean; bundle: BundleManifest }> {
  return request('/api/profiles/apply', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

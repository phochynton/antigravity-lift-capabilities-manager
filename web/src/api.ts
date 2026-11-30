import type { SupportedLocale } from './i18n';
import type {
  BundleManifest,
  LiftProfile,
  ProjectInfo,
  ResourceScope,
  ResourcesResponse,
  SyncReport,
} from './types';

interface VsCodeApi {
  postMessage: (msg: unknown) => void;
  getState: () => unknown;
  setState: (state: unknown) => void;
}

declare global {
  interface Window {
    acquireVsCodeApi?: () => VsCodeApi;
  }
}

const vscodeApi: VsCodeApi | null =
  typeof window !== 'undefined' && typeof window.acquireVsCodeApi === 'function'
    ? window.acquireVsCodeApi()
    : null;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}

const pending = new Map<string, PendingRequest>();
const eventListeners = new Set<(event: string, data: Record<string, unknown>) => void>();

if (typeof window !== 'undefined') {
  window.addEventListener('message', (event: MessageEvent) => {
    const msg = event.data as
      | { id?: string; ok?: boolean; data?: unknown; error?: string; type?: string; event?: string }
      | undefined;
    if (!msg) return;

    if (msg.type === 'event' && msg.event) {
      for (const listener of eventListeners) {
        listener(msg.event, (msg.data ?? {}) as Record<string, unknown>);
      }
      return;
    }

    if (msg.id && pending.has(msg.id)) {
      const handler = pending.get(msg.id)!;
      pending.delete(msg.id);
      if (msg.ok) {
        handler.resolve(msg.data);
      } else {
        handler.reject(new Error(msg.error ?? 'Extension RPC error'));
      }
    }
  });
}

let seq = 0;

function callExtension<T>(action: string, payload?: Record<string, unknown>): Promise<T> {
  if (!vscodeApi) {
    return Promise.reject(new Error('VS Code Webview API is unavailable outside IDE extension'));
  }
  const id = `req-${++seq}-${Date.now()}`;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, {
      resolve: (val) => resolve(val as T),
      reject,
    });
    vscodeApi.postMessage({ id, action, payload });
  });
}

export function subscribeExtensionEvents(
  listener: (event: string, data: Record<string, unknown>) => void,
): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

export async function fetchInitState(): Promise<{
  locale: SupportedLocale;
  projects: ProjectInfo[];
  profiles: LiftProfile[];
  activeWorkspace: string | null;
}> {
  return callExtension('getInitState');
}

export async function rescanProjects(): Promise<{
  projects: ProjectInfo[];
  profiles: LiftProfile[];
}> {
  return callExtension('rescanProjects');
}

export async function registerProject(
  path: string,
): Promise<{ projects: ProjectInfo[]; registeredPath: string }> {
  return callExtension('registerProject', { path });
}

export async function setLocaleSetting(
  locale: 'auto' | SupportedLocale,
): Promise<{ locale: SupportedLocale }> {
  return callExtension('setLocale', { locale });
}

export async function fetchResources(project: string | null): Promise<ResourcesResponse> {
  return callExtension('getResources', { project: project ?? 'global' });
}

export async function fetchSkillContent(params: {
  name: string;
  scope: ResourceScope;
  project: string | null;
  path?: string;
}): Promise<{ name: string; content: string }> {
  return callExtension('getSkillContent', params);
}

export async function toggleSkill(params: {
  name: string;
  scope: ResourceScope;
  project: string | null;
  enable: boolean;
  path?: string;
}): Promise<{ ok: boolean }> {
  return callExtension('toggleSkill', params);
}

export async function setSkillInvocationMode(params: {
  path: string;
  mode: 'auto' | 'manual';
  writable?: boolean;
}): Promise<{ ok: boolean }> {
  return callExtension('setSkillInvocationMode', params);
}

export async function toggleMcp(params: {
  name: string;
  enable: boolean;
}): Promise<{ ok: boolean }> {
  return callExtension('toggleMcp', params);
}

export async function saveMcpSecrets(params: {
  project: string | null;
  env: Record<string, string>;
}): Promise<{ ok: boolean }> {
  return callExtension('saveMcpSecrets', params);
}

export async function exportBundle(params: {
  project: string;
  name?: string;
}): Promise<{ ok: boolean; bundle: BundleManifest }> {
  return callExtension('exportBundle', params);
}

export async function syncBundle(params: {
  project: string;
  additive?: boolean;
  allowMissingEnv?: boolean;
}): Promise<{ ok: boolean; report: SyncReport }> {
  return callExtension('syncBundle', params);
}

export async function saveProfile(params: {
  name: string;
  description?: string;
  project: string | null;
}): Promise<{ ok: boolean; profile: LiftProfile }> {
  return callExtension('saveProfile', params);
}

export async function applyProfile(params: {
  name: string;
  project: string;
}): Promise<{ ok: boolean; bundle: BundleManifest }> {
  return callExtension('applyProfile', params);
}

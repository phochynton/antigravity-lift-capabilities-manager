export interface LsPluginSummary {
  name: string;
  path?: string;
  enabled?: boolean;
}

export interface FetchLsPluginsOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  ttlMs?: number;
  now?: () => number;
  fetchFn?: typeof fetch;
}

interface CacheEntry {
  fetchedAt: number;
  plugins: LsPluginSummary[];
}

const DEFAULT_TIMEOUT_MS = 1500;
const DEFAULT_TTL_MS = 10_000;
const GET_ALL_PLUGINS_PATH = '/exa.language_server_pb.LanguageServerService/GetAllPlugins';

const pluginsCache = new Map<string, CacheEntry>();

function buildCacheKey(workspaceUris?: string[]): string {
  const sorted = workspaceUris && workspaceUris.length > 0 ? [...workspaceUris].sort() : [];
  return JSON.stringify(sorted);
}

function buildEndpointUrl(rawAddress: string): string {
  const trimmed = rawAddress.trim().replace(/\/+$/, '');
  const base = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  return `${base}${GET_ALL_PLUGINS_PATH}`;
}

function parsePluginsPayload(payload: unknown): LsPluginSummary[] | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.plugins)) {
    return null;
  }

  const parsed: LsPluginSummary[] = [];
  for (const item of record.plugins) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue;
    }
    const entry = item as Record<string, unknown>;
    if (typeof entry.name !== 'string' || entry.name.trim().length === 0) {
      continue;
    }
    const summary: LsPluginSummary = { name: entry.name };
    if (typeof entry.path === 'string') {
      summary.path = entry.path;
    }
    if (typeof entry.enabled === 'boolean') {
      summary.enabled = entry.enabled;
    }
    parsed.push(summary);
  }
  return parsed;
}

function cloneSummaries(plugins: LsPluginSummary[]): LsPluginSummary[] {
  return plugins.map((plugin) => ({ ...plugin }));
}

/**
 * Clear the in-memory Language Server active-plugin response cache.
 */
export function clearLsPluginsCache(): void {
  pluginsCache.clear();
}

/**
 * Query the running Antigravity Language Server for active plugins (read-only).
 * Returns `null` silently on missing env config, HTTP errors, invalid JSON, or timeout.
 */
export async function fetchLsPlugins(
  workspaceUris?: string[],
  opts?: FetchLsPluginsOptions,
): Promise<LsPluginSummary[] | null> {
  const env = opts?.env ?? process.env;
  const address = env.ANTIGRAVITY_LS_ADDRESS?.trim();
  const csrfToken = env.ANTIGRAVITY_CSRF_TOKEN?.trim();
  if (!address || !csrfToken) {
    return null;
  }

  const now = opts?.now ?? Date.now;
  const ttlMs = opts?.ttlMs ?? DEFAULT_TTL_MS;
  const cacheKey = buildCacheKey(workspaceUris);

  if (ttlMs > 0) {
    const cached = pluginsCache.get(cacheKey);
    if (cached && now() - cached.fetchedAt < ttlMs) {
      return cloneSummaries(cached.plugins);
    }
  }

  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = opts?.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));

  try {
    const body =
      workspaceUris && workspaceUris.length > 0
        ? JSON.stringify({ workspaceUris })
        : JSON.stringify({});

    const res = await fetchImpl(buildEndpointUrl(address), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': csrfToken,
      },
      body,
      signal: controller.signal,
    });

    if (!res.ok) {
      return null;
    }

    const json: unknown = await res.json();
    const parsed = parsePluginsPayload(json);
    if (!parsed) {
      return null;
    }

    if (ttlMs > 0) {
      pluginsCache.set(cacheKey, { fetchedAt: now(), plugins: parsed });
    }
    return cloneSummaries(parsed);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

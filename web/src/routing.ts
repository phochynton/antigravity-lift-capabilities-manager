export type PanelView = 'aux' | 'full';

/**
 * Resolve which Lift panel entry to render based on pathname and query string.
 * Query parameter `?view=full` / `?view=aux` takes precedence over pathname.
 */
export function resolvePanelView(pathname: string, search: string): PanelView {
  const params = new URLSearchParams(search || '');
  const viewOverride = params.get('view')?.trim().toLowerCase();
  if (viewOverride === 'full') return 'full';
  if (viewOverride === 'aux') return 'aux';

  const normalized = (pathname || '/').replace(/\/+$/, '') || '/';
  if (normalized === '/full' || normalized.endsWith('/full')) {
    return 'full';
  }
  return 'aux';
}

/**
 * Resolve the conversation ID to display (and use for read-only telemetry).
 * Priority: trusted hostId > sidecar bridge ID > URL `?conversationId=` query param.
 * Never pass the returned URL-derived value into policy mutation payloads.
 */
export function resolveDisplayConversationId(
  hostId?: string,
  sidecarId?: string,
  search?: string,
): string | undefined {
  const trimmedHost = typeof hostId === 'string' ? hostId.trim() : '';
  if (trimmedHost) return trimmedHost;

  const trimmedSidecar = typeof sidecarId === 'string' ? sidecarId.trim() : '';
  if (trimmedSidecar) return trimmedSidecar;

  if (search) {
    const params = new URLSearchParams(search);
    const fromQuery = params.get('conversationId')?.trim() ?? '';
    if (fromQuery) return fromQuery;
  }

  return undefined;
}

/**
 * Strip untrusted client `conversationId` from mutation payloads so the backend
 * relies exclusively on `caller.trustedConversationId`.
 */
export function sanitizeMutationPayload<T extends Record<string, unknown>>(
  payload: T,
): Omit<T, 'conversationId'> {
  const { conversationId: _omitted, ...rest } = payload;
  return rest;
}

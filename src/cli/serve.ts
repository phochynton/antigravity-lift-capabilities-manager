import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface ServeOptions {
  host?: string;
  port?: number;
  allowedHosts?: string[];
  panelDir?: string;
  revisionPollMs?: number;
  sessionTtlMs?: number;
  now?: () => number;
  onWarning?: (msg: string) => void;
}

export interface ServeHandle {
  url: string;
  bootstrapToken: string;
  port: number;
  host: string;
  close: () => Promise<void>;
}

interface SessionRecord {
  csrfToken: string;
  expiresAt: number;
  sseResponses: Set<ServerResponse>;
}

interface BackendModule {
  dispatchApi: (
    pathname: string,
    payload: Record<string, unknown>,
    acceptLanguage?: string,
    caller?: { source: 'serve' },
  ) => Promise<{ status: number; body: unknown }>;
  computeBackendRevision: (
    paths?: unknown,
    projectDir?: string,
  ) => Promise<string>;
}

const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const DEFAULT_REVISION_POLL_MS = 5000;
const SSE_HEARTBEAT_MS = 30_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB
const SESSION_COOKIE_NAME = 'lift_session';

const READ_ONLY_API_ROUTES = new Set<string>([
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

function defaultPanelDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, '..', '..', 'sidecars', 'panel');
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function stripBrackets(hostname: string): string {
  const lower = hostname.trim().toLowerCase();
  if (lower.startsWith('[') && lower.endsWith(']')) {
    return lower.slice(1, -1);
  }
  return lower;
}

function parseHostHeader(raw: string | undefined): { hostname: string; port: string | null } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\s/\\@]/.test(trimmed)) return null;

  if (trimmed.startsWith('[')) {
    const match = trimmed.match(/^\[([^\]]+)\](?::(\d+))?$/);
    if (!match) return null;
    return { hostname: match[1].toLowerCase(), port: match[2] ?? null };
  }

  // Bare IPv6 address (contains multiple colons)
  const firstColon = trimmed.indexOf(':');
  const lastColon = trimmed.lastIndexOf(':');
  if (firstColon !== -1 && firstColon !== lastColon) {
    return { hostname: trimmed.toLowerCase(), port: null };
  }

  const match = trimmed.match(/^([^:]+)(?::(\d+))?$/);
  if (!match) return null;
  return { hostname: match[1].toLowerCase(), port: match[2] ?? null };
}

function isLoopbackHost(host: string): boolean {
  const normalized = stripBrackets(host);
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1';
}

function isWildcardBindHost(host: string): boolean {
  const normalized = stripBrackets(host);
  return normalized === '0.0.0.0' || normalized === '::' || normalized === '';
}

function isOriginMatchingHost(
  originHeader: string,
  hostParsed: { hostname: string; port: string | null },
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  const defaultPort = parsed.protocol === 'https:' ? '443' : '80';
  const originHostname = stripBrackets(parsed.hostname);
  const originPort = parsed.port || defaultPort;
  const hostPort = hostParsed.port || defaultPort;
  return originHostname === hostParsed.hostname && originPort === hostPort;
}

function parseCookieHeader(cookieHeader: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map.set(key, val);
  }
  return map;
}

function getHeaderString(
  headers: IncomingMessage['headers'],
  name: string,
): string | undefined {
  const raw = headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0];
  return typeof raw === 'string' ? raw : undefined;
}

async function readJsonBody(
  req: IncomingMessage,
): Promise<{ ok: true; payload: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  return new Promise((resolvePromise) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const finish = (
      result: { ok: true; payload: Record<string, unknown> } | { ok: false; status: number; error: string },
    ) => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };

    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        req.destroy();
        finish({ ok: false, status: 413, error: 'Request payload too large' });
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        finish({ ok: true, payload: {} });
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        finish({ ok: true, payload: {} });
        return;
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          finish({ ok: true, payload: parsed as Record<string, unknown> });
        } else {
          finish({ ok: true, payload: {} });
        }
      } catch {
        finish({ ok: false, status: 400, error: 'Invalid JSON request body' });
      }
    });

    req.on('error', () => {
      finish({ ok: false, status: 400, error: 'Failed to read request body' });
    });
  });
}

function applySecurityHeaders(res: ServerResponse): void {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  applySecurityHeaders(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function formatUrlHost(host: string): string {
  const clean = stripBrackets(host);
  return clean.includes(':') ? `[${clean}]` : clean;
}

export async function startLiftServe(opts: ServeOptions = {}): Promise<ServeHandle> {
  const host = opts.host ?? '127.0.0.1';
  const requestedPort = opts.port ?? 4173;
  const panelDir = opts.panelDir ? resolve(opts.panelDir) : defaultPanelDir();
  const revisionPollMs = opts.revisionPollMs ?? DEFAULT_REVISION_POLL_MS;
  const sessionTtlMs = opts.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
  const now = opts.now ?? (() => Date.now());
  const onWarning =
    opts.onWarning ?? ((msg: string) => { process.stderr.write(`${msg}\n`); });

  if (!isLoopbackHost(host)) {
    onWarning(
      `Warning: lift serve is binding to non-loopback host "${host}" over plaintext HTTP. ` +
        `Never expose this port directly to untrusted networks; use an SSH tunnel (ssh -L) or private VPN (e.g. Tailscale/WireGuard).`,
    );
  }

  // Dynamically load sidecars/panel/backend.mjs without static cross-rootDir imports
  const backendUrl = pathToFileURL(join(panelDir, 'backend.mjs')).href;
  const backend = (await import(backendUrl)) as BackendModule;
  if (typeof backend.dispatchApi !== 'function' || typeof backend.computeBackendRevision !== 'function') {
    throw new Error(`Invalid backend module at ${backendUrl}: missing dispatchApi or computeBackendRevision`);
  }

  // Build allowed hostnames set (normalized lowercase without brackets)
  const allowedHostnames = new Set<string>(['127.0.0.1', 'localhost', '::1']);
  if (!isWildcardBindHost(host)) {
    const parsedBind = parseHostHeader(host);
    if (parsedBind) {
      allowedHostnames.add(parsedBind.hostname);
    } else {
      allowedHostnames.add(stripBrackets(host));
    }
  }
  for (const extra of opts.allowedHosts ?? []) {
    const parsedExtra = parseHostHeader(extra);
    if (parsedExtra) {
      allowedHostnames.add(parsedExtra.hostname);
    }
  }

  const bootstrapToken = randomBytes(32).toString('hex');
  const sessions = new Map<string, SessionRecord>();

  let lastRevision: string | null = null;
  let lastWatchedProjectDir: string | undefined;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let pollInFlight = false;

  function totalSseClients(): number {
    let count = 0;
    for (const sess of sessions.values()) {
      count += sess.sseResponses.size;
    }
    return count;
  }

  function sweepExpiredSessions(): void {
    const current = now();
    for (const [sessionId, sess] of sessions.entries()) {
      if (current >= sess.expiresAt) {
        for (const sseRes of sess.sseResponses) {
          try {
            sseRes.end();
          } catch {
            // Ignore write/end errors on already-closed sockets
          }
        }
        sess.sseResponses.clear();
        sessions.delete(sessionId);
      }
    }
  }

  function broadcastSse(chunk: string): void {
    sweepExpiredSessions();
    for (const sess of sessions.values()) {
      for (const sseRes of sess.sseResponses) {
        try {
          sseRes.write(chunk);
        } catch {
          sess.sseResponses.delete(sseRes);
        }
      }
    }
  }

  function stopSseTimersIfIdle(): void {
    if (totalSseClients() === 0) {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    }
  }

  function ensureSseTimers(): void {
    if (!pollTimer) {
      pollTimer = setInterval(() => {
        sweepExpiredSessions();
        if (totalSseClients() === 0) {
          stopSseTimersIfIdle();
          return;
        }
        if (pollInFlight) return;
        pollInFlight = true;
        backend
          .computeBackendRevision(undefined, lastWatchedProjectDir)
          .then((rev) => {
            if (lastRevision === null) {
              lastRevision = rev;
            } else if (rev !== lastRevision) {
              lastRevision = rev;
              broadcastSse(`event: refresh\ndata: ${JSON.stringify({ revision: rev })}\n\n`);
            }
          })
          .catch(() => {
            // Ignore transient revision polling errors
          })
          .finally(() => {
            pollInFlight = false;
            stopSseTimersIfIdle();
          });
      }, revisionPollMs);
      pollTimer.unref?.();
    }

    if (!heartbeatTimer) {
      heartbeatTimer = setInterval(() => {
        broadcastSse(': ping\n\n');
        stopSseTimersIfIdle();
      }, SSE_HEARTBEAT_MS);
      heartbeatTimer.unref?.();
    }
  }

  function authenticateSession(req: IncomingMessage): SessionRecord | null {
    const cookies = parseCookieHeader(getHeaderString(req.headers, 'cookie'));
    const sessionId = cookies.get(SESSION_COOKIE_NAME);
    if (!sessionId) return null;
    const sess = sessions.get(sessionId);
    if (!sess) return null;
    if (now() >= sess.expiresAt) {
      for (const sseRes of sess.sseResponses) {
        try {
          sseRes.end();
        } catch {
          // Ignore
        }
      }
      sess.sseResponses.clear();
      sessions.delete(sessionId);
      return null;
    }
    return sess;
  }

  async function renderHtmlWithCsrf(csrfToken: string): Promise<string> {
    const html = await readFile(join(panelDir, 'index.html'), 'utf8');
    return html.replace(
      '</head>',
      `  <meta name="lift-token" content="${csrfToken}" />\n</head>`,
    );
  }

  const server = createServer(async (req, res) => {
    try {
      // 1. Validate Host header against allowlist (DNS rebinding defense)
      const hostParsed = parseHostHeader(getHeaderString(req.headers, 'host'));
      if (!hostParsed || !allowedHostnames.has(hostParsed.hostname)) {
        sendJson(res, 403, { error: 'Forbidden host' });
        return;
      }

      const method = (req.method ?? 'GET').toUpperCase();
      let reqUrl: URL;
      try {
        reqUrl = new URL(req.url ?? '/', `http://${formatUrlHost(hostParsed.hostname)}`);
      } catch {
        sendJson(res, 400, { error: 'Bad request URL' });
        return;
      }
      const pathname = reqUrl.pathname;

      // 2. Origin check on POST /api/* (when Origin header is present)
      if (method === 'POST' && pathname.startsWith('/api/')) {
        const originHeader = getHeaderString(req.headers, 'origin');
        if (originHeader !== undefined && !isOriginMatchingHost(originHeader, hostParsed)) {
          sendJson(res, 403, { error: 'Forbidden origin' });
          return;
        }
      }

      // 3. Bootstrap route: GET /?token=<bootstrapToken>
      if (method === 'GET' && pathname === '/' && reqUrl.searchParams.has('token')) {
        const suppliedToken = reqUrl.searchParams.get('token') ?? '';
        if (!safeEqual(suppliedToken, bootstrapToken)) {
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }
        const sessionId = randomBytes(32).toString('hex');
        const csrfToken = randomBytes(32).toString('hex');
        sessions.set(sessionId, {
          csrfToken,
          expiresAt: now() + sessionTtlMs,
          sseResponses: new Set(),
        });

        applySecurityHeaders(res);
        res.statusCode = 302;
        res.setHeader(
          'Set-Cookie',
          `${SESSION_COOKIE_NAME}=${sessionId}; HttpOnly; SameSite=Strict; Path=/`,
        );
        res.setHeader('Location', '/full');
        res.end();
        return;
      }

      // 4. All other routes require an authenticated session cookie
      const session = authenticateSession(req);
      if (!session) {
        sendJson(res, 401, { error: 'Unauthorized' });
        return;
      }

      // 5. Authenticated GET routes
      if (method === 'GET' && pathname === '/') {
        if (reqUrl.searchParams.get('view') === 'aux') {
          const html = await renderHtmlWithCsrf(session.csrfToken);
          applySecurityHeaders(res);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(html);
          return;
        }
        applySecurityHeaders(res);
        res.statusCode = 302;
        res.setHeader('Location', '/full');
        res.end();
        return;
      }

      if (method === 'GET' && pathname === '/full/') {
        applySecurityHeaders(res);
        res.statusCode = 302;
        res.setHeader('Location', reqUrl.search ? `/full${reqUrl.search}` : '/full');
        res.end();
        return;
      }

      if (method === 'GET' && pathname === '/full') {
        const html = await renderHtmlWithCsrf(session.csrfToken);
        applySecurityHeaders(res);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(html);
        return;
      }

      if (method === 'GET' && pathname === '/app.js') {
        const js = await readFile(join(panelDir, 'app.js'), 'utf8');
        applySecurityHeaders(res);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.end(js);
        return;
      }

      if (method === 'GET' && pathname === '/styles.css') {
        const css = await readFile(join(panelDir, 'styles.css'), 'utf8');
        applySecurityHeaders(res);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/css; charset=utf-8');
        res.end(css);
        return;
      }

      if (method === 'GET' && pathname === '/preload.js') {
        applySecurityHeaders(res);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.end('// standalone serve mode\n');
        return;
      }

      if (method === 'GET' && pathname === '/events') {
        if (lastRevision === null) {
          lastRevision = await backend
            .computeBackendRevision(undefined, lastWatchedProjectDir)
            .catch(() => null);
        }
        applySecurityHeaders(res);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
        res.write(': connected\n\n');

        session.sseResponses.add(res);
        ensureSseTimers();

        const cleanup = () => {
          session.sseResponses.delete(res);
          stopSseTimersIfIdle();
        };
        req.on('close', cleanup);
        res.on('close', cleanup);
        return;
      }

      // 6. Authenticated POST /api/* routes (require X-Lift-Token CSRF header)
      if (method === 'POST' && pathname.startsWith('/api/')) {
        const csrfHeader = getHeaderString(req.headers, 'x-lift-token') ?? '';
        if (!csrfHeader || !safeEqual(csrfHeader, session.csrfToken)) {
          sendJson(res, 403, { error: 'Invalid or missing X-Lift-Token' });
          return;
        }

        const parsedBody = await readJsonBody(req);
        if (!parsedBody.ok) {
          sendJson(res, parsedBody.status, { error: parsedBody.error });
          return;
        }

        if (pathname === '/api/resources' || pathname === '/api/revision') {
          const proj = parsedBody.payload.project;
          if (typeof proj === 'string' && proj.trim().length > 0 && proj.trim() !== 'global') {
            lastWatchedProjectDir = proj.trim();
          } else if (
            Array.isArray(parsedBody.payload.projectPaths) &&
            typeof parsedBody.payload.projectPaths[0] === 'string' &&
            parsedBody.payload.projectPaths[0].trim().length > 0
          ) {
            lastWatchedProjectDir = parsedBody.payload.projectPaths[0].trim();
          } else if (proj === null || proj === 'global') {
            lastWatchedProjectDir = undefined;
          }
        }

        const acceptLanguage = getHeaderString(req.headers, 'accept-language');
        const apiRes = await backend.dispatchApi(
          pathname,
          parsedBody.payload,
          acceptLanguage,
          { source: 'serve' },
        );

        sendJson(res, apiRes.status, apiRes.body);

        if (
          apiRes.status >= 200 &&
          apiRes.status < 300 &&
          !READ_ONLY_API_ROUTES.has(pathname) &&
          totalSseClients() > 0
        ) {
          const nextRev = await backend
            .computeBackendRevision(undefined, lastWatchedProjectDir)
            .catch(() => null);
          if (nextRev !== null) {
            lastRevision = nextRev;
            broadcastSse(`event: refresh\ndata: ${JSON.stringify({ revision: nextRev })}\n\n`);
          }
        }
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err),
        });
      } else {
        try {
          res.end();
        } catch {
          // Ignore
        }
      }
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(requestedPort, host, () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const addr = server.address() as AddressInfo;
  const boundPort = addr.port;
  const displayHost = formatUrlHost(host);
  const url = `http://${displayHost}:${boundPort}`;

  const close = async (): Promise<void> => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    for (const sess of sessions.values()) {
      for (const sseRes of sess.sseResponses) {
        try {
          sseRes.end();
        } catch {
          // Ignore
        }
      }
      sess.sseResponses.clear();
    }
    sessions.clear();

    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
      server.closeAllConnections?.();
    });
  };

  return {
    url,
    bootstrapToken,
    port: boundPort,
    host,
    close,
  };
}

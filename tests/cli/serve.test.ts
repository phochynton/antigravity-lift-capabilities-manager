import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startLiftServe, type ServeHandle } from '../../src/cli/serve.js';
import { runCli } from '../../src/cli/index.js';

interface RawResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

function sendHttp(opts: {
  port: number;
  host?: string;
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<RawResponse> {
  return new Promise((resolvePromise, reject) => {
    const req = httpRequest(
      {
        hostname: opts.host ?? '127.0.0.1',
        port: opts.port,
        method: opts.method ?? 'GET',
        path: opts.path,
        headers: opts.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolvePromise({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (opts.body !== undefined) {
      req.write(opts.body);
    }
    req.end();
  });
}

function extractSessionCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const item of list) {
    const match = item.match(/^(lift_session=[^;]+)/);
    if (match) return match[1];
  }
  return '';
}

function extractMetaToken(html: string): string | null {
  const match = html.match(/<meta\s+name="lift-token"\s+content="([^"]+)"\s*\/?>/i);
  return match ? match[1] : null;
}

describe('lift serve (authenticated standalone server + SSE)', () => {
  let tmpRoot: string;
  let liftHome: string;
  let geminiHome: string;
  let savedEnv: Record<string, string | undefined>;
  let handles: ServeHandle[] = [];

  beforeEach(async () => {
    handles = [];
    tmpRoot = await mkdtemp(join(tmpdir(), 'lift-serve-test-'));
    liftHome = join(tmpRoot, 'lift-home');
    geminiHome = join(tmpRoot, 'gemini-home');
    await mkdir(liftHome, { recursive: true });
    await mkdir(join(geminiHome, 'config', 'skills'), { recursive: true });
    await mkdir(join(geminiHome, 'config', 'plugins'), { recursive: true });
    await mkdir(join(geminiHome, 'config', 'projects'), { recursive: true });
    await writeFile(join(geminiHome, 'config', 'mcp_config.json'), '{"mcpServers":{}}', 'utf8');

    savedEnv = {
      LIFT_HOME: process.env.LIFT_HOME,
      GEMINI_HOME: process.env.GEMINI_HOME,
      LIFT_MCP_CONFIG: process.env.LIFT_MCP_CONFIG,
      LIFT_PLUGINS_ROOT: process.env.LIFT_PLUGINS_ROOT,
    };
    process.env.LIFT_HOME = liftHome;
    process.env.GEMINI_HOME = geminiHome;
    process.env.LIFT_MCP_CONFIG = join(geminiHome, 'config', 'mcp_config.json');
    process.env.LIFT_PLUGINS_ROOT = join(geminiHome, 'config', 'plugins');
  });

  afterEach(async () => {
    for (const h of handles) {
      await h.close().catch(() => {});
    }
    handles = [];
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
    await rm(tmpRoot, { recursive: true, force: true });
  });

  async function startTracked(opts?: Parameters<typeof startLiftServe>[0]): Promise<ServeHandle> {
    const h = await startLiftServe({ port: 0, ...opts });
    handles.push(h);
    return h;
  }

  async function bootstrapSession(handle: ServeHandle): Promise<{ cookie: string; csrfToken: string }> {
    const bootRes = await sendHttp({
      port: handle.port,
      path: `/?token=${handle.bootstrapToken}`,
    });
    expect(bootRes.status).toBe(302);
    const cookie = extractSessionCookie(bootRes.headers['set-cookie']);
    expect(cookie).toMatch(/^lift_session=.+/);

    const fullRes = await sendHttp({
      port: handle.port,
      path: '/full',
      headers: { Cookie: cookie },
    });
    expect(fullRes.status).toBe(200);
    const csrfToken = extractMetaToken(fullRes.body);
    expect(csrfToken).toBeTruthy();
    return { cookie, csrfToken: csrfToken! };
  }

  it('1. rejects unauthenticated GET /, GET /full, POST /api/init, and GET /events with 401 and security headers without leaking tokens', async () => {
    const handle = await startTracked();
    const checks = [
      { method: 'GET', path: '/' },
      { method: 'GET', path: '/full' },
      { method: 'POST', path: '/api/init', body: '{}' },
      { method: 'GET', path: '/events' },
    ];

    for (const req of checks) {
      const res = await sendHttp({
        port: handle.port,
        method: req.method,
        path: req.path,
        body: req.body,
        headers: req.body ? { 'Content-Type': 'application/json' } : undefined,
      });
      expect(res.status, `${req.method} ${req.path}`).toBe(401);
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).not.toContain(handle.bootstrapToken);
      expect(res.body).not.toContain('lift-token');
    }
  });

  it('2. enforces Host allowlist and Origin matching (including SSH -L and --allowed-host)', async () => {
    const handle = await startTracked({ allowedHosts: ['mybox.ts.net'] });
    const { cookie, csrfToken } = await bootstrapSession(handle);

    // Wrong Host header -> 403
    const evilHost = await sendHttp({
      port: handle.port,
      path: '/full',
      headers: {
        Host: 'evil.example',
        Cookie: cookie,
      },
    });
    expect(evilHost.status).toBe(403);

    // Mismatched Origin on POST /api/* -> 403
    const badOrigin = await sendHttp({
      port: handle.port,
      method: 'POST',
      path: '/api/init',
      headers: {
        Host: `127.0.0.1:${handle.port}`,
        Origin: 'http://evil.example',
        Cookie: cookie,
        'X-Lift-Token': csrfToken,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    expect(badOrigin.status).toBe(403);

    // Mismatched Origin port on POST /api/* -> 403
    const badOriginPort = await sendHttp({
      port: handle.port,
      method: 'POST',
      path: '/api/init',
      headers: {
        Host: '127.0.0.1:8080',
        Origin: 'http://127.0.0.1:9999',
        Cookie: cookie,
        'X-Lift-Token': csrfToken,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    expect(badOriginPort.status).toBe(403);

    // Matching SSH -L forwarded Host + Origin -> 200
    const sshForward = await sendHttp({
      port: handle.port,
      method: 'POST',
      path: '/api/init',
      headers: {
        Host: '127.0.0.1:8080',
        Origin: 'http://127.0.0.1:8080',
        Cookie: cookie,
        'X-Lift-Token': csrfToken,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    expect(sshForward.status).toBe(200);

    // Matching --allowed-host mybox.ts.net -> 200
    const allowedHostRes = await sendHttp({
      port: handle.port,
      method: 'POST',
      path: '/api/init',
      headers: {
        Host: 'mybox.ts.net',
        Origin: 'http://mybox.ts.net',
        Cookie: cookie,
        'X-Lift-Token': csrfToken,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    expect(allowedHostRes.status).toBe(200);
  });

  it('3. bootstraps session via GET /?token=<bootstrapToken> with 302 to /full and secure cookie + headers', async () => {
    const handle = await startTracked();
    const res = await sendHttp({
      port: handle.port,
      path: `/?token=${handle.bootstrapToken}`,
    });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/full');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cache-control']).toBe('no-store');
    const setCookie = Array.isArray(res.headers['set-cookie'])
      ? res.headers['set-cookie'].join('; ')
      : res.headers['set-cookie'] ?? '';
    expect(setCookie).toContain('lift_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Path=/');

    // Invalid bootstrap token returns 401
    const badBoot = await sendHttp({
      port: handle.port,
      path: '/?token=not-the-right-token',
    });
    expect(badBoot.status).toBe(401);
    expect(badBoot.body).not.toContain(handle.bootstrapToken);
  });

  it('4. injects per-session csrfToken distinct from bootstrapToken, enforces X-Lift-Token, and fails closed on conversation switcher toggle', async () => {
    const handle = await startTracked();
    const { cookie, csrfToken } = await bootstrapSession(handle);

    expect(csrfToken).not.toBe(handle.bootstrapToken);

    // POST /api/init succeeds with Cookie + X-Lift-Token
    const okRes = await sendHttp({
      port: handle.port,
      method: 'POST',
      path: '/api/init',
      headers: {
        Cookie: cookie,
        'X-Lift-Token': csrfToken,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    expect(okRes.status).toBe(200);

    // POST /api/init fails 403 without X-Lift-Token
    const noCsrfRes = await sendHttp({
      port: handle.port,
      method: 'POST',
      path: '/api/init',
      headers: {
        Cookie: cookie,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    expect(noCsrfRes.status).toBe(403);

    // POST /api/switcher/toggle with targetMode: 'conversation' fails closed (403)
    const convToggleRes = await sendHttp({
      port: handle.port,
      method: 'POST',
      path: '/api/switcher/toggle',
      headers: {
        Cookie: cookie,
        'X-Lift-Token': csrfToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        targetMode: 'conversation',
        conversationId: '11111111-1111-1111-1111-111111111111',
        itemKind: 'skill',
        itemName: 'demo',
        enabled: false,
      }),
    });
    expect(convToggleRes.status).toBe(403);
  });

  it('5. expires sessions after TTL, closes open SSE streams on expiry, and invalidates cookies after restart', async () => {
    let fakeNow = 1_700_000_000_000;
    const handle = await startTracked({
      now: () => fakeNow,
      revisionPollMs: 40,
    });
    const { cookie, csrfToken } = await bootstrapSession(handle);

    // Open SSE stream
    const sseClosed = new Promise<boolean>((resolvePromise, reject) => {
      const req = httpRequest(
        {
          hostname: '127.0.0.1',
          port: handle.port,
          method: 'GET',
          path: '/events',
          headers: { Cookie: cookie },
        },
        (res) => {
          expect(res.statusCode).toBe(200);
          res.on('data', () => {
            // Drain data so 'end' fires
          });
          res.on('end', () => resolvePromise(true));
        },
      );
      req.on('error', reject);
      req.end();
    });

    // Wait briefly so SSE is registered, then advance past default 12h TTL
    await new Promise((r) => setTimeout(r, 60));
    fakeNow += 12 * 60 * 60 * 1000 + 1000;

    // SSE stream should be actively closed by server
    const closed = await Promise.race([
      sseClosed,
      new Promise<boolean>((r) => setTimeout(() => r(false), 1500)),
    ]);
    expect(closed).toBe(true);

    // New request with expired cookie returns 401
    const afterExpiry = await sendHttp({
      port: handle.port,
      method: 'POST',
      path: '/api/init',
      headers: {
        Cookie: cookie,
        'X-Lift-Token': csrfToken,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    expect(afterExpiry.status).toBe(401);

    // Restarted server invalidates previous cookie (even if unexpired)
    const h1 = await startTracked();
    const s1 = await bootstrapSession(h1);
    const port1 = h1.port;
    await h1.close();

    const h2 = await startTracked({ port: port1 });
    const afterRestart = await sendHttp({
      port: h2.port,
      path: '/full',
      headers: { Cookie: s1.cookie },
    });
    expect(afterRestart.status).toBe(401);
  });

  it('6. emits explicit plaintext-HTTP tunnel warning when binding non-loopback --host', async () => {
    const warnings: string[] = [];
    const handle = await startTracked({
      host: '0.0.0.0',
      onWarning: (msg) => warnings.push(msg),
    });
    expect(handle.host).toBe('0.0.0.0');
    expect(warnings.length).toBeGreaterThan(0);
    const joined = warnings.join('\n').toLowerCase();
    expect(joined).toMatch(/plaintext|http/);
    expect(joined).toMatch(/ssh|tunnel|tailscale|vpn/);
  });

  it('7. connects GET /events SSE with Cookie only and emits event: refresh on API mutation and external file change', async () => {
    const handle = await startTracked({ revisionPollMs: 50 });
    const { cookie, csrfToken } = await bootstrapSession(handle);

    const events: string[] = [];
    let sseReq: ReturnType<typeof httpRequest> | null = null;

    const connected = new Promise<void>((resolveConnected, reject) => {
      sseReq = httpRequest(
        {
          hostname: '127.0.0.1',
          port: handle.port,
          method: 'GET',
          path: '/events',
          headers: { Cookie: cookie },
        },
        (res) => {
          expect(res.statusCode).toBe(200);
          expect(res.headers['content-type']).toContain('text/event-stream');
          let buffer = '';
          res.on('data', (chunk: Buffer) => {
            buffer += chunk.toString('utf8');
            resolveConnected();
            let idx: number;
            while ((idx = buffer.indexOf('\n\n')) !== -1) {
              const frame = buffer.slice(0, idx);
              buffer = buffer.slice(idx + 2);
              if (frame.includes('event: refresh')) {
                events.push(frame);
              }
            }
          });
        },
      );
      sseReq.on('error', reject);
      sseReq.end();
    });

    await connected;

    // 7a. Trigger an API mutation (/api/settings/update)
    const mutateRes = await sendHttp({
      port: handle.port,
      method: 'POST',
      path: '/api/settings/update',
      headers: {
        Cookie: cookie,
        'X-Lift-Token': csrfToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ theme: 'dark' }),
    });
    expect(mutateRes.status).toBe(200);

    // Wait for first refresh event
    const waitForCount = async (target: number, timeoutMs = 2000): Promise<boolean> => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (events.length >= target) return true;
        await new Promise((r) => setTimeout(r, 25));
      }
      return false;
    };

    expect(await waitForCount(1)).toBe(true);
    const countAfterMutation = events.length;

    // 7b. External file modification changing backend revision hash
    const externalSettings = join(liftHome, 'settings.json');
    const uniquePad = createHash('sha256').update(String(Date.now())).digest('hex');
    await writeFile(
      externalSettings,
      JSON.stringify({ theme: 'light', _externalMarker: uniquePad }, null, 2),
      'utf8',
    );

    expect(await waitForCount(countAfterMutation + 1)).toBe(true);
    sseReq?.destroy();
  });

  it('8. package.json "files" includes "sidecars/panel" and sidecars/panel/backend.mjs is dynamically loadable', async () => {
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as {
      files?: string[];
    };
    expect(pkg.files).toContain('sidecars/panel');

    const backendUrl = pathToFileURL(
      resolve(process.cwd(), 'sidecars', 'panel', 'backend.mjs'),
    ).href;
    const mod = (await import(backendUrl)) as {
      dispatchApi?: unknown;
      computeBackendRevision?: unknown;
    };
    expect(typeof mod.dispatchApi).toBe('function');
    expect(typeof mod.computeBackendRevision).toBe('function');
  });

  it('9. serves authenticated GET / redirect, GET /?view=aux, static assets, and registers CLI `lift serve --help`', async () => {
    const handle = await startTracked();
    const { cookie, csrfToken } = await bootstrapSession(handle);

    const rootRes = await sendHttp({
      port: handle.port,
      path: '/',
      headers: { Cookie: cookie },
    });
    expect(rootRes.status).toBe(302);
    expect(rootRes.headers.location).toBe('/full');

    const auxRes = await sendHttp({
      port: handle.port,
      path: '/?view=aux',
      headers: { Cookie: cookie },
    });
    expect(auxRes.status).toBe(200);
    expect(extractMetaToken(auxRes.body)).toBe(csrfToken);

    const jsRes = await sendHttp({
      port: handle.port,
      path: '/app.js',
      headers: { Cookie: cookie },
    });
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers['content-type']).toContain('javascript');

    const cssRes = await sendHttp({
      port: handle.port,
      path: '/styles.css',
      headers: { Cookie: cookie },
    });
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers['content-type']).toContain('text/css');

    let helpOut = '';
    const exitCode = await runCli(['node', 'lift', 'serve', '--help'], {
      writeOut: (chunk) => {
        helpOut += chunk;
      },
      writeErr: () => {},
    });
    expect(exitCode).toBe(0);
    expect(helpOut).toContain('--port');
    expect(helpOut).toContain('--host');
    expect(helpOut).toContain('--allowed-host');
  });
});

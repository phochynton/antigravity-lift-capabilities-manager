import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { clearLsPluginsCache, fetchLsPlugins } from '../../src/core/ls-client.js';

interface RecordedRequest {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingMessage['headers'];
  body: string;
}

async function startMockServer(
  handler: (req: RecordedRequest, res: ServerResponse) => void,
): Promise<{ address: string; requests: RecordedRequest[]; close: () => Promise<void> }> {
  const requests: RecordedRequest[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const recorded: RecordedRequest = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      requests.push(recorded);
      handler(recorded, res);
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Expected TCP address info');
  }

  return {
    address: `127.0.0.1:${addr.port}`,
    requests,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe('ls-client fetchLsPlugins', () => {
  const cleanups: Array<() => Promise<void>> = [];

  beforeEach(() => {
    clearLsPluginsCache();
  });

  afterEach(async () => {
    clearLsPluginsCache();
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('sends POST GetAllPlugins with csrf header and parses redacted plugin fixture', async () => {
    const srv = await startMockServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          plugins: [
            { name: 'superpowers', path: '/p/superpowers', enabled: true },
            { name: 'rtk' },
          ],
        }),
      );
    });
    cleanups.push(srv.close);

    const env = {
      ANTIGRAVITY_LS_ADDRESS: srv.address,
      ANTIGRAVITY_CSRF_TOKEN: 'csrf-secret-token',
    };

    const result = await fetchLsPlugins(['file:///repo/b', 'file:///repo/a'], { env });

    expect(result).toEqual([
      { name: 'superpowers', path: '/p/superpowers', enabled: true },
      { name: 'rtk' },
    ]);
    expect(srv.requests).toHaveLength(1);
    expect(srv.requests[0]?.method).toBe('POST');
    expect(srv.requests[0]?.url).toBe(
      '/exa.language_server_pb.LanguageServerService/GetAllPlugins',
    );
    expect(srv.requests[0]?.headers['content-type']).toBe('application/json');
    expect(srv.requests[0]?.headers['x-codeium-csrf-token']).toBe('csrf-secret-token');
    expect(JSON.parse(srv.requests[0]?.body ?? '')).toEqual({
      workspaceUris: ['file:///repo/b', 'file:///repo/a'],
    });
  });

  it('sends empty JSON object {} when workspaceUris is omitted or empty', async () => {
    const srv = await startMockServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ plugins: [] }));
    });
    cleanups.push(srv.close);

    const env = {
      ANTIGRAVITY_LS_ADDRESS: srv.address,
      ANTIGRAVITY_CSRF_TOKEN: 'tok',
    };

    expect(await fetchLsPlugins(undefined, { env })).toEqual([]);
    expect(JSON.parse(srv.requests[0]?.body ?? '')).toEqual({});

    clearLsPluginsCache();
    expect(await fetchLsPlugins([], { env })).toEqual([]);
    expect(JSON.parse(srv.requests[1]?.body ?? '')).toEqual({});
  });

  it('caches results for 10s TTL keyed by sorted workspaceUris and refetches after TTL or clear', async () => {
    let callNum = 0;
    const srv = await startMockServer((_req, res) => {
      callNum += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ plugins: [{ name: `plugin-${callNum}` }] }));
    });
    cleanups.push(srv.close);

    const env = {
      ANTIGRAVITY_LS_ADDRESS: srv.address,
      ANTIGRAVITY_CSRF_TOKEN: 'tok',
    };
    let clock = 100_000;
    const now = () => clock;

    const first = await fetchLsPlugins(['file:///b', 'file:///a'], { env, now });
    expect(first).toEqual([{ name: 'plugin-1' }]);
    expect(srv.requests).toHaveLength(1);

    // Same URIs in different order within 10s TTL -> cache hit, zero extra HTTP request
    clock += 9_999;
    const second = await fetchLsPlugins(['file:///a', 'file:///b'], { env, now });
    expect(second).toEqual([{ name: 'plugin-1' }]);
    expect(srv.requests).toHaveLength(1);

    // Advance beyond default 10s TTL -> refetches
    clock += 2;
    const third = await fetchLsPlugins(['file:///a', 'file:///b'], { env, now });
    expect(third).toEqual([{ name: 'plugin-2' }]);
    expect(srv.requests).toHaveLength(2);

    // Explicit clear forces refetch even with clock unchanged
    clearLsPluginsCache();
    const fourth = await fetchLsPlugins(['file:///a', 'file:///b'], { env, now });
    expect(fourth).toEqual([{ name: 'plugin-3' }]);
    expect(srv.requests).toHaveLength(3);
  });

  it('silently returns null when ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN is missing', async () => {
    const fetchSpy = vi.fn<typeof fetch>();

    expect(await fetchLsPlugins(undefined, { env: {}, fetchFn: fetchSpy })).toBeNull();
    expect(
      await fetchLsPlugins(undefined, {
        env: { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9999' },
        fetchFn: fetchSpy,
      }),
    ).toBeNull();
    expect(
      await fetchLsPlugins(undefined, {
        env: { ANTIGRAVITY_CSRF_TOKEN: 'tok' },
        fetchFn: fetchSpy,
      }),
    ).toBeNull();
    expect(
      await fetchLsPlugins(undefined, {
        env: { ANTIGRAVITY_LS_ADDRESS: '   ', ANTIGRAVITY_CSRF_TOKEN: 'tok' },
        fetchFn: fetchSpy,
      }),
    ).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('silently returns null on HTTP 500, invalid JSON, and non-array plugins', async () => {
    let mode: '500' | 'bad-json' | 'non-array' = '500';
    const srv = await startMockServer((_req, res) => {
      if (mode === '500') {
        res.writeHead(500);
        res.end('Internal Server Error');
        return;
      }
      if (mode === 'bad-json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{not-valid-json');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ plugins: 'not-an-array' }));
    });
    cleanups.push(srv.close);

    const env = {
      ANTIGRAVITY_LS_ADDRESS: srv.address,
      ANTIGRAVITY_CSRF_TOKEN: 'tok',
    };

    mode = '500';
    expect(await fetchLsPlugins(undefined, { env })).toBeNull();

    mode = 'bad-json';
    expect(await fetchLsPlugins(undefined, { env })).toBeNull();

    mode = 'non-array';
    expect(await fetchLsPlugins(undefined, { env })).toBeNull();
  });

  it('silently returns null on timeout', async () => {
    let pendingTimer: ReturnType<typeof setTimeout> | undefined;
    const srv = await startMockServer((_req, res) => {
      pendingTimer = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ plugins: [{ name: 'late' }] }));
        }
      }, 400);
    });
    cleanups.push(async () => {
      if (pendingTimer) clearTimeout(pendingTimer);
      await srv.close();
    });

    const env = {
      ANTIGRAVITY_LS_ADDRESS: srv.address,
      ANTIGRAVITY_CSRF_TOKEN: 'tok',
    };

    const result = await fetchLsPlugins(undefined, { env, timeoutMs: 30 });
    expect(result).toBeNull();
  });
});

import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Response, SidecarApp } from 'sidecar_sdk';
import { dispatchApi } from './backend.mjs';

const PANEL_DIR = dirname(fileURLToPath(import.meta.url));
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

async function readAsset(filename) {
  return readFile(join(PANEL_DIR, filename), 'utf8');
}

const app = new SidecarApp();

app.page('/', async () => {
  return new Response(await readAsset('index.html'), {
    contentType: 'text/html; charset=utf-8',
    headers: NO_STORE_HEADERS,
  });
});

app.page('/app.js', async () => {
  return new Response(await readAsset('app.js'), {
    contentType: 'application/javascript; charset=utf-8',
    headers: NO_STORE_HEADERS,
  });
});

app.page('/styles.css', async () => {
  return new Response(await readAsset('styles.css'), {
    contentType: 'text/css; charset=utf-8',
    headers: NO_STORE_HEADERS,
  });
});

const ROUTES = [
  { path: '/api/init', method: 'POST' },
  { path: '/api/projects/rescan', method: 'POST' },
  { path: '/api/projects/register', method: 'POST' },
  { path: '/api/locale', method: 'POST' },
  { path: '/api/resources', method: 'POST' },
  { path: '/api/skills/content', method: 'POST' },
  { path: '/api/skills/toggle', method: 'POST' },
  { path: '/api/skills/invocation-mode', method: 'POST' },
  { path: '/api/mcps/toggle', method: 'POST' },
  { path: '/api/mcps/secrets', method: 'POST' },
  { path: '/api/bundle/export', method: 'POST' },
  { path: '/api/bundle/sync', method: 'POST' },
  { path: '/api/profiles/save', method: 'POST' },
  { path: '/api/profiles/apply', method: 'POST' },
];

for (const route of ROUTES) {
  app.api(
    route.path,
    async (data, req) => {
      const acceptLanguage =
        req?.headers?.['accept-language'] ||
        req?.headers?.['Accept-Language'] ||
        undefined;
      const payload = data && typeof data === 'object' ? data : {};
      const res = await dispatchApi(route.path, payload, acceptLanguage);
      return new Response(JSON.stringify(res.body), {
        status: res.status,
        contentType: 'application/json; charset=utf-8',
        headers: NO_STORE_HEADERS,
      });
    },
    route.method,
  );
}

app.run();

import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SidecarApp } from 'sidecar_sdk';
import { dispatchApi, initBackgroundServices, validateLocalRequestAuth } from './backend.mjs';

const PANEL_DIR = dirname(fileURLToPath(import.meta.url));
const LIFT_SESSION_TOKEN = randomBytes(24).toString('hex');

async function readAsset(filename) {
  return readFile(join(PANEL_DIR, filename), 'utf8');
}

const app = new SidecarApp();

async function renderIndexHtml() {
  const html = await readAsset('index.html');
  return html.replace(
    '</head>',
    `  <meta name="lift-token" content="${LIFT_SESSION_TOKEN}" />\n</head>`,
  );
}

app.page('/', renderIndexHtml);
app.page('/full', renderIndexHtml);
app.page('/app.js', async () => readAsset('app.js'));
app.page('/styles.css', async () => readAsset('styles.css'));

const ROUTES = [
  { path: '/api/init', method: 'POST' },
  { path: '/api/projects/rescan', method: 'POST' },
  { path: '/api/projects/register', method: 'POST' },
  { path: '/api/projects/rename', method: 'POST' },
  { path: '/api/projects/mount', method: 'POST' },
  { path: '/api/projects/unmount', method: 'POST' },
  { path: '/api/projects/resolve-conflict', method: 'POST' },
  { path: '/api/projects/remove', method: 'POST' },
  { path: '/api/locale', method: 'POST' },
  { path: '/api/settings/get', method: 'POST' },
  { path: '/api/settings/update', method: 'POST' },
  { path: '/api/history/list', method: 'POST' },
  { path: '/api/history/remove', method: 'POST' },
  { path: '/api/update/check', method: 'POST' },
  { path: '/api/update/apply', method: 'POST' },
  { path: '/api/resources', method: 'POST' },
  { path: '/api/skills/content', method: 'POST' },
  { path: '/api/skills/toggle', method: 'POST' },
  { path: '/api/skills/invocation-mode', method: 'POST' },
  { path: '/api/skills/move', method: 'POST' },
  { path: '/api/plugins/toggle', method: 'POST' },
  { path: '/api/plugins/install', method: 'POST' },
  { path: '/api/plugins/remove', method: 'POST' },
  { path: '/api/plugins/move', method: 'POST' },
  { path: '/api/plugins/unblock-global', method: 'POST' },
  { path: '/api/projects/sync-from-main', method: 'POST' },
  { path: '/api/mcps/toggle', method: 'POST' },
  { path: '/api/mcps/add', method: 'POST' },
  { path: '/api/mcps/remove', method: 'POST' },
  { path: '/api/mcps/move', method: 'POST' },
  { path: '/api/mcps/secrets', method: 'POST' },
  { path: '/api/skills/install', method: 'POST' },
  { path: '/api/marketplace/search', method: 'POST' },
  { path: '/api/command/run', method: 'POST' },
  { path: '/api/commands/drop-install', method: 'POST' },
  { path: '/api/bundle/export', method: 'POST' },
  { path: '/api/bundle/sync', method: 'POST' },
  { path: '/api/profiles/save', method: 'POST' },
  { path: '/api/profiles/apply', method: 'POST' },
  { path: '/api/profiles/delete', method: 'POST' },
  { path: '/api/switcher/state', method: 'POST' },
  { path: '/api/switcher/toggle', method: 'POST' },
  { path: '/api/switcher/apply-default', method: 'POST' },
  { path: '/api/switcher/reset-default', method: 'POST' },
  { path: '/api/migration/scan', method: 'POST' },
  { path: '/api/migration/apply', method: 'POST' },
  { path: '/api/migration/rollback', method: 'POST' },
  { path: '/api/cdp/status', method: 'POST' },
  { path: '/api/cdp/guide', method: 'POST' },
  { path: '/api/cdp/provision', method: 'POST' },
  { path: '/api/telemetry/conversation', method: 'POST' },
  { path: '/api/revision', method: 'POST' },
];

for (const route of ROUTES) {
  app.api(
    route.path,
    async (data, req) => {
      const rawData = data && typeof data === 'object' ? data : {};
      const bodyToken = typeof rawData._liftToken === 'string' ? rawData._liftToken : undefined;
      const auth = validateLocalRequestAuth(
        route.path,
        req?.headers,
        LIFT_SESSION_TOKEN,
        bodyToken,
      );
      if (!auth.ok) {
        return { error: auth.error, status: auth.status ?? 403 };
      }
      const acceptLanguage =
        req?.headers?.['accept-language'] ||
        req?.headers?.['Accept-Language'] ||
        undefined;
      const { _liftToken: _ignoredToken, ...payload } = rawData;
      const hostConv =
        typeof app.config?.conversationId === 'string' && app.config.conversationId.trim()
          ? app.config.conversationId.trim()
          : undefined;
      const caller = {
        source: 'sidecar',
        ...(hostConv ? { trustedConversationId: hostConv } : {}),
      };
      const res = await dispatchApi(route.path, payload, acceptLanguage, caller);
      const updatedFromApply =
        route.path === '/api/update/apply' && res.body?.result?.status === 'updated';
      const updatedFromInit =
        route.path === '/api/init' && res.body?.autoUpdateResult?.status === 'updated';
      if (updatedFromApply || updatedFromInit) {
        setTimeout(() => process.exit(0), 400);
      }
      return res.body;
    },
    route.method,
  );
}

void initBackgroundServices();
app.run();

import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { dispatchApi, validateLocalRequestAuth } from '../../sidecars/panel/src/backend.js';

const tmpDirs: string[] = [];

afterEach(() => {
  delete process.env.LIFT_HOME;
  delete process.env.LIFT_GEMINI_HOME;
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function setupEnv() {
  const root = mkdtempSync(join(tmpdir(), 'lift-sw-be-'));
  tmpDirs.push(root);
  process.env.LIFT_HOME = join(root, '.lift');
  process.env.LIFT_GEMINI_HOME = join(root, '.gemini');
  return root;
}

describe('Task 5: Switcher/Migration/CDP Backend API & Route Parity', () => {
  it('keeps sidecars/panel/main.mjs ROUTES in 1:1 sync with backend.ts', () => {
    const mainSrc = readFileSync(join(process.cwd(), 'sidecars/panel/main.mjs'), 'utf8');
    const backendSrc = readFileSync(join(process.cwd(), 'sidecars/panel/src/backend.ts'), 'utf8');

    const mainRoutes = [...mainSrc.matchAll(/path:\s*'(\/api\/[^']+)'/g)].map((m) => m[1]).sort();
    const backendRoutes = [...backendSrc.matchAll(/case\s+'(\/api\/[^']+)':/g)].map((m) => m[1]).sort();

    expect(mainRoutes).toEqual(backendRoutes);
    expect(mainRoutes).toContain('/api/switcher/state');
    expect(mainRoutes).toContain('/api/migration/rollback');
    expect(mainRoutes).toContain('/api/cdp/guide');
  });

  it('enforces ephemeral X-Lift-Token and loopback Origin on protected routes', () => {
    expect(validateLocalRequestAuth('/api/switcher/state', {}, 'secret-123').ok).toBe(false);
    expect(
      validateLocalRequestAuth(
        '/api/switcher/state',
        { 'x-lift-token': 'secret-123', origin: 'https://evil.example.com' },
        'secret-123',
      ).ok,
    ).toBe(false);
    expect(
      validateLocalRequestAuth(
        '/api/switcher/state',
        { 'x-lift-token': 'secret-123', origin: 'http://127.0.0.1:4321' },
        'secret-123',
      ).ok,
    ).toBe(true);
    expect(validateLocalRequestAuth('/api/init', {}, 'secret-123').ok).toBe(true);
  });

  it('toggles conversation state, promotes to project default, resets, and returns CDP guide with security warning', async () => {
    setupEnv();
    const inv = {
      skills: [{ id: 'global:s1', defaultState: 'manual' }],
      plugins: [],
      mcps: [{ id: 'github', defaultState: 'on' }],
    };

    const trustedCaller = { source: 'sidecar' as const, trustedConversationId: 'conv-1' };
    const t1 = await dispatchApi(
      '/api/switcher/toggle',
      {
        projectId: 'proj-1',
        conversationId: 'conv-1',
        kind: 'mcp',
        id: 'github',
        value: 'off',
        inventory: inv,
      },
      undefined,
      trustedCaller,
    );
    expect(t1.status).toBe(200);
    expect((t1.body as { isDirty: boolean }).isDirty).toBe(true);

    const applied = await dispatchApi(
      '/api/switcher/apply-default',
      {
        projectId: 'proj-1',
        conversationId: 'conv-1',
        inventory: inv,
      },
      undefined,
      trustedCaller,
    );
    expect(applied.status).toBe(200);
    expect((applied.body as { isDirty: boolean }).isDirty).toBe(false);

    const guide = await dispatchApi('/api/cdp/guide', {});
    expect(guide.status).toBe(200);
    const guideBody = guide.body as { flag: string; securityWarning: string };
    expect(guideBody.flag).toContain('--remote-debugging-port=9222');
    expect(guideBody.securityWarning).toMatch(/127\.0\.0\.1/);
  });
});

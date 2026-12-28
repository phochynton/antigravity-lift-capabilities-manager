import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  buildTopbarInjectionScript,
  DEFAULT_MORE_BUTTON_SELECTORS,
  discoverDevToolsActivePorts,
  mountLiftTopbar,
  TopbarBridge,
  TOPBAR_RPC_BINDING,
  type MinimalDocument,
  type MinimalElement,
  type MinimalEvent,
  type MinimalWebSocket,
} from '../../src/cdp/topbar-bridge.js';
import {
  buildWindowsProvisionPowerShell,
  patchArgvJsonContent,
  patchLaunchArguments,
  provisionCdpLaunch,
} from '../../src/cdp/provision.js';

function createMockElement(tagName: string): MinimalElement & { dispatch(type: string, ev?: Partial<MinimalEvent>): void } {
  const listeners = new Map<string, Set<(ev: MinimalEvent) => void>>();
  const el: MinimalElement & { dispatch(type: string, ev?: Partial<MinimalEvent>): void } = {
    tagName: tagName.toUpperCase(),
    attributes: new Map(),
    children: [],
    parentNode: null,
    textContent: '',
    shadowRoot: null,
    style: {},
    setAttribute(name, value) {
      this.attributes.set(name, value);
    },
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    },
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    insertBefore(newNode, refNode) {
      newNode.parentNode = this;
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      if (idx === -1) this.children.push(newNode);
      else this.children.splice(idx, 0, newNode);
      return newNode;
    },
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    },
    contains(node) {
      if (node === this) return true;
      return this.children.some((c) => c === node || Boolean(c.contains?.(node)));
    },
    addEventListener(type, fn) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    attachShadow() {
      const root = createMockElement('shadow-root');
      this.shadowRoot = root;
      return root;
    },
    dispatch(type, ev = {}) {
      for (const fn of listeners.get(type) ?? []) {
        fn({ type, target: this, ...ev });
      }
    },
  };
  return el;
}

function createMockDocument(): MinimalDocument & { dispatch(type: string, ev?: Partial<MinimalEvent>): void } {
  const body = createMockElement('body');
  const docListeners = new Map<string, Set<(ev: MinimalEvent) => void>>();

  function matchSingle(el: MinimalElement, selector: string): boolean {
    const roleAndAttrContains = selector.match(/^\[role="([^"]+)"\]\[([^~|*=\]]+)\*="([^"]+)"\]$/i);
    if (roleAndAttrContains) {
      const [, roleVal, attr, sub] = roleAndAttrContains;
      return (
        el.getAttribute('role') === roleVal &&
        Boolean(el.getAttribute(attr)?.includes(sub))
      );
    }
    const roleAndAttrEq = selector.match(/^\[role="([^"]+)"\]\[([^=\]]+)="([^"]+)"\]$/i);
    if (roleAndAttrEq) {
      const [, roleVal, attr, val] = roleAndAttrEq;
      return el.getAttribute('role') === roleVal && el.getAttribute(attr) === val;
    }
    const classSel = selector.match(/^\.([a-z0-9_-]+)$/i);
    if (classSel) {
      const classes = (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
      return classes.includes(classSel[1]);
    }
    const attrContains = selector.match(/^([a-z0-9-]*)?\[([^~|*=\]]+)\*="([^"]+)"\]$/i);
    if (attrContains) {
      const [, tag, attr, sub] = attrContains;
      if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
      return Boolean(el.getAttribute(attr)?.includes(sub));
    }
    const attrEq = selector.match(/^([a-z0-9-]*)?\[([^=\]]+)="([^"]+)"\]$/i);
    if (attrEq) {
      const [, tag, attr, val] = attrEq;
      if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
      return el.getAttribute(attr) === val;
    }
    const attrOnly = selector.match(/^\[([^\]]+)\]$/);
    if (attrOnly) {
      return el.attributes.has(attrOnly[1]);
    }
    return el.tagName.toLowerCase() === selector.toLowerCase();
  }

  function walk(node: MinimalElement, out: MinimalElement[]) {
    out.push(node);
    for (const c of node.children) walk(c, out);
  }

  return {
    body,
    createElement: (tag) => createMockElement(tag),
    querySelectorAll(selector) {
      const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
      const all: MinimalElement[] = [];
      walk(body, all);
      return all.filter((el) => parts.some((p) => matchSingle(el, p)));
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    },
    addEventListener(type, fn) {
      let set = docListeners.get(type);
      if (!set) {
        set = new Set();
        docListeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatch(type, ev = {}) {
      for (const fn of docListeners.get(type) ?? []) {
        fn({ type, ...ev });
      }
    },
  };
}

describe('Task 7: Opt-in Electron CDP ShadowDOM Topbar Bridge', () => {
  it('stays disabled by default and silently degrades to unavailable when CDP port is unreachable', async () => {
    const disabledBridge = new TopbarBridge({ cdpEnabled: false, port: 19998 });
    expect(await disabledBridge.start()).toBe('disabled');

    const unreachableBridge = new TopbarBridge({ cdpEnabled: true, port: 19999, probeTimeoutMs: 150 });
    expect(await unreachableBridge.start()).toBe('unavailable');
    expect(unreachableBridge.getStatus().status).toBe('unavailable');
    await unreachableBridge.stop();
  });

  it('inserts button left of 3-dot menu inside ShadowDOM, is idempotent on double-mount, and handles missing selector safely', () => {
    const emptyDoc = createMockDocument();
    const noop = mountLiftTopbar(emptyDoc);
    expect(noop.mounted).toBe(false);

    const doc = createMockDocument();
    const header = createMockElement('div');
    const moreBtn = createMockElement('button');
    moreBtn.setAttribute('aria-label', 'Additional Options');
    const composer = createMockElement('textarea');
    header.appendChild(moreBtn);
    doc.body.appendChild(header);
    doc.body.appendChild(composer);

    const h1 = mountLiftTopbar(doc, { autoOpenOnNewChat: true });
    const h2 = mountLiftTopbar(doc, { autoOpenOnNewChat: true });
    expect(h1.mounted).toBe(true);
    expect(h2.mounted).toBe(true);

    // Exactly 1 injected button, positioned immediately to the left of the 3-dot button
    expect(doc.querySelectorAll('[data-lift-topbar-btn]')).toHaveLength(1);
    expect(header.children[0].getAttribute('data-lift-topbar-btn')).toBe('true');
    expect(header.children[1]).toBe(moreBtn);

    // ShadowDOM popover mounted (no iframe)
    const popover = doc.querySelector('[data-lift-topbar-popover]');
    expect(popover?.shadowRoot).toBeTruthy();

    // Auto-open on blank new chat; existing chat does NOT auto-open
    h1.onRouteChange(false);
    expect(h1.isOpen()).toBe(false);
    h1.onRouteChange(true);
    expect(h1.isOpen()).toBe(true);

    // Composer input auto-closes popover
    composer.dispatch('input');
    expect(h1.isOpen()).toBe(false);

    // Re-open, then outside pointerdown auto-closes popover
    h1.open();
    expect(h1.isOpen()).toBe(true);
    doc.dispatch('pointerdown', { target: doc.body });
    expect(h1.isOpen()).toBe(false);

    h1.unmount();
    expect(doc.querySelectorAll('[data-lift-topbar-btn]')).toHaveLength(0);
  });

  it('matches VS Code / Antigravity non-button role="button" and localized codicon-ellipsis anchors', () => {
    const doc = createMockDocument();
    const toolbar = createMockElement('div');
    const anchorLink = createMockElement('a');
    anchorLink.setAttribute('role', 'button');
    anchorLink.setAttribute('class', 'action-label codicon codicon-ellipsis');
    anchorLink.setAttribute('aria-label', '更多動作...');
    toolbar.appendChild(anchorLink);
    doc.body.appendChild(toolbar);

    expect(DEFAULT_MORE_BUTTON_SELECTORS.some((s) => doc.querySelector(s) === anchorLink)).toBe(true);
    const handle = mountLiftTopbar(doc);
    expect(handle.mounted).toBe(true);
    expect(toolbar.children[0].getAttribute('data-lift-topbar-btn')).toBe('true');
    expect(toolbar.children[1]).toBe(anchorLink);
  });

  it('injection script keeps MutationObserver active for SPA re-renders, renders hierarchical items, and sends { kind, id, value } on toggle', () => {
    const script = buildTopbarInjectionScript(true);
    // Must NOT disconnect observer immediately after first mount
    expect(script).not.toContain('if (tryMount()) obs.disconnect()');
    // Must actually read __liftTopbarAutoOpen for blank new chat auto-open
    expect(script).toMatch(/window\.__liftTopbarAutoOpen\b[\s\S]*openPopover\(\)/);
    // Must send { kind, id, value } matching /api/switcher/toggle contract
    expect(script).toContain('id: item.id');
    expect(script).toContain('value:');
  });

  it('connects to CDP target WebSocket, registers Runtime.addBinding, injects ShadowDOM script, and handles RPC calls', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/json/list') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify([
            {
              type: 'page',
              url: 'file:///app/index.html',
              webSocketDebuggerUrl: 'ws://127.0.0.1/devtools/page/1',
            },
          ]),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as AddressInfo;

    const sent: Array<{ id: number; method: string; params?: Record<string, unknown> }> = [];
    const wsListeners = new Map<string, Array<(ev: { data?: unknown }) => void>>();
    const mockWs: MinimalWebSocket = {
      readyState: 1,
      send(data: string) {
        sent.push(JSON.parse(data));
      },
      close() {
        this.readyState = 3;
      },
      addEventListener(type, listener) {
        const arr = wsListeners.get(type) ?? [];
        arr.push(listener);
        wsListeners.set(type, arr);
        if (type === 'open') {
          queueMicrotask(() => listener({}));
        }
      },
    };

    const rpcCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const bridge = new TopbarBridge({
      cdpEnabled: true,
      port,
      autoOpenOnNewChat: false,
      probeTimeoutMs: 1000,
      webSocketFactory: () => mockWs,
      onRpc: async (method, params) => {
        rpcCalls.push({ method, params });
        return { ok: true, skills: [] };
      },
    });

    try {
      expect(await bridge.start()).toBe('connected');
      expect(bridge.getStatus().injected).toBe(true);
      expect(sent.some((m) => m.method === 'Runtime.addBinding' && m.params?.name === TOPBAR_RPC_BINDING)).toBe(true);
      expect(sent.some((m) => m.method === 'Runtime.evaluate' && String(m.params?.expression).includes('data-lift-topbar-btn'))).toBe(true);

      // Simulate incoming RPC from injected ShadowDOM popover
      for (const listener of wsListeners.get('message') ?? []) {
        listener({
          data: JSON.stringify({
            method: 'Runtime.bindingCalled',
            params: {
              name: TOPBAR_RPC_BINDING,
              payload: JSON.stringify({ id: 42, method: 'state', params: { projectId: 'p1' } }),
            },
          }),
        });
      }
      await new Promise((r) => setTimeout(r, 20));
      expect(rpcCalls).toEqual([{ method: 'state', params: { projectId: 'p1' } }]);
      expect(sent.some((m) => m.method === 'Runtime.evaluate' && String(m.params?.expression).includes('__liftTopbarRpcResolve(42'))).toBe(true);

      await bridge.stop();
      expect(sent.some((m) => m.method === 'Runtime.evaluate' && String(m.params?.expression).includes('__liftTopbarUnmount'))).toBe(true);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('keeps retrying injection when /json/list is reachable but target WebSocket fails or is not yet ready', async () => {
    let targetsJson: Array<Record<string, string>> = [
      {
        type: 'page',
        url: 'file:///app/index.html',
        webSocketDebuggerUrl: 'ws://127.0.0.1/devtools/page/fail-then-pass',
      },
    ];
    const server = createServer((req, res) => {
      if (req.url === '/json/list') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(targetsJson));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as AddressInfo;

    let attempts = 0;
    const bridge = new TopbarBridge({
      cdpEnabled: true,
      port,
      probeTimeoutMs: 200,
      autoReconnect: true,
      reconnectIntervalMs: 40,
      webSocketFactory: () => {
        attempts++;
        const shouldFail = attempts === 1;
        return {
          readyState: shouldFail ? 3 : 1,
          send() {},
          close() {
            this.readyState = 3;
          },
          addEventListener(type, listener) {
            if (shouldFail && type === 'error') {
              queueMicrotask(() => listener({}));
            } else if (!shouldFail && type === 'open') {
              queueMicrotask(() => listener({}));
            }
          },
        };
      },
    });

    try {
      const firstStatus = await bridge.start();
      // First WebSocket attach failed -> must NOT falsely claim injected/connected and stop retrying
      expect(bridge.getStatus().injected).toBe(false);
      expect(firstStatus).not.toBe('connected');

      // Background reconnect timer must retry and succeed on attempt 2
      await new Promise((r) => setTimeout(r, 120));
      expect(attempts).toBeGreaterThanOrEqual(2);
      expect(bridge.getStatus().status).toBe('connected');
      expect(bridge.getStatus().injected).toBe(true);
      await bridge.stop();
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('discovers dynamic CDP port from DevToolsActivePort and patches launch args / argv.json cleanly', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lift-cdp-active-port-'));
    const server = createServer((req, res) => {
      if (req.url === '/json/list') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify([
            {
              type: 'page',
              url: 'file:///app/workbench.html',
              webSocketDebuggerUrl: 'ws://127.0.0.1/devtools/page/wb',
            },
          ]),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as AddressInfo;

    try {
      writeFileSync(join(dir, 'DevToolsActivePort'), `${port}\n/devtools/browser/test-id\n`, 'utf8');
      const discovered = await discoverDevToolsActivePorts([dir]);
      expect(discovered).toEqual([port]);

      // Bridge with unreachable fallback port still connects via discovered DevToolsActivePort
      const bridge = new TopbarBridge({
        cdpEnabled: true,
        port: 19997,
        userDataDirs: [dir],
        probeTimeoutMs: 500,
        webSocketFactory: () => ({
          readyState: 1,
          send() {},
          close() {
            this.readyState = 3;
          },
          addEventListener(type, listener) {
            if (type === 'open') queueMicrotask(() => listener({}));
          },
        }),
      });
      expect(await bridge.start()).toBe('connected');
      expect(bridge.getStatus().activePort).toBe(port);
      expect(bridge.getStatus().injected).toBe(true);
      await bridge.stop();

      // Launch args patcher
      const added = patchLaunchArguments('--profile-directory=Default', true);
      expect(added.changed).toBe(true);
      expect(added.args).toBe(
        '--profile-directory=Default --remote-debugging-port=0 --remote-allow-origins=http://127.0.0.1',
      );
      const idempotent = patchLaunchArguments(added.args, true);
      expect(idempotent.changed).toBe(false);
      const removed = patchLaunchArguments(added.args, false);
      expect(removed.changed).toBe(true);
      expect(removed.args).toBe('--profile-directory=Default');

      // argv.json patcher preserves comments and other properties
      const sampleArgv = '{\n  // user comment\n  "enable-crash-reporter": true\n}\n';
      const argvAdded = patchArgvJsonContent(sampleArgv, true);
      expect(argvAdded.changed).toBe(true);
      expect(argvAdded.content).toContain('// user comment');
      expect(argvAdded.content).toContain('"remote-debugging-port": "0"');
      const argvRemoved = patchArgvJsonContent(argvAdded.content, false);
      expect(argvRemoved.changed).toBe(true);
      expect(argvRemoved.content).not.toContain('remote-debugging-port');
      expect(argvRemoved.content).toContain('"enable-crash-reporter": true');
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('provisions Windows shortcuts via UTF-16LE -EncodedCommand + env JSON without PowerShell double-quote syntax crashes', async () => {
    const psScript = buildWindowsProvisionPowerShell();
    // Must NEVER contain backslash-escaped JSON quotes ("[\"C:\\...") that crash PowerShell parser
    expect(psScript).not.toContain('"[');
    expect(psScript).not.toContain('\\"');
    expect(psScript).toContain('[Console]::OutputEncoding = [System.Text.Encoding]::UTF8');
    expect(psScript).toContain('$env:LIFT_CDP_DIRS_JSON');

    const home = mkdtempSync(join(tmpdir(), 'lift-win-prov-'));
    const desktopDir = join(home, 'Desktop');
    const agyDir = join(home, '.antigravity');
    writeFileSync(join(home, '.keep'), '', 'utf8');
    const { mkdirSync, readFileSync } = await import('node:fs');
    mkdirSync(desktopDir, { recursive: true });
    mkdirSync(agyDir, { recursive: true });
    writeFileSync(join(agyDir, 'argv.json'), '{\n  "locale": "zh-tw"\n}\n', 'utf8');

    const calls: Array<{ file: string; args: string[]; env?: NodeJS.ProcessEnv }> = [];
    try {
      const res = await provisionCdpLaunch({
        enable: true,
        platform: 'win32',
        homeDir: home,
        appDataDir: join(home, 'AppData', 'Roaming'),
        execCommand: async (file, args, opts) => {
          calls.push({ file, args, env: opts.env });
          return {
            stdout: JSON.stringify(['C:\\Users\\王小明\\OneDrive\\桌面\\Antigravity.lnk']),
            stderr: '',
          };
        },
      });

      expect(res.ok).toBe(true);
      expect(calls).toHaveLength(1);
      expect(calls[0].args).toContain('-EncodedCommand');
      expect(calls[0].args).not.toContain('-Command');
      const encIdx = calls[0].args.indexOf('-EncodedCommand');
      const decoded = Buffer.from(calls[0].args[encIdx + 1], 'base64').toString('utf16le');
      expect(decoded).toBe(psScript);
      expect(JSON.parse(calls[0].env?.LIFT_CDP_DIRS_JSON ?? '[]')).toContain(desktopDir);
      expect(calls[0].env?.LIFT_CDP_ENABLE).toBe('1');
      expect(res.updatedTargets).toContain('C:\\Users\\王小明\\OneDrive\\桌面\\Antigravity.lnk');
      expect(res.updatedTargets).toContain(join(agyDir, 'argv.json'));
      expect(readFileSync(join(agyDir, 'argv.json'), 'utf8')).toContain('"remote-debugging-port": "0"');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('handles PowerShell execution failure gracefully without throwing unhandled HTTP 500 error', async () => {
    const home = mkdtempSync(join(tmpdir(), 'lift-win-prov-err-'));
    const { mkdirSync } = await import('node:fs');
    mkdirSync(join(home, 'Desktop'), { recursive: true });
    try {
      const res = await provisionCdpLaunch({
        enable: true,
        platform: 'win32',
        homeDir: home,
        appDataDir: join(home, 'AppData', 'Roaming'),
        execCommand: async () => {
          throw new Error('PowerShell blocked by group policy');
        },
      });
      expect(res.ok).toBe(false);
      expect(res.message).toContain('PowerShell blocked by group policy');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type CdpConnectionStatus = 'disabled' | 'connected' | 'unavailable' | 'reconnecting';

export function getDefaultElectronUserDataDirs(
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  if (platform === 'win32') {
    const appData = env.APPDATA || join(home, 'AppData', 'Roaming');
    const localAppData = env.LOCALAPPDATA || join(home, 'AppData', 'Local');
    return [
      join(appData, 'Antigravity'),
      join(localAppData, 'Antigravity'),
      join(appData, 'Antigravity IDE'),
    ];
  }
  if (platform === 'darwin') {
    return [
      join(home, 'Library', 'Application Support', 'Antigravity'),
      join(home, 'Library', 'Application Support', 'Antigravity IDE'),
    ];
  }
  return [
    join(home, '.config', 'Antigravity'),
    join(home, '.config', 'Antigravity IDE'),
  ];
}

export async function discoverDevToolsActivePorts(
  userDataDirs?: string[],
): Promise<number[]> {
  const dirs = userDataDirs ?? getDefaultElectronUserDataDirs();
  const ports: number[] = [];
  const seen = new Set<number>();
  for (const dir of dirs) {
    try {
      const raw = await readFile(join(dir, 'DevToolsActivePort'), 'utf8');
      const firstLine = raw.split(/\r?\n/)[0]?.trim() ?? '';
      const port = Number.parseInt(firstLine, 10);
      if (Number.isFinite(port) && port >= 1 && port <= 65535 && !seen.has(port)) {
        seen.add(port);
        ports.push(port);
      }
    } catch {
      // File missing or unreadable -> ignore
    }
  }
  return ports;
}

export type TopbarRpcHandler = (
  method: string,
  params: Record<string, unknown>,
) => Promise<unknown> | unknown;

export interface MinimalWebSocket {
  readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: string, listener: (ev: { data?: unknown }) => void): void;
  removeEventListener?(type: string, listener: (ev: { data?: unknown }) => void): void;
}

export interface TopbarBridgeOptions {
  cdpEnabled: boolean;
  port?: number;
  autoOpenOnNewChat?: boolean;
  probeTimeoutMs?: number;
  autoReconnect?: boolean;
  reconnectIntervalMs?: number;
  userDataDirs?: string[];
  onRpc?: TopbarRpcHandler;
  webSocketFactory?: (url: string) => MinimalWebSocket;
}

export interface TopbarBridgeState {
  status: CdpConnectionStatus;
  port: number;
  activePort?: number;
  autoOpenOnNewChat?: boolean;
  injected?: boolean;
  lastError?: string;
}

export interface TopbarMountOptions {
  autoOpenOnNewChat?: boolean;
  moreButtonSelectors?: string[];
  composerSelector?: string;
  onOpenSidecar?: () => void;
}

export interface TopbarMountHandle {
  mounted: boolean;
  isOpen(): boolean;
  open(): void;
  close(): void;
  onRouteChange(isBlankNewChat: boolean): void;
  unmount(): void;
}

export interface MinimalEvent {
  type: string;
  target?: unknown;
}

export interface MinimalElement {
  tagName: string;
  attributes: Map<string, string>;
  children: MinimalElement[];
  parentNode: MinimalElement | null;
  textContent: string;
  shadowRoot?: MinimalElement | null;
  style: Record<string, string>;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  appendChild(child: MinimalElement): MinimalElement;
  insertBefore(newNode: MinimalElement, refNode: MinimalElement | null): MinimalElement;
  remove(): void;
  contains?(node: unknown): boolean;
  addEventListener(type: string, fn: (ev: MinimalEvent) => void): void;
  removeEventListener(type: string, fn: (ev: MinimalEvent) => void): void;
  attachShadow?(init: { mode: 'open' | 'closed' }): MinimalElement;
}

export interface MinimalDocument {
  body: MinimalElement;
  createElement(tag: string): MinimalElement;
  querySelector(selector: string): MinimalElement | null;
  querySelectorAll(selector: string): MinimalElement[];
  addEventListener(type: string, fn: (ev: MinimalEvent) => void): void;
  removeEventListener(type: string, fn: (ev: MinimalEvent) => void): void;
}

export const DEFAULT_MORE_BUTTON_SELECTORS = [
  'button[aria-label="Additional Options"]',
  'button[aria-label="More options"]',
  'button[data-testid="more-options"]',
];

export const TOPBAR_RPC_BINDING = '__liftTopbarRpc';

export function mountLiftTopbar(
  doc: MinimalDocument,
  opts: TopbarMountOptions = {},
): TopbarMountHandle {
  const autoOpen = opts.autoOpenOnNewChat ?? true;
  const selectors = opts.moreButtonSelectors ?? DEFAULT_MORE_BUTTON_SELECTORS;

  // Idempotency guard: never inject duplicate buttons
  const existing = doc.querySelector('[data-lift-topbar-btn]');
  if (existing) {
    let openState = false;
    return {
      mounted: true,
      isOpen: () => openState,
      open: () => {
        openState = true;
      },
      close: () => {
        openState = false;
      },
      onRouteChange: (isBlankNewChat: boolean) => {
        if (isBlankNewChat && autoOpen) openState = true;
      },
      unmount: () => {
        existing.remove();
        doc.querySelector('[data-lift-topbar-popover]')?.remove();
      },
    };
  }

  let anchorBtn: MinimalElement | null = null;
  for (const sel of selectors) {
    anchorBtn = doc.querySelector(sel);
    if (anchorBtn) break;
  }

  // Missing 3-dot button selector: silent no-op without throwing
  if (!anchorBtn || !anchorBtn.parentNode) {
    return {
      mounted: false,
      isOpen: () => false,
      open: () => {},
      close: () => {},
      onRouteChange: () => {},
      unmount: () => {},
    };
  }

  const btn = doc.createElement('button');
  btn.setAttribute('data-lift-topbar-btn', 'true');
  btn.setAttribute('aria-label', 'Antigravity Lift');
  btn.textContent = 'Lift';
  anchorBtn.parentNode.insertBefore(btn, anchorBtn);

  // ShadowDOM popover host (zero external iframe, CSP-safe)
  const popoverHost = doc.createElement('div');
  popoverHost.setAttribute('data-lift-topbar-popover', 'true');
  popoverHost.style.display = 'none';
  if (typeof popoverHost.attachShadow === 'function') {
    const shadow = popoverHost.attachShadow({ mode: 'open' });
    const container = doc.createElement('div');
    container.setAttribute('data-lift-shadow-root', 'true');
    shadow.appendChild(container);
  }
  doc.body.appendChild(popoverHost);

  let opened = false;
  const open = () => {
    opened = true;
    popoverHost.style.display = 'block';
  };
  const close = () => {
    opened = false;
    popoverHost.style.display = 'none';
  };

  const onBtnClick = () => {
    if (opened) close();
    else open();
  };

  const onDocPointerDown = (ev: MinimalEvent) => {
    if (!opened) return;
    const target = ev.target;
    if (target === btn || target === popoverHost) return;
    if (typeof btn.contains === 'function' && btn.contains(target)) return;
    if (typeof popoverHost.contains === 'function' && popoverHost.contains(target)) return;
    close();
  };

  const onComposerInput = () => {
    if (opened) close();
  };

  btn.addEventListener('click', onBtnClick);
  doc.addEventListener('pointerdown', onDocPointerDown);

  const composer = opts.composerSelector ? doc.querySelector(opts.composerSelector) : doc.querySelector('textarea');
  composer?.addEventListener('input', onComposerInput);

  return {
    mounted: true,
    isOpen: () => opened,
    open,
    close,
    onRouteChange: (isBlankNewChat: boolean) => {
      if (isBlankNewChat && autoOpen) {
        open();
      }
    },
    unmount: () => {
      btn.removeEventListener('click', onBtnClick);
      doc.removeEventListener('pointerdown', onDocPointerDown);
      composer?.removeEventListener('input', onComposerInput);
      btn.remove();
      popoverHost.remove();
    },
  };
}

interface CdpTarget {
  type?: string;
  url?: string;
  title?: string;
  webSocketDebuggerUrl?: string;
}

export function buildTopbarInjectionScript(autoOpenOnNewChat: boolean): string {
  const selectorsJson = JSON.stringify([
    ...DEFAULT_MORE_BUTTON_SELECTORS,
    'button[aria-label*="More"]',
    'button[aria-label*="Options"]',
    'button[title*="More"]',
    'button[title*="Options"]',
  ]);
  const bindingName = JSON.stringify(TOPBAR_RPC_BINDING);
  return `(function(){
  if (window.__liftTopbarMounted) {
    window.__liftTopbarAutoOpen = ${autoOpenOnNewChat ? 'true' : 'false'};
    return 'already-mounted';
  }
  window.__liftTopbarMounted = true;
  window.__liftTopbarAutoOpen = ${autoOpenOnNewChat ? 'true' : 'false'};
  var pending = new Map();
  var nextId = 1;
  window.__liftTopbarRpcResolve = function(id, res, err) {
    var entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (err) entry.reject(new Error(String(err)));
    else entry.resolve(res);
  };
  function rpc(method, params) {
    return new Promise(function(resolve, reject) {
      var fn = window[${bindingName}];
      if (typeof fn !== 'function') {
        reject(new Error('CDP binding unavailable'));
        return;
      }
      var id = nextId++;
      pending.set(id, { resolve: resolve, reject: reject });
      try {
        fn(JSON.stringify({ id: id, method: method, params: params || {} }));
      } catch (e) {
        pending.delete(id);
        reject(e);
      }
    });
  }
  var selectors = ${selectorsJson};
  function findAnchor() {
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (el && el.parentNode) return el;
    }
    return null;
  }
  var opened = false;
  var btn = null;
  var host = null;
  var bodyEl = null;
  function renderPopover(state) {
    if (!bodyEl) return;
    bodyEl.textContent = '';
    if (!state || state.error) {
      var errDiv = document.createElement('div');
      errDiv.className = 'muted';
      errDiv.textContent = (state && state.error) || 'Lift Switcher ready';
      bodyEl.appendChild(errDiv);
      return;
    }
    var items = [].concat(
      (state.skills || []).map(function(s){ return { kind: 'skill', name: s.name, enabled: s.enabled !== false }; }),
      (state.mcps || []).map(function(m){ return { kind: 'mcp', name: m.name, enabled: m.enabled !== false }; })
    );
    if (items.length === 0) {
      var emptyDiv = document.createElement('div');
      emptyDiv.className = 'muted';
      emptyDiv.textContent = 'No capabilities found';
      bodyEl.appendChild(emptyDiv);
      return;
    }
    items.slice(0, 30).forEach(function(item) {
      var row = document.createElement('label');
      row.className = 'row';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = item.enabled;
      cb.addEventListener('change', function() {
        rpc('toggle', { kind: item.kind, name: item.name, enabled: cb.checked }).catch(function(){});
      });
      var tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = item.kind.toUpperCase();
      var nameSpan = document.createElement('span');
      nameSpan.className = 'name';
      nameSpan.textContent = item.name;
      row.appendChild(cb);
      row.appendChild(tag);
      row.appendChild(nameSpan);
      bodyEl.appendChild(row);
    });
  }
  function positionPopover() {
    if (!btn || !host) return;
    var rect = btn.getBoundingClientRect();
    host.style.top = Math.max(8, rect.bottom + 6) + 'px';
    host.style.right = Math.max(8, window.innerWidth - rect.right) + 'px';
  }
  function openPopover() {
    if (!host) return;
    opened = true;
    positionPopover();
    host.style.display = 'block';
    rpc('state', {}).then(renderPopover).catch(function(e){ renderPopover({ error: e.message }); });
  }
  function closePopover() {
    if (!host) return;
    opened = false;
    host.style.display = 'none';
  }
  function tryMount() {
    if (document.querySelector('[data-lift-topbar-btn]')) return true;
    var anchor = findAnchor();
    if (!anchor || !anchor.parentNode) return false;
    btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-lift-topbar-btn', 'true');
    btn.setAttribute('aria-label', 'Antigravity Lift');
    btn.textContent = 'Lift';
    btn.style.cssText = 'display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 8px;margin-right:4px;border-radius:6px;border:1px solid rgba(128,128,128,0.35);background:rgba(128,128,128,0.12);color:inherit;font-size:12px;font-weight:600;cursor:pointer;';
    anchor.parentNode.insertBefore(btn, anchor);
    host = document.createElement('div');
    host.setAttribute('data-lift-topbar-popover', 'true');
    host.style.cssText = 'position:fixed;z-index:2147483647;display:none;';
    var shadow = host.attachShadow({ mode: 'open' });
    var style = document.createElement('style');
    style.textContent = ':host{font-family:system-ui,sans-serif}.panel{width:280px;max-height:360px;overflow:auto;background:#1e1e24;color:#f3f4f6;border:1px solid rgba(255,255,255,0.14);border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,0.4);padding:10px;font-size:12px}.hdr{font-weight:600;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center}.row{display:flex;align-items:center;gap:6px;padding:4px 2px;cursor:pointer}.tag{font-size:10px;opacity:0.75;border:1px solid rgba(255,255,255,0.2);border-radius:4px;padding:1px 4px}.name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.muted{opacity:0.7;padding:6px 0}';
    var panel = document.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('data-lift-shadow-root', 'true');
    var hdr = document.createElement('div');
    hdr.className = 'hdr';
    hdr.textContent = 'Antigravity Lift';
    bodyEl = document.createElement('div');
    panel.appendChild(hdr);
    panel.appendChild(bodyEl);
    shadow.appendChild(style);
    shadow.appendChild(panel);
    document.body.appendChild(host);
    btn.addEventListener('click', function(ev) {
      ev.stopPropagation();
      if (opened) closePopover();
      else openPopover();
    });
    document.addEventListener('pointerdown', function(ev) {
      if (!opened) return;
      if (ev.target === btn || ev.target === host || (btn && btn.contains(ev.target)) || (host && host.contains(ev.target))) return;
      closePopover();
    });
    document.addEventListener('input', function(ev) {
      if (opened && ev.target && ev.target.tagName === 'TEXTAREA') closePopover();
    }, true);
    return true;
  }
  if (!tryMount() && typeof MutationObserver === 'function' && document.body) {
    var obs = new MutationObserver(function() {
      if (tryMount()) obs.disconnect();
    });
    obs.observe(document.body, { childList: true, subtree: true });
    window.__liftTopbarObserver = obs;
  }
  window.__liftTopbarUnmount = function() {
    if (window.__liftTopbarObserver) {
      try { window.__liftTopbarObserver.disconnect(); } catch (e) {}
    }
    var b = document.querySelector('[data-lift-topbar-btn]');
    if (b) b.remove();
    var p = document.querySelector('[data-lift-topbar-popover]');
    if (p) p.remove();
    window.__liftTopbarMounted = false;
  };
  return 'mounted';
})();`;
}

export class TopbarBridge {
  private readonly cdpEnabled: boolean;
  private readonly port: number;
  private readonly autoOpenOnNewChat: boolean;
  private readonly probeTimeoutMs: number;
  private readonly autoReconnect: boolean;
  private readonly reconnectIntervalMs: number;
  private readonly userDataDirs?: string[];
  private readonly onRpc?: TopbarRpcHandler;
  private readonly webSocketFactory?: (url: string) => MinimalWebSocket;
  private status: CdpConnectionStatus = 'disabled';
  private activePort?: number;
  private injected = false;
  private lastError?: string;
  private ws: MinimalWebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setInterval> | null = null;
  private cdpMsgId = 1;

  constructor(opts: TopbarBridgeOptions) {
    this.cdpEnabled = Boolean(opts.cdpEnabled);
    this.port = opts.port ?? 9222;
    this.autoOpenOnNewChat = opts.autoOpenOnNewChat ?? true;
    this.probeTimeoutMs = opts.probeTimeoutMs ?? 800;
    this.autoReconnect = Boolean(opts.autoReconnect);
    this.reconnectIntervalMs = opts.reconnectIntervalMs ?? 5000;
    this.userDataDirs = opts.userDataDirs;
    this.onRpc = opts.onRpc;
    this.webSocketFactory = opts.webSocketFactory;
    this.status = this.cdpEnabled ? 'unavailable' : 'disabled';
  }

  private ensureReconnectTimer(): void {
    if (!this.autoReconnect || !this.cdpEnabled || this.reconnectTimer) return;
    this.reconnectTimer = setInterval(() => {
      if (this.status !== 'connected') {
        void this.probeOnce().catch(() => {});
      }
    }, this.reconnectIntervalMs);
    if (typeof this.reconnectTimer.unref === 'function') {
      this.reconnectTimer.unref();
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearInterval(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private sendCdpCommand(ws: MinimalWebSocket, method: string, params: Record<string, unknown> = {}): number {
    const id = this.cdpMsgId++;
    ws.send(JSON.stringify({ id, method, params }));
    return id;
  }

  private async attachToTarget(wsUrl: string): Promise<boolean> {
    const createWs =
      this.webSocketFactory ??
      (typeof globalThis.WebSocket === 'function'
        ? (url: string) => new globalThis.WebSocket(url) as unknown as MinimalWebSocket
        : undefined);
    if (!createWs) return false;

    const ws = createWs(wsUrl);
    this.ws = ws;

    return new Promise<boolean>((resolvePromise) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolvePromise(ok);
      };
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        finish(false);
      }, this.probeTimeoutMs);

      ws.addEventListener('open', () => {
        try {
          const script = buildTopbarInjectionScript(this.autoOpenOnNewChat);
          this.sendCdpCommand(ws, 'Runtime.enable');
          this.sendCdpCommand(ws, 'Page.enable');
          this.sendCdpCommand(ws, 'Runtime.addBinding', { name: TOPBAR_RPC_BINDING });
          this.sendCdpCommand(ws, 'Page.addScriptToEvaluateOnNewDocument', { source: script });
          this.sendCdpCommand(ws, 'Runtime.evaluate', { expression: script });
          this.injected = true;
          finish(true);
        } catch (err) {
          this.lastError = err instanceof Error ? err.message : String(err);
          finish(false);
        }
      });

      ws.addEventListener('message', (ev) => {
        try {
          const raw = typeof ev.data === 'string' ? ev.data : String(ev.data ?? '');
          const msg = JSON.parse(raw) as {
            method?: string;
            params?: { name?: string; payload?: string };
          };
          if (msg.method !== 'Runtime.bindingCalled' || msg.params?.name !== TOPBAR_RPC_BINDING) {
            return;
          }
          const req = JSON.parse(String(msg.params.payload ?? '{}')) as {
            id?: number;
            method?: string;
            params?: Record<string, unknown>;
          };
          if (typeof req.id !== 'number' || typeof req.method !== 'string') return;
          const rpcId = req.id;
          Promise.resolve(
            this.onRpc ? this.onRpc(req.method, req.params ?? {}) : { ok: true },
          )
            .then((result) => {
              if (this.ws === ws && ws.readyState === 1) {
                this.sendCdpCommand(ws, 'Runtime.evaluate', {
                  expression: `window.__liftTopbarRpcResolve && window.__liftTopbarRpcResolve(${rpcId}, ${JSON.stringify(result)}, null);`,
                });
              }
            })
            .catch((err) => {
              const errMsg = err instanceof Error ? err.message : String(err);
              if (this.ws === ws && ws.readyState === 1) {
                this.sendCdpCommand(ws, 'Runtime.evaluate', {
                  expression: `window.__liftTopbarRpcResolve && window.__liftTopbarRpcResolve(${rpcId}, null, ${JSON.stringify(errMsg)});`,
                });
              }
            });
        } catch {
          // Ignore malformed CDP events
        }
      });

      ws.addEventListener('error', () => {
        finish(false);
      });

      ws.addEventListener('close', () => {
        if (this.ws === ws) {
          this.ws = null;
          this.injected = false;
          if (this.cdpEnabled && settled) {
            this.status = 'unavailable';
          }
        }
        finish(false);
      });
    });
  }

  private async probePort(port: number): Promise<{ ok: boolean; targets?: CdpTarget[]; error?: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.probeTimeoutMs);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: controller.signal,
      });
      if (!res.ok) {
        return { ok: false, error: `HTTP ${res.status}` };
      }
      const targets = (await res.json().catch(() => [])) as CdpTarget[];
      return { ok: true, targets };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      clearTimeout(timer);
    }
  }

  private async probeOnce(): Promise<CdpConnectionStatus> {
    const discovered = await discoverDevToolsActivePorts(this.userDataDirs);
    const candidates: number[] = [];
    const seen = new Set<number>();
    for (const p of [...discovered, this.port]) {
      if (p >= 1 && p <= 65535 && !seen.has(p)) {
        seen.add(p);
        candidates.push(p);
      }
    }

    let lastErr = 'No active CDP port found';
    for (const candidatePort of candidates) {
      const probe = await this.probePort(candidatePort);
      if (!probe.ok) {
        lastErr = probe.error ?? lastErr;
        continue;
      }
      const targets = probe.targets ?? [];
      const pageTarget = Array.isArray(targets)
        ? targets.find(
            (t) =>
              t?.type === 'page' &&
              typeof t.webSocketDebuggerUrl === 'string' &&
              !String(t.url ?? '').startsWith('devtools://') &&
              !String(t.url ?? '').startsWith('sidecar://'),
          ) ??
          targets.find(
            (t) => t?.type === 'page' && typeof t.webSocketDebuggerUrl === 'string',
          )
        : undefined;

      if (pageTarget?.webSocketDebuggerUrl) {
        await this.attachToTarget(pageTarget.webSocketDebuggerUrl);
      }

      this.activePort = candidatePort;
      this.status = 'connected';
      this.lastError = undefined;
      return this.status;
    }

    this.activePort = undefined;
    this.status = 'unavailable';
    this.injected = false;
    this.lastError = lastErr;
    return this.status;
  }

  async start(): Promise<CdpConnectionStatus> {
    if (!this.cdpEnabled) {
      await this.stop();
      this.status = 'disabled';
      this.lastError = undefined;
      return this.status;
    }

    const result = await this.probeOnce();
    this.ensureReconnectTimer();
    return result;
  }

  getStatus(): TopbarBridgeState {
    return {
      status: this.status,
      port: this.port,
      ...(this.activePort ? { activePort: this.activePort } : {}),
      autoOpenOnNewChat: this.autoOpenOnNewChat,
      injected: this.injected,
      ...(this.lastError ? { lastError: this.lastError } : {}),
    };
  }

  async stop(): Promise<void> {
    this.clearReconnectTimer();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        if (ws.readyState === 1) {
          this.sendCdpCommand(ws, 'Runtime.evaluate', {
            expression: 'window.__liftTopbarUnmount && window.__liftTopbarUnmount();',
          });
        }
      } catch {
        // ignore
      }
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    this.activePort = undefined;
    this.injected = false;
    this.status = this.cdpEnabled ? 'unavailable' : 'disabled';
  }
}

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
  'button[aria-label="More Actions..."]',
  'button[data-testid="more-options"]',
  '[role="button"][aria-label="Additional Options"]',
  '[role="button"][aria-label="More options"]',
  '[role="button"][aria-label="More Actions..."]',
  '[role="button"][aria-label*="More"]',
  '[role="button"][aria-label*="Options"]',
  '[role="button"][aria-label*="更多"]',
  'button[aria-label*="更多"]',
  '.codicon-ellipsis',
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
    'button[title*="更多"]',
    '[role="button"][title*="More"]',
    '[role="button"][title*="Options"]',
    '[role="button"][title*="更多"]',
  ]);
  const bindingName = JSON.stringify(TOPBAR_RPC_BINDING);
  return `(function(){
  window.__liftTopbarAutoOpen = ${autoOpenOnNewChat ? 'true' : 'false'};
  if (window.__liftTopbarMounted) {
    if (typeof window.__liftTopbarEnsureMount === 'function') {
      window.__liftTopbarEnsureMount();
    }
    return 'already-mounted';
  }
  window.__liftTopbarMounted = true;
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
  function normalizeAnchorTarget(el) {
    if (!el) return null;
    var cur = el;
    if (cur.tagName !== 'BUTTON' && cur.getAttribute && cur.getAttribute('role') !== 'button') {
      var parentBtn = cur.closest ? cur.closest('button, [role="button"]') : null;
      if (parentBtn) cur = parentBtn;
    }
    if (cur.parentElement && cur.parentElement.tagName === 'LI' && cur.parentElement.parentNode) {
      return cur.parentElement;
    }
    return cur;
  }
  function findAnchor() {
    var candidates = [];
    for (var i = 0; i < selectors.length; i++) {
      var list = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < list.length; j++) {
        var norm = normalizeAnchorTarget(list[j]);
        if (norm && norm.parentNode && candidates.indexOf(norm) === -1) {
          candidates.push(norm);
        }
      }
    }
    if (candidates.length === 0) return null;
    var visible = candidates.filter(function(el) {
      if (typeof el.getBoundingClientRect !== 'function') return true;
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    var pool = visible.length > 0 ? visible : candidates;
    pool.sort(function(a, b) {
      if (typeof a.getBoundingClientRect !== 'function' || typeof b.getBoundingClientRect !== 'function') return 0;
      var ra = a.getBoundingClientRect();
      var rb = b.getBoundingClientRect();
      var aTopBand = ra.top <= 120 ? 0 : 1;
      var bTopBand = rb.top <= 120 ? 0 : 1;
      if (aTopBand !== bTopBand) return aTopBand - bTopBand;
      if (Math.abs(ra.top - rb.top) > 16) return ra.top - rb.top;
      return rb.right - ra.right;
    });
    return pool[0] || null;
  }
  var opened = false;
  var btn = null;
  var host = null;
  var bodyEl = null;
  var budgetTextEl = null;
  var budgetFillEl = null;
  var footerEl = null;
  var lastAutoOpenedKey = '';

  function makeSegGroup(options, activeVal, onSelect) {
    var grp = document.createElement('div');
    grp.className = 'seg';
    options.forEach(function(opt) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-btn' + (activeVal === opt ? ' active-' + opt : '');
      b.textContent = opt;
      b.addEventListener('click', function(ev) {
        ev.stopPropagation();
        if (activeVal !== opt) onSelect(opt);
      });
      grp.appendChild(b);
    });
    return grp;
  }

  function renderItemRow(item, kind, modes) {
    var row = document.createElement('div');
    row.className = 'row';
    var left = document.createElement('div');
    left.className = 'row-left';
    var tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = item.scope === 'project' ? '專案' : kind.toUpperCase();
    var nameSpan = document.createElement('span');
    nameSpan.className = 'name';
    nameSpan.title = item.name;
    nameSpan.textContent = item.name;
    left.appendChild(tag);
    left.appendChild(nameSpan);
    var seg = makeSegGroup(modes, item.state, function(nextVal) {
      rpc('toggle', { kind: kind, id: item.id, value: nextVal })
        .then(renderPopover)
        .catch(function(e){ renderPopover({ error: e.message }); });
    });
    row.appendChild(left);
    row.appendChild(seg);
    return row;
  }

  function renderPopover(state) {
    if (!bodyEl) return;
    bodyEl.textContent = '';
    if (footerEl) footerEl.textContent = '';
    if (!state || state.error) {
      var errDiv = document.createElement('div');
      errDiv.className = 'muted';
      errDiv.textContent = (state && state.error) || 'Lift Switcher ready';
      bodyEl.appendChild(errDiv);
      return;
    }
    var used = typeof state.budgetTokens === 'number' ? state.budgetTokens : 0;
    var cap = typeof state.budgetCap === 'number' && state.budgetCap > 0 ? state.budgetCap : 20000;
    var pct = Math.min(100, Math.round((used / cap) * 100));
    if (budgetTextEl) {
      budgetTextEl.textContent = '~' + used.toLocaleString() + ' / ' + cap.toLocaleString() + ' (' + pct + '%)';
    }
    if (budgetFillEl) {
      budgetFillEl.style.width = pct + '%';
      budgetFillEl.style.background = pct > 85 ? '#ff6b8b' : pct > 60 ? '#f5b942' : '#3dd68c';
    }

    var skills = Array.isArray(state.skills) ? state.skills : [];
    var plugins = Array.isArray(state.plugins) ? state.plugins : [];
    var mcps = Array.isArray(state.mcps) ? state.mcps : [];

    if (skills.length === 0 && plugins.length === 0 && mcps.length === 0) {
      var emptyDiv = document.createElement('div');
      emptyDiv.className = 'muted';
      emptyDiv.textContent = '尚無可管理的擴充能力';
      bodyEl.appendChild(emptyDiv);
      return;
    }

    if (skills.length > 0) {
      var skHdr = document.createElement('div');
      skHdr.className = 'sec-hdr';
      skHdr.textContent = 'Skills (' + skills.length + ')';
      bodyEl.appendChild(skHdr);
      skills.forEach(function(s) {
        bodyEl.appendChild(renderItemRow(s, 'skill', ['auto', 'manual', 'off']));
      });
    }

    if (plugins.length > 0) {
      var plHdr = document.createElement('div');
      plHdr.className = 'sec-hdr';
      plHdr.textContent = 'Plugins (' + plugins.length + ')';
      bodyEl.appendChild(plHdr);
      plugins.forEach(function(p) {
        bodyEl.appendChild(renderItemRow(p, 'plugin', ['on', 'off']));
        (p.bundledSkills || []).forEach(function(bs) {
          var sub = renderItemRow(bs, 'skill', ['auto', 'manual', 'off']);
          sub.style.paddingLeft = '12px';
          bodyEl.appendChild(sub);
        });
        (p.bundledMcps || []).forEach(function(bm) {
          var subM = renderItemRow(bm, 'mcp', ['on', 'off']);
          subM.style.paddingLeft = '12px';
          bodyEl.appendChild(subM);
        });
      });
    }

    if (mcps.length > 0) {
      var mcpHdr = document.createElement('div');
      mcpHdr.className = 'sec-hdr';
      mcpHdr.textContent = 'MCP 伺服器 (' + mcps.length + ')';
      bodyEl.appendChild(mcpHdr);
      mcps.forEach(function(m) {
        bodyEl.appendChild(renderItemRow(m, 'mcp', ['on', 'off']));
      });
    }

    if (state.isDirty && footerEl) {
      var resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'ftr-btn';
      resetBtn.textContent = '重設為預設';
      resetBtn.addEventListener('click', function() {
        rpc('resetDefault', {}).then(renderPopover).catch(function(){});
      });
      var applyBtn = document.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'ftr-btn primary';
      applyBtn.textContent = '套用為預設';
      applyBtn.addEventListener('click', function() {
        rpc('applyDefault', {}).then(renderPopover).catch(function(){});
      });
      footerEl.appendChild(resetBtn);
      footerEl.appendChild(applyBtn);
    }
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
  function ensurePopoverHost() {
    if (host && document.body && document.body.contains(host)) return;
    host = document.createElement('div');
    host.setAttribute('data-lift-topbar-popover', 'true');
    host.style.cssText = 'position:fixed;z-index:2147483647;display:none;';
    var shadow = host.attachShadow({ mode: 'open' });
    var style = document.createElement('style');
    style.textContent = ':host{font-family:system-ui,-apple-system,sans-serif}.panel{width:330px;max-height:440px;display:flex;flex-direction:column;background:#171a23;color:#e6e9f2;border:1px solid #2a3040;border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,0.45);font-size:12px;overflow:hidden}.hdr{padding:9px 11px;border-bottom:1px solid #2a3040;background:#1e222e}.hdr-top{display:flex;justify-content:space-between;align-items:center;font-weight:600;margin-bottom:5px}.track{height:5px;background:#262c3d;border-radius:999px;overflow:hidden}.fill{height:100%;width:0%;background:#3dd68c;transition:width .18s ease}.body{padding:6px 10px;overflow-y:auto;max-height:330px}.sec-hdr{font-size:10px;font-weight:700;text-transform:uppercase;color:#9aa3b2;padding:6px 0 3px;border-bottom:1px solid rgba(255,255,255,0.06);margin-top:4px}.row{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 0}.row-left{display:flex;align-items:center;gap:5px;min-width:0;flex:1}.tag{font-size:10px;opacity:0.8;border:1px solid rgba(255,255,255,0.18);border-radius:4px;padding:0 4px;flex-shrink:0}.name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.seg{display:inline-flex;border:1px solid #353d54;border-radius:5px;overflow:hidden;flex-shrink:0}.seg-btn{border:none;background:transparent;color:#9aa4b8;font-size:10px;padding:2px 6px;cursor:pointer}.seg-btn.active-auto{background:#f5b942;color:#0f1117;font-weight:700}.seg-btn.active-manual{background:#3dd68c;color:#0f1117;font-weight:700}.seg-btn.active-on{background:#6d8cff;color:#fff;font-weight:700}.seg-btn.active-off{background:#ff6b8b;color:#0f1117;font-weight:700}.ftr{display:flex;justify-content:space-between;gap:6px;padding:7px 10px;border-top:1px solid #2a3040;background:#1e222e}.ftr:empty{display:none}.ftr-btn{border:1px solid #39425c;background:transparent;color:#cbd5e8;border-radius:6px;padding:3px 8px;font-size:11px;cursor:pointer}.ftr-btn.primary{background:#6d8cff;border-color:#6d8cff;color:#fff;font-weight:600}.muted{opacity:0.75;padding:8px 0}';
    var panel = document.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('data-lift-shadow-root', 'true');
    var hdr = document.createElement('div');
    hdr.className = 'hdr';
    var hdrTop = document.createElement('div');
    hdrTop.className = 'hdr-top';
    var titleSpan = document.createElement('span');
    titleSpan.textContent = 'Antigravity Lift · Context 預算';
    budgetTextEl = document.createElement('span');
    budgetTextEl.textContent = '0 / 20,000';
    hdrTop.appendChild(titleSpan);
    hdrTop.appendChild(budgetTextEl);
    var track = document.createElement('div');
    track.className = 'track';
    budgetFillEl = document.createElement('div');
    budgetFillEl.className = 'fill';
    track.appendChild(budgetFillEl);
    hdr.appendChild(hdrTop);
    hdr.appendChild(track);
    bodyEl = document.createElement('div');
    bodyEl.className = 'body';
    footerEl = document.createElement('div');
    footerEl.className = 'ftr';
    panel.appendChild(hdr);
    panel.appendChild(bodyEl);
    panel.appendChild(footerEl);
    shadow.appendChild(style);
    shadow.appendChild(panel);
    document.body.appendChild(host);
  }

  function checkBlankChatAutoOpen() {
    if (!window.__liftTopbarAutoOpen || !btn || !host) return;
    var ta = document.querySelector('textarea');
    if (!ta || ta.value) return;
    var key = String(location.href || '') + '::' + String(document.title || '');
    if (key === lastAutoOpenedKey) return;
    var hasMessages = Boolean(
      document.querySelector('[data-message-id], .chat-message, .conversation-turn, [data-testid*="message"]')
    );
    if (!hasMessages) {
      lastAutoOpenedKey = key;
      openPopover();
    }
  }

  function tryMount() {
    if (!document.body) return false;
    var existingBtn = document.querySelector('[data-lift-topbar-btn]');
    if (existingBtn) {
      btn = existingBtn;
      ensurePopoverHost();
      return true;
    }
    var anchor = findAnchor();
    if (!anchor || !anchor.parentNode) return false;
    ensurePopoverHost();
    btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-lift-topbar-btn', 'true');
    btn.setAttribute('aria-label', 'Antigravity Lift');
    btn.textContent = 'Lift';
    btn.style.cssText = 'display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;margin:0 4px;border-radius:6px;border:1px solid rgba(128,128,128,0.35);background:rgba(128,128,128,0.14);color:inherit;font-size:11px;font-weight:600;cursor:pointer;vertical-align:middle;flex-shrink:0;';
    anchor.parentNode.insertBefore(btn, anchor);
    btn.addEventListener('click', function(ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (opened) closePopover();
      else openPopover();
    });
    checkBlankChatAutoOpen();
    return true;
  }

  document.addEventListener('pointerdown', function(ev) {
    if (!opened) return;
    if (ev.target === btn || ev.target === host || (btn && btn.contains(ev.target)) || (host && host.contains(ev.target))) return;
    closePopover();
  });
  document.addEventListener('input', function(ev) {
    if (opened && ev.target && ev.target.tagName === 'TEXTAREA') closePopover();
  }, true);

  window.__liftTopbarEnsureMount = tryMount;
  tryMount();

  if (typeof MutationObserver === 'function' && document.body) {
    var scheduled = false;
    var obs = new MutationObserver(function() {
      if (scheduled) return;
      scheduled = true;
      setTimeout(function() {
        scheduled = false;
        if (!window.__liftTopbarMounted) return;
        if (!document.querySelector('[data-lift-topbar-btn]')) {
          tryMount();
        } else {
          checkBlankChatAutoOpen();
        }
      }, 120);
    });
    obs.observe(document.body, { childList: true, subtree: true });
    window.__liftTopbarObserver = obs;
  }
  window.__liftTopbarUnmount = function() {
    window.__liftTopbarMounted = false;
    if (window.__liftTopbarObserver) {
      try { window.__liftTopbarObserver.disconnect(); } catch (e) {}
      window.__liftTopbarObserver = null;
    }
    var b = document.querySelector('[data-lift-topbar-btn]');
    if (b) b.remove();
    var p = document.querySelector('[data-lift-topbar-popover]');
    if (p) p.remove();
  };
  return document.querySelector('[data-lift-topbar-btn]') ? 'mounted' : 'observer-waiting';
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
      if (this.status !== 'connected' || !this.injected) {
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

  private closeCurrentSocket(): void {
    const prev = this.ws;
    this.ws = null;
    if (prev) {
      try {
        prev.close();
      } catch {
        // ignore
      }
    }
  }

  private async attachToTarget(wsUrl: string): Promise<boolean> {
    const createWs =
      this.webSocketFactory ??
      (typeof globalThis.WebSocket === 'function'
        ? (url: string) => new globalThis.WebSocket(url) as unknown as MinimalWebSocket
        : undefined);
    if (!createWs) return false;

    this.closeCurrentSocket();
    const ws = createWs(wsUrl);
    this.ws = ws;

    return new Promise<boolean>((resolvePromise) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!ok && this.ws === ws) {
          this.ws = null;
          this.injected = false;
        }
        resolvePromise(ok);
      };
      const timer = setTimeout(() => {
        this.lastError = 'CDP WebSocket attach timed out';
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
        this.lastError = 'CDP WebSocket connection error';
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
    let reachablePort: number | undefined;

    for (const candidatePort of candidates) {
      const probe = await this.probePort(candidatePort);
      if (!probe.ok) {
        lastErr = probe.error ?? lastErr;
        continue;
      }
      reachablePort = candidatePort;
      const targets = Array.isArray(probe.targets) ? probe.targets : [];
      const pageTargets = targets
        .filter(
          (t) =>
            t?.type === 'page' &&
            typeof t.webSocketDebuggerUrl === 'string' &&
            !String(t.url ?? '').startsWith('devtools://') &&
            !String(t.url ?? '').startsWith('sidecar://') &&
            !String(t.url ?? '').startsWith('chrome-extension://'),
        )
        .sort((a, b) => {
          const ua = String(a.url ?? '');
          const ub = String(b.url ?? '');
          const aBlank = ua === '' || ua === 'about:blank' ? 1 : 0;
          const bBlank = ub === '' || ub === 'about:blank' ? 1 : 0;
          return aBlank - bBlank;
        });

      for (const target of pageTargets) {
        if (!target.webSocketDebuggerUrl) continue;
        const attached = await this.attachToTarget(target.webSocketDebuggerUrl);
        if (attached) {
          this.activePort = candidatePort;
          this.status = 'connected';
          this.lastError = undefined;
          return this.status;
        }
      }

      lastErr =
        pageTargets.length === 0
          ? 'Waiting for Antigravity main window target'
          : (this.lastError ?? 'Failed to attach to CDP page target');
    }

    this.injected = false;
    this.lastError = lastErr;
    if (reachablePort !== undefined) {
      this.activePort = reachablePort;
      this.status = 'reconnecting';
      return this.status;
    }

    this.activePort = undefined;
    this.status = 'unavailable';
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

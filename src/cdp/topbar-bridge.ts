export type CdpConnectionStatus = 'disabled' | 'connected' | 'unavailable' | 'reconnecting';

export interface TopbarBridgeOptions {
  cdpEnabled: boolean;
  port?: number;
  autoOpenOnNewChat?: boolean;
  probeTimeoutMs?: number;
}

export interface TopbarBridgeState {
  status: CdpConnectionStatus;
  port: number;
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

export class TopbarBridge {
  private readonly cdpEnabled: boolean;
  private readonly port: number;
  private readonly probeTimeoutMs: number;
  private status: CdpConnectionStatus = 'disabled';
  private lastError?: string;

  constructor(opts: TopbarBridgeOptions) {
    this.cdpEnabled = Boolean(opts.cdpEnabled);
    this.port = opts.port ?? 9222;
    this.probeTimeoutMs = opts.probeTimeoutMs ?? 800;
    this.status = this.cdpEnabled ? 'unavailable' : 'disabled';
  }

  async start(): Promise<CdpConnectionStatus> {
    if (!this.cdpEnabled) {
      this.status = 'disabled';
      this.lastError = undefined;
      return this.status;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.probeTimeoutMs);
    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/json/list`, {
        signal: controller.signal,
      });
      if (!res.ok) {
        this.status = 'unavailable';
        this.lastError = `HTTP ${res.status}`;
        return this.status;
      }
      this.status = 'connected';
      this.lastError = undefined;
      return this.status;
    } catch (err) {
      this.status = 'unavailable';
      this.lastError = err instanceof Error ? err.message : String(err);
      return this.status;
    } finally {
      clearTimeout(timer);
    }
  }

  getStatus(): TopbarBridgeState {
    return {
      status: this.status,
      port: this.port,
      ...(this.lastError ? { lastError: this.lastError } : {}),
    };
  }

  async stop(): Promise<void> {
    this.status = this.cdpEnabled ? 'unavailable' : 'disabled';
  }
}

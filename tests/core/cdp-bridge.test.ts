import { describe, it, expect } from 'vitest';
import {
  mountLiftTopbar,
  TopbarBridge,
  type MinimalDocument,
  type MinimalElement,
  type MinimalEvent,
} from '../../src/cdp/topbar-bridge.js';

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

  function match(el: MinimalElement, selector: string): boolean {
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
      const all: MinimalElement[] = [];
      walk(body, all);
      return all.filter((el) => match(el, selector));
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
});

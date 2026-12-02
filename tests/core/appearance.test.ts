import { describe, expect, it } from 'vitest';
import { applyAppearanceAttributes } from '../../web/src/appearance.js';

describe('Appearance attribute helper', () => {
  function makeMockElement() {
    const attrs = new Map<string, string>();
    return {
      attrs,
      setAttribute(name: string, value: string) {
        attrs.set(name, value);
      },
      removeAttribute(name: string) {
        attrs.delete(name);
      },
    };
  }

  it('syncs hostAppearance when theme is auto, or clears attributes if no hostAppearance', () => {
    const el = makeMockElement();
    el.setAttribute('data-theme', 'light');
    el.setAttribute('data-font-size', 'lg');

    applyAppearanceAttributes(el, 'auto', 'lg');
    expect(el.attrs.has('data-theme')).toBe(false);
    expect(el.attrs.has('data-font-size')).toBe(false);

    applyAppearanceAttributes(el, 'auto', 'md', { theme: 'light', fontSize: 16 });
    expect(el.attrs.get('data-theme')).toBe('light');
    expect(el.attrs.get('data-font-size')).toBe('lg');

    applyAppearanceAttributes(el, 'auto', 'md', { theme: 'dark', fontSize: 12 });
    expect(el.attrs.get('data-theme')).toBe('dark');
    expect(el.attrs.get('data-font-size')).toBe('sm');
  });

  it('sets data-theme and data-font-size when theme is light or dark', () => {
    const el = makeMockElement();
    applyAppearanceAttributes(el, 'light', 'sm', { theme: 'dark', fontSize: 16 });
    expect(el.attrs.get('data-theme')).toBe('light');
    expect(el.attrs.get('data-font-size')).toBe('sm');

    applyAppearanceAttributes(el, 'dark', 'lg');
    expect(el.attrs.get('data-theme')).toBe('dark');
    expect(el.attrs.get('data-font-size')).toBe('lg');
  });
});

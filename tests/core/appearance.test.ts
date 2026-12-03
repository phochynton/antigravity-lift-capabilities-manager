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

  it('removes data-theme and data-font-size when theme and fontSize are auto without hostAppearance', () => {
    const el = makeMockElement();
    el.setAttribute('data-theme', 'light');
    el.setAttribute('data-fallback-theme', 'light');
    el.setAttribute('data-font-size', 'lg');

    applyAppearanceAttributes(el, 'auto', 'auto');
    expect(el.attrs.has('data-theme')).toBe(false);
    expect(el.attrs.has('data-fallback-theme')).toBe(false);
    expect(el.attrs.has('data-font-size')).toBe(false);
  });

  it('sets data-theme and data-font-size (and removes data-fallback-theme) when theme is light or dark', () => {
    const el = makeMockElement();
    el.setAttribute('data-fallback-theme', 'dark');
    applyAppearanceAttributes(el, 'light', 'sm');
    expect(el.attrs.get('data-theme')).toBe('light');
    expect(el.attrs.has('data-fallback-theme')).toBe(false);
    expect(el.attrs.get('data-font-size')).toBe('sm');

    applyAppearanceAttributes(el, 'dark', 'lg');
    expect(el.attrs.get('data-theme')).toBe('dark');
    expect(el.attrs.get('data-font-size')).toBe('lg');
  });

  it('never writes data-theme in auto mode, falls back fontSize when auto, and lets explicit fontSize override hostAppearance', () => {
    const el = makeMockElement();
    el.setAttribute('data-theme', 'dark');
    applyAppearanceAttributes(el, 'auto', 'auto', { theme: 'light', fontSize: 'sm' });
    expect(el.attrs.has('data-theme')).toBe(false);
    expect(el.attrs.get('data-fallback-theme')).toBe('light');
    expect(el.attrs.get('data-font-size')).toBe('sm');

    // Explicit user fontSize overrides hostAppearance even when theme is auto
    applyAppearanceAttributes(el, 'auto', 'lg', { theme: 'light', fontSize: 'sm' });
    expect(el.attrs.has('data-theme')).toBe(false);
    expect(el.attrs.get('data-fallback-theme')).toBe('light');
    expect(el.attrs.get('data-font-size')).toBe('lg');

    applyAppearanceAttributes(el, 'auto', 'auto', { fontSize: 'md' });
    expect(el.attrs.has('data-theme')).toBe(false);
    expect(el.attrs.has('data-fallback-theme')).toBe(false);
    expect(el.attrs.get('data-font-size')).toBe('md');
  });

  it('prefers exact workspace match over partial overlap in findCurrentWorkspaceProjectId', async () => {
    const { findCurrentWorkspaceProjectId } = await import('../../web/src/appearance.js');
    const projects = [
      { id: 'subset', path: '/ws/a', paths: ['/ws/a'], source: 'workspace' as const },
      { id: 'exact', path: '/ws/a', paths: ['/ws/a', '/ws/b'], source: 'workspace' as const },
    ];
    expect(findCurrentWorkspaceProjectId(projects, ['/ws/a', '/ws/b'], null)).toBe('exact');
    expect(findCurrentWorkspaceProjectId(projects, ['/ws/a', '/ws/b'], 'subset')).toBe('exact');
    expect(findCurrentWorkspaceProjectId(projects, ['/ws/a', '/ws/b'], 'exact')).toBe('exact');
  });
});

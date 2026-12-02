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

  it('removes data-theme and data-font-size when theme is auto', () => {
    const el = makeMockElement();
    el.setAttribute('data-theme', 'light');
    el.setAttribute('data-font-size', 'lg');

    applyAppearanceAttributes(el, 'auto', 'lg');
    expect(el.attrs.has('data-theme')).toBe(false);
    expect(el.attrs.has('data-font-size')).toBe(false);
  });

  it('sets data-theme and data-font-size when theme is light or dark', () => {
    const el = makeMockElement();
    applyAppearanceAttributes(el, 'light', 'sm');
    expect(el.attrs.get('data-theme')).toBe('light');
    expect(el.attrs.get('data-font-size')).toBe('sm');

    applyAppearanceAttributes(el, 'dark', 'lg');
    expect(el.attrs.get('data-theme')).toBe('dark');
    expect(el.attrs.get('data-font-size')).toBe('lg');
  });

  it('applies hostAppearance theme and fontSize when theme is auto and hostAppearance is provided', () => {
    const el = makeMockElement();
    applyAppearanceAttributes(el, 'auto', 'lg', { theme: 'light', fontSize: 'sm' });
    expect(el.attrs.get('data-theme')).toBe('light');
    expect(el.attrs.get('data-font-size')).toBe('sm');

    applyAppearanceAttributes(el, 'auto', 'md', { fontSize: 'lg' });
    expect(el.attrs.has('data-theme')).toBe(false);
    expect(el.attrs.get('data-font-size')).toBe('lg');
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

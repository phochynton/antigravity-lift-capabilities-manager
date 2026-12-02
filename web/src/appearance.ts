import type { FontSizePreference, ThemePreference } from './types';

export interface AttributeTarget {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

export interface HostAppearanceInfo {
  theme: 'light' | 'dark';
  fontSize: 12 | 14 | 16;
}

export function applyAppearanceAttributes(
  el: AttributeTarget,
  theme: ThemePreference,
  fontSize: FontSizePreference,
  hostAppearance?: HostAppearanceInfo,
): void {
  if (theme === 'auto') {
    if (hostAppearance) {
      const mappedSize: FontSizePreference =
        hostAppearance.fontSize <= 12
          ? 'sm'
          : hostAppearance.fontSize >= 16
            ? 'lg'
            : 'md';
      el.setAttribute('data-theme', hostAppearance.theme);
      el.setAttribute('data-font-size', mappedSize);
    } else {
      el.removeAttribute('data-theme');
      el.removeAttribute('data-font-size');
    }
  } else {
    el.setAttribute('data-theme', theme);
    el.setAttribute('data-font-size', fontSize);
  }
}

function normalizeClientPath(raw: string): string {
  let s = raw.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (/^[A-Za-z]:/.test(s)) {
    s = s.toLowerCase();
  }
  return s;
}

export type WorkspaceRelation = 'current' | 'same' | 'superset' | 'subset' | 'none';

export function computeClientWorkspaceRelation(
  projectPaths: string[],
  referencePaths: string[],
  isCurrent: boolean,
): {
  relation: WorkspaceRelation;
  extraPaths: string[];
  missingPaths: string[];
} {
  if (isCurrent) {
    return { relation: 'current', extraPaths: [], missingPaths: [] };
  }
  const projByKey = new Map<string, string>();
  for (const p of projectPaths) {
    const key = normalizeClientPath(p);
    if (key && !projByKey.has(key)) projByKey.set(key, p);
  }
  const refByKey = new Map<string, string>();
  for (const r of referencePaths) {
    const key = normalizeClientPath(r);
    if (key && !refByKey.has(key)) refByKey.set(key, r);
  }
  if (projByKey.size === 0 || refByKey.size === 0) {
    return { relation: 'none', extraPaths: [], missingPaths: [] };
  }

  let intersection = 0;
  const extraPaths: string[] = [];
  for (const [key, raw] of projByKey.entries()) {
    if (refByKey.has(key)) {
      intersection++;
    } else {
      extraPaths.push(raw);
    }
  }
  if (intersection === 0) {
    return { relation: 'none', extraPaths: [], missingPaths: [] };
  }

  const missingPaths: string[] = [];
  for (const [key, raw] of refByKey.entries()) {
    if (!projByKey.has(key)) {
      missingPaths.push(raw);
    }
  }
  if (missingPaths.length === 0 && extraPaths.length === 0) {
    return { relation: 'same', extraPaths: [], missingPaths: [] };
  }
  if (missingPaths.length === 0 && extraPaths.length > 0) {
    return { relation: 'superset', extraPaths, missingPaths: [] };
  }
  return { relation: 'subset', extraPaths, missingPaths };
}

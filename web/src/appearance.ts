import type { FontSizePreference, HostAppearance, ThemePreference } from './types';

export interface AttributeTarget {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

export function applyAppearanceAttributes(
  el: AttributeTarget,
  theme: ThemePreference,
  fontSize: FontSizePreference,
  hostAppearance?: HostAppearance,
): void {
  if (theme === 'auto') {
    el.removeAttribute('data-theme');
    if (hostAppearance?.theme) {
      el.setAttribute('data-fallback-theme', hostAppearance.theme);
    } else {
      el.removeAttribute('data-fallback-theme');
    }
  } else {
    el.removeAttribute('data-fallback-theme');
    el.setAttribute('data-theme', theme);
  }

  const effectiveFontSize =
    fontSize && fontSize !== 'auto' ? fontSize : hostAppearance?.fontSize;
  if (effectiveFontSize && effectiveFontSize !== 'auto') {
    el.setAttribute('data-font-size', effectiveFontSize);
  } else {
    el.removeAttribute('data-font-size');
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

export function findCurrentWorkspaceProjectId(
  projects: Array<{ id: string; path: string; paths?: string[]; source: string }>,
  activeWorkspacePaths: string[],
  selectedProjectId: string | null,
): string | null {
  if (activeWorkspacePaths.length === 0) {
    return selectedProjectId;
  }
  const getPaths = (p: { path: string; paths?: string[] }) =>
    p.paths && p.paths.length > 0 ? p.paths : p.path ? [p.path] : [];

  const exactMatches = projects.filter(
    (p) => computeClientWorkspaceRelation(getPaths(p), activeWorkspacePaths, false).relation === 'same',
  );
  if (exactMatches.length > 0) {
    const selectedExact = exactMatches.find((p) => p.id === selectedProjectId);
    return (selectedExact ?? exactMatches[0]).id;
  }

  const selected = projects.find((p) => p.id === selectedProjectId && p.source === 'workspace');
  if (selected) return selected.id;
  return projects.find((p) => p.source === 'workspace')?.id ?? null;
}

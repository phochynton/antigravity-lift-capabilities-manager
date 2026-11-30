import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { readRegistry } from './state.js';

export interface ProjectInfo {
  path: string;
  name: string;
  hasProjectConfig: boolean;
  inheritsGlobal: boolean;
  detectedDirs: string[];
  source: 'workspace' | 'registered' | 'scanned';
}

const CONFIG_MARKERS = ['.antigravity', '.agents', '.agent', '.gemini'] as const;
const PROJECT_MARKERS = [...CONFIG_MARKERS, '.git'] as const;
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  'venv',
  '.venv',
  '__pycache__',
  'Library',
  'Applications',
]);

async function isDir(targetPath: string): Promise<boolean> {
  try {
    const info = await stat(targetPath);
    return info.isDirectory();
  } catch {
    return false;
  }
}

export async function inspectProjectConfig(
  projectDir: string,
  source: ProjectInfo['source'] = 'scanned',
): Promise<ProjectInfo> {
  const resolved = resolve(projectDir);
  const detectedDirs: string[] = [];

  for (const marker of CONFIG_MARKERS) {
    if (await isDir(join(resolved, marker))) {
      detectedDirs.push(marker);
    }
  }

  const hasProjectConfig = detectedDirs.length > 0;
  return {
    path: resolved,
    name: basename(resolved) || resolved,
    hasProjectConfig,
    inheritsGlobal: !hasProjectConfig,
    detectedDirs,
    source,
  };
}

export function getDefaultScanRoots(home: string = homedir()): string[] {
  return [
    home,
    join(home, 'projects'),
    join(home, 'Projects'),
    join(home, 'workspace'),
    join(home, 'workspaces'),
    join(home, 'code'),
    join(home, 'dev'),
    join(home, 'src'),
  ];
}

async function scanRootForProjects(
  rootDir: string,
  maxDepth: number,
  found: Set<string>,
): Promise<void> {
  const resolvedRoot = resolve(rootDir);
  if (!(await isDir(resolvedRoot))) {
    return;
  }

  const queue: Array<{ dir: string; depth: number }> = [{ dir: resolvedRoot, depth: 0 }];

  while (queue.length > 0) {
    const current = queue.shift()!;
    let isProject = false;
    for (const marker of PROJECT_MARKERS) {
      if (await isDir(join(current.dir, marker))) {
        isProject = true;
        break;
      }
    }

    if (isProject && current.depth > 0) {
      found.add(current.dir);
      continue;
    }

    if (current.depth >= maxDepth) {
      continue;
    }

    let entries;
    try {
      entries = await readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) {
        continue;
      }
      queue.push({ dir: join(current.dir, entry.name), depth: current.depth + 1 });
    }
  }
}

export async function scanLocalProjects(opts: {
  workspaceFolders?: string[];
  scanRoots?: string[];
  liftHome: string;
  maxDepth?: number;
}): Promise<ProjectInfo[]> {
  const byPath = new Map<string, ProjectInfo['source']>();

  for (const ws of opts.workspaceFolders ?? []) {
    const resolved = resolve(ws);
    if (await isDir(resolved)) {
      byPath.set(resolved, 'workspace');
    }
  }

  const registry = await readRegistry(opts.liftHome);
  for (const reg of registry.projects) {
    const resolved = resolve(reg);
    if (!byPath.has(resolved) && (await isDir(resolved))) {
      byPath.set(resolved, 'registered');
    }
  }

  const discovered = new Set<string>();
  const roots = opts.scanRoots ?? getDefaultScanRoots();
  const maxDepth = opts.maxDepth ?? 2;
  for (const root of roots) {
    await scanRootForProjects(root, maxDepth, discovered);
  }

  for (const proj of discovered) {
    if (!byPath.has(proj)) {
      byPath.set(proj, 'scanned');
    }
  }

  const results: ProjectInfo[] = [];
  for (const [projPath, source] of byPath.entries()) {
    results.push(await inspectProjectConfig(projPath, source));
  }

  const priority: Record<ProjectInfo['source'], number> = {
    workspace: 0,
    registered: 1,
    scanned: 2,
  };

  return results.sort((a, b) => {
    const pDiff = priority[a.source] - priority[b.source];
    if (pDiff !== 0) return pDiff;
    return a.name.localeCompare(b.name);
  });
}

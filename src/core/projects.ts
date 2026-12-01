import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { readRegistry } from './state.js';

export interface ProjectInfo {
  path: string;
  name: string;
  hasProjectConfig: boolean;
  inheritsGlobal: boolean;
  detectedDirs: string[];
  source: 'workspace' | 'antigravity' | 'registered' | 'scanned';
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

export function getAntigravityStorageDirs(
  home: string = homedir(),
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const envDirs = (env.LIFT_ANTIGRAVITY_STORAGE_DIRS || '')
    .split(platform === 'win32' ? ';' : ':')
    .map((s) => s.trim())
    .filter(Boolean);
  if (envDirs.length > 0) {
    return Array.from(new Set(envDirs));
  }

  const dirs: string[] = [];
  if (platform === 'win32') {
    const appData = env.APPDATA || join(home, 'AppData', 'Roaming');
    dirs.push(join(appData, 'Antigravity', 'User', 'globalStorage'));
  } else if (platform === 'darwin') {
    dirs.push(join(home, 'Library', 'Application Support', 'Antigravity', 'User', 'globalStorage'));
  } else {
    const xdgConfig = env.XDG_CONFIG_HOME || join(home, '.config');
    dirs.push(join(xdgConfig, 'Antigravity', 'User', 'globalStorage'));
  }
  return dirs;
}

export function uriToLocalPath(rawUri: string): string | null {
  const trimmed = rawUri.trim();
  if (!trimmed) return null;
  if (!trimmed.includes('://')) {
    return trimmed;
  }
  if (!trimmed.startsWith('file://')) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    let pathname = decodeURIComponent(parsed.pathname);
    if (/^\/[A-Za-z]:/.test(pathname)) {
      pathname = pathname.slice(1);
    }
    return pathname;
  } catch {
    return trimmed.replace(/^file:\/\//, '');
  }
}

function extractFolderPathsFromRecentJson(rawJson: string): string[] {
  const results: string[] = [];
  try {
    const parsed = JSON.parse(rawJson) as {
      entries?: Array<{ folderUri?: string; workspace?: { configPath?: string } }>;
      openedPathsList?: {
        entries?: Array<{ folderUri?: string }>;
        workspaces3?: string[];
      };
      'history.recentlyOpenedPathsList'?: {
        entries?: Array<{ folderUri?: string }>;
      };
    };

    const entries = [
      ...(Array.isArray(parsed.entries) ? parsed.entries : []),
      ...(Array.isArray(parsed.openedPathsList?.entries) ? parsed.openedPathsList.entries : []),
      ...(Array.isArray(parsed['history.recentlyOpenedPathsList']?.entries)
        ? parsed['history.recentlyOpenedPathsList'].entries
        : []),
    ];

    for (const entry of entries) {
      if (typeof entry?.folderUri === 'string') {
        const localPath = uriToLocalPath(entry.folderUri);
        if (localPath) results.push(localPath);
      }
    }

    if (Array.isArray(parsed.openedPathsList?.workspaces3)) {
      for (const ws of parsed.openedPathsList.workspaces3) {
        if (typeof ws === 'string') {
          const localPath = uriToLocalPath(ws);
          if (localPath) results.push(localPath);
        }
      }
    }
  } catch {
    // ignore malformed json
  }
  return results;
}

export async function readAntigravityRecentProjects(
  storageDirs: string[] = getAntigravityStorageDirs(),
): Promise<string[]> {
  const found: string[] = [];
  const seen = new Set<string>();

  const addIfValidDir = async (candidate: string) => {
    const resolved = resolve(candidate);
    if (seen.has(resolved)) return;
    if (await isDir(resolved)) {
      seen.add(resolved);
      found.push(resolved);
    }
  };

  for (const dir of storageDirs) {
    if (!(await isDir(dir))) continue;

    // 1. Try state.vscdb via Node 22 built-in node:sqlite (readOnly)
    const dbPath = join(dir, 'state.vscdb');
    try {
      const dbStat = await stat(dbPath);
      if (dbStat.isFile()) {
        const sqlite = (await import('node:sqlite')) as {
          DatabaseSync?: new (
            path: string,
            options?: { readOnly?: boolean },
          ) => {
            prepare: (sql: string) => { get: (...params: unknown[]) => { value?: unknown } | undefined };
            close: () => void;
          };
        };
        if (sqlite.DatabaseSync) {
          const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
          try {
            const row = db
              .prepare('SELECT value FROM ItemTable WHERE key = ?')
              .get('history.recentlyOpenedPathsList');
            if (row && row.value !== undefined && row.value !== null) {
              const rawStr =
                typeof row.value === 'string'
                  ? row.value
                  : Buffer.isBuffer(row.value)
                    ? row.value.toString('utf8')
                    : String(row.value);
              for (const p of extractFolderPathsFromRecentJson(rawStr)) {
                await addIfValidDir(p);
              }
            }
          } finally {
            db.close();
          }
        }
      }
    } catch {
      // Ignore if state.vscdb is absent, locked, or node:sqlite is unavailable
    }

    // 2. Fallback: storage.json
    const storageJsonPath = join(dir, 'storage.json');
    try {
      const raw = await readFile(storageJsonPath, 'utf8');
      for (const p of extractFolderPathsFromRecentJson(raw)) {
        await addIfValidDir(p);
      }
    } catch {
      // ignore if storage.json is absent
    }
  }

  return found;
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
  antigravityStorageDirs?: string[];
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

  const antigravityProjects = await readAntigravityRecentProjects(
    opts.antigravityStorageDirs ?? getAntigravityStorageDirs(),
  );
  for (const proj of antigravityProjects) {
    if (!byPath.has(proj)) {
      byPath.set(proj, 'antigravity');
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
    antigravity: 1,
    registered: 2,
    scanned: 3,
  };

  return results.sort((a, b) => {
    const pDiff = priority[a.source] - priority[b.source];
    if (pDiff !== 0) return pDiff;
    return a.name.localeCompare(b.name);
  });
}

import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { readRegistry, upsertProjectRegistry } from './state.js';

export interface ProjectInfo {
  path: string;
  name: string;
  hasProjectConfig: boolean;
  inheritsGlobal: boolean;
  detectedDirs: string[];
  source: 'workspace' | 'antigravity' | 'registered';
}

const CONFIG_MARKERS = ['.antigravity', '.agents', '.agent', '.gemini'] as const;
const FILE_CONFIG_MARKERS = ['.mcp.json'] as const;

async function isDir(targetPath: string): Promise<boolean> {
  try {
    const info = await stat(targetPath);
    return info.isDirectory();
  } catch {
    return false;
  }
}

async function isFile(targetPath: string): Promise<boolean> {
  try {
    const info = await stat(targetPath);
    return info.isFile();
  } catch {
    return false;
  }
}

function extractTomlSectionName(raw: string, sectionHeader: string): string | null {
  const lines = raw.split(/\r?\n/);
  let inSection = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('[')) {
      inSection = trimmed === `[${sectionHeader}]`;
      continue;
    }
    if (inSection) {
      const match = /^name\s*=\s*["']([^"']+)["']/.exec(trimmed);
      if (match?.[1]?.trim()) {
        return match[1].trim();
      }
    }
  }
  return null;
}

export async function resolveProjectName(projectDir: string): Promise<string> {
  const resolved = resolve(projectDir);

  // 1. .antigravity/bundle.json -> name
  try {
    const raw = await readFile(join(resolved, '.antigravity', 'bundle.json'), 'utf8');
    const parsed = JSON.parse(raw) as { name?: unknown };
    if (typeof parsed.name === 'string' && parsed.name.trim()) {
      return parsed.name.trim();
    }
  } catch {
    // ignore missing/invalid bundle.json
  }

  // 2. package.json -> name (keep full name)
  try {
    const raw = await readFile(join(resolved, 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as { name?: unknown };
    if (typeof parsed.name === 'string' && parsed.name.trim()) {
      return parsed.name.trim();
    }
  } catch {
    // ignore missing/invalid package.json
  }

  // 3. pyproject.toml -> [project] name
  try {
    const raw = await readFile(join(resolved, 'pyproject.toml'), 'utf8');
    const name = extractTomlSectionName(raw, 'project');
    if (name) return name;
  } catch {
    // ignore missing pyproject.toml
  }

  // 4. Cargo.toml -> [package] name
  try {
    const raw = await readFile(join(resolved, 'Cargo.toml'), 'utf8');
    const name = extractTomlSectionName(raw, 'package');
    if (name) return name;
  } catch {
    // ignore missing Cargo.toml
  }

  return basename(resolved) || resolved;
}

export async function inspectProjectConfig(
  projectDir: string,
  source: ProjectInfo['source'] = 'antigravity',
): Promise<ProjectInfo> {
  const resolved = resolve(projectDir);
  const detectedDirs: string[] = [];

  for (const marker of CONFIG_MARKERS) {
    if (await isDir(join(resolved, marker))) {
      detectedDirs.push(marker);
    }
  }
  for (const fileMarker of FILE_CONFIG_MARKERS) {
    if (await isFile(join(resolved, fileMarker))) {
      detectedDirs.push(fileMarker);
    }
  }

  const hasProjectConfig = detectedDirs.length > 0;
  const name = await resolveProjectName(resolved);
  return {
    path: resolved,
    name,
    hasProjectConfig,
    inheritsGlobal: !hasProjectConfig,
    detectedDirs,
    source,
  };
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

    // 3. Also read Antigravity workspaceStorage/*/workspace.json (most recently active first)
    const workspaceStorageDir = resolve(dir, '..', 'workspaceStorage');
    try {
      const wsEntries = await readdir(workspaceStorageDir, { withFileTypes: true });
      const wsFiles: Array<{ path: string; mtimeMs: number }> = [];
      for (const entry of wsEntries) {
        if (!entry.isDirectory()) continue;
        const wsJson = join(workspaceStorageDir, entry.name, 'workspace.json');
        try {
          const info = await stat(wsJson);
          if (info.isFile()) {
            wsFiles.push({ path: wsJson, mtimeMs: info.mtimeMs });
          }
        } catch {
          // ignore missing workspace.json
        }
      }
      wsFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const wsFile of wsFiles) {
        try {
          const raw = await readFile(wsFile.path, 'utf8');
          const parsed = JSON.parse(raw) as { folder?: string; workspace?: string };
          const targetUri = typeof parsed.folder === 'string' ? parsed.folder : parsed.workspace;
          if (targetUri) {
            const localPath = uriToLocalPath(targetUri);
            if (localPath) await addIfValidDir(localPath);
          }
        } catch {
          // ignore malformed workspace.json
        }
      }
    } catch {
      // ignore if workspaceStorage is absent
    }
  }

  return found;
}

export async function scanLocalProjects(opts: {
  workspaceFolders?: string[];
  antigravityStorageDirs?: string[];
  liftHome: string;
}): Promise<ProjectInfo[]> {
  const byPath = new Map<string, ProjectInfo['source']>();

  for (const ws of opts.workspaceFolders ?? []) {
    const trimmed = ws.trim();
    if (!trimmed) continue;
    const resolved = resolve(trimmed);
    byPath.set(resolved, 'workspace');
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
    if (!byPath.has(resolved)) {
      byPath.set(resolved, 'registered');
    }
  }

  const results: ProjectInfo[] = [];
  for (const [projPath, source] of byPath.entries()) {
    if (await isDir(projPath)) {
      results.push(await inspectProjectConfig(projPath, source));
    } else {
      const saved = registry.projectDetails?.[projPath];
      results.push(
        saved
          ? {
              path: projPath,
              name: saved.name,
              hasProjectConfig: saved.hasProjectConfig,
              inheritsGlobal: saved.inheritsGlobal,
              detectedDirs: saved.detectedDirs,
              source,
            }
          : {
              path: projPath,
              name: basename(projPath) || projPath,
              hasProjectConfig: false,
              inheritsGlobal: true,
              detectedDirs: [],
              source,
            },
      );
    }
  }

  if (results.length > 0) {
    await upsertProjectRegistry(opts.liftHome, results);
  }

  const priority: Record<ProjectInfo['source'], number> = {
    workspace: 0,
    antigravity: 1,
    registered: 2,
  };

  return results.sort((a, b) => {
    const pDiff = priority[a.source] - priority[b.source];
    if (pDiff !== 0) return pDiff;
    if (a.source === 'registered') {
      return a.name.localeCompare(b.name);
    }
    return 0;
  });
}

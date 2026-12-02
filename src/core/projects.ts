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

export interface ResolveProjectNameOptions {
  customName?: string;
  antigravityLabel?: string;
  envProjectName?: string;
}

export async function resolveProjectName(
  projectDir: string,
  opts: ResolveProjectNameOptions = {},
): Promise<string> {
  const resolved = resolve(projectDir);

  if (opts.customName?.trim()) {
    return opts.customName.trim();
  }
  if (opts.antigravityLabel?.trim()) {
    return opts.antigravityLabel.trim();
  }
  if (opts.envProjectName?.trim()) {
    return opts.envProjectName.trim();
  }

  // 1. .antigravity/project.json -> name
  try {
    const raw = await readFile(join(resolved, '.antigravity', 'project.json'), 'utf8');
    const parsed = JSON.parse(raw) as { name?: unknown };
    if (typeof parsed.name === 'string' && parsed.name.trim()) {
      return parsed.name.trim();
    }
  } catch {
    // ignore missing/invalid project.json
  }

  // 2. .antigravity/bundle.json -> name
  try {
    const raw = await readFile(join(resolved, '.antigravity', 'bundle.json'), 'utf8');
    const parsed = JSON.parse(raw) as { name?: unknown };
    if (typeof parsed.name === 'string' && parsed.name.trim()) {
      return parsed.name.trim();
    }
  } catch {
    // ignore missing/invalid bundle.json
  }

  return basename(resolved) || resolved;
}

export async function inspectProjectConfig(
  projectDir: string,
  source: ProjectInfo['source'] = 'antigravity',
  nameOpts: ResolveProjectNameOptions = {},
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
  const name = await resolveProjectName(resolved, nameOpts);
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

export interface AntigravityRecentEntry {
  path: string;
  label?: string;
}

function extractAntigravityEntriesFromRecentJson(rawJson: string): AntigravityRecentEntry[] {
  const results: AntigravityRecentEntry[] = [];
  try {
    const parsed = JSON.parse(rawJson) as {
      entries?: Array<{
        folderUri?: string;
        label?: string;
        workspace?: { configPath?: string };
      }>;
      openedPathsList?: {
        entries?: Array<{
          folderUri?: string;
          label?: string;
          workspace?: { configPath?: string };
        }>;
        workspaces3?: string[];
      };
      'history.recentlyOpenedPathsList'?: {
        entries?: Array<{
          folderUri?: string;
          label?: string;
          workspace?: { configPath?: string };
        }>;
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
      const label = typeof entry?.label === 'string' && entry.label.trim() ? entry.label.trim() : undefined;
      if (typeof entry?.folderUri === 'string') {
        const localPath = uriToLocalPath(entry.folderUri);
        if (localPath) results.push({ path: localPath, label });
      } else if (typeof entry?.workspace?.configPath === 'string') {
        const localPath = uriToLocalPath(entry.workspace.configPath);
        if (localPath) {
          const wsLabel = label ?? basename(localPath).replace(/\.code-workspace$/i, '');
          results.push({ path: localPath, label: wsLabel || undefined });
        }
      }
    }

    if (Array.isArray(parsed.openedPathsList?.workspaces3)) {
      for (const ws of parsed.openedPathsList.workspaces3) {
        if (typeof ws === 'string') {
          const localPath = uriToLocalPath(ws);
          if (localPath) results.push({ path: localPath });
        }
      }
    }
  } catch {
    // ignore malformed json
  }
  return results;
}

export async function readAntigravityRecentProjectEntries(
  storageDirs: string[] = getAntigravityStorageDirs(),
): Promise<AntigravityRecentEntry[]> {
  const found: AntigravityRecentEntry[] = [];
  const byPath = new Map<string, AntigravityRecentEntry>();

  const addIfValidDir = async (candidate: string, label?: string) => {
    const resolved = resolve(candidate);
    const existing = byPath.get(resolved);
    if (existing) {
      if (!existing.label && label) {
        existing.label = label;
      }
      return;
    }
    if (await isDir(resolved)) {
      const entry: AntigravityRecentEntry = label ? { path: resolved, label } : { path: resolved };
      byPath.set(resolved, entry);
      found.push(entry);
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
              for (const item of extractAntigravityEntriesFromRecentJson(rawStr)) {
                await addIfValidDir(item.path, item.label);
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
      for (const item of extractAntigravityEntriesFromRecentJson(raw)) {
        await addIfValidDir(item.path, item.label);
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
          const parsed = JSON.parse(raw) as {
            folder?: string;
            workspace?: string;
            name?: string;
            label?: string;
          };
          const targetUri = typeof parsed.folder === 'string' ? parsed.folder : parsed.workspace;
          const wsLabel =
            (typeof parsed.name === 'string' && parsed.name.trim()) ||
            (typeof parsed.label === 'string' && parsed.label.trim()) ||
            undefined;
          if (targetUri) {
            const localPath = uriToLocalPath(targetUri);
            if (localPath) await addIfValidDir(localPath, wsLabel);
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

export async function readAntigravityRecentProjects(
  storageDirs: string[] = getAntigravityStorageDirs(),
): Promise<string[]> {
  const entries = await readAntigravityRecentProjectEntries(storageDirs);
  return entries.map((e) => e.path);
}

export async function scanLocalProjects(opts: {
  workspaceFolders?: string[];
  antigravityStorageDirs?: string[];
  liftHome: string;
}): Promise<ProjectInfo[]> {
  const byPath = new Map<string, ProjectInfo['source']>();
  const antigravityLabels = new Map<string, string>();
  const registry = await readRegistry(opts.liftHome);
  const dismissed = new Set((registry.dismissedProjects ?? []).map((p) => resolve(p)));

  for (const ws of opts.workspaceFolders ?? []) {
    const trimmed = ws.trim();
    if (!trimmed) continue;
    const resolved = resolve(trimmed);
    byPath.set(resolved, 'workspace');
  }

  const antigravityEntries = await readAntigravityRecentProjectEntries(
    opts.antigravityStorageDirs ?? getAntigravityStorageDirs(),
  );
  for (const entry of antigravityEntries) {
    if (entry.label) {
      antigravityLabels.set(entry.path, entry.label);
    }
    if (!byPath.has(entry.path) && !dismissed.has(entry.path)) {
      byPath.set(entry.path, 'antigravity');
    }
  }

  for (const reg of registry.projects) {
    const resolved = resolve(reg);
    if (!byPath.has(resolved) && !dismissed.has(resolved)) {
      byPath.set(resolved, 'registered');
    }
  }

  const envProjectName = process.env.ANTIGRAVITY_PROJECT_NAME?.trim() || undefined;
  const results: ProjectInfo[] = [];
  for (const [projPath, source] of byPath.entries()) {
    const saved = registry.projectDetails?.[projPath];
    const customName = saved?.customName?.trim() || undefined;
    const antigravityLabel = antigravityLabels.get(projPath);

    if (await isDir(projPath)) {
      results.push(
        await inspectProjectConfig(projPath, source, {
          customName,
          antigravityLabel,
          envProjectName,
        }),
      );
    } else {
      const resolvedName =
        customName || antigravityLabel || saved?.name || basename(projPath) || projPath;
      results.push(
        saved
          ? {
              path: projPath,
              name: resolvedName,
              hasProjectConfig: saved.hasProjectConfig,
              inheritsGlobal: saved.inheritsGlobal,
              detectedDirs: saved.detectedDirs,
              source,
            }
          : {
              path: projPath,
              name: resolvedName,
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

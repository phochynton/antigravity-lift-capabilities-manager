import { existsSync, realpathSync } from 'node:fs';
import { readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseWorkspaceUri } from './environment.js';

export function normalizePath(targetPath: string): string {
  const trimmed = targetPath.trim();
  if (!trimmed) return '';
  let resolved = resolve(trimmed);
  try {
    if (existsSync(resolved)) {
      resolved = realpathSync(resolved);
    }
  } catch {
    // fallback to resolve()
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export interface ProjectInfo {
  id: string;
  path: string;
  paths: string[];
  name: string;
  hasProjectConfig: boolean;
  inheritsGlobal: boolean;
  detectedDirs: string[];
  source: 'workspace' | 'antigravity' | 'registered';
  configJsonPath?: string;
  isScheduled?: boolean;
}

const CONFIG_MARKERS = ['.antigravity', '.agents'] as const;

async function isDir(targetPath: string): Promise<boolean> {
  try {
    const info = await stat(targetPath);
    return info.isDirectory();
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

  // 2. .antigravity/bundle.json -> name (only when not written by profile apply)
  try {
    const raw = await readFile(join(resolved, '.antigravity', 'bundle.json'), 'utf8');
    const parsed = JSON.parse(raw) as { name?: unknown; appliedProfile?: unknown };
    if (
      !parsed.appliedProfile &&
      typeof parsed.name === 'string' &&
      parsed.name.trim()
    ) {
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

  const hasProjectConfig = detectedDirs.length > 0;
  const name = await resolveProjectName(resolved, nameOpts);
  return {
    id: resolved,
    path: resolved,
    paths: [resolved],
    name,
    hasProjectConfig,
    inheritsGlobal: !hasProjectConfig,
    detectedDirs,
    source,
  };
}

export async function mergeDetectedProjectDirs(
  dirs: string[],
  source: ProjectInfo['source'] = 'antigravity',
): Promise<string[]> {
  const detectedSet = new Set<string>();
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    const inspected = await inspectProjectConfig(dir, source);
    for (const d of inspected.detectedDirs) detectedSet.add(d);
  }
  return Array.from(detectedSet);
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
  if (trimmed.startsWith('vscode-remote://') || trimmed.startsWith('antigravity://')) {
    return parseWorkspaceUri(trimmed).localPath ?? null;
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

export interface AntigravityConfigProjectEntry {
  id: string;
  name: string;
  path: string;
  paths: string[];
  configJsonPath: string;
  isScheduled?: boolean;
}

export function getAntigravityProjectConfigDir(
  geminiHome: string = process.env.GEMINI_HOME?.trim() || join(homedir(), '.gemini'),
): string {
  return join(geminiHome, 'config', 'projects');
}

function extractFolderPathsFromConfig(parsed: {
  projectResources?: {
    resources?: Array<{
      folderUri?: string;
      gitFolder?: { folderUri?: string };
    }>;
  };
}): string[] {
  const resources = parsed.projectResources?.resources;
  if (!Array.isArray(resources)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of resources) {
    const rawUri =
      typeof item?.gitFolder?.folderUri === 'string'
        ? item.gitFolder.folderUri
        : typeof item?.folderUri === 'string'
          ? item.folderUri
          : '';
    if (rawUri) {
      const localPath = uriToLocalPath(rawUri);
      if (localPath) {
        const resolved = resolve(localPath);
        const key = normalizePath(resolved);
        if (!seen.has(key)) {
          seen.add(key);
          result.push(resolved);
        }
      }
    }
  }
  return result;
}

export async function readAntigravityProjectConfigs(
  configDir: string = getAntigravityProjectConfigDir(),
): Promise<AntigravityConfigProjectEntry[]> {
  let files: string[];
  try {
    files = await readdir(configDir);
  } catch {
    return [];
  }

  const entries: AntigravityConfigProjectEntry[] = [];
  const seenIds = new Set<string>();

  for (const file of files.sort()) {
    if (!file.endsWith('.json')) continue;
    const filePath = join(configDir, file);
    try {
      const raw = await readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw) as {
        id?: unknown;
        name?: unknown;
        sidecar?: { sidecarId?: unknown } | null;
        projectResources?: {
          resources?: Array<{
            folderUri?: string;
            gitFolder?: { folderUri?: string };
          }>;
        };
      };
      const rawResources = parsed.projectResources?.resources;
      const hasResources = Array.isArray(rawResources) && rawResources.length > 0;
      const hasSidecar = Boolean(
        parsed.sidecar &&
          typeof parsed.sidecar.sidecarId === 'string' &&
          parsed.sidecar.sidecarId.trim(),
      );
      if (hasSidecar && !hasResources) {
        continue;
      }
      const stem = file.slice(0, -'.json'.length);
      const id =
        typeof parsed.id === 'string' && parsed.id.trim() ? parsed.id.trim() : stem;
      if (!id || id === 'outside-of-project' || seenIds.has(id)) {
        continue;
      }
      seenIds.add(id);
      const name =
        typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : id;
      const folderPaths = extractFolderPathsFromConfig(parsed);
      entries.push({
        id,
        name,
        path: folderPaths[0] ?? '',
        paths: folderPaths,
        configJsonPath: filePath,
        ...(hasSidecar ? { isScheduled: true } : {}),
      });
    } catch {
      // Ignore malformed or unreadable JSON files
    }
  }

  return entries;
}

function detectJsonIndent(raw: string): number {
  const match = raw.match(/\n([ ]+)"/);
  if (match && match[1].length > 0 && match[1].length <= 8) {
    return match[1].length;
  }
  return 2;
}

export async function renameAntigravityProjectJson(
  geminiHome: string,
  projectId: string,
  nextName: string,
): Promise<{ id: string; name: string; configJsonPath: string }> {
  const trimmedId = projectId.trim();
  const trimmedName = nextName.trim();
  if (!trimmedId) {
    throw new Error('Missing project id');
  }
  if (!trimmedName) {
    throw new Error('Project name cannot be empty');
  }

  const configDir = getAntigravityProjectConfigDir(geminiHome);
  const configs = await readAntigravityProjectConfigs(configDir);
  const target = configs.find((c) => c.id === trimmedId);
  if (!target) {
    throw new Error(`Project config JSON not found for id: ${trimmedId}`);
  }

  const raw = await readFile(target.configJsonPath, 'utf8');
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  parsed.name = trimmedName;
  const indent = detectJsonIndent(raw);
  const trailingNewline = raw.endsWith('\n') ? '\n' : '';
  const nextRaw = JSON.stringify(parsed, null, indent) + trailingNewline;
  const tmpPath = `${target.configJsonPath}.tmp.${process.pid}.${Date.now()}`;
  await writeFile(tmpPath, nextRaw, 'utf8');
  await rename(tmpPath, target.configJsonPath);

  return {
    id: target.id,
    name: trimmedName,
    configJsonPath: target.configJsonPath,
  };
}

export async function mountFolderToAntigravityProjectJson(
  geminiHome: string,
  projectId: string,
  folderPath: string,
): Promise<{ id: string; folderPath: string; paths: string[]; alreadyMounted: boolean }> {
  const trimmedId = projectId.trim();
  const trimmedFolder = folderPath.trim();
  if (!trimmedId) {
    throw new Error('Missing project id');
  }
  if (!trimmedFolder) {
    throw new Error('Folder path cannot be empty');
  }
  const resolvedFolder = resolve(trimmedFolder);
  if (resolvedFolder === '/opt/antigravity' || resolvedFolder.startsWith('/opt/antigravity/')) {
    throw new Error('Cannot mount read-only system directory (/opt/antigravity)');
  }
  if (!(await isDir(resolvedFolder))) {
    throw new Error(`Folder does not exist: ${resolvedFolder}`);
  }

  const configDir = getAntigravityProjectConfigDir(geminiHome);
  const configs = await readAntigravityProjectConfigs(configDir);
  const target = configs.find((c) => c.id === trimmedId);
  if (!target) {
    throw new Error(`Project config JSON not found for id: ${trimmedId}`);
  }

  const raw = await readFile(target.configJsonPath, 'utf8');
  const parsed = JSON.parse(raw) as {
    projectResources?: {
      resources?: Array<{
        folderUri?: string;
        gitFolder?: { folderUri?: string };
      }>;
    };
    [key: string]: unknown;
  };

  if (!parsed.projectResources || typeof parsed.projectResources !== 'object') {
    parsed.projectResources = { resources: [] };
  }
  if (!Array.isArray(parsed.projectResources.resources)) {
    parsed.projectResources.resources = [];
  }

  const existingPaths = extractFolderPathsFromConfig(parsed);
  const targetKey = normalizePath(resolvedFolder);
  const alreadyMounted = existingPaths.some((p) => normalizePath(p) === targetKey);

  if (!alreadyMounted) {
    parsed.projectResources.resources.push({
      folderUri: pathToFileURL(resolvedFolder).href,
    });
    const indent = detectJsonIndent(raw);
    const trailingNewline = raw.endsWith('\n') ? '\n' : '';
    const nextRaw = JSON.stringify(parsed, null, indent) + trailingNewline;
    const tmpPath = `${target.configJsonPath}.tmp.${process.pid}.${Date.now()}`;
    await writeFile(tmpPath, nextRaw, 'utf8');
    await rename(tmpPath, target.configJsonPath);
  }

  return {
    id: target.id,
    folderPath: resolvedFolder,
    paths: extractFolderPathsFromConfig(parsed),
    alreadyMounted,
  };
}

export async function unmountFolderFromAntigravityProjectJson(
  geminiHome: string,
  projectId: string,
  folderPath: string,
): Promise<{ id: string; folderPath: string; paths: string[] }> {
  const trimmedId = projectId.trim();
  const trimmedFolder = folderPath.trim();
  if (!trimmedId) {
    throw new Error('Missing project id');
  }
  if (!trimmedFolder) {
    throw new Error('Folder path cannot be empty');
  }
  const resolvedFolder = resolve(trimmedFolder);
  const targetKey = normalizePath(resolvedFolder);

  const configDir = getAntigravityProjectConfigDir(geminiHome);
  const configs = await readAntigravityProjectConfigs(configDir);
  const target = configs.find((c) => c.id === trimmedId);
  if (!target) {
    throw new Error(`Project config JSON not found for id: ${trimmedId}`);
  }

  const raw = await readFile(target.configJsonPath, 'utf8');
  const parsed = JSON.parse(raw) as {
    projectResources?: {
      resources?: Array<{
        folderUri?: string;
        gitFolder?: { folderUri?: string };
      }>;
    };
    [key: string]: unknown;
  };

  const resources = parsed.projectResources?.resources;
  if (Array.isArray(resources)) {
    parsed.projectResources!.resources = resources.filter((item) => {
      const rawUri =
        typeof item?.gitFolder?.folderUri === 'string'
          ? item.gitFolder.folderUri
          : typeof item?.folderUri === 'string'
            ? item.folderUri
            : '';
      if (!rawUri) return true;
      const localPath = uriToLocalPath(rawUri);
      if (!localPath) return true;
      return normalizePath(resolve(localPath)) !== targetKey;
    });

    const indent = detectJsonIndent(raw);
    const trailingNewline = raw.endsWith('\n') ? '\n' : '';
    const nextRaw = JSON.stringify(parsed, null, indent) + trailingNewline;
    const tmpPath = `${target.configJsonPath}.tmp.${process.pid}.${Date.now()}`;
    await writeFile(tmpPath, nextRaw, 'utf8');
    await rename(tmpPath, target.configJsonPath);
  }

  return {
    id: target.id,
    folderPath: resolvedFolder,
    paths: extractFolderPathsFromConfig(parsed),
  };
}

export function compareVersions(a?: string, b?: string): number {
  if (!a && !b) return 0;
  if (a && !b) return 1;
  if (!a && b) return -1;
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split(/[.-]/)
      .map((part) => {
        const n = Number.parseInt(part, 10);
        return Number.isNaN(n) ? 0 : n;
      });
  const pa = parse(a!);
  const pb = parse(b!);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export type WorkspaceRelation = 'current' | 'same' | 'superset' | 'subset' | 'none';

export function computeWorkspaceRelation(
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
    const key = normalizePath(p);
    if (key && !projByKey.has(key)) projByKey.set(key, p);
  }
  const refByKey = new Map<string, string>();
  for (const r of referencePaths) {
    const key = normalizePath(r);
    if (key && !refByKey.has(key)) refByKey.set(key, r);
  }

  if (projByKey.size === 0 || refByKey.size === 0) {
    return { relation: 'none', extraPaths: [], missingPaths: [] };
  }

  let intersectionCount = 0;
  const extraPaths: string[] = [];
  for (const [key, raw] of projByKey.entries()) {
    if (refByKey.has(key)) {
      intersectionCount++;
    } else {
      extraPaths.push(raw);
    }
  }

  if (intersectionCount === 0) {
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

export interface HistoryFolderEntry {
  path: string;
  name: string;
  exists: boolean;
}

export async function listAntigravityHistoryFolders(opts?: {
  storageDirs?: string[];
  dismissedPaths?: string[];
  recordedPaths?: string[];
}): Promise<HistoryFolderEntry[]> {
  const entries = await readAntigravityRecentProjectEntries(
    opts?.storageDirs ?? getAntigravityStorageDirs(),
  );
  const dismissedSet = new Set(
    (opts?.dismissedPaths ?? []).map((p) => normalizePath(p)).filter(Boolean),
  );
  const seenKeys = new Set<string>();
  const results: HistoryFolderEntry[] = [];

  for (const recorded of opts?.recordedPaths ?? []) {
    const resolved = resolve(recorded);
    const key = normalizePath(resolved);
    if (!key || dismissedSet.has(key) || seenKeys.has(key)) continue;
    seenKeys.add(key);
    results.push({
      path: resolved,
      name: basename(resolved) || resolved,
      exists: existsSync(resolved),
    });
  }

  for (const entry of entries) {
    const key = normalizePath(entry.path);
    if (!key || dismissedSet.has(key) || seenKeys.has(key)) continue;
    seenKeys.add(key);
    results.push({
      path: entry.path,
      name: entry.label?.trim() || basename(entry.path) || entry.path,
      exists: existsSync(entry.path),
    });
  }
  return results;
}

export async function scanLocalProjects(opts: {
  workspaceFolders?: string[];
  antigravityStorageDirs?: string[];
  antigravityProjectConfigDir?: string;
  liftHome: string;
}): Promise<ProjectInfo[]> {
  const workspaceByNorm = new Map<string, string>();
  for (const ws of opts.workspaceFolders ?? []) {
    const trimmed = ws.trim();
    if (!trimmed) continue;
    const resolved = resolve(trimmed);
    const key = normalizePath(resolved);
    if (!workspaceByNorm.has(key)) {
      workspaceByNorm.set(key, resolved);
    }
  }

  const configEntries = await readAntigravityProjectConfigs(
    opts.antigravityProjectConfigDir ?? getAntigravityProjectConfigDir(),
  );
  const configCoveredKeys = new Set<string>();
  const results: ProjectInfo[] = [];

  for (const entry of configEntries) {
    let matchesWorkspace = false;
    for (const p of entry.paths) {
      const key = normalizePath(p);
      configCoveredKeys.add(key);
      if (workspaceByNorm.has(key)) {
        matchesWorkspace = true;
      }
    }
    const source: ProjectInfo['source'] = matchesWorkspace ? 'workspace' : 'antigravity';
    const existingDirs = entry.paths.filter((p) => existsSync(p));
    if (existingDirs.length > 0) {
      const detectedDirs = await mergeDetectedProjectDirs(existingDirs, source);
      results.push({
        id: entry.id,
        path: entry.path,
        paths: entry.paths,
        name: entry.name,
        hasProjectConfig: detectedDirs.length > 0,
        inheritsGlobal: detectedDirs.length === 0,
        detectedDirs,
        source,
        configJsonPath: entry.configJsonPath,
        ...(entry.isScheduled ? { isScheduled: true } : {}),
      });
    } else {
      results.push({
        id: entry.id,
        path: entry.path,
        paths: entry.paths,
        name: entry.name,
        hasProjectConfig: false,
        inheritsGlobal: true,
        detectedDirs: [],
        source,
        configJsonPath: entry.configJsonPath,
        ...(entry.isScheduled ? { isScheduled: true } : {}),
      });
    }
  }

  const envProjectName = process.env.ANTIGRAVITY_PROJECT_NAME?.trim() || undefined;
  for (const [key, wsPath] of workspaceByNorm.entries()) {
    if (configCoveredKeys.has(key)) continue;
    if (await isDir(wsPath)) {
      results.push(
        await inspectProjectConfig(wsPath, 'workspace', {
          envProjectName,
        }),
      );
    } else {
      results.push({
        id: wsPath,
        path: wsPath,
        paths: [wsPath],
        name: envProjectName || basename(wsPath) || wsPath,
        hasProjectConfig: false,
        inheritsGlobal: true,
        detectedDirs: [],
        source: 'workspace',
      });
    }
  }

  const priority: Record<ProjectInfo['source'], number> = {
    workspace: 0,
    antigravity: 1,
    registered: 2,
  };

  return results.sort((a, b) => {
    const pDiff = priority[a.source] - priority[b.source];
    if (pDiff !== 0) return pDiff;
    const nameDiff = a.name.localeCompare(b.name);
    if (nameDiff !== 0) return nameDiff;
    return a.id.localeCompare(b.id);
  });
}

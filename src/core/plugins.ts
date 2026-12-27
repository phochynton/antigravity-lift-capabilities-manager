import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { assertSafeDirectoryTree, assertSafeWriteDestination } from './guard.js';
import type { PluginEntry } from './types.js';

export const DEFAULT_PLUGINS_ROOT = '/opt/antigravity/plugins';

export interface InstalledPlugin {
  name: string;
  path: string;
  skills: string[];
  displayName?: string;
  version?: string;
  description?: string;
  writable?: boolean;
  enabled?: boolean;
}

function isEnoent(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as NodeJS.ErrnoException).code === 'ENOENT'
  );
}

async function isDirectory(targetPath: string): Promise<boolean> {
  try {
    const info = await stat(targetPath);
    return info.isDirectory();
  } catch {
    return false;
  }
}

async function readPluginMetadata(pluginDir: string): Promise<{
  displayName?: string;
  version?: string;
  description?: string;
}> {
  try {
    const raw = await readFile(join(pluginDir, 'plugin.json'), 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return {
      displayName:
        typeof parsed.displayName === 'string' ? parsed.displayName : undefined,
      version: typeof parsed.version === 'string' ? parsed.version : undefined,
      description:
        typeof parsed.description === 'string' ? parsed.description : undefined,
    };
  } catch {
    return {};
  }
}

async function readBundledSkills(pluginDir: string): Promise<string[]> {
  const skillsDir = join(pluginDir, 'skills');
  let entries: string[];
  try {
    entries = await readdir(skillsDir);
  } catch (err) {
    if (isEnoent(err)) {
      return [];
    }
    throw err;
  }

  const skills: string[] = [];
  for (const entry of entries) {
    if (entry.startsWith('.')) {
      continue;
    }
    if (await isDirectory(join(skillsDir, entry))) {
      skills.push(entry);
    }
  }
  return skills.sort();
}

export async function scanPlugins(
  pluginsRoot: string = DEFAULT_PLUGINS_ROOT,
): Promise<InstalledPlugin[]> {
  let entries: string[];
  try {
    entries = await readdir(pluginsRoot);
  } catch (err) {
    if (isEnoent(err)) {
      return [];
    }
    throw err;
  }

  const plugins: InstalledPlugin[] = [];
  for (const entry of entries.sort()) {
    if (entry.startsWith('.')) {
      continue;
    }
    const pluginPath = join(pluginsRoot, entry);
    if (!(await isDirectory(pluginPath))) {
      continue;
    }

    const [meta, skills] = await Promise.all([
      readPluginMetadata(pluginPath),
      readBundledSkills(pluginPath),
    ]);

    plugins.push({
      name: entry,
      path: pluginPath,
      skills,
      ...meta,
    });
  }

  return plugins;
}

async function readPluginsJsonEntries(manifestPath: string): Promise<string[]> {
  try {
    const raw = await readFile(manifestPath, 'utf8');
    const parsed = JSON.parse(raw) as { entries?: Array<{ path?: string }> };
    if (!Array.isArray(parsed?.entries)) return [];
    return parsed.entries
      .map((e) => (typeof e?.path === 'string' ? e.path.trim() : ''))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export interface ScopedPluginRoot {
  path: string;
  scope: 'project' | 'global';
}

export async function resolveScopedPluginRoots(opts: {
  geminiHome: string;
  projectDir?: string;
  envPluginsRoot?: string;
  includeGlobal?: boolean;
}): Promise<ScopedPluginRoot[]> {
  const roots: ScopedPluginRoot[] = [];
  if (opts.projectDir) {
    roots.push({ path: join(opts.projectDir, '.agents', 'plugins'), scope: 'project' });
    const projectEntries = await readPluginsJsonEntries(
      join(opts.projectDir, '.agents', 'plugins.json'),
    );
    for (const p of projectEntries) {
      roots.push({ path: p, scope: 'project' });
    }
  }
  if (opts.includeGlobal !== false) {
    if (opts.envPluginsRoot?.trim()) {
      roots.push({ path: opts.envPluginsRoot.trim(), scope: 'global' });
    }
    roots.push({ path: join(opts.geminiHome, 'config', 'plugins'), scope: 'global' });
    const globalEntries = await readPluginsJsonEntries(
      join(opts.geminiHome, 'config', 'plugins.json'),
    );
    for (const p of globalEntries) {
      roots.push({ path: p, scope: 'global' });
    }
  }
  return roots;
}

export async function resolvePluginRoots(opts: {
  geminiHome: string;
  projectDir?: string;
  envPluginsRoot?: string;
}): Promise<string[]> {
  const scoped = await resolveScopedPluginRoots(opts);
  const ordered: string[] = [];
  if (opts.envPluginsRoot?.trim()) {
    ordered.push(opts.envPluginsRoot.trim());
  }
  for (const r of scoped) {
    ordered.push(r.path);
  }
  return Array.from(new Set(ordered));
}

export async function scanPluginsFromRoots(roots: string[]): Promise<InstalledPlugin[]> {
  const seen = new Set<string>();
  const all: InstalledPlugin[] = [];
  for (const root of roots) {
    const resolvedRoot = resolve(root);
    const writable = !resolvedRoot.startsWith('/opt/antigravity/');
    const found = await scanPlugins(root);
    for (const plugin of found) {
      if (!seen.has(plugin.name)) {
        seen.add(plugin.name);
        all.push({ ...plugin, writable, enabled: true });
      }
    }
  }
  return all.sort((a, b) => a.name.localeCompare(b.name));
}

function validatePluginName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed)) {
    throw new Error(`Invalid plugin name "${name}"`);
  }
  return trimmed;
}

function getErrorCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code ?? '')
    : '';
}

function isWindowsLockError(err: unknown): boolean {
  const code = getErrorCode(err);
  return code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
}

function isInsideDir(targetPath: string, parentDir: string): boolean {
  const norm = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p));
  const t = norm(targetPath);
  const p = norm(parentDir);
  return t === p || t.startsWith(`${p}/`) || t.startsWith(`${p}\\`);
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function movePluginDir(src: string, dest: string): Promise<void> {
  await mkdir(dirname(dest), { recursive: true });
  if (await isDirectory(dest)) {
    await rm(dest, { recursive: true, force: true });
  }
  const retryDelays = [0, 80, 200];
  let lastErr: unknown;
  for (const delay of retryDelays) {
    if (delay > 0) await sleepMs(delay);
    try {
      await rename(src, dest);
      return;
    } catch (err) {
      lastErr = err;
      const code = getErrorCode(err);
      if (code === 'EXDEV') break;
      if (!isWindowsLockError(err)) throw err;
    }
  }
  const code = getErrorCode(lastErr);
  if (code !== 'EXDEV' && !isWindowsLockError(lastErr)) {
    throw lastErr;
  }
  await cp(src, dest, { recursive: true, force: true });
  try {
    await rm(src, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch (rmErr) {
    // Roll back the copied destination so we never leave a duplicate plugin
    await rm(dest, { recursive: true, force: true }).catch(() => {});
    throw rmErr;
  }
}

export async function listDisabledPlugins(liftHome: string): Promise<InstalledPlugin[]> {
  const stashRoot = join(liftHome, 'disabled', 'plugins');
  let entries: string[];
  try {
    entries = await readdir(stashRoot);
  } catch {
    return [];
  }
  const results: InstalledPlugin[] = [];
  for (const entry of entries.sort()) {
    if (entry.startsWith('.')) continue;
    const pluginDir = join(stashRoot, entry);
    if (!(await isDirectory(pluginDir))) continue;
    const [meta, skills] = await Promise.all([
      readPluginMetadata(pluginDir),
      readBundledSkills(pluginDir),
    ]);
    let originalPath = pluginDir;
    try {
      const originMeta = JSON.parse(await readFile(join(stashRoot, `.${entry}.origin.json`), 'utf8')) as {
        path?: string;
      };
      if (typeof originMeta.path === 'string' && originMeta.path.trim()) {
        originalPath = originMeta.path;
      }
    } catch {
      // Optional metadata
    }
    results.push({
      name: entry,
      path: originalPath,
      skills,
      ...meta,
      writable: true,
      enabled: false,
    });
  }
  return results;
}

export async function togglePlugin(opts: {
  name: string;
  pluginPath: string;
  liftHome: string;
  enable: boolean;
  defaultTargetRoot: string;
  geminiHome?: string;
  moveDirFn?: (src: string, dest: string) => Promise<void>;
}): Promise<void> {
  const safeName = validatePluginName(opts.name);
  const resolvedPath = resolve(opts.pluginPath);
  if (resolvedPath.startsWith('/opt/antigravity/')) {
    throw new Error('Cannot disable read-only system plugin');
  }

  const moveFn = opts.moveDirFn ?? movePluginDir;
  const stashRoot = join(opts.liftHome, 'disabled', 'plugins');
  const stashPath = join(stashRoot, safeName);
  const originFile = join(stashRoot, `.${safeName}.origin.json`);

  if (!opts.enable) {
    if (!(await isDirectory(resolvedPath))) {
      if (await isDirectory(stashPath)) return;
      throw new Error(`Plugin "${safeName}" not found at ${resolvedPath}`);
    }
    await mkdir(stashRoot, { recursive: true });
    await writeFile(originFile, `${JSON.stringify({ path: resolvedPath }, null, 2)}\n`, 'utf8');
    try {
      await moveFn(resolvedPath, stashPath);
    } catch (err) {
      await rm(originFile, { force: true }).catch(() => {});
      const globalPluginsDir = opts.geminiHome
        ? join(opts.geminiHome, 'config', 'plugins')
        : undefined;
      if (
        isWindowsLockError(err) &&
        opts.geminiHome &&
        globalPluginsDir &&
        isInsideDir(resolvedPath, globalPluginsDir)
      ) {
        await setPluginEnabledInGlobalConfig(opts.geminiHome, safeName, false);
        return;
      }
      throw err;
    }
    return;
  }

  if (!(await isDirectory(stashPath))) {
    if (await isDirectory(resolvedPath)) {
      if (opts.geminiHome) {
        await unblockPluginInGlobalConfig(opts.geminiHome, safeName);
      }
      return;
    }
    throw new Error(`Disabled plugin "${safeName}" not found in ${stashPath}`);
  }

  let restorePath = join(opts.defaultTargetRoot, safeName);
  try {
    const originMeta = JSON.parse(await readFile(originFile, 'utf8')) as { path?: string };
    if (typeof originMeta.path === 'string' && originMeta.path.trim()) {
      restorePath = originMeta.path;
    }
  } catch {
    // Fallback to defaultTargetRoot
  }

  await moveFn(stashPath, restorePath);
  await rm(originFile, { force: true }).catch(() => {});
  if (opts.geminiHome) {
    await unblockPluginInGlobalConfig(opts.geminiHome, safeName).catch(() => {});
  }
}

function runGitClone(url: string, dest: string): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      'git',
      ['clone', '--filter=blob:none', '--single-branch', '--depth=1', url, dest],
      { encoding: 'utf8' },
      (err, _stdout, stderr) => {
        if (!err) {
          resolvePromise();
          return;
        }
        rejectPromise(new Error(stderr?.trim() || err.message || `git clone failed for ${url}`));
      },
    );
  });
}

function parsePluginSource(source: string): { kind: 'github'; url: string; defaultName: string } | { kind: 'local'; path: string; defaultName: string } {
  const trimmed = source.trim();
  if (!trimmed) {
    throw new Error('Plugin source cannot be empty');
  }
  if (/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(trimmed)) {
    const repo = trimmed.split('/')[1];
    return {
      kind: 'github',
      url: `https://github.com/${trimmed}.git`,
      defaultName: repo.replace(/\.git$/, ''),
    };
  }
  if (/^https?:\/\//i.test(trimmed) || /^git@/i.test(trimmed)) {
    const cleaned = trimmed.replace(/\/+$/, '').replace(/\.git$/, '');
    const parts = cleaned.split(/[/:]/);
    const defaultName = parts[parts.length - 1] || 'plugin';
    return { kind: 'github', url: trimmed, defaultName };
  }
  const resolved = resolve(trimmed);
  return { kind: 'local', path: resolved, defaultName: basename(resolved) };
}

export async function installPluginFromSource(opts: {
  source: string;
  targetRoot: string;
  name?: string;
  allowPluginHooks?: boolean;
}): Promise<InstalledPlugin> {
  const parsed = parsePluginSource(opts.source);
  const safeName = validatePluginName(opts.name ?? parsed.defaultName);
  const destDir = join(opts.targetRoot, safeName);
  const guardOpts = {
    allowPluginHooks: Boolean(opts.allowPluginHooks),
    pluginTargetRoot: destDir,
  };

  assertSafeWriteDestination(destDir, [opts.targetRoot], guardOpts);

  const tmpBase = await mkdtemp(join(tmpdir(), 'lift-plugin-stage-'));
  const stageDir = join(tmpBase, safeName);
  try {
    if (parsed.kind === 'github') {
      await runGitClone(parsed.url, stageDir);
      await rm(join(stageDir, '.git'), { recursive: true, force: true });
    } else {
      if (!(await isDirectory(parsed.path))) {
        throw new Error(`Plugin source directory not found: ${parsed.path}`);
      }
      assertSafeDirectoryTree(parsed.path, destDir, [opts.targetRoot], guardOpts);
      await cp(parsed.path, stageDir, {
        recursive: true,
        force: true,
        filter: (src) => basename(src) !== '.git' && basename(src) !== 'node_modules',
      });
    }

    assertSafeDirectoryTree(stageDir, destDir, [opts.targetRoot], guardOpts);

    await mkdir(opts.targetRoot, { recursive: true });
    assertSafeWriteDestination(destDir, [opts.targetRoot], guardOpts);
    await rm(destDir, { recursive: true, force: true });
    await movePluginDir(stageDir, destDir);
  } finally {
    await rm(tmpBase, { recursive: true, force: true }).catch(() => {});
  }

  const [meta, skills] = await Promise.all([
    readPluginMetadata(destDir),
    readBundledSkills(destDir),
  ]);

  return {
    name: safeName,
    path: destDir,
    skills,
    ...meta,
    writable: !resolve(destDir).startsWith('/opt/antigravity/'),
    enabled: true,
  };
}

export async function removePlugin(opts: {
  name: string;
  pluginPath?: string;
  liftHome: string;
}): Promise<void> {
  const safeName = validatePluginName(opts.name);
  const stashRoot = join(opts.liftHome, 'disabled', 'plugins');
  const stashPath = join(stashRoot, safeName);
  const originFile = join(stashRoot, `.${safeName}.origin.json`);

  let removed = false;
  if (opts.pluginPath) {
    const resolvedPath = resolve(opts.pluginPath);
    if (resolvedPath.startsWith('/opt/antigravity/')) {
      throw new Error('Cannot remove read-only system plugin');
    }
    if (await isDirectory(resolvedPath)) {
      await rm(resolvedPath, { recursive: true, force: true });
      removed = true;
    }
  }

  if (await isDirectory(stashPath)) {
    await rm(stashPath, { recursive: true, force: true });
    removed = true;
  }
  await rm(originFile, { force: true }).catch(() => {});

  if (!removed) {
    throw new Error(`Plugin "${safeName}" not found`);
  }
}

export async function movePlugin(opts: {
  name: string;
  sourcePath: string;
  targetRoot: string;
}): Promise<{ path: string }> {
  const safeName = validatePluginName(opts.name);
  const resolvedSource = resolve(opts.sourcePath);
  if (resolvedSource.startsWith('/opt/antigravity/')) {
    throw new Error('Cannot move read-only system plugin');
  }
  if (!(await isDirectory(resolvedSource))) {
    throw new Error(`Plugin "${safeName}" not found at ${resolvedSource}`);
  }
  const destPath = join(resolve(opts.targetRoot), safeName);
  if (destPath === resolvedSource) {
    return { path: destPath };
  }
  if (await isDirectory(destPath)) {
    throw new Error(`Plugin "${safeName}" already exists at ${destPath}`);
  }
  await movePluginDir(resolvedSource, destPath);
  return { path: destPath };
}

export function verifyRequiredPlugins(
  required: PluginEntry[],
  installed: InstalledPlugin[],
): { ok: boolean; missing: string[] } {
  const installedNames = new Set(installed.map((p) => p.name));
  const missing = required
    .filter((entry) => entry.required && !installedNames.has(entry.name))
    .map((entry) => entry.name);

  return {
    ok: missing.length === 0,
    missing,
  };
}

export async function readGlobalConfigDisabledPlugins(
  geminiHome: string,
): Promise<Set<string>> {
  const configPath = join(geminiHome, 'config', 'config.json');
  const disabled = new Set<string>();
  try {
    const raw = await readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      plugins?: Record<string, { enabled?: unknown } | unknown>;
    };
    if (parsed && typeof parsed.plugins === 'object' && parsed.plugins !== null) {
      for (const [name, entry] of Object.entries(parsed.plugins)) {
        if (
          entry &&
          typeof entry === 'object' &&
          'enabled' in entry &&
          (entry as { enabled?: unknown }).enabled === false
        ) {
          disabled.add(name);
        }
      }
    }
  } catch {
    // Missing or unreadable config.json -> no blocked plugins
  }
  return disabled;
}

async function writeJsonAtomic(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tmpPath = join(
    dirname(filePath),
    `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  try {
    await writeFile(tmpPath, content, 'utf8');
    await rename(tmpPath, filePath);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {});
    if (isWindowsLockError(err)) {
      await writeFile(filePath, content, 'utf8');
      return;
    }
    throw err;
  }
}

export async function setPluginEnabledInGlobalConfig(
  geminiHome: string,
  pluginName: string,
  enabled: boolean,
): Promise<{ updated: boolean; configPath: string }> {
  const safeName = validatePluginName(pluginName);
  const configPath = join(geminiHome, 'config', 'config.json');
  let rawExisting: string | null = null;
  let parsed: Record<string, unknown> = {};
  try {
    rawExisting = await readFile(configPath, 'utf8');
    parsed = JSON.parse(rawExisting) as Record<string, unknown>;
  } catch (err) {
    if (!isEnoent(err)) {
      throw err;
    }
  }

  const pluginsObj =
    parsed.plugins && typeof parsed.plugins === 'object' && !Array.isArray(parsed.plugins)
      ? (parsed.plugins as Record<string, unknown>)
      : {};
  const existingEntry =
    pluginsObj[safeName] && typeof pluginsObj[safeName] === 'object' && !Array.isArray(pluginsObj[safeName])
      ? (pluginsObj[safeName] as Record<string, unknown>)
      : {};

  if (existingEntry.enabled === enabled) {
    return { updated: false, configPath };
  }

  if (rawExisting !== null) {
    await writeFile(`${configPath}.bak`, rawExisting, 'utf8');
  }
  const nextConfig = {
    ...parsed,
    plugins: {
      ...pluginsObj,
      [safeName]: { ...existingEntry, enabled },
    },
  };
  await writeJsonAtomic(configPath, `${JSON.stringify(nextConfig, null, 2)}\n`);
  return { updated: true, configPath };
}

export async function unblockPluginInGlobalConfig(
  geminiHome: string,
  pluginName: string,
): Promise<{ unblocked: boolean; configPath: string }> {
  const safeName = validatePluginName(pluginName);
  const configPath = join(geminiHome, 'config', 'config.json');
  let parsed: Record<string, unknown>;
  try {
    const raw = await readFile(configPath, 'utf8');
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch (err) {
    if (isEnoent(err)) {
      return { unblocked: false, configPath };
    }
    throw err;
  }

  const pluginsObj = parsed.plugins;
  if (!pluginsObj || typeof pluginsObj !== 'object' || Array.isArray(pluginsObj)) {
    return { unblocked: false, configPath };
  }
  const pluginsRecord = pluginsObj as Record<string, unknown>;
  const entry = pluginsRecord[safeName];
  if (!entry || typeof entry !== 'object' || (entry as { enabled?: unknown }).enabled !== false) {
    return { unblocked: false, configPath };
  }

  const res = await setPluginEnabledInGlobalConfig(geminiHome, safeName, true);
  return { unblocked: res.updated, configPath: res.configPath };
}


import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { PluginEntry } from './types.js';

export const DEFAULT_PLUGINS_ROOT = '/opt/antigravity/plugins';

export interface InstalledPlugin {
  name: string;
  path: string;
  skills: string[];
  displayName?: string;
  version?: string;
  description?: string;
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

export async function resolvePluginRoots(opts: {
  geminiHome: string;
  projectDir?: string;
  envPluginsRoot?: string;
}): Promise<string[]> {
  const roots: string[] = [];
  if (opts.envPluginsRoot?.trim()) {
    roots.push(opts.envPluginsRoot.trim());
  }
  if (opts.projectDir) {
    roots.push(join(opts.projectDir, '.agents', 'plugins'));
    roots.push(...(await readPluginsJsonEntries(join(opts.projectDir, '.agents', 'plugins.json'))));
  }
  roots.push(join(opts.geminiHome, 'config', 'plugins'));
  roots.push(...(await readPluginsJsonEntries(join(opts.geminiHome, 'config', 'plugins.json'))));
  roots.push(join(opts.geminiHome, 'plugins'));
  roots.push(DEFAULT_PLUGINS_ROOT);

  return Array.from(new Set(roots));
}

export async function scanPluginsFromRoots(roots: string[]): Promise<InstalledPlugin[]> {
  const seen = new Set<string>();
  const all: InstalledPlugin[] = [];
  for (const root of roots) {
    const found = await scanPlugins(root);
    for (const plugin of found) {
      if (!seen.has(plugin.name)) {
        seen.add(plugin.name);
        all.push(plugin);
      }
    }
  }
  return all.sort((a, b) => a.name.localeCompare(b.name));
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

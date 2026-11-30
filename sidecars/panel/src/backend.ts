import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  exportProjectToBundle,
  readBundle,
  resolvePathWithTilde,
  syncProject,
  writeBundle,
} from '../../../src/core/bundle.js';
import { resolveLocale, type SupportedLocale } from '../../../src/core/i18n.js';
import {
  readMergedMcpConfig,
  resolveMcpConfigPaths,
  toggleMcpServer,
  type RawMcpServer,
} from '../../../src/core/mcp.js';
import {
  DEFAULT_PLUGINS_ROOT,
  resolvePluginRoots,
  scanPluginsFromRoots,
} from '../../../src/core/plugins.js';
import {
  getDefaultScanRoots,
  inspectProjectConfig,
  scanLocalProjects,
} from '../../../src/core/projects.js';
import {
  DEFAULT_BUILTIN_SKILLS_ROOT,
  getSkillStashRoot,
  listAllCallableSkills,
  setSkillInvocationMode,
  toggleSkill,
  validateSkillName,
} from '../../../src/core/skills.js';
import {
  getLiftHome,
  loadProfile,
  readLocalSecrets,
  registerProject,
  saveProfile,
  writeLocalSecrets,
} from '../../../src/core/state.js';
import type {
  BundleManifest,
  LiftProfile,
  McpEntry,
  McpTransport,
  ResourceScope,
} from '../../../src/core/types.js';

function maskSecret(value: string): string {
  if (!value) return '';
  if (value.length <= 4) return '••••';
  return `••••${value.slice(-4)}`;
}

function inferTransport(raw: RawMcpServer): McpTransport {
  if (raw.command !== undefined) return 'stdio';
  const declared = raw.type ?? raw.transport;
  if (
    declared === 'sse' ||
    declared === 'http' ||
    declared === 'streamable-http' ||
    declared === 'stdio'
  ) {
    return declared;
  }
  const url = raw.url ?? raw.serverUrl;
  if (url) return url.endsWith('/sse') ? 'sse' : 'http';
  return 'stdio';
}

async function listProfiles(liftHome: string): Promise<LiftProfile[]> {
  const profilesDir = join(liftHome, 'profiles');
  let entries: string[];
  try {
    entries = await readdir(profilesDir);
  } catch {
    return [];
  }
  const profiles: LiftProfile[] = [];
  for (const entry of entries.sort()) {
    if (!entry.endsWith('.json')) continue;
    const name = entry.slice(0, -'.json'.length);
    try {
      profiles.push(await loadProfile(liftHome, name));
    } catch {
      // Skip malformed profile files
    }
  }
  return profiles;
}

async function scanDisabledSkillsDir(dir: string, scope: ResourceScope) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const result = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === 'global' || entry.name === 'projects') continue;
    const skillPath = join(dir, entry.name);
    let hasSkillMd = false;
    try {
      hasSkillMd = (await stat(join(skillPath, 'SKILL.md'))).isFile();
    } catch {
      hasSkillMd = false;
    }
    result.push({
      name: entry.name,
      path: skillPath,
      scope,
      hasSkillMd,
      enabled: false,
      origin: scope,
      invocationMode: 'auto' as const,
      writable: true,
    });
  }
  return result;
}

async function listDisabledSkills(liftHome: string, projectDir?: string) {
  const roots: Array<{ dir: string; scope: ResourceScope }> = [
    { dir: getSkillStashRoot(liftHome, 'global'), scope: 'global' },
  ];
  if (projectDir) {
    roots.push({ dir: getSkillStashRoot(liftHome, 'project', projectDir), scope: 'project' });
  }
  roots.push({
    dir: join(liftHome, 'disabled', 'skills'),
    scope: projectDir ? 'project' : 'global',
  });

  const seen = new Set<string>();
  const result = [];
  for (const root of roots) {
    const items = await scanDisabledSkillsDir(root.dir, root.scope);
    for (const item of items) {
      const key = `${item.scope}:${item.name}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push(item);
      }
    }
  }
  return result;
}

async function listDisabledMcps(
  liftHome: string,
): Promise<Array<{ name: string; server: RawMcpServer }>> {
  const stashRoot = join(liftHome, 'disabled', 'mcps');
  let entries: string[];
  try {
    entries = await readdir(stashRoot);
  } catch {
    return [];
  }
  const results: Array<{ name: string; server: RawMcpServer }> = [];
  for (const entry of entries.sort()) {
    if (!entry.endsWith('.json')) continue;
    try {
      const raw = await readFile(join(stashRoot, entry), 'utf8');
      const parsed = JSON.parse(raw) as { name?: string; server?: RawMcpServer };
      const name = parsed.name ?? entry.slice(0, -'.json'.length);
      const server = parsed.server ?? (parsed as RawMcpServer);
      results.push({ name, server });
    } catch {
      // Ignore malformed stash file
    }
  }
  return results;
}

function getEnvPaths() {
  const liftHome = getLiftHome(process.env.LIFT_HOME);
  const geminiHome = process.env.GEMINI_HOME?.trim() || join(homedir(), '.gemini');
  const agentsHome = join(homedir(), '.agents');
  const mcpConfigPath =
    process.env.LIFT_MCP_CONFIG?.trim() ||
    join(geminiHome, 'antigravity', 'mcp_config.json');
  const pluginsRoot =
    process.env.LIFT_PLUGINS_ROOT?.trim() || DEFAULT_PLUGINS_ROOT;
  const builtinSkillsRoot = DEFAULT_BUILTIN_SKILLS_ROOT;
  return {
    liftHome,
    geminiHome,
    agentsHome,
    mcpConfigPath,
    pluginsRoot,
    builtinSkillsRoot,
  };
}

async function readSavedLocale(liftHome: string): Promise<'auto' | SupportedLocale> {
  try {
    const raw = await readFile(join(liftHome, 'preferences.json'), 'utf8');
    const parsed = JSON.parse(raw) as { locale?: string };
    if (parsed.locale === 'zh-TW' || parsed.locale === 'en') {
      return parsed.locale;
    }
  } catch {
    // Default to auto
  }
  return 'auto';
}

async function writeSavedLocale(
  liftHome: string,
  locale: 'auto' | SupportedLocale,
): Promise<void> {
  const filePath = join(liftHome, 'preferences.json');
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify({ locale }, null, 2)}\n`, 'utf8');
}

function parseWorkspaceHints(payload?: Record<string, unknown>): string[] {
  const fromPayload = Array.isArray(payload?.workspaceUris)
    ? payload.workspaceUris
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim())
    : [];
  const raw = process.env.ANTIGRAVITY_WORKSPACE_DIRS || process.env.WORKSPACE_FOLDERS || '';
  const fromEnv = raw.trim()
    ? raw
        .split(process.platform === 'win32' ? ';' : ':')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  return Array.from(new Set([...fromPayload, ...fromEnv]));
}

export async function dispatchApi(
  pathname: string,
  payload: Record<string, unknown> = {},
  acceptLanguage?: string,
): Promise<{ status: number; body: unknown }> {
  const paths = getEnvPaths();

  try {
    switch (pathname) {
      case '/api/init': {
        const workspaceHints = parseWorkspaceHints(payload);
        const [projects, profiles, savedLocale] = await Promise.all([
          scanLocalProjects({
            workspaceFolders: workspaceHints,
            scanRoots: getDefaultScanRoots(),
            liftHome: paths.liftHome,
            maxDepth: 2,
          }),
          listProfiles(paths.liftHome),
          readSavedLocale(paths.liftHome),
        ]);
        const locale: SupportedLocale =
          savedLocale === 'auto' ? resolveLocale(acceptLanguage) : savedLocale;
        return {
          status: 200,
          body: {
            locale,
            projects,
            profiles,
            activeWorkspace: workspaceHints[0] ?? null,
          },
        };
      }

      case '/api/projects/rescan': {
        const workspaceHints = parseWorkspaceHints(payload);
        const [projects, profiles] = await Promise.all([
          scanLocalProjects({
            workspaceFolders: workspaceHints,
            scanRoots: getDefaultScanRoots(),
            liftHome: paths.liftHome,
            maxDepth: 2,
          }),
          listProfiles(paths.liftHome),
        ]);
        return { status: 200, body: { projects, profiles } };
      }

      case '/api/projects/register': {
        const rawPath = String(payload.path ?? '').trim();
        if (!rawPath) {
          return { status: 400, body: { error: 'Missing project path' } };
        }
        const resolved = resolvePathWithTilde(homedir(), rawPath);
        await registerProject(paths.liftHome, resolved);
        const projects = await scanLocalProjects({
          workspaceFolders: parseWorkspaceHints(),
          scanRoots: getDefaultScanRoots(),
          liftHome: paths.liftHome,
          maxDepth: 2,
        });
        return { status: 200, body: { projects, registeredPath: resolved } };
      }

      case '/api/locale': {
        const nextLocale = String(payload.locale ?? 'auto');
        if (nextLocale === 'auto' || nextLocale === 'zh-TW' || nextLocale === 'en') {
          await writeSavedLocale(paths.liftHome, nextLocale);
        }
        const saved = await readSavedLocale(paths.liftHome);
        const locale: SupportedLocale =
          saved === 'auto' ? resolveLocale(acceptLanguage) : saved;
        return { status: 200, body: { locale } };
      }

      case '/api/resources': {
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        const projectDir =
          projectParam && projectParam !== 'global' && projectParam.trim().length > 0
            ? resolve(projectParam)
            : undefined;

        const pluginRoots = await resolvePluginRoots({
          geminiHome: paths.geminiHome,
          projectDir,
          envPluginsRoot: process.env.LIFT_PLUGINS_ROOT,
        });
        const plugins = await scanPluginsFromRoots(pluginRoots);

        const mcpPaths = resolveMcpConfigPaths(paths.geminiHome, projectDir);
        if (!mcpPaths.includes(paths.mcpConfigPath)) {
          mcpPaths.push(paths.mcpConfigPath);
        }
        for (const plugin of plugins) {
          mcpPaths.push(join(plugin.path, 'mcp_config.json'));
        }

        const [
          activeSkills,
          disabledSkills,
          activeMcps,
          disabledMcps,
          allSecrets,
          projectInfo,
        ] = await Promise.all([
          listAllCallableSkills({
            projectDir,
            geminiHome: paths.geminiHome,
            agentsHome: paths.agentsHome,
            builtinSkillsRoot: paths.builtinSkillsRoot,
            pluginsRoots: pluginRoots,
          }),
          listDisabledSkills(paths.liftHome, projectDir),
          readMergedMcpConfig(mcpPaths),
          listDisabledMcps(paths.liftHome),
          readLocalSecrets(paths.liftHome),
          projectDir ? inspectProjectConfig(projectDir, 'workspace') : Promise.resolve(null),
        ]);

        let bundle: BundleManifest | null = null;
        if (projectDir) {
          try {
            bundle = await readBundle(projectDir);
          } catch {
            bundle = null;
          }
        }

        const activeKeys = new Set(activeSkills.map((s) => `${s.scope}:${s.name}`));
        const skills = [
          ...activeSkills.map((s) => ({ ...s, enabled: true })),
          ...disabledSkills.filter((d) => !activeKeys.has(`${d.scope}:${d.name}`)),
        ];

        const projectKey = projectDir ? resolve(projectDir) : 'global';
        const localSecrets = allSecrets[projectKey] ?? {};

        const bundleMcpMap = new Map<string, McpEntry>();
        for (const m of bundle?.mcps ?? []) {
          bundleMcpMap.set(m.name, m);
        }

        const formatMcp = (name: string, raw: RawMcpServer, enabled: boolean) => {
          const bundleEntry = bundleMcpMap.get(name);
          const rawEnv = raw.env && typeof raw.env === 'object' ? raw.env : {};
          const keySet = new Set<string>([
            ...Object.keys(rawEnv),
            ...(bundleEntry?.envKeys ?? []),
          ]);
          const maskedEnv: Record<string, string> = {};
          for (const key of keySet) {
            const val = rawEnv[key] ?? localSecrets[key];
            if (val !== undefined) maskedEnv[key] = maskSecret(val);
          }
          return {
            name,
            scope: bundleEntry?.scope ?? ('project' as ResourceScope),
            transport: bundleEntry?.transport ?? inferTransport(raw),
            command: raw.command,
            args: raw.args,
            url: raw.url ?? raw.serverUrl,
            envKeys: Array.from(keySet).sort(),
            maskedEnv,
            enabled,
          };
        };

        const mcps = [
          ...Object.entries(activeMcps).map(([name, raw]) => formatMcp(name, raw, true)),
          ...disabledMcps
            .filter(({ name }) => !(name in activeMcps))
            .map(({ name, server }) => formatMcp(name, server, false)),
        ].sort((a, b) => a.name.localeCompare(b.name));

        return {
          status: 200,
          body: {
            project: projectDir ?? null,
            projectInfo,
            skills,
            plugins,
            mcps,
            bundle,
          },
        };
      }

      case '/api/skills/content': {
        const skillPath = typeof payload.path === 'string' ? payload.path : undefined;
        if (skillPath) {
          const targetFile = skillPath.endsWith('.md') ? skillPath : join(skillPath, 'SKILL.md');
          const content = await readFile(targetFile, 'utf8');
          return { status: 200, body: { name: String(payload.name ?? ''), content } };
        }
        const safeName = validateSkillName(String(payload.name ?? ''));
        const candidates = [
          join(paths.geminiHome, 'antigravity', 'skills', safeName, 'SKILL.md'),
          join(paths.geminiHome, 'skills', safeName, 'SKILL.md'),
          join(paths.agentsHome, 'skills', safeName, 'SKILL.md'),
        ];
        for (const c of candidates) {
          try {
            return { status: 200, body: { name: safeName, content: await readFile(c, 'utf8') } };
          } catch {
            // Try next
          }
        }
        return { status: 404, body: { error: `SKILL.md not found for "${safeName}"` } };
      }

      case '/api/skills/toggle': {
        const safeName = validateSkillName(String(payload.name ?? ''));
        const enable = Boolean(payload.enable);
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        const hasProject = Boolean(projectParam && projectParam !== 'global');
        const scope: ResourceScope =
          payload.scope === 'global' || !hasProject ? 'global' : 'project';
        const resolvedProject = hasProject ? resolve(projectParam!) : undefined;

        let activeRoot =
          scope === 'project' && resolvedProject
            ? join(resolvedProject, '.agents', 'skills')
            : join(paths.geminiHome, 'skills');

        if (!enable && typeof payload.path === 'string') {
          activeRoot = resolve(payload.path, '..');
        } else if (enable && scope === 'project' && resolvedProject) {
          if (
            !existsSync(join(resolvedProject, '.agents', 'skills')) &&
            existsSync(join(resolvedProject, '.gemini', 'skills'))
          ) {
            activeRoot = join(resolvedProject, '.gemini', 'skills');
          }
        }

        await toggleSkill({
          name: safeName,
          activeRoot,
          liftHome: paths.liftHome,
          enable,
          scope,
          projectDir: scope === 'project' ? resolvedProject : undefined,
        });
        return { status: 200, body: { ok: true } };
      }

      case '/api/skills/invocation-mode': {
        const skillPath = String(payload.path ?? '');
        const mode = payload.mode === 'manual' ? 'manual' : 'auto';
        const writable = payload.writable !== false;
        if (!skillPath) {
          return { status: 400, body: { error: 'Missing skill path' } };
        }
        await setSkillInvocationMode({ skillPath, mode, writable });
        return { status: 200, body: { ok: true } };
      }

      case '/api/mcps/toggle': {
        const name = String(payload.name ?? '');
        const enable = Boolean(payload.enable);
        if (!name) return { status: 400, body: { error: 'Missing MCP name' } };
        await toggleMcpServer(paths.mcpConfigPath, paths.liftHome, name, enable);
        return { status: 200, body: { ok: true } };
      }

      case '/api/mcps/secrets': {
        const env = (payload.env ?? {}) as Record<string, string>;
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        const projectKey =
          projectParam && projectParam !== 'global' ? resolve(projectParam) : 'global';
        await writeLocalSecrets(paths.liftHome, projectKey, env);
        return { status: 200, body: { ok: true } };
      }

      case '/api/bundle/export': {
        const projectParam = String(payload.project ?? '');
        if (!projectParam || projectParam === 'global') {
          return { status: 400, body: { error: 'Missing project directory' } };
        }
        const bundle = await exportProjectToBundle({
          projectDir: resolve(projectParam),
          geminiHome: paths.geminiHome,
          mcpConfigPath: paths.mcpConfigPath,
          pluginsRoot: paths.pluginsRoot,
          name: typeof payload.name === 'string' ? payload.name : undefined,
        });
        return { status: 200, body: { ok: true, bundle } };
      }

      case '/api/bundle/sync': {
        const projectParam = String(payload.project ?? '');
        if (!projectParam || projectParam === 'global') {
          return { status: 400, body: { error: 'Missing project directory' } };
        }
        const report = await syncProject({
          projectDir: resolve(projectParam),
          geminiHome: paths.geminiHome,
          mcpConfigPath: paths.mcpConfigPath,
          liftHome: paths.liftHome,
          pluginsRoot: paths.pluginsRoot,
          additive: Boolean(payload.additive),
          allowMissingEnv: payload.allowMissingEnv !== false,
          isTTY: false,
        });
        return { status: 200, body: { ok: report.ok, report } };
      }

      case '/api/profiles/save': {
        const name = String(payload.name ?? '').trim();
        if (!name) return { status: 400, body: { error: 'Missing profile name' } };
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        let manifest: BundleManifest;
        if (projectParam && projectParam !== 'global') {
          try {
            manifest = await readBundle(resolve(projectParam));
          } catch {
            manifest = await exportProjectToBundle({
              projectDir: resolve(projectParam),
              geminiHome: paths.geminiHome,
              mcpConfigPath: paths.mcpConfigPath,
              pluginsRoot: paths.pluginsRoot,
              name,
            });
          }
        } else {
          manifest = { skills: [], plugins: [], mcps: [] };
        }
        const profile: LiftProfile = {
          name,
          skills: manifest.skills,
          plugins: manifest.plugins,
          mcps: manifest.mcps,
        };
        await saveProfile(paths.liftHome, profile);
        return { status: 200, body: { ok: true, profile } };
      }

      case '/api/profiles/apply': {
        const name = String(payload.name ?? '').trim();
        const projectParam = String(payload.project ?? '');
        if (!name || !projectParam || projectParam === 'global') {
          return { status: 400, body: { error: 'Missing profile name or project' } };
        }
        const profile = await loadProfile(paths.liftHome, name);
        const bundle: BundleManifest = {
          version: 1,
          name: profile.name,
          skills: profile.skills,
          plugins: profile.plugins,
          mcps: profile.mcps,
        };
        await writeBundle(resolve(projectParam), bundle);
        return { status: 200, body: { ok: true, bundle } };
      }

      default:
        return { status: 404, body: { error: `Unknown API route: ${pathname}` } };
    }
  } catch (err) {
    return {
      status: 500,
      body: { error: err instanceof Error ? err.message : String(err) },
    };
  }
}

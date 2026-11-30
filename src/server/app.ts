import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  exportProjectToBundle,
  readBundle,
  resolvePathWithTilde,
  syncProject,
  writeBundle,
} from '../core/bundle.js';
import {
  readMcpConfig,
  toggleMcpServer,
  type RawMcpServer,
} from '../core/mcp.js';
import { DEFAULT_PLUGINS_ROOT, scanPlugins } from '../core/plugins.js';
import {
  getSkillStashRoot,
  listSkills,
  toggleSkill,
  validateSkillName,
} from '../core/skills.js';
import {
  loadProfile,
  readLocalSecrets,
  readRegistry,
  registerProject,
  saveProfile,
  writeLocalSecrets,
} from '../core/state.js';
import type {
  BundleManifest,
  LiftProfile,
  McpEntry,
  McpTransport,
  ResourceScope,
} from '../core/types.js';

export interface StartServerOptions {
  port: number;
  liftHome: string;
  geminiHome: string;
  mcpConfigPath?: string;
  pluginsRoot?: string;
  webDistDir?: string;
}

export interface RunningServer {
  url: string;
  close: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function resolveDefaultWebDistDir(): string {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const compiledPath = resolve(currentDir, '..', 'web');
  if (existsSync(compiledPath)) {
    return compiledPath;
  }
  const sourceFallback = resolve(currentDir, '..', '..', 'dist', 'web');
  if (existsSync(sourceFallback)) {
    return sourceFallback;
  }
  return compiledPath;
}

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {} as T;
  }
  return JSON.parse(raw) as T;
}

function maskSecret(value: string): string {
  if (!value) {
    return '';
  }
  if (value.length <= 4) {
    return '••••';
  }
  return `••••${value.slice(-4)}`;
}

function inferTransport(raw: RawMcpServer): McpTransport {
  if (raw.command !== undefined) {
    return 'stdio';
  }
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
  if (url) {
    return url.endsWith('/sse') ? 'sse' : 'http';
  }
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
    if (!entry.endsWith('.json')) {
      continue;
    }
    const name = entry.slice(0, -'.json'.length);
    try {
      profiles.push(await loadProfile(liftHome, name));
    } catch {
      // Skip malformed profile files in listing
    }
  }
  return profiles;
}

async function scanDisabledSkillsDir(
  dir: string,
  scope: ResourceScope,
): Promise<
  Array<{
    name: string;
    path: string;
    scope: ResourceScope;
    hasSkillMd: boolean;
    enabled: boolean;
  }>
> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const result: Array<{
    name: string;
    path: string;
    scope: ResourceScope;
    hasSkillMd: boolean;
    enabled: boolean;
  }> = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    if (entry.name === 'global' || entry.name === 'projects') {
      continue;
    }
    const skillPath = join(dir, entry.name);
    let hasSkillMd = false;
    try {
      const s = await stat(join(skillPath, 'SKILL.md'));
      hasSkillMd = s.isFile();
    } catch {
      hasSkillMd = false;
    }
    result.push({
      name: entry.name,
      path: skillPath,
      scope,
      hasSkillMd,
      enabled: false,
    });
  }
  return result;
}

async function listDisabledSkills(
  liftHome: string,
  projectDir?: string,
): Promise<
  Array<{
    name: string;
    path: string;
    scope: ResourceScope;
    hasSkillMd: boolean;
    enabled: boolean;
  }>
> {
  const roots: Array<{ dir: string; scope: ResourceScope }> = [
    { dir: getSkillStashRoot(liftHome, 'global'), scope: 'global' },
  ];
  if (projectDir) {
    roots.push({
      dir: getSkillStashRoot(liftHome, 'project', projectDir),
      scope: 'project',
    });
  }
  // Also include legacy flat stash entries (if any) without crossing into global/projects subdirs
  roots.push({
    dir: join(liftHome, 'disabled', 'skills'),
    scope: projectDir ? 'project' : 'global',
  });

  const seen = new Set<string>();
  const result: Array<{
    name: string;
    path: string;
    scope: ResourceScope;
    hasSkillMd: boolean;
    enabled: boolean;
  }> = [];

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
    if (!entry.endsWith('.json')) {
      continue;
    }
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

async function serveStatic(
  reqPath: string,
  webDistDir: string,
  res: ServerResponse,
): Promise<void> {
  const resolvedRoot = resolve(webDistDir);
  let decodedPath = reqPath;
  try {
    decodedPath = decodeURIComponent(reqPath);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  if (decodedPath.includes('\0')) {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  const cleanPath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  let targetPath = resolve(resolvedRoot, cleanPath);

  if (targetPath !== resolvedRoot && !targetPath.startsWith(resolvedRoot + sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    const info = await stat(targetPath);
    if (info.isDirectory()) {
      targetPath = join(targetPath, 'index.html');
    }
  } catch {
    targetPath = join(resolvedRoot, 'index.html');
  }

  try {
    const content = await readFile(targetPath);
    const ext = extname(targetPath).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME_TYPES[ext] ?? 'application/octet-stream',
    });
    res.end(content);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Web dashboard assets not found. Run "npm run build" first.');
  }
}

export async function startServer(
  opts: StartServerOptions,
): Promise<RunningServer> {
  const mcpConfigPath =
    opts.mcpConfigPath ??
    (process.env.LIFT_MCP_CONFIG && process.env.LIFT_MCP_CONFIG.trim().length > 0
      ? process.env.LIFT_MCP_CONFIG
      : join(opts.geminiHome, 'antigravity', 'mcp_config.json'));
  const pluginsRoot =
    opts.pluginsRoot ??
    (process.env.LIFT_PLUGINS_ROOT && process.env.LIFT_PLUGINS_ROOT.trim().length > 0
      ? process.env.LIFT_PLUGINS_ROOT
      : DEFAULT_PLUGINS_ROOT);
  const webDistDir = opts.webDistDir ?? resolveDefaultWebDistDir();

  const server = createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const rawReqPath = (req.url ?? '/').split('?')[0] ?? '/';
    const requestUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = requestUrl.pathname;

    if (!pathname.startsWith('/api/')) {
      if (method !== 'GET' && method !== 'HEAD') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      await serveStatic(rawReqPath, webDistDir, res);
      return;
    }

    try {
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'GET' && pathname === '/api/projects') {
        const [registry, profiles] = await Promise.all([
          readRegistry(opts.liftHome),
          listProfiles(opts.liftHome),
        ]);
        sendJson(res, 200, {
          projects: registry.projects,
          profiles,
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/projects') {
        const body = await readJsonBody<{ path?: string }>(req);
        if (!body.path || !body.path.trim()) {
          sendJson(res, 400, { error: 'Missing project path' });
          return;
        }
        const registry = await registerProject(
          opts.liftHome,
          resolvePathWithTilde(process.cwd(), body.path.trim()),
        );
        sendJson(res, 200, { projects: registry.projects });
        return;
      }

      if (method === 'GET' && pathname === '/api/resources') {
        const projectParam = requestUrl.searchParams.get('project');
        const projectDir =
          projectParam && projectParam !== 'global' && projectParam.trim().length > 0
            ? resolve(projectParam)
            : undefined;

        const [activeSkills, disabledSkills, plugins, activeMcps, disabledMcps, allSecrets] =
          await Promise.all([
            listSkills({ projectDir, geminiHome: opts.geminiHome }),
            listDisabledSkills(opts.liftHome, projectDir),
            scanPlugins(pluginsRoot),
            readMcpConfig(mcpConfigPath),
            listDisabledMcps(opts.liftHome),
            readLocalSecrets(opts.liftHome),
          ]);

        let bundle: BundleManifest | null = null;
        if (projectDir) {
          try {
            bundle = await readBundle(projectDir);
          } catch {
            bundle = null;
          }
        }

        const activeSkillKeys = new Set(activeSkills.map((s) => `${s.scope}:${s.name}`));
        const skills = [
          ...activeSkills.map((s) => ({
            ...s,
            enabled: true,
          })),
          ...disabledSkills.filter((d) => !activeSkillKeys.has(`${d.scope}:${d.name}`)),
        ];

        const projectKey = projectDir ? resolve(projectDir) : 'global';
        const localSecrets = allSecrets[projectKey] ?? {};

        const bundleMcpMap = new Map<string, McpEntry>();
        for (const m of bundle?.mcps ?? []) {
          bundleMcpMap.set(m.name, m);
        }

        const formatMcp = (
          name: string,
          raw: RawMcpServer,
          enabled: boolean,
        ) => {
          const bundleEntry = bundleMcpMap.get(name);
          const rawEnv =
            raw.env && typeof raw.env === 'object' ? raw.env : {};
          const keySet = new Set<string>([
            ...Object.keys(rawEnv),
            ...(bundleEntry?.envKeys ?? []),
          ]);
          const maskedEnv: Record<string, string> = {};
          for (const key of keySet) {
            const val = rawEnv[key] ?? localSecrets[key];
            if (val !== undefined) {
              maskedEnv[key] = maskSecret(val);
            }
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
          ...Object.entries(activeMcps).map(([name, raw]) =>
            formatMcp(name, raw, true),
          ),
          ...disabledMcps
            .filter(({ name }) => !(name in activeMcps))
            .map(({ name, server }) => formatMcp(name, server, false)),
        ].sort((a, b) => a.name.localeCompare(b.name));

        sendJson(res, 200, {
          project: projectDir ?? null,
          skills,
          plugins,
          mcps,
          bundle,
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/skills/content') {
        const rawName = requestUrl.searchParams.get('name');
        const scope = requestUrl.searchParams.get('scope') ?? 'project';
        const projectParam = requestUrl.searchParams.get('project');
        if (!rawName) {
          sendJson(res, 400, { error: 'Missing skill name' });
          return;
        }
        let name: string;
        try {
          name = validateSkillName(rawName);
        } catch (err) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : 'Invalid skill name',
          });
          return;
        }

        const candidates: string[] = [];
        if (scope === 'project' && projectParam && projectParam !== 'global') {
          const projectDir = resolve(projectParam);
          candidates.push(join(projectDir, '.gemini', 'skills', name, 'SKILL.md'));
          candidates.push(join(projectDir, '.agent', 'skills', name, 'SKILL.md'));
          candidates.push(
            join(getSkillStashRoot(opts.liftHome, 'project', projectDir), name, 'SKILL.md'),
          );
        }
        candidates.push(join(opts.geminiHome, 'skills', name, 'SKILL.md'));
        candidates.push(
          join(getSkillStashRoot(opts.liftHome, 'global'), name, 'SKILL.md'),
        );
        candidates.push(join(opts.liftHome, 'disabled', 'skills', name, 'SKILL.md'));

        for (const candidate of candidates) {
          try {
            const content = await readFile(candidate, 'utf8');
            sendJson(res, 200, { name, content });
            return;
          } catch {
            // Try next candidate
          }
        }
        sendJson(res, 404, { error: `SKILL.md not found for "${name}"` });
        return;
      }

      if (method === 'POST' && pathname === '/api/skills/toggle') {
        const body = await readJsonBody<{
          name?: string;
          scope?: ResourceScope;
          project?: string;
          enable?: boolean;
        }>(req);

        if (!body.name || typeof body.enable !== 'boolean') {
          sendJson(res, 400, { error: 'Missing name or enable boolean' });
          return;
        }

        let safeName: string;
        try {
          safeName = validateSkillName(body.name);
        } catch (err) {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : 'Invalid skill name',
          });
          return;
        }

        const hasProject = Boolean(body.project && body.project !== 'global');
        const scope: ResourceScope =
          body.scope === 'global' || !hasProject ? 'global' : 'project';
        const resolvedProject = hasProject ? resolve(body.project!) : undefined;
        let activeRoot =
          scope === 'project' && resolvedProject
            ? join(resolvedProject, '.gemini', 'skills')
            : join(opts.geminiHome, 'skills');

        if (!body.enable && scope === 'project' && resolvedProject) {
          const geminiSkillDir = join(resolvedProject, '.gemini', 'skills', safeName);
          const agentSkillDir = join(resolvedProject, '.agent', 'skills', safeName);
          if (!existsSync(geminiSkillDir) && existsSync(agentSkillDir)) {
            activeRoot = join(resolvedProject, '.agent', 'skills');
          }
        }

        await toggleSkill({
          name: safeName,
          activeRoot,
          liftHome: opts.liftHome,
          enable: body.enable,
          scope,
          projectDir: scope === 'project' ? resolvedProject : undefined,
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/mcps/toggle') {
        const body = await readJsonBody<{ name?: string; enable?: boolean }>(req);
        if (!body.name || typeof body.enable !== 'boolean') {
          sendJson(res, 400, { error: 'Missing name or enable boolean' });
          return;
        }
        await toggleMcpServer(
          mcpConfigPath,
          opts.liftHome,
          body.name,
          body.enable,
        );
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/mcps/secrets') {
        const body = await readJsonBody<{
          project?: string;
          env?: Record<string, string>;
        }>(req);
        if (!body.env || typeof body.env !== 'object') {
          sendJson(res, 400, { error: 'Missing env map' });
          return;
        }
        const projectKey =
          body.project && body.project !== 'global'
            ? resolve(body.project)
            : 'global';
        await writeLocalSecrets(opts.liftHome, projectKey, body.env);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/bundle/export') {
        const body = await readJsonBody<{ project?: string; name?: string }>(req);
        if (!body.project || body.project === 'global') {
          sendJson(res, 400, { error: 'Missing project directory' });
          return;
        }
        const bundle = await exportProjectToBundle({
          projectDir: resolve(body.project),
          geminiHome: opts.geminiHome,
          mcpConfigPath,
          pluginsRoot,
          name: body.name,
        });
        sendJson(res, 200, { ok: true, bundle });
        return;
      }

      if (method === 'POST' && pathname === '/api/bundle/sync') {
        const body = await readJsonBody<{
          project?: string;
          additive?: boolean;
          allowMissingEnv?: boolean;
        }>(req);
        if (!body.project || body.project === 'global') {
          sendJson(res, 400, { error: 'Missing project directory' });
          return;
        }
        const report = await syncProject({
          projectDir: resolve(body.project),
          geminiHome: opts.geminiHome,
          mcpConfigPath,
          liftHome: opts.liftHome,
          pluginsRoot,
          additive: body.additive ?? false,
          allowMissingEnv: body.allowMissingEnv ?? false,
          isTTY: false,
        });
        sendJson(res, 200, { ok: report.ok, report });
        return;
      }

      if (method === 'POST' && pathname === '/api/profiles/save') {
        const body = await readJsonBody<{
          name?: string;
          description?: string;
          project?: string;
        }>(req);
        if (!body.name) {
          sendJson(res, 400, { error: 'Missing profile name' });
          return;
        }
        let manifest: BundleManifest;
        if (body.project && body.project !== 'global') {
          try {
            manifest = await readBundle(resolve(body.project));
          } catch {
            manifest = await exportProjectToBundle({
              projectDir: resolve(body.project),
              geminiHome: opts.geminiHome,
              mcpConfigPath,
              pluginsRoot,
              name: body.name,
            });
          }
        } else {
          manifest = { skills: [], plugins: [], mcps: [] };
        }
        const profile: LiftProfile = {
          name: body.name,
          ...(body.description ? { description: body.description } : {}),
          skills: manifest.skills,
          plugins: manifest.plugins,
          mcps: manifest.mcps,
        };
        await saveProfile(opts.liftHome, profile);
        sendJson(res, 200, { ok: true, profile });
        return;
      }

      if (method === 'POST' && pathname === '/api/profiles/apply') {
        const body = await readJsonBody<{ name?: string; project?: string }>(req);
        if (!body.name || !body.project || body.project === 'global') {
          sendJson(res, 400, { error: 'Missing profile name or project' });
          return;
        }
        const profile = await loadProfile(opts.liftHome, body.name);
        const bundle: BundleManifest = {
          version: 1,
          name: profile.name,
          skills: profile.skills,
          plugins: profile.plugins,
          mcps: profile.mcps,
        };
        await writeBundle(resolve(body.project), bundle);
        sendJson(res, 200, { ok: true, bundle });
        return;
      }

      sendJson(res, 404, { error: `Unknown API route: ${pathname}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: message });
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(opts.port, '127.0.0.1', () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const address = server.address();
  const actualPort =
    typeof address === 'object' && address !== null ? address.port : opts.port;

  return {
    url: `http://127.0.0.1:${actualPort}`,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => {
          if (err) {
            rejectClose(err);
          } else {
            resolveClose();
          }
        });
      }),
  };
}

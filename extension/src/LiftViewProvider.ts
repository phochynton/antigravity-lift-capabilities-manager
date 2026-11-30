import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import * as vscode from 'vscode';
import {
  exportProjectToBundle,
  readBundle,
  resolvePathWithTilde,
  syncProject,
  writeBundle,
} from '../../src/core/bundle.js';
import { resolveLocale, type SupportedLocale } from '../../src/core/i18n.js';
import {
  readMcpConfig,
  readMergedMcpConfig,
  resolveMcpConfigPaths,
  toggleMcpServer,
  type RawMcpServer,
} from '../../src/core/mcp.js';
import { DEFAULT_PLUGINS_ROOT, scanPlugins } from '../../src/core/plugins.js';
import {
  getDefaultScanRoots,
  inspectProjectConfig,
  scanLocalProjects,
  type ProjectInfo,
} from '../../src/core/projects.js';
import {
  DEFAULT_BUILTIN_SKILLS_ROOT,
  getSkillStashRoot,
  listAllCallableSkills,
  setSkillInvocationMode,
  toggleSkill,
  validateSkillName,
} from '../../src/core/skills.js';
import {
  getLiftHome,
  loadProfile,
  readLocalSecrets,
  registerProject,
  saveProfile,
  writeLocalSecrets,
} from '../../src/core/state.js';
import type {
  BundleManifest,
  LiftProfile,
  McpEntry,
  McpTransport,
  ResourceScope,
} from '../../src/core/types.js';

interface RpcRequest {
  id: string;
  action: string;
  payload?: Record<string, unknown>;
}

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

export class LiftViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'antigravityLift.panel';
  private view?: vscode.WebviewView;

  private readonly liftHome: string;
  private readonly geminiHome: string;
  private readonly agentsHome: string;
  private readonly mcpConfigPath: string;
  private readonly pluginsRoot: string;
  private readonly builtinSkillsRoot: string;

  constructor(private readonly extensionUri: vscode.Uri) {
    this.liftHome = getLiftHome(process.env.LIFT_HOME);
    this.geminiHome =
      process.env.GEMINI_HOME?.trim() || join(homedir(), '.gemini');
    this.agentsHome = join(homedir(), '.agents');
    this.mcpConfigPath =
      process.env.LIFT_MCP_CONFIG?.trim() ||
      join(this.geminiHome, 'antigravity', 'mcp_config.json');
    this.pluginsRoot =
      process.env.LIFT_PLUGINS_ROOT?.trim() || DEFAULT_PLUGINS_ROOT;
    this.builtinSkillsRoot = DEFAULT_BUILTIN_SKILLS_ROOT;
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    const webviewRoot = vscode.Uri.joinPath(this.extensionUri, 'media', 'webview');

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [webviewRoot],
    };

    webviewView.webview.html = this.getHtmlForWebview(webviewView.webview, webviewRoot);

    webviewView.webview.onDidReceiveMessage((msg: RpcRequest) => {
      void this.handleMessage(webviewView.webview, msg);
    });
  }

  public notifyProjectsUpdated(): void {
    if (!this.view) return;
    void this.scanProjects().then((projects) => {
      this.view?.webview.postMessage({
        type: 'event',
        event: 'projectsUpdated',
        data: { projects },
      });
    });
  }

  public notifyLocaleUpdated(): void {
    if (!this.view) return;
    this.view.webview.postMessage({
      type: 'event',
      event: 'localeUpdated',
      data: { locale: this.getConfiguredLocale() },
    });
  }

  private getConfiguredLocale(): SupportedLocale {
    const config = vscode.workspace.getConfiguration('lift');
    const langSetting = config.get<string>('language', 'auto');
    if (langSetting === 'zh-TW' || langSetting === 'en') {
      return langSetting;
    }
    return resolveLocale(vscode.env.language);
  }

  private getScanRoots(): string[] {
    const config = vscode.workspace.getConfiguration('lift');
    const customRoots = config.get<string[]>('scanRoots', [])
      .map((r) => resolvePathWithTilde(homedir(), r));
    return Array.from(new Set([...getDefaultScanRoots(), ...customRoots]));
  }

  private getWorkspaceFolders(): string[] {
    return (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
  }

  private async scanProjects(): Promise<ProjectInfo[]> {
    return scanLocalProjects({
      workspaceFolders: this.getWorkspaceFolders(),
      scanRoots: this.getScanRoots(),
      liftHome: this.liftHome,
      maxDepth: 2,
    });
  }

  private async handleMessage(webview: vscode.Webview, req: RpcRequest): Promise<void> {
    try {
      const result = await this.dispatch(req.action, req.payload ?? {});
      await webview.postMessage({ id: req.id, ok: true, data: result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await webview.postMessage({ id: req.id, ok: false, error: message });
    }
  }

  private async dispatch(action: string, payload: Record<string, unknown>): Promise<unknown> {
    switch (action) {
      case 'getInitState': {
        const [projects, profiles] = await Promise.all([
          this.scanProjects(),
          listProfiles(this.liftHome),
        ]);
        const workspaces = this.getWorkspaceFolders();
        return {
          locale: this.getConfiguredLocale(),
          projects,
          profiles,
          activeWorkspace: workspaces[0] ?? null,
        };
      }

      case 'rescanProjects': {
        const [projects, profiles] = await Promise.all([
          this.scanProjects(),
          listProfiles(this.liftHome),
        ]);
        return { projects, profiles };
      }

      case 'registerProject': {
        const rawPath = String(payload.path ?? '').trim();
        if (!rawPath) throw new Error('Missing project path');
        const resolved = resolvePathWithTilde(homedir(), rawPath);
        await registerProject(this.liftHome, resolved);
        const projects = await this.scanProjects();
        return { projects, registeredPath: resolved };
      }

      case 'setLocale': {
        const nextLocale = String(payload.locale ?? 'auto');
        if (nextLocale === 'auto' || nextLocale === 'zh-TW' || nextLocale === 'en') {
          await vscode.workspace
            .getConfiguration('lift')
            .update('language', nextLocale, vscode.ConfigurationTarget.Global);
        }
        return { locale: this.getConfiguredLocale() };
      }

      case 'getResources': {
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        const projectDir =
          projectParam && projectParam !== 'global' && projectParam.trim().length > 0
            ? resolve(projectParam)
            : undefined;

        const mcpPaths = resolveMcpConfigPaths(this.geminiHome, projectDir);
        if (!mcpPaths.includes(this.mcpConfigPath)) {
          mcpPaths.push(this.mcpConfigPath);
        }

        const [
          activeSkills,
          disabledSkills,
          plugins,
          activeMcps,
          disabledMcps,
          allSecrets,
          projectInfo,
        ] = await Promise.all([
          listAllCallableSkills({
            projectDir,
            geminiHome: this.geminiHome,
            agentsHome: this.agentsHome,
            builtinSkillsRoot: this.builtinSkillsRoot,
            pluginsRoot: this.pluginsRoot,
          }),
          listDisabledSkills(this.liftHome, projectDir),
          scanPlugins(this.pluginsRoot),
          readMergedMcpConfig(mcpPaths),
          listDisabledMcps(this.liftHome),
          readLocalSecrets(this.liftHome),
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
          project: projectDir ?? null,
          projectInfo,
          skills,
          plugins,
          mcps,
          bundle,
        };
      }

      case 'getSkillContent': {
        const skillPath = typeof payload.path === 'string' ? payload.path : undefined;
        if (skillPath) {
          const targetFile = skillPath.endsWith('.md') ? skillPath : join(skillPath, 'SKILL.md');
          const content = await readFile(targetFile, 'utf8');
          return { name: String(payload.name ?? ''), content };
        }
        const rawName = String(payload.name ?? '');
        const safeName = validateSkillName(rawName);
        const candidates = [
          join(this.geminiHome, 'antigravity', 'skills', safeName, 'SKILL.md'),
          join(this.geminiHome, 'skills', safeName, 'SKILL.md'),
          join(this.agentsHome, 'skills', safeName, 'SKILL.md'),
        ];
        for (const c of candidates) {
          try {
            return { name: safeName, content: await readFile(c, 'utf8') };
          } catch {
            // Try next
          }
        }
        throw new Error(`SKILL.md not found for "${safeName}"`);
      }

      case 'toggleSkill': {
        const rawName = String(payload.name ?? '');
        const enable = Boolean(payload.enable);
        const safeName = validateSkillName(rawName);
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        const hasProject = Boolean(projectParam && projectParam !== 'global');
        const scope: ResourceScope =
          payload.scope === 'global' || !hasProject ? 'global' : 'project';
        const resolvedProject = hasProject ? resolve(projectParam!) : undefined;

        let activeRoot =
          scope === 'project' && resolvedProject
            ? join(resolvedProject, '.agents', 'skills')
            : join(this.geminiHome, 'skills');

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
          liftHome: this.liftHome,
          enable,
          scope,
          projectDir: scope === 'project' ? resolvedProject : undefined,
        });
        return { ok: true };
      }

      case 'setSkillInvocationMode': {
        const skillPath = String(payload.path ?? '');
        const mode = payload.mode === 'manual' ? 'manual' : 'auto';
        const writable = payload.writable !== false;
        if (!skillPath) throw new Error('Missing skill path');
        await setSkillInvocationMode({ skillPath, mode, writable });
        return { ok: true };
      }

      case 'toggleMcp': {
        const name = String(payload.name ?? '');
        const enable = Boolean(payload.enable);
        if (!name) throw new Error('Missing MCP name');
        await toggleMcpServer(this.mcpConfigPath, this.liftHome, name, enable);
        return { ok: true };
      }

      case 'saveMcpSecrets': {
        const env = (payload.env ?? {}) as Record<string, string>;
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        const projectKey =
          projectParam && projectParam !== 'global' ? resolve(projectParam) : 'global';
        await writeLocalSecrets(this.liftHome, projectKey, env);
        return { ok: true };
      }

      case 'exportBundle': {
        const projectParam = String(payload.project ?? '');
        if (!projectParam || projectParam === 'global') {
          throw new Error('Missing project directory');
        }
        const bundle = await exportProjectToBundle({
          projectDir: resolve(projectParam),
          geminiHome: this.geminiHome,
          mcpConfigPath: this.mcpConfigPath,
          pluginsRoot: this.pluginsRoot,
          name: typeof payload.name === 'string' ? payload.name : undefined,
        });
        return { ok: true, bundle };
      }

      case 'syncBundle': {
        const projectParam = String(payload.project ?? '');
        if (!projectParam || projectParam === 'global') {
          throw new Error('Missing project directory');
        }
        const report = await syncProject({
          projectDir: resolve(projectParam),
          geminiHome: this.geminiHome,
          mcpConfigPath: this.mcpConfigPath,
          liftHome: this.liftHome,
          pluginsRoot: this.pluginsRoot,
          additive: Boolean(payload.additive),
          allowMissingEnv: payload.allowMissingEnv !== false,
          isTTY: false,
        });
        return { ok: report.ok, report };
      }

      case 'saveProfile': {
        const name = String(payload.name ?? '').trim();
        if (!name) throw new Error('Missing profile name');
        const projectParam = typeof payload.project === 'string' ? payload.project : null;
        let manifest: BundleManifest;
        if (projectParam && projectParam !== 'global') {
          try {
            manifest = await readBundle(resolve(projectParam));
          } catch {
            manifest = await exportProjectToBundle({
              projectDir: resolve(projectParam),
              geminiHome: this.geminiHome,
              mcpConfigPath: this.mcpConfigPath,
              pluginsRoot: this.pluginsRoot,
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
        await saveProfile(this.liftHome, profile);
        return { ok: true, profile };
      }

      case 'applyProfile': {
        const name = String(payload.name ?? '').trim();
        const projectParam = String(payload.project ?? '');
        if (!name || !projectParam || projectParam === 'global') {
          throw new Error('Missing profile name or project');
        }
        const profile = await loadProfile(this.liftHome, name);
        const bundle: BundleManifest = {
          version: 1,
          name: profile.name,
          skills: profile.skills,
          plugins: profile.plugins,
          mcps: profile.mcps,
        };
        await writeBundle(resolve(projectParam), bundle);
        return { ok: true, bundle };
      }

      default:
        throw new Error(`Unknown action: ${action}`);
    }
  }

  private getHtmlForWebview(webview: vscode.Webview, webviewRoot: vscode.Uri): string {
    const indexPath = join(webviewRoot.fsPath, 'index.html');
    if (!existsSync(indexPath)) {
      return `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:16px;">
        <h3>Antigravity Lift</h3>
        <p>Webview assets not built yet. Run <code>npm run build</code>.</p>
      </body></html>`;
    }

    let html = '';
    try {
      html = require('node:fs').readFileSync(indexPath, 'utf8') as string;
    } catch {
      return '<html><body>Failed to load webview</body></html>';
    }

    const baseUri = webview.asWebviewUri(webviewRoot).toString().replace(/\/$/, '');
    html = html.replace(/(href|src)="(\.\/|\/)?(assets\/[^"]+)"/g, (_m, attr, _prefix, relPath) => {
      return `${attr}="${baseUri}/${relPath}"`;
    });

    const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource}; img-src ${webview.cspSource} data:;">`;
    html = html.replace('<head>', `<head>\n    ${csp}`);
    return html;
  }
}

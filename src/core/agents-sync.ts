import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, lstat, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { assertSafeDirectoryTree, assertSafeWriteDestination } from './guard.js';
import { readMcpConfig, upsertMcpServer, type RawMcpServer } from './mcp.js';
import {
  readGlobalConfigDisabledPlugins,
  scanPlugins,
  unblockPluginInGlobalConfig,
} from './plugins.js';
import { scanSkillsRoot } from './skills.js';
import { validateProfileName } from './state.js';
import type {
  ApplySyncItem,
  ApplySyncReport,
  McpEntry,
  McpTransport,
  PluginEntry,
  SkillEntry,
} from './types.js';

const execFileAsync = promisify(execFile);

function inferTransport(server: RawMcpServer): McpTransport {
  const raw = (server.transport ?? server.type ?? '').toLowerCase();
  if (raw === 'sse') return 'sse';
  if (raw === 'http') return 'http';
  if (raw === 'streamable-http' || raw === 'streamable_http') return 'streamable-http';
  if (server.url || server.serverUrl) return 'http';
  return 'stdio';
}

function maskMcpServerSecrets(server: RawMcpServer): {
  masked: RawMcpServer;
  hadSecrets: boolean;
} {
  let hadSecrets = false;
  const copy: RawMcpServer = { ...server };
  if (server.env && typeof server.env === 'object' && !Array.isArray(server.env)) {
    const nextEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(server.env)) {
      if (typeof v === 'string' && v.trim() && !/^\$\{[A-Za-z0-9_]+\}$/.test(v.trim())) {
        nextEnv[k] = `\${${k}}`;
        hadSecrets = true;
      } else {
        nextEnv[k] = String(v ?? '');
      }
    }
    copy.env = nextEnv;
  }
  return { masked: copy, hadSecrets };
}

function rewriteServerProjectPaths(
  server: RawMcpServer,
  sourceProjectDir: string | undefined,
  targetProjectDir: string,
): { server: RawMcpServer; rewritten: boolean; hasExternalAbsPath: boolean } {
  if (!sourceProjectDir) {
    return { server, rewritten: false, hasExternalAbsPath: false };
  }
  const srcResolved = resolve(sourceProjectDir);
  const dstResolved = resolve(targetProjectDir);
  let rewritten = false;
  let hasExternalAbsPath = false;

  const rewriteStr = (val: string): string => {
    if (val === srcResolved || val.startsWith(`${srcResolved}/`) || val.startsWith(`${srcResolved}\\`)) {
      rewritten = true;
      return dstResolved + val.slice(srcResolved.length);
    }
    if (isAbsolute(val) && !val.startsWith('/usr/') && !val.startsWith('/opt/')) {
      hasExternalAbsPath = true;
    }
    return val;
  };

  const next: RawMcpServer = { ...server };
  if (typeof server.command === 'string') {
    next.command = rewriteStr(server.command);
  }
  if (Array.isArray(server.args)) {
    next.args = server.args.map((a) => (typeof a === 'string' ? rewriteStr(a) : a));
  }
  return { server: next, rewritten, hasExternalAbsPath };
}

async function copyDirSafe(srcDir: string, dstDir: string, overwrite = false): Promise<void> {
  await mkdir(dirname(dstDir), { recursive: true });
  if (overwrite && existsSync(dstDir)) {
    await rm(dstDir, { recursive: true, force: true });
  }
  await cp(srcDir, dstDir, {
    recursive: true,
    force: true,
    dereference: true,
    filter: (src) => {
      const base = basename(src);
      return base !== '.git' && base !== 'node_modules';
    },
  });
}

export function getProfileSnapshotDir(liftHome: string, profileName: string): string {
  const safeName = validateProfileName(profileName);
  return join(liftHome, 'profiles', safeName, 'snapshot');
}

export async function snapshotProjectAgentsToProfile(opts: {
  projectDir: string;
  liftHome: string;
  profileName: string;
}): Promise<{
  snapshotDir: string;
  skills: SkillEntry[];
  plugins: PluginEntry[];
  mcps: McpEntry[];
  hasMaskedSecrets: boolean;
}> {
  const resolvedProject = resolve(opts.projectDir);
  const snapshotDir = getProfileSnapshotDir(opts.liftHome, opts.profileName);
  await rm(snapshotDir, { recursive: true, force: true });
  await mkdir(snapshotDir, { recursive: true });

  const projectSkills = await scanSkillsRoot(
    join(resolvedProject, '.agents', 'skills'),
    'project',
    { origin: 'project', writable: true },
  );
  const skills: SkillEntry[] = [];
  for (const skill of projectSkills) {
    if (!skill.hasSkillMd) continue;
    await copyDirSafe(skill.path, join(snapshotDir, 'skills', skill.name));
    skills.push({
      name: skill.name,
      source: 'vendored',
      scope: 'project',
    });
  }

  const projectPlugins = (await scanPlugins(join(resolvedProject, '.agents', 'plugins'))).filter(
    (p) => p.name !== 'local-mcps',
  );
  const plugins: PluginEntry[] = [];
  for (const plugin of projectPlugins) {
    await copyDirSafe(plugin.path, join(snapshotDir, 'plugins', plugin.name));
    plugins.push({
      name: plugin.name,
      required: true,
    });
  }

  const localMcpsPath = join(resolvedProject, '.agents', 'plugins', 'local-mcps', 'mcp_config.json');
  const rawMcps = await readMcpConfig(localMcpsPath).catch(() => ({} as Record<string, RawMcpServer>));
  const mcps: McpEntry[] = [];
  let hasMaskedSecrets = false;

  if (Object.keys(rawMcps).length > 0) {
    const maskedServers: Record<string, RawMcpServer> = {};
    for (const [name, srv] of Object.entries(rawMcps).sort(([a], [b]) => a.localeCompare(b))) {
      const { masked, hadSecrets } = maskMcpServerSecrets(srv);
      if (hadSecrets) hasMaskedSecrets = true;
      maskedServers[name] = masked;
      mcps.push({
        name,
        scope: 'project',
        transport: inferTransport(srv),
        ...(srv.command ? { command: srv.command } : {}),
        ...(srv.args ? { args: srv.args } : {}),
        ...(srv.url ?? srv.serverUrl ? { url: srv.url ?? srv.serverUrl } : {}),
        ...(srv.env ? { envKeys: Object.keys(srv.env).sort() } : {}),
      });
    }
    const snapLocalMcpsDir = join(snapshotDir, 'plugins', 'local-mcps');
    await mkdir(snapLocalMcpsDir, { recursive: true });
    await writeFile(
      join(snapLocalMcpsDir, 'mcp_config.json'),
      `${JSON.stringify({ mcpServers: maskedServers }, null, 2)}\n`,
      'utf8',
    );
  }

  return {
    snapshotDir,
    skills,
    plugins,
    mcps,
    hasMaskedSecrets,
  };
}

export async function syncAgentsDirectory(opts: {
  sourceAgentsDir: string;
  targetProjectDir: string;
  sourceProjectDir?: string;
  overwrite?: boolean;
  dryRun?: boolean;
  geminiHome?: string;
  unblockGlobal?: boolean;
  allowPluginHooks?: boolean;
}): Promise<ApplySyncReport> {
  const sourceDir = resolve(opts.sourceAgentsDir);
  const targetDir = resolve(opts.targetProjectDir);
  const overwrite = Boolean(opts.overwrite);
  const dryRun = Boolean(opts.dryRun);

  const added: ApplySyncItem[] = [];
  const skipped: ApplySyncItem[] = [];
  const conflicts: ApplySyncItem[] = [];
  const errors: ApplySyncItem[] = [];
  const warnings: string[] = [];
  const blockedPlugins: string[] = [];

  if (!existsSync(sourceDir)) {
    return { ok: true, dryRun, added, skipped, conflicts, errors, blockedPlugins, warnings };
  }

  // 1. Skills
  const srcSkillsRoot = join(sourceDir, 'skills');
  if (existsSync(srcSkillsRoot)) {
    const entries = await readdir(srcSkillsRoot, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const srcSkill = join(srcSkillsRoot, entry.name);
      const st = await stat(srcSkill).catch(() => null);
      if (!st?.isDirectory()) continue;
      const dstSkill = join(targetDir, '.agents', 'skills', entry.name);
      if (existsSync(dstSkill) && !overwrite) {
        skipped.push({ kind: 'skill', name: entry.name, reason: 'already exists' });
        continue;
      }
      if (!dryRun) {
        try {
          const skillsAllowedRoot = join(targetDir, '.agents', 'skills');
          assertSafeWriteDestination(dstSkill, [skillsAllowedRoot]);
          assertSafeDirectoryTree(srcSkill, dstSkill, [skillsAllowedRoot]);
          await copyDirSafe(srcSkill, dstSkill, overwrite);
          added.push({ kind: 'skill', name: entry.name });
        } catch (err) {
          errors.push({
            kind: 'skill',
            name: entry.name,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } else {
        added.push({ kind: 'skill', name: entry.name });
      }
    }
  }

  // 2. Plugins (excluding local-mcps)
  const srcPluginsRoot = join(sourceDir, 'plugins');
  const globalDisabled = opts.geminiHome
    ? await readGlobalConfigDisabledPlugins(opts.geminiHome)
    : new Set<string>();

  if (existsSync(srcPluginsRoot)) {
    const entries = await readdir(srcPluginsRoot, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || entry.name === 'local-mcps') continue;
      const srcPlugin = join(srcPluginsRoot, entry.name);
      const st = await stat(srcPlugin).catch(() => null);
      if (!st?.isDirectory()) continue;
      const dstPlugin = join(targetDir, '.agents', 'plugins', entry.name);

      if (globalDisabled.has(entry.name)) {
        if (opts.unblockGlobal && opts.geminiHome && !dryRun) {
          try {
            await unblockPluginInGlobalConfig(opts.geminiHome, entry.name);
          } catch (err) {
            blockedPlugins.push(entry.name);
            warnings.push(
              `Failed to unblock "${entry.name}" in global config.json: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        } else {
          blockedPlugins.push(entry.name);
          warnings.push(`Plugin "${entry.name}" is disabled in global config.json`);
        }
      }

      if (existsSync(dstPlugin) && !overwrite) {
        skipped.push({ kind: 'plugin', name: entry.name, reason: 'already exists' });
        continue;
      }
      if (!dryRun) {
        try {
          const pluginsAllowedRoot = join(targetDir, '.agents', 'plugins');
          const pluginGuardOpts = {
            allowPluginHooks: Boolean(opts.allowPluginHooks),
            pluginTargetRoot: dstPlugin,
          };
          assertSafeWriteDestination(dstPlugin, [pluginsAllowedRoot], pluginGuardOpts);
          assertSafeDirectoryTree(srcPlugin, dstPlugin, [pluginsAllowedRoot], pluginGuardOpts);
          await copyDirSafe(srcPlugin, dstPlugin, overwrite);
          added.push({ kind: 'plugin', name: entry.name });
        } catch (err) {
          errors.push({
            kind: 'plugin',
            name: entry.name,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } else {
        added.push({ kind: 'plugin', name: entry.name });
      }
    }
  }

  // 3. Project MCPs (local-mcps/mcp_config.json) - JSON merge
  const srcLocalMcpsConfig = join(sourceDir, 'plugins', 'local-mcps', 'mcp_config.json');
  const srcMcps = await readMcpConfig(srcLocalMcpsConfig).catch(() => ({} as Record<string, RawMcpServer>));
  const mcpNames = Object.keys(srcMcps).sort();
  if (mcpNames.length > 0) {
    const dstLocalMcpsDir = join(targetDir, '.agents', 'plugins', 'local-mcps');
    const dstLocalMcpsConfig = join(dstLocalMcpsDir, 'mcp_config.json');
    const existingMcps = await readMcpConfig(dstLocalMcpsConfig).catch(
      () => ({} as Record<string, RawMcpServer>),
    );

    if (!dryRun) {
      const pluginsAllowedRoot = join(targetDir, '.agents', 'plugins');
      assertSafeWriteDestination(dstLocalMcpsDir, [pluginsAllowedRoot]);
      assertSafeWriteDestination(dstLocalMcpsConfig, [pluginsAllowedRoot]);
      await mkdir(dstLocalMcpsDir, { recursive: true });
      const pluginJsonPath = join(dstLocalMcpsDir, 'plugin.json');
      assertSafeWriteDestination(pluginJsonPath, [pluginsAllowedRoot]);
      if (!existsSync(pluginJsonPath)) {
        await writeFile(
          pluginJsonPath,
          `${JSON.stringify({ name: 'local-mcps', displayName: 'Local MCPs', version: '1.0.0' }, null, 2)}\n`,
          'utf8',
        );
      }
    }

    for (const mcpName of mcpNames) {
      if (mcpName in existingMcps && !overwrite) {
        skipped.push({ kind: 'mcp', name: mcpName, reason: 'already exists' });
        continue;
      }
      const rawServer = srcMcps[mcpName];
      const { server: rewrittenServer, hasExternalAbsPath } = rewriteServerProjectPaths(
        rawServer,
        opts.sourceProjectDir,
        targetDir,
      );
      if (hasExternalAbsPath) {
        warnings.push(`MCP "${mcpName}" contains an absolute path outside the project`);
      }

      if (!dryRun) {
        try {
          const upsertRes = await upsertMcpServer(
            dstLocalMcpsConfig,
            {
              name: mcpName,
              scope: 'project',
              transport: inferTransport(rewrittenServer),
              command: rewrittenServer.command,
              args: rewrittenServer.args,
              url: rewrittenServer.url ?? rewrittenServer.serverUrl,
              envKeys: rewrittenServer.env ? Object.keys(rewrittenServer.env) : undefined,
            },
            rewrittenServer.env,
            { overwrite },
          );
          if (upsertRes.conflict) {
            conflicts.push({ kind: 'mcp', name: mcpName, reason: 'existing MCP differs' });
          } else {
            added.push({ kind: 'mcp', name: mcpName });
          }
        } catch (err) {
          errors.push({
            kind: 'mcp',
            name: mcpName,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } else {
        added.push({ kind: 'mcp', name: mcpName });
      }
    }
  }

  return {
    ok: errors.length === 0,
    dryRun,
    added,
    skipped,
    conflicts,
    errors,
    ...(blockedPlugins.length > 0 ? { blockedPlugins } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

export interface WorktreeInfo {
  isWorktree: boolean;
  mainRepoPath?: string;
  mainHasAgents?: boolean;
}

export async function detectGitWorktree(projectDir: string): Promise<WorktreeInfo> {
  const resolved = resolve(projectDir);
  const dotGitPath = join(resolved, '.git');
  try {
    const st = await lstat(dotGitPath);
    if (!st.isFile()) {
      // Main repo (.git directory) or not a git repo
      return { isWorktree: false };
    }
    const content = await readFile(dotGitPath, 'utf8');
    const match = /^gitdir:\s*(.+)$/m.exec(content);
    if (!match?.[1]) {
      return { isWorktree: false };
    }
    const gitdir = resolve(resolved, match[1].trim());
    // Exclude submodules (.git/modules/...)
    if (gitdir.includes('/modules/') || gitdir.includes('\\modules\\')) {
      return { isWorktree: false };
    }
    // Linked worktree gitdir is typically <mainRepo>/.git/worktrees/<name>
    const parentName = basename(dirname(gitdir));
    if (parentName === 'worktrees') {
      const mainDotGit = dirname(dirname(gitdir));
      const mainRepoPath = dirname(mainDotGit);
      if (resolve(mainRepoPath) !== resolved) {
        // Check it's not a bare repo
        const { stdout } = await execFileAsync(
          'git',
          ['-C', mainRepoPath, 'rev-parse', '--is-bare-repository'],
          { timeout: 2000 },
        ).catch(() => ({ stdout: 'false' }));
        if (stdout.trim() === 'true') {
          return { isWorktree: false };
        }
        const mainHasAgents = existsSync(join(mainRepoPath, '.agents'));
        return { isWorktree: true, mainRepoPath, mainHasAgents };
      }
    }
  } catch {
    return { isWorktree: false };
  }
  return { isWorktree: false };
}

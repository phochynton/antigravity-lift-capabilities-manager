#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, CommanderError } from 'commander';
import {
  exportProjectToBundle,
  getBundlePath,
  readBundle,
  syncProject,
  writeBundle,
} from '../core/bundle.js';
import { readMcpConfig, toggleMcpServer, upsertMcpServer } from '../core/mcp.js';
import { DEFAULT_PLUGINS_ROOT, scanPlugins } from '../core/plugins.js';
import {
  installSkillFromGitHub,
  installSkillFromLocal,
  listSkills,
  toggleSkill,
  toSkillEntry,
} from '../core/skills.js';
import {
  getLiftHome,
  loadProfile,
  registerProject,
  saveProfile,
} from '../core/state.js';
import type {
  BundleManifest,
  McpEntry,
  McpTransport,
  ResourceScope,
} from '../core/types.js';
import { startServer } from '../server/app.js';
import {
  promptMissingEnvInteractive,
  runTui as defaultRunTui,
  type TuiOptions,
} from './tui.js';

export interface CliContext {
  cwd: string;
  geminiHome: string;
  mcpConfigPath: string;
  liftHome: string;
  pluginsRoot: string;
  isTTY: boolean;
  env: Record<string, string | undefined>;
  writeOut: (chunk: string) => void;
  writeErr: (chunk: string) => void;
  runTui: (opts: TuiOptions) => Promise<void>;
}

function buildContext(overrides: Partial<CliContext> = {}): CliContext {
  const env = overrides.env ?? process.env;
  const geminiHome =
    overrides.geminiHome ??
    (env.GEMINI_HOME && env.GEMINI_HOME.trim().length > 0
      ? env.GEMINI_HOME
      : join(homedir(), '.gemini'));
  const mcpConfigPath =
    overrides.mcpConfigPath ??
    (env.LIFT_MCP_CONFIG && env.LIFT_MCP_CONFIG.trim().length > 0
      ? env.LIFT_MCP_CONFIG
      : join(geminiHome, 'antigravity', 'mcp_config.json'));
  const liftHome = overrides.liftHome ?? getLiftHome(env.LIFT_HOME);
  const pluginsRoot =
    overrides.pluginsRoot ??
    (env.LIFT_PLUGINS_ROOT && env.LIFT_PLUGINS_ROOT.trim().length > 0
      ? env.LIFT_PLUGINS_ROOT
      : DEFAULT_PLUGINS_ROOT);
  const isTTY =
    overrides.isTTY ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);

  return {
    cwd: overrides.cwd ?? process.cwd(),
    geminiHome,
    mcpConfigPath,
    liftHome,
    pluginsRoot,
    isTTY,
    env,
    writeOut: overrides.writeOut ?? ((s) => process.stdout.write(s)),
    writeErr: overrides.writeErr ?? ((s) => process.stderr.write(s)),
    runTui: overrides.runTui ?? defaultRunTui,
  };
}

function isLocalPathSource(source: string): boolean {
  return (
    source.startsWith('/') ||
    source.startsWith('./') ||
    source.startsWith('../') ||
    source.startsWith('~/')
  );
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await stat(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function readOrEmptyBundle(projectDir: string): Promise<BundleManifest> {
  if (await fileExists(getBundlePath(projectDir))) {
    return readBundle(projectDir);
  }
  return { version: 1, skills: [], plugins: [], mcps: [] };
}

export async function runCli(
  argv: string[] = process.argv,
  overrides: Partial<CliContext> = {},
): Promise<number> {
  const ctx = buildContext(overrides);
  let exitCode = 0;

  const program = new Command();
  program
    .name('lift')
    .description('Unified CLI, TUI, and Web Dashboard manager for Antigravity')
    .version('0.1.0')
    .exitOverride()
    .configureOutput({
      writeOut: (str) => ctx.writeOut(str),
      writeErr: (str) => ctx.writeErr(str),
    });

  program
    .command('init')
    .description('Export current project skills, plugins, and MCPs into .antigravity/bundle.json')
    .option('-p, --project <dir>', 'Project directory')
    .option('-n, --name <name>', 'Bundle name')
    .action(async (opts: { project?: string; name?: string }) => {
      const projectDir = resolve(ctx.cwd, opts.project ?? '.');
      await registerProject(ctx.liftHome, projectDir);
      const manifest = await exportProjectToBundle({
        projectDir,
        geminiHome: ctx.geminiHome,
        mcpConfigPath: ctx.mcpConfigPath,
        pluginsRoot: ctx.pluginsRoot,
        name: opts.name,
      });
      ctx.writeOut(
        `Initialized ${getBundlePath(projectDir)} (${manifest.skills.length} skills, ${manifest.plugins.length} plugins, ${manifest.mcps.length} MCPs)\n`,
      );
    });

  program
    .command('sync')
    .description('Sync project toolkits from .antigravity/bundle.json')
    .option('-p, --project <dir>', 'Project directory')
    .option('--additive', 'Keep extra project skills and MCPs not in bundle.json', false)
    .option('--allow-missing-env', 'Allow syncing MCPs when required env vars are missing', false)
    .action(
      async (opts: {
        project?: string;
        additive?: boolean;
        allowMissingEnv?: boolean;
      }) => {
        const projectDir = resolve(ctx.cwd, opts.project ?? '.');
        await registerProject(ctx.liftHome, projectDir);
        const report = await syncProject({
          projectDir,
          geminiHome: ctx.geminiHome,
          mcpConfigPath: ctx.mcpConfigPath,
          liftHome: ctx.liftHome,
          pluginsRoot: ctx.pluginsRoot,
          additive: opts.additive,
          allowMissingEnv: opts.allowMissingEnv,
          isTTY: ctx.isTTY,
          promptEnv: ctx.isTTY ? promptMissingEnvInteractive : undefined,
          env: ctx.env,
        });

        ctx.writeOut(
          `Sync ${report.ok ? 'succeeded' : 'failed'}: ` +
            `+${report.installedSkills.length} skills, -${report.stashedSkills.length} skills, ` +
            `+${report.installedMcps.length} MCPs, -${report.stashedMcps.length} MCPs\n`,
        );

        if (!report.ok) {
          for (const errMsg of report.errors) {
            ctx.writeErr(`error: ${errMsg}\n`);
          }
          exitCode = 1;
        }
      },
    );

  program
    .command('ui')
    .description('Launch the Lift Web UI dashboard')
    .option('--port <port>', 'Port to listen on', '4173')
    .action(async (opts: { port: string }) => {
      const port = Number.parseInt(opts.port, 10) || 4173;
      const server = await startServer({
        port,
        liftHome: ctx.liftHome,
        geminiHome: ctx.geminiHome,
      });
      ctx.writeOut(`Lift Web UI running at ${server.url}\n`);
      await new Promise<void>((resolveWait) => {
        const shutdown = async () => {
          await server.close();
          resolveWait();
        };
        process.once('SIGINT', () => void shutdown());
        process.once('SIGTERM', () => void shutdown());
      });
    });

  program
    .command('add')
    .description('Add a skill, mcp, or plugin to the environment and bundle.json')
    .argument('<kind>', 'Resource kind: skill | mcp | plugin')
    .argument('<target>', 'Skill source/path, MCP name, or plugin name')
    .option('-p, --project <dir>', 'Project directory')
    .option('-s, --scope <scope>', 'Resource scope: project | global', 'project')
    .option('--ref <ref>', 'Git ref for GitHub skills')
    .option('--transport <transport>', 'MCP transport: stdio | sse | http | streamable-http', 'stdio')
    .option('--command <cmd>', 'MCP stdio command')
    .option('--args <args...>', 'MCP stdio arguments')
    .option('--url <url>', 'MCP remote URL')
    .option('--env-keys <keys...>', 'Required MCP environment variable keys')
    .option('--required', 'Mark plugin as required', true)
    .action(
      async (
        kind: string,
        target: string,
        opts: {
          project?: string;
          scope: ResourceScope;
          ref?: string;
          transport: McpTransport;
          command?: string;
          args?: string[];
          url?: string;
          envKeys?: string[];
          required?: boolean;
        },
      ) => {
        const projectDir = resolve(ctx.cwd, opts.project ?? '.');
        const scope: ResourceScope = opts.scope === 'global' ? 'global' : 'project';

        if (kind === 'skill') {
          const targetRoot =
            scope === 'project'
              ? join(projectDir, '.gemini', 'skills')
              : join(ctx.geminiHome, 'skills');
          const installed = isLocalPathSource(target)
            ? await installSkillFromLocal({
                sourceDir: resolve(projectDir, target),
                targetRoot,
                scope,
              })
            : await installSkillFromGitHub({
                source: target,
                targetRoot,
                ref: opts.ref,
                scope,
              });

          if (await fileExists(getBundlePath(projectDir))) {
            const bundle = await readBundle(projectDir);
            const entry = toSkillEntry(installed, target, opts.ref);
            bundle.skills = [
              ...bundle.skills.filter((s) => s.name !== entry.name),
              entry,
            ];
            await writeBundle(projectDir, bundle);
          }
          ctx.writeOut(`Added skill "${installed.name}" (${scope})\n`);
          return;
        }

        if (kind === 'mcp') {
          const entry: McpEntry = {
            name: target,
            scope,
            transport: opts.transport,
            ...(opts.command ? { command: opts.command } : {}),
            ...(opts.args ? { args: opts.args } : {}),
            ...(opts.url ? { url: opts.url } : {}),
            ...(opts.envKeys ? { envKeys: opts.envKeys } : {}),
          };
          const res = await upsertMcpServer(ctx.mcpConfigPath, entry);
          if (res.conflict) {
            ctx.writeErr(`error: Conflict updating MCP "${target}"\n`);
            exitCode = 1;
            return;
          }
          if (await fileExists(getBundlePath(projectDir))) {
            const bundle = await readBundle(projectDir);
            bundle.mcps = [
              ...bundle.mcps.filter((m) => m.name !== entry.name),
              entry,
            ];
            await writeBundle(projectDir, bundle);
          }
          ctx.writeOut(`Added MCP "${target}"\n`);
          return;
        }

        if (kind === 'plugin') {
          const bundle = await readOrEmptyBundle(projectDir);
          bundle.plugins = [
            ...bundle.plugins.filter((p) => p.name !== target),
            { name: target, required: opts.required ?? true },
          ];
          await writeBundle(projectDir, bundle);
          ctx.writeOut(`Added plugin "${target}" to bundle\n`);
          return;
        }

        ctx.writeErr(`error: Unknown resource kind "${kind}". Expected skill, mcp, or plugin.\n`);
        exitCode = 1;
      },
    );

  program
    .command('remove')
    .description('Remove/stash a skill, mcp, or plugin')
    .argument('<kind>', 'Resource kind: skill | mcp | plugin')
    .argument('<name>', 'Resource name')
    .option('-p, --project <dir>', 'Project directory')
    .option('-s, --scope <scope>', 'Resource scope: project | global', 'project')
    .action(
      async (
        kind: string,
        name: string,
        opts: { project?: string; scope: ResourceScope },
      ) => {
        const projectDir = resolve(ctx.cwd, opts.project ?? '.');
        const scope: ResourceScope = opts.scope === 'global' ? 'global' : 'project';

        if (kind === 'skill') {
          const activeRoot =
            scope === 'project'
              ? join(projectDir, '.gemini', 'skills')
              : join(ctx.geminiHome, 'skills');
          if (await fileExists(join(activeRoot, name))) {
            await toggleSkill({
              name,
              activeRoot,
              liftHome: ctx.liftHome,
              enable: false,
            });
          }
          if (await fileExists(getBundlePath(projectDir))) {
            const bundle = await readBundle(projectDir);
            bundle.skills = bundle.skills.filter((s) => s.name !== name);
            await writeBundle(projectDir, bundle);
          }
          ctx.writeOut(`Removed skill "${name}"\n`);
          return;
        }

        if (kind === 'mcp') {
          const current = await readMcpConfig(ctx.mcpConfigPath);
          if (current[name]) {
            await toggleMcpServer(ctx.mcpConfigPath, ctx.liftHome, name, false);
          }
          if (await fileExists(getBundlePath(projectDir))) {
            const bundle = await readBundle(projectDir);
            bundle.mcps = bundle.mcps.filter((m) => m.name !== name);
            await writeBundle(projectDir, bundle);
          }
          ctx.writeOut(`Removed MCP "${name}"\n`);
          return;
        }

        if (kind === 'plugin') {
          if (await fileExists(getBundlePath(projectDir))) {
            const bundle = await readBundle(projectDir);
            bundle.plugins = bundle.plugins.filter((p) => p.name !== name);
            await writeBundle(projectDir, bundle);
          }
          ctx.writeOut(`Removed plugin "${name}" from bundle\n`);
          return;
        }

        ctx.writeErr(`error: Unknown resource kind "${kind}". Expected skill, mcp, or plugin.\n`);
        exitCode = 1;
      },
    );

  program
    .command('list')
    .description('List installed skills, plugins, and MCP servers')
    .option('-p, --project <dir>', 'Project directory')
    .option('--json', 'Output JSON', false)
    .action(async (opts: { project?: string; json?: boolean }) => {
      const projectDir = resolve(ctx.cwd, opts.project ?? '.');
      const [skills, plugins, mcps] = await Promise.all([
        listSkills({ projectDir, geminiHome: ctx.geminiHome }),
        scanPlugins(ctx.pluginsRoot),
        readMcpConfig(ctx.mcpConfigPath),
      ]);

      if (opts.json) {
        ctx.writeOut(`${JSON.stringify({ skills, plugins, mcps }, null, 2)}\n`);
        return;
      }

      ctx.writeOut(`Skills (${skills.length}):\n`);
      for (const s of skills) {
        ctx.writeOut(`  - ${s.name} [${s.scope}]\n`);
      }
      ctx.writeOut(`Plugins (${plugins.length}):\n`);
      for (const p of plugins) {
        ctx.writeOut(`  - ${p.name}\n`);
      }
      const mcpNames = Object.keys(mcps).sort();
      ctx.writeOut(`MCPs (${mcpNames.length}):\n`);
      for (const name of mcpNames) {
        ctx.writeOut(`  - ${name}\n`);
      }
    });

  program
    .command('status')
    .description('Show diff between installed toolkits and .antigravity/bundle.json')
    .option('-p, --project <dir>', 'Project directory')
    .option('--json', 'Output JSON', false)
    .action(async (opts: { project?: string; json?: boolean }) => {
      const projectDir = resolve(ctx.cwd, opts.project ?? '.');
      const [bundle, skills, plugins, mcps] = await Promise.all([
        readBundle(projectDir),
        listSkills({ projectDir, geminiHome: ctx.geminiHome }),
        scanPlugins(ctx.pluginsRoot),
        readMcpConfig(ctx.mcpConfigPath),
      ]);

      const installedSkillNames = new Set(skills.map((s) => s.name));
      const projectSkillNames = new Set(
        skills.filter((s) => s.scope === 'project').map((s) => s.name),
      );
      const declaredSkillNames = new Set(bundle.skills.map((s) => s.name));

      const installedPluginNames = new Set(plugins.map((p) => p.name));
      const installedMcpNames = new Set(Object.keys(mcps));
      const declaredMcpNames = new Set(bundle.mcps.map((m) => m.name));

      const diff = {
        skills: {
          synced: bundle.skills
            .filter((s) => installedSkillNames.has(s.name))
            .map((s) => s.name),
          missing: bundle.skills
            .filter((s) => !installedSkillNames.has(s.name))
            .map((s) => s.name),
          extra: Array.from(projectSkillNames).filter(
            (name) => !declaredSkillNames.has(name),
          ),
        },
        plugins: {
          ok: bundle.plugins
            .filter((p) => installedPluginNames.has(p.name))
            .map((p) => p.name),
          missing: bundle.plugins
            .filter((p) => p.required && !installedPluginNames.has(p.name))
            .map((p) => p.name),
        },
        mcps: {
          synced: bundle.mcps
            .filter((m) => installedMcpNames.has(m.name))
            .map((m) => m.name),
          missing: bundle.mcps
            .filter((m) => !installedMcpNames.has(m.name))
            .map((m) => m.name),
          extra: Array.from(installedMcpNames).filter(
            (name) => !declaredMcpNames.has(name),
          ),
        },
      };

      if (opts.json) {
        ctx.writeOut(`${JSON.stringify(diff, null, 2)}\n`);
        return;
      }

      ctx.writeOut(`Bundle status for ${projectDir}:\n`);
      ctx.writeOut(
        `Skills  — synced: [${diff.skills.synced.join(', ')}], missing: [${diff.skills.missing.join(', ')}], extra: [${diff.skills.extra.join(', ')}]\n`,
      );
      ctx.writeOut(
        `Plugins — ok: [${diff.plugins.ok.join(', ')}], missing: [${diff.plugins.missing.join(', ')}]\n`,
      );
      ctx.writeOut(
        `MCPs    — synced: [${diff.mcps.synced.join(', ')}], missing: [${diff.mcps.missing.join(', ')}], extra: [${diff.mcps.extra.join(', ')}]\n`,
      );
    });

  const profileCmd = program
    .command('profile')
    .description('Save or apply reusable toolkit profiles');

  profileCmd
    .command('save')
    .description('Save current project bundle as a named profile')
    .argument('<name>', 'Profile name')
    .option('-p, --project <dir>', 'Project directory')
    .option('-d, --description <desc>', 'Profile description')
    .action(async (name: string, opts: { project?: string; description?: string }) => {
      const projectDir = resolve(ctx.cwd, opts.project ?? '.');
      const bundle = await readBundle(projectDir);
      await saveProfile(ctx.liftHome, {
        name,
        ...(opts.description ? { description: opts.description } : {}),
        skills: bundle.skills,
        plugins: bundle.plugins,
        mcps: bundle.mcps,
      });
      ctx.writeOut(`Saved profile "${name}"\n`);
    });

  profileCmd
    .command('apply')
    .description('Apply a saved profile to the current project bundle')
    .argument('<name>', 'Profile name')
    .option('-p, --project <dir>', 'Project directory')
    .action(async (name: string, opts: { project?: string }) => {
      const projectDir = resolve(ctx.cwd, opts.project ?? '.');
      const profile = await loadProfile(ctx.liftHome, name);
      await writeBundle(projectDir, {
        version: 1,
        name: profile.name,
        skills: profile.skills,
        plugins: profile.plugins,
        mcps: profile.mcps,
      });
      ctx.writeOut(`Applied profile "${name}" to ${getBundlePath(projectDir)}\n`);
    });

  if (argv.length <= 2) {
    if (ctx.isTTY) {
      await ctx.runTui({
        projectDir: ctx.cwd,
        geminiHome: ctx.geminiHome,
        mcpConfigPath: ctx.mcpConfigPath,
        liftHome: ctx.liftHome,
        pluginsRoot: ctx.pluginsRoot,
        env: ctx.env,
      });
      return 0;
    }
    program.outputHelp();
    return 0;
  }

  try {
    await program.parseAsync(argv);
  } catch (err) {
    if (err instanceof CommanderError) {
      if (err.code === 'commander.helpDisplayed' || err.code === 'commander.version') {
        return 0;
      }
      return err.exitCode || 1;
    }
    ctx.writeErr(`error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }

  return exitCode;
}

function isMainModule(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  try {
    const entryPath = realpathSync(process.argv[1]);
    const currentPath = realpathSync(fileURLToPath(import.meta.url));
    return entryPath === currentPath;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  runCli(process.argv)
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(
        `error: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      process.exitCode = 1;
    });
}

#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, CommanderError } from 'commander';
import {
  detectGitWorktree,
  getProfileSnapshotDir,
  snapshotProjectAgentsToProfile,
  syncAgentsDirectory,
} from '../core/agents-sync.js';
import { buildContextBudget } from '../core/budget.js';
import {
  exportProjectToBundle,
  getBundlePath,
  readBundle,
  resolvePathWithTilde,
  syncProject,
  writeBundle,
} from '../core/bundle.js';
import {
  findLegacyProjectMcpConfigs,
  migrateLegacyProjectMcpsToLocalMcps,
  readMcpConfig,
  readMergedMcpConfigWithSource,
  toggleMcpServer,
  upsertMcpServer,
} from '../core/mcp.js';
import { isPluginHooksConfirmationError } from '../core/guard.js';
import {
  DEFAULT_PLUGINS_ROOT,
  installPluginFromSource,
  scanPlugins,
} from '../core/plugins.js';
import {
  getSkillStashRoot,
  installSkillFromGitHub,
  installSkillFromLocal,
  listSkills,
  parseSkillFrontmatter,
  setSkillInvocationMode,
  toggleSkill,
  toSkillEntry,
  validateSkillName,
  vendorSkill,
} from '../core/skills.js';
import {
  addManagedMcpForProject,
  getLiftHome,
  getManagedMcpsForProject,
  loadProfile,
  registerProject,
  removeManagedMcpForProject,
  saveProfile,
} from '../core/state.js';
import { readConversationTelemetry } from '../core/telemetry.js';
import type {
  BundleManifest,
  McpEntry,
  McpTransport,
  ResourceScope,
} from '../core/types.js';
import {
  promptMissingEnvInteractive,
  runTui as defaultRunTui,
  type TuiOptions,
} from './tui.js';
import { startLiftServe } from './serve.js';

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
      : join(geminiHome, 'config', 'mcp_config.json'));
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
    source === '~' ||
    source.startsWith('/') ||
    source.startsWith('./') ||
    source.startsWith('../') ||
    source.startsWith('.\\') ||
    source.startsWith('..\\') ||
    source.startsWith('~/') ||
    /^[A-Za-z]:[\\/]/.test(source)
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
    .version('1.0.0')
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
    .option('-y, --yes', 'Confirm migrating legacy project MCPs into .agents/plugins/local-mcps/', false)
    .action(async (opts: { project?: string; name?: string; yes?: boolean }) => {
      const projectDir = resolvePathWithTilde(ctx.cwd, opts.project ?? '.');
      const legacyMcps = await findLegacyProjectMcpConfigs(projectDir);
      if (legacyMcps.length > 0) {
        const serverList = legacyMcps.flatMap((f) => f.serverNames).join(', ');
        let shouldMigrate = Boolean(opts.yes);
        if (!shouldMigrate) {
          ctx.writeOut(
            `System requirement: Antigravity 2.0 requires project MCP servers (${serverList}) to be stored in .agents/plugins/local-mcps/mcp_config.json.\n`,
          );
          if (process.stdin.isTTY) {
            const { confirm, isCancel } = await import('@clack/prompts');
            const ans = await confirm({
              message: `Move existing project MCPs (${serverList}) into .agents/plugins/local-mcps/?`,
              initialValue: true,
            });
            shouldMigrate = !isCancel(ans) && Boolean(ans);
          }
        }
        if (shouldMigrate) {
          const migrated = await migrateLegacyProjectMcpsToLocalMcps(projectDir);
          ctx.writeOut(
            `Migrated project MCPs (${migrated.migratedServers.join(', ')}) to ${migrated.targetConfigPath}\n`,
          );
        }
      }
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
    .option('--dry-run', 'Preview sync changes without modifying files', false)
    .option('--apply', 'Apply sync changes (default in CLI unless --dry-run is set)', false)
    .action(
      async (opts: {
        project?: string;
        additive?: boolean;
        allowMissingEnv?: boolean;
        dryRun?: boolean;
        apply?: boolean;
      }) => {
        const projectDir = resolvePathWithTilde(ctx.cwd, opts.project ?? '.');
        if (opts.dryRun) {
          const [bundle, skills, rawPlugins, mcps] = await Promise.all([
            readBundle(projectDir),
            listSkills({ projectDir, geminiHome: ctx.geminiHome }),
            scanPlugins(ctx.pluginsRoot),
            readMcpConfig(ctx.mcpConfigPath),
          ]);
          const plugins = rawPlugins.filter((p) => p.name !== 'local-mcps');
          const installedSkillKeys = new Set(skills.map((s) => `${s.scope}:${s.name}`));
          const declaredProjectSkills = new Set(
            bundle.skills.filter((s) => s.scope === 'project').map((s) => s.name),
          );
          const skillsToInstall = bundle.skills
            .filter((s) => !installedSkillKeys.has(`${s.scope}:${s.name}`))
            .map((s) => s.name);
          const skillsToStash = opts.additive
            ? []
            : skills
                .filter((s) => s.scope === 'project' && !declaredProjectSkills.has(s.name))
                .map((s) => s.name);
          const installedPluginNames = new Set(plugins.map((p) => p.name));
          const missingPlugins = bundle.plugins
            .filter((p) => p.required !== false && !installedPluginNames.has(p.name))
            .map((p) => p.name);
          const installedMcpNames = new Set(Object.keys(mcps));
          const declaredMcpNames = new Set(bundle.mcps.map((m) => m.name));
          const resolvedMcpPath = resolve(ctx.mcpConfigPath);
          const resolvedProjectPath = resolve(projectDir);
          const isProjectLocalMcpConfig =
            resolvedMcpPath === resolvedProjectPath ||
            resolvedMcpPath.startsWith(resolvedProjectPath + sep);
          const managedMcps = new Set(await getManagedMcpsForProject(ctx.liftHome, projectDir));
          const mcpsToInstall = bundle.mcps
            .filter((m) => !installedMcpNames.has(m.name))
            .map((m) => m.name);
          const mcpsToStash = opts.additive
            ? []
            : Array.from(installedMcpNames).filter(
                (n) => !declaredMcpNames.has(n) && (isProjectLocalMcpConfig || managedMcps.has(n)),
              );

          ctx.writeOut(
            `Sync dry-run preview for ${projectDir} (no files modified):\n` +
              `  Skills to install (${skillsToInstall.length}): ${skillsToInstall.join(', ') || 'none'}\n` +
              `  Skills to stash (${skillsToStash.length}): ${skillsToStash.join(', ') || 'none'}\n` +
              `  Missing required plugins (${missingPlugins.length}): ${missingPlugins.join(', ') || 'none'}\n` +
              `  MCPs to install (${mcpsToInstall.length}): ${mcpsToInstall.join(', ') || 'none'}\n` +
              `  MCPs to stash (${mcpsToStash.length}): ${mcpsToStash.join(', ') || 'none'}\n`,
          );
          return;
        }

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
    .command('budget')
    .description('Show static standby Context Budget and optional conversation telemetry')
    .option('-p, --project <dir>', 'Project directory')
    .option('--conversation <id>', 'Conversation ID for live telemetry')
    .option('--json', 'Output JSON', false)
    .action(async (opts: { project?: string; conversation?: string; json?: boolean }) => {
      const projectDir = resolvePathWithTilde(ctx.cwd, opts.project ?? '.');
      const localMcpConfig = join(projectDir, '.agents', 'plugins', 'local-mcps', 'mcp_config.json');
      const [skills, mergedMcps] = await Promise.all([
        listSkills({ projectDir, geminiHome: ctx.geminiHome }),
        readMergedMcpConfigWithSource([ctx.mcpConfigPath, localMcpConfig]),
      ]);
      const mcpInputs = Object.entries(mergedMcps).map(([name, entry]) => ({
        name,
        scope: (entry.configPath === localMcpConfig ? 'project' : 'global') as ResourceScope,
        enabled: true,
      }));
      const budget = buildContextBudget({
        skills: skills.map((s) => ({
          name: s.name,
          description: s.description,
          scope: s.scope,
          invocationMode: s.invocationMode ?? 'auto',
          enabled: true,
        })),
        mcps: mcpInputs,
      });

      let telemetry = null;
      if (opts.conversation) {
        try {
          telemetry = await readConversationTelemetry({
            conversationId: opts.conversation,
            geminiHome: ctx.geminiHome,
            appDataDir: ctx.env.ANTIGRAVITY_DATA_DIR?.trim() || join(ctx.geminiHome, 'antigravity'),
          });
        } catch {
          telemetry = null;
        }
      }

      if (opts.json) {
        ctx.writeOut(`${JSON.stringify({ project: projectDir, budget, telemetry }, null, 2)}\n`);
        return;
      }

      const lines = [
        `### Context Budget (${projectDir})`,
        `Static Standby: ~${budget.totalTokens} / ${budget.windowTokens} tokens (${budget.windowPercent}%)`,
      ];
      for (const item of budget.breakdown) {
        lines.push(`  - [${item.kind}] ${item.name} (${item.scope}): ~${item.tokens} tokens`);
      }
      if (telemetry && telemetry.source !== 'unavailable') {
        lines.push(
          `Live Telemetry (${telemetry.conversationId}): current=${telemetry.currentContextTokens ?? 'n/a'} tokens, cumulative=${telemetry.cumulativeTokens ?? 'n/a'} tokens, turns=${telemetry.turnCount}`,
        );
      }
      ctx.writeOut(`${lines.join('\n')}\n`);
    });

  program
    .command('skills')
    .description('List active and disabled skills with invocation modes')
    .option('-p, --project <dir>', 'Project directory')
    .option('--json', 'Output JSON', false)
    .action(async (opts: { project?: string; json?: boolean }) => {
      const projectDir = resolvePathWithTilde(ctx.cwd, opts.project ?? '.');
      const active = await listSkills({ projectDir, geminiHome: ctx.geminiHome });

      const disabledRoots: Array<{ dir: string; scope: ResourceScope }> = [
        { dir: getSkillStashRoot(ctx.liftHome, 'project', projectDir, ctx.geminiHome), scope: 'project' },
        { dir: getSkillStashRoot(ctx.liftHome, 'global', undefined, ctx.geminiHome), scope: 'global' },
      ];
      const disabled: Array<{ name: string; scope: ResourceScope; enabled: boolean; invocationMode: string }> = [];
      for (const root of disabledRoots) {
        try {
          const entries = await readdir(root.dir, { withFileTypes: true });
          for (const entry of entries) {
            if (!entry.isDirectory() || entry.name === 'global' || entry.name === 'projects') continue;
            let mode = 'auto';
            try {
              const md = await readFile(join(root.dir, entry.name, 'SKILL.md'), 'utf8');
              const fm = parseSkillFrontmatter(md);
              mode = fm.disableModelInvocation ? 'manual' : 'auto';
            } catch {
              // ignore
            }
            disabled.push({ name: entry.name, scope: root.scope, enabled: false, invocationMode: mode });
          }
        } catch {
          // ignore missing stash dir
        }
      }

      const items = [
        ...active.map((s) => ({
          name: s.name,
          scope: s.scope,
          enabled: true,
          invocationMode: s.invocationMode ?? 'auto',
        })),
        ...disabled,
      ];

      if (opts.json) {
        ctx.writeOut(`${JSON.stringify(items, null, 2)}\n`);
        return;
      }

      ctx.writeOut(`Skills (${active.length}/${items.length} enabled):\n`);
      for (const item of items) {
        ctx.writeOut(
          `  ${item.enabled ? '[ON ]' : '[OFF]'} ${item.name} (${item.scope}, ${item.invocationMode})\n`,
        );
      }
    });

  program
    .command('skill')
    .description('Toggle a skill on/off or switch invocation mode (requires --global or --project)')
    .argument('<name>', 'Skill name')
    .argument('<action>', 'Action: auto | manual | on | off')
    .option('--global', 'Target Global scope (~/.gemini/config/)', false)
    .option('--project [dir]', 'Target Project scope (defaults to current working directory)')
    .action(
      async (
        name: string,
        action: string,
        opts: { global?: boolean; project?: boolean | string },
      ) => {
        const normalizedAction = action.toLowerCase();
        if (!['auto', 'manual', 'on', 'off'].includes(normalizedAction)) {
          ctx.writeErr(`error: Invalid skill action "${action}". Expected auto, manual, on, or off.\n`);
          exitCode = 1;
          return;
        }
        const hasGlobal = Boolean(opts.global);
        const hasProject = Boolean(opts.project);
        if (hasGlobal && hasProject) {
          ctx.writeErr('error: Specify either --global or --project, not both.\n');
          exitCode = 1;
          return;
        }
        if (!hasGlobal && !hasProject) {
          ctx.writeErr(
            `error: Refused to mutate skill "${name}" without explicit scope. Pass --global or --project.\n`,
          );
          exitCode = 1;
          return;
        }

        const safeName = validateSkillName(name);
        const scope: ResourceScope = hasGlobal ? 'global' : 'project';
        const projectDir =
          typeof opts.project === 'string'
            ? resolvePathWithTilde(ctx.cwd, opts.project)
            : ctx.cwd;
        const activeRoot =
          scope === 'project'
            ? join(projectDir, '.agents', 'skills')
            : join(ctx.geminiHome, 'config', 'skills');

        if (normalizedAction === 'on' || normalizedAction === 'off') {
          await toggleSkill({
            name: safeName,
            activeRoot,
            liftHome: ctx.liftHome,
            enable: normalizedAction === 'on',
            scope,
            projectDir: scope === 'project' ? projectDir : undefined,
            geminiHome: ctx.geminiHome,
            overwriteStash: true,
          });
          ctx.writeOut(`Skill "${safeName}" (${scope}) turned ${normalizedAction}.\n`);
          return;
        }

        const skillPath = join(activeRoot, safeName);
        if (!(await fileExists(join(skillPath, 'SKILL.md')))) {
          ctx.writeErr(`error: Skill "${safeName}" not found in ${scope} scope (${skillPath}).\n`);
          exitCode = 1;
          return;
        }
        await setSkillInvocationMode({
          skillPath,
          mode: normalizedAction as 'auto' | 'manual',
          writable: true,
        });
        ctx.writeOut(`Skill "${safeName}" (${scope}) mode set to ${normalizedAction}.\n`);
      },
    );

  program
    .command('mcp')
    .description('Toggle an MCP server on/off (requires --global or --project)')
    .argument('<name>', 'MCP server name')
    .argument('<action>', 'Action: on | off')
    .option('--global', 'Target Global scope (~/.gemini/config/mcp_config.json)', false)
    .option('--project [dir]', 'Target Project scope (.agents/plugins/local-mcps/mcp_config.json)')
    .action(
      async (
        name: string,
        action: string,
        opts: { global?: boolean; project?: boolean | string },
      ) => {
        const normalizedAction = action.toLowerCase();
        if (normalizedAction !== 'on' && normalizedAction !== 'off') {
          ctx.writeErr(`error: Invalid MCP action "${action}". Expected on or off.\n`);
          exitCode = 1;
          return;
        }
        const hasGlobal = Boolean(opts.global);
        const hasProject = Boolean(opts.project);
        if (hasGlobal && hasProject) {
          ctx.writeErr('error: Specify either --global or --project, not both.\n');
          exitCode = 1;
          return;
        }
        if (!hasGlobal && !hasProject) {
          ctx.writeErr(
            `error: Refused to mutate MCP "${name}" without explicit scope. Pass --global or --project.\n`,
          );
          exitCode = 1;
          return;
        }

        const scope: ResourceScope = hasGlobal ? 'global' : 'project';
        const projectDir =
          typeof opts.project === 'string'
            ? resolvePathWithTilde(ctx.cwd, opts.project)
            : ctx.cwd;
        const targetConfigPath =
          scope === 'global'
            ? ctx.mcpConfigPath
            : join(projectDir, '.agents', 'plugins', 'local-mcps', 'mcp_config.json');

        await toggleMcpServer(targetConfigPath, ctx.liftHome, name, normalizedAction === 'on');
        ctx.writeOut(`MCP "${name}" (${scope}) turned ${normalizedAction}.\n`);
      },
    );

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
    .option('--allow-hooks', 'Allow installing plugins that include hook scripts or hooks.json', false)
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
          allowHooks?: boolean;
        },
      ) => {
        const projectDir = resolvePathWithTilde(ctx.cwd, opts.project ?? '.');
        const scope: ResourceScope = opts.scope === 'global' ? 'global' : 'project';

        if (kind === 'skill') {
          const isLocal = isLocalPathSource(target);
          let installed;
          if (isLocal) {
            const sourceDir = resolvePathWithTilde(ctx.cwd, target);
            installed =
              scope === 'project'
                ? await vendorSkill({
                    sourceDir,
                    projectDir,
                  })
                : await installSkillFromLocal({
                    sourceDir,
                    targetRoot: join(ctx.geminiHome, 'config', 'skills'),
                    scope,
                  });
          } else {
            const targetRoot =
              scope === 'project'
                ? join(projectDir, '.agents', 'skills')
                : join(ctx.geminiHome, 'config', 'skills');
            installed = await installSkillFromGitHub({
              source: target,
              targetRoot,
              ref: opts.ref,
              scope,
            });
          }

          if (await fileExists(getBundlePath(projectDir))) {
            const bundle = await readBundle(projectDir);
            const bundleSource =
              isLocal && scope === 'project' ? 'vendored' : target;
            const entry = toSkillEntry(installed, bundleSource, opts.ref);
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
          if (scope === 'project') {
            await addManagedMcpForProject(ctx.liftHome, projectDir, target);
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
          const isRemoteOrLocalSource =
            isLocalPathSource(target) ||
            /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(target) ||
            /^https?:\/\//i.test(target) ||
            /^git@/i.test(target);
          let pluginName = target;
          if (isRemoteOrLocalSource) {
            const source = isLocalPathSource(target)
              ? resolvePathWithTilde(ctx.cwd, target)
              : target;
            const targetRoot =
              scope === 'project'
                ? join(projectDir, '.agents', 'plugins')
                : join(ctx.geminiHome, 'config', 'plugins');
            const installed = await installPluginFromSource({
              source,
              targetRoot,
              allowPluginHooks: Boolean(opts.allowHooks),
            });
            pluginName = installed.name;
          }
          const bundle = await readOrEmptyBundle(projectDir);
          bundle.plugins = [
            ...bundle.plugins.filter((p) => p.name !== pluginName),
            { name: pluginName, required: opts.required ?? true },
          ];
          await writeBundle(projectDir, bundle);
          ctx.writeOut(`Added plugin "${pluginName}" to bundle\n`);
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
        const projectDir = resolvePathWithTilde(ctx.cwd, opts.project ?? '.');
        const scope: ResourceScope = opts.scope === 'global' ? 'global' : 'project';

        if (kind === 'skill') {
          const safeName = validateSkillName(name);
          const candidateRoots =
            scope === 'project'
              ? [join(projectDir, '.agents', 'skills')]
              : [join(ctx.geminiHome, 'config', 'skills')];

          for (const activeRoot of candidateRoots) {
            if (await fileExists(join(activeRoot, safeName))) {
              await toggleSkill({
                name: safeName,
                activeRoot,
                liftHome: ctx.liftHome,
                enable: false,
                scope,
                projectDir: scope === 'project' ? projectDir : undefined,
                overwriteStash: true,
              });
              break;
            }
          }
          if (await fileExists(getBundlePath(projectDir))) {
            const bundle = await readBundle(projectDir);
            bundle.skills = bundle.skills.filter(
              (s) => !(s.name === safeName && s.scope === scope),
            );
            await writeBundle(projectDir, bundle);
          }
          ctx.writeOut(`Removed skill "${safeName}"\n`);
          return;
        }

        if (kind === 'mcp') {
          const current = await readMcpConfig(ctx.mcpConfigPath);
          if (current[name]) {
            await toggleMcpServer(ctx.mcpConfigPath, ctx.liftHome, name, false);
          }
          await removeManagedMcpForProject(ctx.liftHome, projectDir, name);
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
      const projectDir = resolvePathWithTilde(ctx.cwd, opts.project ?? '.');
      const [skills, rawPlugins, mcps] = await Promise.all([
        listSkills({ projectDir, geminiHome: ctx.geminiHome }),
        scanPlugins(ctx.pluginsRoot),
        readMcpConfig(ctx.mcpConfigPath),
      ]);
      const plugins = rawPlugins.filter((p) => p.name !== 'local-mcps');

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
      const projectDir = resolvePathWithTilde(ctx.cwd, opts.project ?? '.');
      const [bundle, skills, rawPlugins, mcps] = await Promise.all([
        readBundle(projectDir),
        listSkills({ projectDir, geminiHome: ctx.geminiHome }),
        scanPlugins(ctx.pluginsRoot),
        readMcpConfig(ctx.mcpConfigPath),
      ]);
      const plugins = rawPlugins.filter((p) => p.name !== 'local-mcps');

      const installedSkillKeys = new Set(skills.map((s) => `${s.scope}:${s.name}`));
      const projectSkillNames = new Set(
        skills.filter((s) => s.scope === 'project').map((s) => s.name),
      );
      const declaredProjectSkillNames = new Set(
        bundle.skills.filter((s) => s.scope === 'project').map((s) => s.name),
      );

      const installedPluginNames = new Set(plugins.map((p) => p.name));
      const installedMcpNames = new Set(Object.keys(mcps));
      const declaredMcpNames = new Set(bundle.mcps.map((m) => m.name));

      const diff = {
        skills: {
          synced: bundle.skills
            .filter((s) => installedSkillKeys.has(`${s.scope}:${s.name}`))
            .map((s) => s.name),
          missing: bundle.skills
            .filter((s) => !installedSkillKeys.has(`${s.scope}:${s.name}`))
            .map((s) => s.name),
          extra: Array.from(projectSkillNames).filter(
            (name) => !declaredProjectSkillNames.has(name),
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
    .description('Save current project live capabilities as a named profile')
    .argument('<name>', 'Profile name')
    .option('-p, --project <dir>', 'Project directory')
    .option('-d, --description <desc>', 'Profile description')
    .action(async (name: string, opts: { project?: string; description?: string }) => {
      const projectDir = resolvePathWithTilde(ctx.cwd, opts.project ?? '.');
      const snap = await snapshotProjectAgentsToProfile({
        projectDir,
        liftHome: ctx.liftHome,
        profileName: name,
      });
      await saveProfile(ctx.liftHome, {
        name,
        ...(opts.description ? { description: opts.description } : {}),
        sourceProjectDir: projectDir,
        ...(snap.hasMaskedSecrets ? { hasMaskedSecrets: true } : {}),
        skills: snap.skills,
        plugins: snap.plugins,
        mcps: snap.mcps,
      });
      ctx.writeOut(
        `Saved profile "${name}" (${snap.skills.length} skills, ${snap.plugins.length} plugins, ${snap.mcps.length} MCPs)\n`,
      );
    });

  profileCmd
    .command('apply')
    .description('Apply a saved profile and sync its capabilities to the target project')
    .argument('<name>', 'Profile name')
    .option('-p, --project <dir>', 'Project directory')
    .option('--overwrite', 'Overwrite existing skills/plugins/MCPs', false)
    .option('--dry-run', 'Preview changes without writing files', false)
    .action(async (name: string, opts: { project?: string; overwrite?: boolean; dryRun?: boolean }) => {
      const projectDir = resolvePathWithTilde(ctx.cwd, opts.project ?? '.');
      const profile = await loadProfile(ctx.liftHome, name);
      const existingBundle = await readBundle(projectDir).catch(() => null);
      if (!opts.dryRun) {
        await writeBundle(projectDir, {
          version: 1,
          ...(existingBundle?.name ? { name: existingBundle.name } : {}),
          appliedProfile: profile.name,
          skills: profile.skills,
          plugins: profile.plugins,
          mcps: profile.mcps,
        });
      }
      const report = await syncAgentsDirectory({
        sourceAgentsDir: getProfileSnapshotDir(ctx.liftHome, profile.name),
        targetProjectDir: projectDir,
        sourceProjectDir: profile.sourceProjectDir,
        overwrite: Boolean(opts.overwrite),
        dryRun: Boolean(opts.dryRun),
        geminiHome: ctx.geminiHome,
      });
      for (const w of report.warnings ?? []) {
        ctx.writeErr(`Warning: ${w}\n`);
      }
      ctx.writeOut(
        `Applied profile "${name}" to ${projectDir} (added: ${report.added.length}, skipped: ${report.skipped.length}, errors: ${report.errors.length})\n`,
      );
      if (report.errors.length > 0) {
        throw new Error(report.errors.map((e) => `${e.kind}:${e.name}: ${e.error}`).join('; '));
      }
    });

  program
    .command('sync-worktree')
    .description('Sync .agents/ capabilities from the main git repository into a linked worktree')
    .option('-p, --project <dir>', 'Worktree project directory')
    .option('--overwrite', 'Overwrite existing skills/plugins/MCPs', false)
    .option('--dry-run', 'Preview changes without writing files', false)
    .action(async (opts: { project?: string; overwrite?: boolean; dryRun?: boolean }) => {
      const projectDir = resolvePathWithTilde(ctx.cwd, opts.project ?? '.');
      const wt = await detectGitWorktree(projectDir);
      if (!wt.isWorktree || !wt.mainRepoPath) {
        throw new Error(`Not a linked git worktree: ${projectDir}`);
      }
      const report = await syncAgentsDirectory({
        sourceAgentsDir: join(wt.mainRepoPath, '.agents'),
        targetProjectDir: projectDir,
        sourceProjectDir: wt.mainRepoPath,
        overwrite: Boolean(opts.overwrite),
        dryRun: Boolean(opts.dryRun),
        geminiHome: ctx.geminiHome,
      });
      for (const w of report.warnings ?? []) {
        ctx.writeErr(`Warning: ${w}\n`);
      }
      ctx.writeOut(
        `Synced .agents/ from ${wt.mainRepoPath} (added: ${report.added.length}, skipped: ${report.skipped.length}, errors: ${report.errors.length})\n`,
      );
      if (report.errors.length > 0) {
        throw new Error(report.errors.map((e) => `${e.kind}:${e.name}: ${e.error}`).join('; '));
      }
    });

  program
    .command('serve')
    .description('Start authenticated standalone Web Dashboard server with SSE live refresh')
    .option('--port <port>', 'Port to listen on', '4173')
    .option('--host <host>', 'Host address to bind', '127.0.0.1')
    .option('--allowed-host <host...>', 'Additional allowed Host header hostnames')
    .action(
      async (opts: { port?: string; host?: string; allowedHost?: string[] }) => {
        const parsedPort = Number.parseInt(opts.port ?? '4173', 10);
        if (!Number.isFinite(parsedPort) || parsedPort < 0 || parsedPort > 65535) {
          throw new Error(`Invalid port: ${opts.port}`);
        }
        const handle = await startLiftServe({
          host: opts.host ?? '127.0.0.1',
          port: parsedPort,
          allowedHosts: opts.allowedHost ?? [],
          onWarning: (msg) => ctx.writeErr(`${msg}\n`),
        });
        ctx.writeOut(
          `Lift Web Dashboard listening on ${handle.url}\n` +
            `Open: ${handle.url}/?token=${handle.bootstrapToken}\n`,
        );

        await new Promise<void>((resolveStop) => {
          const shutdown = () => {
            process.off('SIGINT', shutdown);
            process.off('SIGTERM', shutdown);
            handle.close().finally(resolveStop);
          };
          process.on('SIGINT', shutdown);
          process.on('SIGTERM', shutdown);
        });
      },
    );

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
    if (isPluginHooksConfirmationError(err)) {
      ctx.writeErr(
        `error: ${err.message}\nHint: Re-run with --allow-hooks to allow installing plugins with hooks.\n`,
      );
      return 1;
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

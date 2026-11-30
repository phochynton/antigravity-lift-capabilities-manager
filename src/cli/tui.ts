import {
  cancel,
  confirm,
  intro,
  isCancel,
  note,
  outro,
  password,
  select,
  spinner,
  text,
} from '@clack/prompts';
import { join, resolve } from 'node:path';
import {
  exportProjectToBundle,
  readBundle,
  syncProject,
  writeBundle,
} from '../core/bundle.js';
import { readMcpConfig } from '../core/mcp.js';
import { scanPlugins } from '../core/plugins.js';
import { listSkills } from '../core/skills.js';
import { loadProfile, registerProject, saveProfile } from '../core/state.js';
import { startServer } from '../server/app.js';

export interface TuiOptions {
  projectDir: string;
  geminiHome: string;
  mcpConfigPath: string;
  liftHome: string;
  pluginsRoot?: string;
  env?: Record<string, string | undefined>;
}

export async function promptMissingEnvInteractive(
  mcpName: string,
  missingKeys: string[],
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const key of missingKeys) {
    const val = await password({
      message: `Enter ${key} for MCP "${mcpName}"`,
    });
    if (isCancel(val)) {
      cancel('Cancelled environment prompt');
      break;
    }
    if (typeof val === 'string' && val.length > 0) {
      result[key] = val;
    }
  }
  return result;
}

export async function runTui(opts: TuiOptions): Promise<void> {
  const projectDir = resolve(opts.projectDir);
  intro(`lift — Antigravity Toolkits (${projectDir})`);

  while (true) {
    const action = await select({
      message: 'Choose an action',
      options: [
        { value: 'sync', label: 'Sync project bundle', hint: 'Declarative sync from .antigravity/bundle.json' },
        { value: 'status', label: 'Status', hint: 'Compare installed toolkits vs bundle.json' },
        { value: 'init', label: 'Init bundle', hint: 'Export current project toolkits to bundle.json' },
        { value: 'list', label: 'List installed', hint: 'Skills, plugins, and MCP servers' },
        { value: 'profile-save', label: 'Save profile', hint: 'Save current bundle as a reusable profile' },
        { value: 'profile-apply', label: 'Apply profile', hint: 'Apply a saved profile to this project' },
        { value: 'ui', label: 'Launch Web UI', hint: 'Start local dashboard server' },
        { value: 'exit', label: 'Exit' },
      ],
    });

    if (isCancel(action) || action === 'exit') {
      outro('Goodbye!');
      return;
    }

    if (action === 'init') {
      const s = spinner();
      s.start('Scanning project and exporting bundle...');
      try {
        await registerProject(opts.liftHome, projectDir);
        const manifest = await exportProjectToBundle({
          projectDir,
          geminiHome: opts.geminiHome,
          mcpConfigPath: opts.mcpConfigPath,
          pluginsRoot: opts.pluginsRoot,
        });
        s.stop(
          `Saved .antigravity/bundle.json (${manifest.skills.length} skills, ${manifest.plugins.length} plugins, ${manifest.mcps.length} MCPs)`,
        );
      } catch (err) {
        s.stop('Init failed');
        note(err instanceof Error ? err.message : String(err), 'Error');
      }
      continue;
    }

    if (action === 'sync') {
      const additive = await confirm({
        message: 'Use additive mode (keep extra project skills/MCPs)?',
        initialValue: false,
      });
      if (isCancel(additive)) {
        continue;
      }

      const s = spinner();
      s.start('Syncing project...');
      try {
        await registerProject(opts.liftHome, projectDir);
        s.stop('Prompting if needed...');
        const report = await syncProject({
          projectDir,
          geminiHome: opts.geminiHome,
          mcpConfigPath: opts.mcpConfigPath,
          liftHome: opts.liftHome,
          pluginsRoot: opts.pluginsRoot,
          additive,
          isTTY: true,
          promptEnv: promptMissingEnvInteractive,
          env: opts.env,
        });
        const summary = [
          `Status: ${report.ok ? 'OK' : 'FAILED'}`,
          `Installed skills: ${report.installedSkills.join(', ') || 'none'}`,
          `Stashed skills: ${report.stashedSkills.join(', ') || 'none'}`,
          `Installed MCPs: ${report.installedMcps.join(', ') || 'none'}`,
          `Stashed MCPs: ${report.stashedMcps.join(', ') || 'none'}`,
          ...(report.errors.length > 0 ? [`Errors:\n${report.errors.join('\n')}`] : []),
        ].join('\n');
        note(summary, 'Sync Report');
      } catch (err) {
        s.stop('Sync failed');
        note(err instanceof Error ? err.message : String(err), 'Error');
      }
      continue;
    }

    if (action === 'list') {
      const [skills, plugins, mcps] = await Promise.all([
        listSkills({ projectDir, geminiHome: opts.geminiHome }),
        scanPlugins(opts.pluginsRoot),
        readMcpConfig(opts.mcpConfigPath),
      ]);
      const lines = [
        `Skills (${skills.length}): ${skills.map((sk) => `${sk.name} [${sk.scope}]`).join(', ') || 'none'}`,
        `Plugins (${plugins.length}): ${plugins.map((pl) => pl.name).join(', ') || 'none'}`,
        `MCPs (${Object.keys(mcps).length}): ${Object.keys(mcps).join(', ') || 'none'}`,
      ];
      note(lines.join('\n'), 'Installed Toolkits');
      continue;
    }

    if (action === 'status') {
      try {
        const [bundle, skills, plugins, mcps] = await Promise.all([
          readBundle(projectDir),
          listSkills({ projectDir, geminiHome: opts.geminiHome }),
          scanPlugins(opts.pluginsRoot),
          readMcpConfig(opts.mcpConfigPath),
        ]);
        const installedSkillKeys = new Set(skills.map((sk) => `${sk.scope}:${sk.name}`));
        const installedPluginNames = new Set(plugins.map((pl) => pl.name));
        const installedMcpNames = new Set(Object.keys(mcps));

        const missingSkills = bundle.skills
          .filter((sk) => !installedSkillKeys.has(`${sk.scope}:${sk.name}`))
          .map((sk) => sk.name);
        const missingPlugins = bundle.plugins
          .filter((pl) => pl.required && !installedPluginNames.has(pl.name))
          .map((pl) => pl.name);
        const missingMcps = bundle.mcps
          .filter((m) => !installedMcpNames.has(m.name))
          .map((m) => m.name);

        note(
          [
            `Bundle: ${join(projectDir, '.antigravity', 'bundle.json')}`,
            `Missing skills: ${missingSkills.join(', ') || 'none'}`,
            `Missing required plugins: ${missingPlugins.join(', ') || 'none'}`,
            `Missing MCPs: ${missingMcps.join(', ') || 'none'}`,
          ].join('\n'),
          'Project Status',
        );
      } catch (err) {
        note(err instanceof Error ? err.message : String(err), 'Status Error');
      }
      continue;
    }

    if (action === 'profile-save') {
      const name = await text({
        message: 'Profile name',
        placeholder: 'default',
      });
      if (isCancel(name) || !name) {
        continue;
      }
      try {
        const bundle = await readBundle(projectDir);
        await saveProfile(opts.liftHome, {
          name,
          skills: bundle.skills,
          plugins: bundle.plugins,
          mcps: bundle.mcps,
        });
        note(`Saved profile "${name}"`, 'Profile');
      } catch (err) {
        note(err instanceof Error ? err.message : String(err), 'Profile Error');
      }
      continue;
    }

    if (action === 'profile-apply') {
      const name = await text({
        message: 'Profile name to apply',
        placeholder: 'default',
      });
      if (isCancel(name) || !name) {
        continue;
      }
      try {
        const profile = await loadProfile(opts.liftHome, name);
        await writeBundle(projectDir, {
          version: 1,
          name: profile.name,
          skills: profile.skills,
          plugins: profile.plugins,
          mcps: profile.mcps,
        });
        note(`Applied profile "${name}" to .antigravity/bundle.json`, 'Profile');
      } catch (err) {
        note(err instanceof Error ? err.message : String(err), 'Profile Error');
      }
      continue;
    }

    if (action === 'ui') {
      try {
        const server = await startServer({
          port: 4173,
          liftHome: opts.liftHome,
          geminiHome: opts.geminiHome,
          mcpConfigPath: opts.mcpConfigPath,
          pluginsRoot: opts.pluginsRoot,
        });
        note(`Web UI running at ${server.url}`, 'Web UI');
        await confirm({ message: 'Press Enter to stop the Web UI server', initialValue: true });
        await server.close();
      } catch (err) {
        note(err instanceof Error ? err.message : String(err), 'Web UI Error');
      }
    }
  }
}

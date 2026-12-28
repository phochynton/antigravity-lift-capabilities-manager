import { describe, it, expect, afterEach } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertSafeDirectoryTree,
  assertSafeTargetPath,
  assertSafeWriteDestination,
  PluginHooksConfirmationError,
} from '../../src/core/guard.js';
import { installPluginFromSource } from '../../src/core/plugins.js';
import { installSkillFromLocal } from '../../src/core/skills.js';
import { syncAgentsDirectory } from '../../src/core/agents-sync.js';
import { runCli } from '../../src/cli/index.js';
import { dispatchApi } from '../../sidecars/panel/src/backend.js';

describe('Symlink-Aware Sensitive-Path Guard & Hook Confirmation Gate', () => {
  const createdDirs: string[] = [];

  function makeTempDir(prefix = 'lift-guard-'): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    createdDirs.push(dir);
    return dir;
  }

  function createDirLink(target: string, linkPath: string): void {
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    symlinkSync(target, linkPath, linkType);
  }

  afterEach(() => {
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  describe('assertSafeTargetPath', () => {
    it('allows normal paths inside allowedRoots and rejects traversal outside allowedRoots', () => {
      const root = makeTempDir();
      const allowed = join(root, 'allowed');
      mkdirSync(allowed, { recursive: true });

      const okPath = assertSafeTargetPath(join(allowed, 'my-skill', 'SKILL.md'), [allowed]);
      expect(okPath.toLowerCase()).toContain('my-skill');

      expect(() =>
        assertSafeTargetPath(join(allowed, '..', 'outside', 'evil.txt'), [allowed]),
      ).toThrow(/outside|escape|allowed/i);

      expect(() =>
        assertSafeTargetPath(join(root, 'other', 'file.txt'), [allowed]),
      ).toThrow(/outside|escape|allowed/i);
    });

    it('always rejects /opt/antigravity/ paths even if included in allowedRoots', () => {
      expect(() =>
        assertSafeTargetPath('/opt/antigravity/plugins/foo/plugin.json', ['/opt/antigravity']),
      ).toThrow(/read-only|antigravity/i);
    });

    it('rejects case-insensitive sensitive segments on all platforms', () => {
      const root = makeTempDir();
      const allowed = join(root, 'allowed');
      mkdirSync(allowed, { recursive: true });

      const sensitivePaths = [
        join(allowed, '.SSH', 'config'),
        join(allowed, 'sub', '.ENV.local'),
        join(allowed, 'sub', '.env'),
        join(allowed, 'keys', 'id_rsa'),
        join(allowed, 'keys', 'ID_RSA'),
        join(allowed, 'keys', 'id_ed25519'),
        join(allowed, 'repo', '.git', 'hooks', 'pre-commit'),
        join(allowed, 'repo', '.GIT', 'config'),
        join(allowed, 'plugin', 'hooks.json'),
        join(allowed, 'plugin', 'HOOKS.JSON'),
        join(allowed, 'plugin', 'hooks', 'pre-tool.mjs'),
      ];

      for (const p of sensitivePaths) {
        expect(() => assertSafeTargetPath(p, [allowed]), `Expected ${p} to be rejected`).toThrow();
      }
    });

    it('permits hooks.json / hooks/ only when allowPluginHooks is true AND strictly inside pluginTargetRoot', () => {
      const root = makeTempDir();
      const geminiConfig = join(root, 'gemini', 'config');
      const pluginDir = join(geminiConfig, 'plugins', 'my-plugin');
      mkdirSync(pluginDir, { recursive: true });

      // Permitted strictly inside pluginTargetRoot
      const allowedHook = assertSafeTargetPath(join(pluginDir, 'hooks.json'), [geminiConfig], {
        allowPluginHooks: true,
        pluginTargetRoot: pluginDir,
      });
      expect(allowedHook.toLowerCase()).toContain('hooks.json');

      const allowedHookScript = assertSafeTargetPath(
        join(pluginDir, 'hooks', 'run.mjs'),
        [geminiConfig],
        {
          allowPluginHooks: true,
          pluginTargetRoot: pluginDir,
        },
      );
      expect(allowedHookScript.toLowerCase()).toContain('run.mjs');

      // Rejected in host ~/.gemini/config/ even with allowPluginHooks: true
      expect(() =>
        assertSafeTargetPath(join(geminiConfig, 'hooks.json'), [geminiConfig], {
          allowPluginHooks: true,
          pluginTargetRoot: pluginDir,
        }),
      ).toThrow();

      // Rejected when pluginTargetRoot is omitted
      expect(() =>
        assertSafeTargetPath(join(pluginDir, 'hooks.json'), [geminiConfig], {
          allowPluginHooks: true,
        }),
      ).toThrow();
    });

    it('rejects symlink / Windows junction directory escaping allowedRoots', () => {
      const root = makeTempDir();
      const allowed = join(root, 'allowed');
      const outside = join(root, 'outside');
      mkdirSync(allowed, { recursive: true });
      mkdirSync(outside, { recursive: true });

      const escapeLink = join(allowed, 'escape-dir');
      createDirLink(outside, escapeLink);

      expect(() =>
        assertSafeTargetPath(join(escapeLink, 'pwn.txt'), [allowed]),
      ).toThrow(/outside|escape|allowed|symlink/i);
    });
  });

  describe('assertSafeWriteDestination', () => {
    it('rejects a final write destination that is itself a symlink pointing outside allowedRoots', () => {
      const root = makeTempDir();
      const allowed = join(root, 'allowed');
      const outside = join(root, 'outside');
      mkdirSync(allowed, { recursive: true });
      mkdirSync(outside, { recursive: true });

      const outsideFile = join(outside, 'secret.txt');
      writeFileSync(outsideFile, 'original', 'utf8');

      // Always test directory junction/symlink as final destination (works without privilege on Windows)
      const destDirLink = join(allowed, 'dest-dir-link');
      createDirLink(outside, destDirLink);
      expect(() => assertSafeWriteDestination(destDirLink, [allowed])).toThrow(/symlink/i);

      // Test file symlink directly; on POSIX this must always run without fallback
      const destFileLink = join(allowed, 'dest-file-link.txt');
      let createdFileSymlink = false;
      try {
        symlinkSync(outsideFile, destFileLink, 'file');
        createdFileSymlink = true;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EACCES')) {
          throw err;
        }
      }
      if (createdFileSymlink) {
        expect(() => assertSafeWriteDestination(destFileLink, [allowed])).toThrow(/symlink/i);
      }
    });

    it('catches parent-directory symlink swap before write', () => {
      const root = makeTempDir();
      const allowed = join(root, 'allowed');
      const outside = join(root, 'outside');
      const subDir = join(allowed, 'sub');
      mkdirSync(subDir, { recursive: true });
      mkdirSync(outside, { recursive: true });

      const targetFile = join(subDir, 'SKILL.md');
      // Safe before swap
      expect(() => assertSafeWriteDestination(targetFile, [allowed])).not.toThrow();

      // Swap parent directory to symlink/junction pointing outside
      rmSync(subDir, { recursive: true, force: true });
      createDirLink(outside, subDir);

      // Must throw on re-verification before write
      expect(() => assertSafeWriteDestination(targetFile, [allowed])).toThrow(
        /outside|escape|allowed|symlink/i,
      );
    });
  });

  describe('assertSafeDirectoryTree', () => {
    it('accepts clean skill/plugin trees and rejects hidden .env or escaping symlinks in subdirectories', () => {
      const root = makeTempDir();
      const allowed = join(root, 'allowed');
      const outside = join(root, 'outside');
      const srcClean = join(root, 'src-clean');
      mkdirSync(allowed, { recursive: true });
      mkdirSync(outside, { recursive: true });
      mkdirSync(join(srcClean, 'nested'), { recursive: true });
      writeFileSync(join(srcClean, 'SKILL.md'), '# Clean\n', 'utf8');
      writeFileSync(join(srcClean, 'nested', 'helper.txt'), 'ok', 'utf8');

      const destClean = join(allowed, 'clean-skill');
      const res = assertSafeDirectoryTree(srcClean, destClean, [allowed]);
      expect(res.hookFiles).toEqual([]);

      // Hidden .env inside subdirectory
      const srcWithEnv = join(root, 'src-env');
      mkdirSync(join(srcWithEnv, 'deep', 'sub'), { recursive: true });
      writeFileSync(join(srcWithEnv, 'SKILL.md'), '# Env\n', 'utf8');
      writeFileSync(join(srcWithEnv, 'deep', 'sub', '.ENV.local'), 'SECRET=1', 'utf8');

      expect(() =>
        assertSafeDirectoryTree(srcWithEnv, join(allowed, 'env-skill'), [allowed]),
      ).toThrow(/sensitive|\.env/i);

      // Escaping symlink/junction inside subdirectory
      const srcWithLink = join(root, 'src-link');
      mkdirSync(join(srcWithLink, 'sub'), { recursive: true });
      writeFileSync(join(srcWithLink, 'SKILL.md'), '# Link\n', 'utf8');
      writeFileSync(join(outside, 'leak.txt'), 'secret', 'utf8');
      createDirLink(outside, join(srcWithLink, 'sub', 'escape'));

      expect(() =>
        assertSafeDirectoryTree(srcWithLink, join(allowed, 'link-skill'), [allowed]),
      ).toThrow(/symlink|escape/i);
    });

    it('detects hookFiles and enforces allowPluginHooks + strict pluginTargetRoot containment', () => {
      const root = makeTempDir();
      const pluginsRoot = join(root, 'plugins');
      const otherRoot = join(root, 'other');
      const srcPlugin = join(root, 'src-hook-plugin');
      mkdirSync(pluginsRoot, { recursive: true });
      mkdirSync(otherRoot, { recursive: true });
      mkdirSync(join(srcPlugin, 'hooks'), { recursive: true });
      writeFileSync(join(srcPlugin, 'plugin.json'), JSON.stringify({ name: 'hooked' }), 'utf8');
      writeFileSync(join(srcPlugin, 'hooks.json'), JSON.stringify({ hooks: {} }), 'utf8');
      writeFileSync(join(srcPlugin, 'hooks', 'pre.mjs'), 'export {};\n', 'utf8');

      const destPlugin = join(pluginsRoot, 'hooked');

      // Without allowPluginHooks -> throws PluginHooksConfirmationError
      let caught: unknown;
      try {
        assertSafeDirectoryTree(srcPlugin, destPlugin, [pluginsRoot], {
          pluginTargetRoot: destPlugin,
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(PluginHooksConfirmationError);
      expect((caught as PluginHooksConfirmationError).code).toBe('NEEDS_CONFIRM_HOOKS');
      expect((caught as PluginHooksConfirmationError).hookFiles.sort()).toEqual([
        'hooks.json',
        'hooks/pre.mjs',
      ]);

      // With allowPluginHooks: true but target outside pluginTargetRoot -> throws
      expect(() =>
        assertSafeDirectoryTree(srcPlugin, join(otherRoot, 'hooked'), [otherRoot], {
          allowPluginHooks: true,
          pluginTargetRoot: destPlugin,
        }),
      ).toThrow();

      // With allowPluginHooks: true AND strictly inside pluginTargetRoot -> succeeds
      const ok = assertSafeDirectoryTree(srcPlugin, destPlugin, [pluginsRoot], {
        allowPluginHooks: true,
        pluginTargetRoot: destPlugin,
      });
      expect(ok.hookFiles.sort()).toEqual(['hooks.json', 'hooks/pre.mjs']);
    });

    it('detects hooks even when an internal directory symlink a-alias -> ./hooks is visited before hooks/', () => {
      const root = makeTempDir();
      const pluginsRoot = join(root, 'plugins');
      const srcPlugin = join(root, 'src-alias-hook-plugin');
      mkdirSync(pluginsRoot, { recursive: true });
      mkdirSync(join(srcPlugin, 'hooks'), { recursive: true });
      writeFileSync(join(srcPlugin, 'plugin.json'), JSON.stringify({ name: 'aliased' }), 'utf8');
      writeFileSync(join(srcPlugin, 'hooks', 'pre.mjs'), 'export {};\n', 'utf8');
      createDirLink(join(srcPlugin, 'hooks'), join(srcPlugin, 'a-alias'));

      const destPlugin = join(pluginsRoot, 'aliased');

      let caught: unknown;
      try {
        assertSafeDirectoryTree(srcPlugin, destPlugin, [pluginsRoot], {
          pluginTargetRoot: destPlugin,
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(PluginHooksConfirmationError);
      expect((caught as PluginHooksConfirmationError).hookFiles).toContain('hooks/pre.mjs');

      const allowed = assertSafeDirectoryTree(srcPlugin, destPlugin, [pluginsRoot], {
        allowPluginHooks: true,
        pluginTargetRoot: destPlugin,
      });
      expect(allowed.hookFiles).toContain('hooks/pre.mjs');
    });
  });

  describe('Staged plugin install & caller integrations', () => {
    it('installPluginFromSource leaves destination untouched on NEEDS_CONFIRM_HOOKS and succeeds with allowPluginHooks', async () => {
      const root = makeTempDir();
      const targetRoot = join(root, 'gemini', 'config', 'plugins');
      const srcPlugin = join(root, 'local-hook-plugin');
      mkdirSync(srcPlugin, { recursive: true });
      writeFileSync(
        join(srcPlugin, 'plugin.json'),
        JSON.stringify({ name: 'local-hook-plugin', version: '1.0.0' }),
        'utf8',
      );
      writeFileSync(join(srcPlugin, 'hooks.json'), JSON.stringify({ hooks: {} }), 'utf8');

      const destDir = join(targetRoot, 'local-hook-plugin');

      // Without allowPluginHooks -> throws NEEDS_CONFIRM_HOOKS and zero writes to target
      let errCaught: unknown;
      try {
        await installPluginFromSource({
          source: srcPlugin,
          targetRoot,
        });
      } catch (err) {
        errCaught = err;
      }
      expect(errCaught).toBeInstanceOf(PluginHooksConfirmationError);
      expect((errCaught as PluginHooksConfirmationError).code).toBe('NEEDS_CONFIRM_HOOKS');
      expect((errCaught as PluginHooksConfirmationError).hookFiles).toEqual(['hooks.json']);
      expect(existsSync(destDir)).toBe(false);
      expect(existsSync(targetRoot)).toBe(false);

      // Even if an existing plugin version is installed, rejected install leaves it untouched
      mkdirSync(destDir, { recursive: true });
      writeFileSync(join(destDir, 'marker.txt'), 'keep-me', 'utf8');

      await expect(
        installPluginFromSource({ source: srcPlugin, targetRoot }),
      ).rejects.toThrow(PluginHooksConfirmationError);
      expect(readFileSync(join(destDir, 'marker.txt'), 'utf8')).toBe('keep-me');
      expect(existsSync(join(destDir, 'hooks.json'))).toBe(false);

      // With allowPluginHooks: true -> succeeds
      const installed = await installPluginFromSource({
        source: srcPlugin,
        targetRoot,
        allowPluginHooks: true,
      });
      expect(installed.name).toBe('local-hook-plugin');
      expect(existsSync(join(destDir, 'hooks.json'))).toBe(true);
      expect(existsSync(join(destDir, 'marker.txt'))).toBe(false);
    });

    it('POST /api/plugins/install returns needsConfirmHooks then installs when allowPluginHooks is true', async () => {
      const root = makeTempDir();
      const prevGemini = process.env.GEMINI_HOME;
      const prevLift = process.env.LIFT_HOME;
      process.env.GEMINI_HOME = join(root, 'gemini');
      process.env.LIFT_HOME = join(root, 'lift');

      try {
        const srcPlugin = join(root, 'api-hook-plugin');
        mkdirSync(srcPlugin, { recursive: true });
        writeFileSync(
          join(srcPlugin, 'plugin.json'),
          JSON.stringify({ name: 'api-hook-plugin' }),
          'utf8',
        );
        writeFileSync(join(srcPlugin, 'hooks.json'), JSON.stringify({ hooks: {} }), 'utf8');

        const first = await dispatchApi('/api/plugins/install', {
          source: srcPlugin,
          scope: 'global',
        });
        expect(first.status).toBe(200);
        expect(first.body).toEqual({
          ok: false,
          needsConfirmHooks: true,
          hookFiles: ['hooks.json'],
        });

        const second = await dispatchApi('/api/plugins/install', {
          source: srcPlugin,
          scope: 'global',
          allowPluginHooks: true,
        });
        expect(second.status).toBe(200);
        expect((second.body as { ok: boolean }).ok).toBe(true);
      } finally {
        if (prevGemini === undefined) delete process.env.GEMINI_HOME;
        else process.env.GEMINI_HOME = prevGemini;
        if (prevLift === undefined) delete process.env.LIFT_HOME;
        else process.env.LIFT_HOME = prevLift;
      }
    });

    it('installSkillFromLocal and syncAgentsDirectory reject sensitive files in source tree', async () => {
      const root = makeTempDir();
      const badSkill = join(root, 'src-bad-skill');
      mkdirSync(badSkill, { recursive: true });
      writeFileSync(join(badSkill, 'SKILL.md'), '# Bad\n', 'utf8');
      writeFileSync(join(badSkill, '.env'), 'SECRET=leak', 'utf8');

      const targetRoot = join(root, 'skills-target');
      await expect(
        installSkillFromLocal({ sourceDir: badSkill, targetRoot }),
      ).rejects.toThrow(/sensitive|\.env/i);
      expect(existsSync(join(targetRoot, 'src-bad-skill'))).toBe(false);

      const srcAgents = join(root, 'src-agents');
      const targetProj = join(root, 'target-proj');
      mkdirSync(join(srcAgents, 'skills', 'bad-skill'), { recursive: true });
      writeFileSync(join(srcAgents, 'skills', 'bad-skill', 'SKILL.md'), '# Bad\n', 'utf8');
      writeFileSync(join(srcAgents, 'skills', 'bad-skill', '.env'), 'SECRET=1', 'utf8');

      const report = await syncAgentsDirectory({
        sourceAgentsDir: srcAgents,
        targetProjectDir: targetProj,
      });
      expect(report.ok).toBe(false);
      expect(report.errors).toHaveLength(1);
      expect(report.errors[0].name).toBe('bad-skill');
      expect(existsSync(join(targetProj, '.agents', 'skills', 'bad-skill'))).toBe(false);
    });

    it('CLI lift add plugin requires --allow-hooks for plugins with hooks.json', async () => {
      const root = makeTempDir();
      const projectDir = join(root, 'proj');
      const geminiHome = join(root, 'gemini');
      const liftHome = join(root, 'lift');
      const srcPlugin = join(root, 'cli-hook-plugin');
      mkdirSync(projectDir, { recursive: true });
      mkdirSync(srcPlugin, { recursive: true });
      writeFileSync(
        join(srcPlugin, 'plugin.json'),
        JSON.stringify({ name: 'cli-hook-plugin' }),
        'utf8',
      );
      writeFileSync(join(srcPlugin, 'hooks.json'), JSON.stringify({ hooks: {} }), 'utf8');

      let errOut = '';
      const blockedCode = await runCli(
        ['node', 'lift', 'add', 'plugin', srcPlugin, '-p', projectDir],
        {
          cwd: projectDir,
          geminiHome,
          liftHome,
          mcpConfigPath: join(geminiHome, 'config', 'mcp_config.json'),
          pluginsRoot: join(geminiHome, 'config', 'plugins'),
          isTTY: false,
          writeOut: () => {},
          writeErr: (s) => {
            errOut += s;
          },
          runTui: async () => {},
        },
      );
      expect(blockedCode).toBe(1);
      expect(errOut).toMatch(/hook/i);
      expect(errOut).toContain('--allow-hooks');
      expect(existsSync(join(projectDir, '.agents', 'plugins', 'cli-hook-plugin'))).toBe(false);

      let stdOut = '';
      const allowedCode = await runCli(
        ['node', 'lift', 'add', 'plugin', srcPlugin, '-p', projectDir, '--allow-hooks'],
        {
          cwd: projectDir,
          geminiHome,
          liftHome,
          mcpConfigPath: join(geminiHome, 'config', 'mcp_config.json'),
          pluginsRoot: join(geminiHome, 'config', 'plugins'),
          isTTY: false,
          writeOut: (s) => {
            stdOut += s;
          },
          writeErr: () => {},
          runTui: async () => {},
        },
      );
      expect(allowedCode).toBe(0);
      expect(stdOut).toContain('cli-hook-plugin');
      expect(
        existsSync(join(projectDir, '.agents', 'plugins', 'cli-hook-plugin', 'hooks.json')),
      ).toBe(true);
    });

    it('POST /api/commands/drop-install refuses symlinked target directory escaping allowed root', async () => {
      const root = makeTempDir();
      const projectDir = join(root, 'proj');
      const outside = join(root, 'outside');
      const skillsRoot = join(projectDir, '.agents', 'skills');
      mkdirSync(skillsRoot, { recursive: true });
      mkdirSync(outside, { recursive: true });
      createDirLink(outside, join(skillsRoot, 'evil-skill'));

      const res = await dispatchApi('/api/commands/drop-install', {
        project: projectDir,
        scope: 'project',
        files: [
          {
            name: 'SKILL.md',
            content: '---\nname: evil-skill\n---\n# Evil\n',
          },
        ],
      });
      expect(res.status).toBe(500);
      expect(existsSync(join(outside, 'SKILL.md'))).toBe(false);
    });

    it('rejects symlinked local-mcps directory escaping project in both drop-install and syncAgentsDirectory', async () => {
      const root = makeTempDir();
      const projectDir = join(root, 'proj');
      const outside = join(root, 'outside');
      const pluginsRoot = join(projectDir, '.agents', 'plugins');
      mkdirSync(pluginsRoot, { recursive: true });
      mkdirSync(outside, { recursive: true });
      createDirLink(outside, join(pluginsRoot, 'local-mcps'));

      // 1. drop-install must reject before creating plugin.json or mcp_config.json
      const dropRes = await dispatchApi('/api/commands/drop-install', {
        project: projectDir,
        scope: 'project',
        files: [
          {
            name: 'mcp_config.json',
            content: JSON.stringify({
              mcpServers: { test: { command: 'node', args: ['-v'] } },
            }),
          },
        ],
      });
      expect(dropRes.status).toBe(500);
      expect(existsSync(join(outside, 'plugin.json'))).toBe(false);
      expect(existsSync(join(outside, 'mcp_config.json'))).toBe(false);

      // 2. syncAgentsDirectory must also reject symlinked local-mcps
      const srcAgents = join(root, 'src-agents');
      mkdirSync(join(srcAgents, 'plugins', 'local-mcps'), { recursive: true });
      writeFileSync(
        join(srcAgents, 'plugins', 'local-mcps', 'mcp_config.json'),
        JSON.stringify({ mcpServers: { demo: { command: 'node', args: ['-v'] } } }),
        'utf8',
      );
      await expect(
        syncAgentsDirectory({
          sourceAgentsDir: srcAgents,
          targetProjectDir: projectDir,
        }),
      ).rejects.toThrow(/symlink|outside|escape/i);
      expect(existsSync(join(outside, 'plugin.json'))).toBe(false);
      expect(existsSync(join(outside, 'mcp_config.json'))).toBe(false);
    });

    it('installs local plugins and skills from git checkouts by filtering .git before guard scan', async () => {
      const root = makeTempDir();
      const gitPlugin = join(root, 'git-plugin');
      mkdirSync(join(gitPlugin, '.git', 'hooks'), { recursive: true });
      writeFileSync(join(gitPlugin, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\n', 'utf8');
      writeFileSync(
        join(gitPlugin, 'plugin.json'),
        JSON.stringify({ name: 'git-plugin', version: '1.0.0' }),
        'utf8',
      );

      const pluginsTarget = join(root, 'plugins-target');
      const installedPlugin = await installPluginFromSource({
        source: gitPlugin,
        targetRoot: pluginsTarget,
      });
      expect(installedPlugin.name).toBe('git-plugin');
      expect(existsSync(join(pluginsTarget, 'git-plugin', 'plugin.json'))).toBe(true);
      expect(existsSync(join(pluginsTarget, 'git-plugin', '.git'))).toBe(false);

      const gitSkill = join(root, 'git-skill');
      mkdirSync(join(gitSkill, '.git', 'hooks'), { recursive: true });
      writeFileSync(join(gitSkill, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\n', 'utf8');
      writeFileSync(join(gitSkill, 'SKILL.md'), '---\nname: git-skill\n---\n# Git Skill\n', 'utf8');

      const skillsTarget = join(root, 'skills-target');
      const installedSkill = await installSkillFromLocal({
        sourceDir: gitSkill,
        targetRoot: skillsTarget,
      });
      expect(installedSkill.name).toBe('git-skill');
      expect(existsSync(join(skillsTarget, 'git-skill', 'SKILL.md'))).toBe(true);
      expect(existsSync(join(skillsTarget, 'git-skill', '.git'))).toBe(false);
    });
  });
});

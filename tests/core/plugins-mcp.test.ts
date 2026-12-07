import { describe, it, expect, afterEach } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanPlugins, verifyRequiredPlugins, movePlugin } from '../../src/core/plugins.js';
import {
  readMcpConfig,
  upsertMcpServer,
  toggleMcpServer,
  moveMcpServer,
  findLegacyProjectMcpConfigs,
  migrateLegacyProjectMcpsToLocalMcps,
} from '../../src/core/mcp.js';

describe('Plugin Inspector & MCP Manager', () => {
  const createdDirs: string[] = [];

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    createdDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  describe('Plugin Inspector', () => {
    it('scanPlugins reads plugin directories and bundled skills without touching tokens', async () => {
      const root = makeTempDir('lift-plugins-');
      const ghDir = join(root, 'github');
      mkdirSync(join(ghDir, 'skills', 'github'), { recursive: true });
      writeFileSync(
        join(ghDir, 'plugin.json'),
        JSON.stringify({
          name: 'github',
          displayName: 'GitHub',
          version: '0.0.15',
          description: 'GitHub plugin',
        }),
        'utf8',
      );

      const spDir = join(root, 'superpowers');
      mkdirSync(join(spDir, 'skills', 'brainstorming'), { recursive: true });
      mkdirSync(join(spDir, 'skills', 'tdd'), { recursive: true });

      const plugins = await scanPlugins(root);
      expect(plugins.map((p) => p.name)).toEqual(['github', 'superpowers']);

      const gh = plugins.find((p) => p.name === 'github')!;
      expect(gh.path).toBe(ghDir);
      expect(gh.displayName).toBe('GitHub');
      expect(gh.version).toBe('0.0.15');
      expect(gh.skills).toEqual(['github']);

      const sp = plugins.find((p) => p.name === 'superpowers')!;
      expect(sp.skills).toEqual(['brainstorming', 'tdd']);
    });

    it('scanPlugins returns empty array when pluginsRoot does not exist', async () => {
      const root = makeTempDir('lift-plugins-empty-');
      const plugins = await scanPlugins(join(root, 'nonexistent'));
      expect(plugins).toEqual([]);
    });

    it('verifyRequiredPlugins reports missing required plugins and ignores optional ones', () => {
      const installed = [
        { name: 'github', path: '/opt/antigravity/plugins/github', skills: ['github'] },
      ];
      const result = verifyRequiredPlugins(
        [
          { name: 'github', required: true },
          { name: 'gdocs', required: true },
          { name: 'slack', required: false },
        ],
        installed,
      );
      expect(result).toEqual({ ok: false, missing: ['gdocs'] });

      const okResult = verifyRequiredPlugins(
        [
          { name: 'github', required: true },
          { name: 'slack', required: false },
        ],
        installed,
      );
      expect(okResult).toEqual({ ok: true, missing: [] });
    });

    it('movePlugin moves a plugin directory between Global and Project roots and refuses collisions', async () => {
      const root = makeTempDir('lift-move-plugin-');
      const globalRoot = join(root, 'gemini', 'config', 'plugins');
      const projectRoot = join(root, 'proj', '.agents', 'plugins');
      const srcDir = join(globalRoot, 'my-plugin');
      mkdirSync(join(srcDir, 'skills', 's1'), { recursive: true });
      writeFileSync(join(srcDir, 'plugin.json'), JSON.stringify({ name: 'my-plugin' }), 'utf8');

      const moved = await movePlugin({
        name: 'my-plugin',
        sourcePath: srcDir,
        targetRoot: projectRoot,
      });

      expect(moved.path).toBe(join(projectRoot, 'my-plugin'));
      expect(existsSync(srcDir)).toBe(false);
      expect(existsSync(join(moved.path, 'plugin.json'))).toBe(true);

      const dupDir = join(globalRoot, 'my-plugin');
      mkdirSync(dupDir, { recursive: true });
      await expect(
        movePlugin({ name: 'my-plugin', sourcePath: dupDir, targetRoot: projectRoot }),
      ).rejects.toThrow(/already exists/i);
    });
  });

  describe('MCP Manager', () => {
    it('readMcpConfig throws clearly on malformed JSON without modifying the file', async () => {
      const dir = makeTempDir('lift-mcp-malformed-');
      const configPath = join(dir, 'mcp_config.json');
      const broken = '{ "mcpServers": { broken';
      writeFileSync(configPath, broken, 'utf8');

      await expect(readMcpConfig(configPath)).rejects.toThrow(/Malformed JSON/);
      expect(readFileSync(configPath, 'utf8')).toBe(broken);
    });

    it('readMcpConfig returns empty object when config file does not exist', async () => {
      const dir = makeTempDir('lift-mcp-missing-');
      const servers = await readMcpConfig(join(dir, 'mcp_config.json'));
      expect(servers).toEqual({});
    });

    it('upsertMcpServer preserves unrelated existing MCP servers and writes a .bak backup', async () => {
      const dir = makeTempDir('lift-mcp-upsert-');
      const configPath = join(dir, 'mcp_config.json');
      const initial = {
        mcpServers: {
          unrelated: {
            command: 'node',
            args: ['unrelated.js'],
          },
        },
      };
      writeFileSync(configPath, JSON.stringify(initial, null, 2), 'utf8');

      const res = await upsertMcpServer(
        configPath,
        {
          name: 'context7',
          scope: 'project',
          transport: 'stdio',
          command: 'npx',
          args: ['-y', '@upstash/context7-mcp'],
          envKeys: ['CONTEXT7_API_KEY'],
        },
        { CONTEXT7_API_KEY: 'test-key' },
      );

      expect(res.conflict).toBeFalsy();
      expect(existsSync(`${configPath}.bak`)).toBe(true);
      expect(JSON.parse(readFileSync(`${configPath}.bak`, 'utf8'))).toEqual(initial);

      const updated = await readMcpConfig(configPath);
      expect(updated.unrelated).toEqual({ command: 'node', args: ['unrelated.js'] });
      expect(updated.context7).toEqual({
        command: 'npx',
        args: ['-y', '@upstash/context7-mcp'],
        env: { CONTEXT7_API_KEY: 'test-key' },
      });
    });

    it('upsertMcpServer detects collision when existing server has different command/url', async () => {
      const dir = makeTempDir('lift-mcp-conflict-');
      const configPath = join(dir, 'mcp_config.json');
      const initial = {
        mcpServers: {
          myserver: {
            command: 'python3',
            args: ['old_server.py'],
          },
        },
      };
      writeFileSync(configPath, JSON.stringify(initial, null, 2), 'utf8');

      const res = await upsertMcpServer(configPath, {
        name: 'myserver',
        scope: 'project',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', 'new-server'],
      });

      expect(res.conflict).toBe(true);
      const after = await readMcpConfig(configPath);
      expect(after.myserver).toEqual(initial.mcpServers.myserver);
    });

    it('toggleMcpServer(false) stashes server entry to <liftHome>/disabled/mcps/ and removes from active config, and toggleMcpServer(true) restores it', async () => {
      const dir = makeTempDir('lift-mcp-toggle-');
      const liftHome = makeTempDir('lift-home-toggle-');
      const configPath = join(dir, 'mcp_config.json');
      const initial = {
        mcpServers: {
          keepme: { command: 'node', args: ['keep.js'] },
          target: { command: 'npx', args: ['-y', 'target-mcp'], env: { TOKEN: 'abc' } },
        },
      };
      writeFileSync(configPath, JSON.stringify(initial, null, 2), 'utf8');

      await toggleMcpServer(configPath, liftHome, 'target', false);

      const activeAfterDisable = await readMcpConfig(configPath);
      expect(activeAfterDisable.target).toBeUndefined();
      expect(activeAfterDisable.keepme).toEqual(initial.mcpServers.keepme);

      const stashFile = join(liftHome, 'disabled', 'mcps', 'target.json');
      expect(existsSync(stashFile)).toBe(true);
      expect(existsSync(`${configPath}.bak`)).toBe(true);

      await toggleMcpServer(configPath, liftHome, 'target', true);

      const activeAfterEnable = await readMcpConfig(configPath);
      expect(activeAfterEnable.target).toEqual(initial.mcpServers.target);
      expect(activeAfterEnable.keepme).toEqual(initial.mcpServers.keepme);
      expect(existsSync(stashFile)).toBe(false);
    });

    it('moveMcpServer moves an MCP entry between Global and Project configs and refuses collisions', async () => {
      const dir = makeTempDir('lift-mcp-move-');
      const globalConfig = join(dir, 'global', 'mcp_config.json');
      const projectConfig = join(dir, 'proj', '.agents', 'mcp_config.json');
      mkdirSync(join(dir, 'global'), { recursive: true });
      writeFileSync(
        globalConfig,
        JSON.stringify({
          mcpServers: {
            portable: { command: 'npx', args: ['-y', 'mcp-srv'], env: { API_KEY: 'secret' } },
          },
        }),
        'utf8',
      );

      await moveMcpServer({
        name: 'portable',
        sourceConfigPath: globalConfig,
        targetConfigPath: projectConfig,
      });

      const afterGlobal = await readMcpConfig(globalConfig);
      const afterProj = await readMcpConfig(projectConfig);
      expect(afterGlobal.portable).toBeUndefined();
      expect(afterProj.portable).toEqual({
        command: 'npx',
        args: ['-y', 'mcp-srv'],
        env: { API_KEY: 'secret' },
      });

      // Collision check
      writeFileSync(
        globalConfig,
        JSON.stringify({ mcpServers: { portable: { command: 'node' } } }),
        'utf8',
      );
      await expect(
        moveMcpServer({
          name: 'portable',
          sourceConfigPath: globalConfig,
          targetConfigPath: projectConfig,
        }),
      ).rejects.toThrow(/already exists/i);
    });

    it('resolvePluginRoots and resolveMcpConfigPaths use AGY2 native paths only (with env override)', async () => {
      const { resolvePluginRoots } = await import('../../src/core/plugins.js');
      const { resolveMcpConfigPaths } = await import('../../src/core/mcp.js');
      const root = makeTempDir('lift-agy2-roots-');
      const geminiHome = join(root, 'gemini');
      const projectDir = join(root, 'proj');
      const customPlugins = join(root, 'custom-plugins');
      const customMcp = join(root, 'custom_mcp.json');

      const pluginRoots = await resolvePluginRoots({ geminiHome, projectDir });
      expect(pluginRoots).toContain(join(projectDir, '.agents', 'plugins'));
      expect(pluginRoots).toContain(join(geminiHome, 'config', 'plugins'));
      expect(pluginRoots).not.toContain(join(geminiHome, 'plugins'));
      expect(pluginRoots).not.toContain('/opt/antigravity/plugins');

      const pluginRootsWithEnv = await resolvePluginRoots({
        geminiHome,
        projectDir,
        envPluginsRoot: customPlugins,
      });
      expect(pluginRootsWithEnv).toContain(customPlugins);

      const mcpPaths = resolveMcpConfigPaths(geminiHome, projectDir);
      expect(mcpPaths).toEqual([join(geminiHome, 'config', 'mcp_config.json')]);

      const mcpPathsWithEnv = resolveMcpConfigPaths(geminiHome, projectDir, customMcp);
      expect(mcpPathsWithEnv).toEqual([
        join(geminiHome, 'config', 'mcp_config.json'),
        customMcp,
      ]);
    });

    it('finds legacy project MCP configs and migrates them into .agents/plugins/local-mcps/', async () => {
      const root = makeTempDir('lift-legacy-mcp-migrate-');
      const projectDir = join(root, 'proj');
      mkdirSync(join(projectDir, '.gemini'), { recursive: true });
      mkdirSync(join(projectDir, '.agents'), { recursive: true });

      writeFileSync(
        join(projectDir, '.mcp.json'),
        JSON.stringify({ mcpServers: { legacyOne: { command: 'npx', args: ['-y', 'one'] } } }),
        'utf8',
      );
      writeFileSync(
        join(projectDir, '.gemini', 'mcp_config.json'),
        JSON.stringify({ mcpServers: { legacyTwo: { url: 'https://example.com/sse' } } }),
        'utf8',
      );

      const found = await findLegacyProjectMcpConfigs(projectDir);
      expect(found.map((f) => f.serverNames).flat().sort()).toEqual(['legacyOne', 'legacyTwo']);

      const result = await migrateLegacyProjectMcpsToLocalMcps(projectDir);
      expect(result.migratedServers.sort()).toEqual(['legacyOne', 'legacyTwo']);
      expect(
        existsSync(join(projectDir, '.agents', 'plugins', 'local-mcps', 'plugin.json')),
      ).toBe(true);
      const localMcps = await readMcpConfig(
        join(projectDir, '.agents', 'plugins', 'local-mcps', 'mcp_config.json'),
      );
      expect(Object.keys(localMcps).sort()).toEqual(['legacyOne', 'legacyTwo']);
      expect(existsSync(join(projectDir, '.mcp.json'))).toBe(false);
      expect(existsSync(join(projectDir, '.gemini', 'mcp_config.json'))).toBe(false);
    });
  });
});


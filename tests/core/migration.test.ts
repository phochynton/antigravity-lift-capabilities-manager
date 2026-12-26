import { describe, it, expect } from 'vitest';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  scanLegacyProjectAssets,
  migrateProjectAssetsToGlobal,
  rollbackMigration,
} from '../../src/core/migration.js';
import { loadPolicyState } from '../../src/core/policy.js';

function makeTmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'lift-migration-test-'));
}

describe('legacy project plugin/MCP migration (Task 4)', () => {
  it('scans project plugins and local-mcps, flagging conflicts and relative paths', () => {
    const root = makeTmpDir();
    try {
      const proj = join(root, 'proj');
      const globalCfg = join(root, 'global');
      mkdirSync(join(proj, '.agents/plugins/demo-plug'), { recursive: true });
      writeFileSync(join(proj, '.agents/plugins/demo-plug/plugin.json'), JSON.stringify({ name: 'demo-plug' }));
      mkdirSync(join(proj, '.agents/plugins/local-mcps'), { recursive: true });
      writeFileSync(join(proj, '.agents/plugins/local-mcps/plugin.json'), JSON.stringify({ name: 'local-mcps' }));
      writeFileSync(
        join(proj, '.agents/plugins/local-mcps/mcp_config.json'),
        JSON.stringify({
          mcpServers: {
            relSrv: { command: 'node', args: ['./scripts/mcp.js'] },
            absSrv: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] },
          },
        }),
      );
      mkdirSync(join(globalCfg, 'plugins/demo-plug'), { recursive: true });
      writeFileSync(join(globalCfg, 'plugins/demo-plug/plugin.json'), JSON.stringify({ name: 'demo-plug' }));

      const scan = scanLegacyProjectAssets('proj-uuid-1', proj, globalCfg);
      expect(scan.projectId).toBe('proj-uuid-1');
      expect(scan.plugins).toHaveLength(1);
      expect(scan.plugins[0]).toMatchObject({ name: 'demo-plug', globalConflict: true });
      expect(scan.mcps).toHaveLength(2);
      expect(scan.mcps.find((m) => m.name === 'relSrv')?.hasRelativePaths).toBe(true);
      expect(scan.mcps.find((m) => m.name === 'absSrv')?.hasRelativePaths).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('migrates non-conflicting project plugins & local-mcps to global, records projectDefaults, cleans empty local-mcps, and supports rollback', () => {
    const root = makeTmpDir();
    try {
      const proj = join(root, 'proj');
      const globalCfg = join(root, 'global');
      const statePath = join(root, 'policy-state.json');
      const backupRoot = join(root, 'backups');

      mkdirSync(join(proj, '.agents/plugins/demo-plug'), { recursive: true });
      writeFileSync(join(proj, '.agents/plugins/demo-plug/plugin.json'), JSON.stringify({ name: 'demo-plug' }));
      mkdirSync(join(proj, '.agents/plugins/local-mcps'), { recursive: true });
      writeFileSync(join(proj, '.agents/plugins/local-mcps/plugin.json'), JSON.stringify({ name: 'local-mcps' }));
      writeFileSync(
        join(proj, '.agents/plugins/local-mcps/mcp_config.json'),
        JSON.stringify({ mcpServers: { db: { command: 'node', args: ['/abs/db.js'] } } }),
      );
      mkdirSync(globalCfg, { recursive: true });
      writeFileSync(join(globalCfg, 'mcp_config.json'), JSON.stringify({ mcpServers: { existing: { command: 'node' } } }));

      const res = migrateProjectAssetsToGlobal('proj-uuid-1', proj, {
        globalConfigDir: globalCfg,
        statePath,
        backupRoot,
      });

      expect(res.movedPlugins).toEqual(['demo-plug']);
      expect(res.movedMcps).toEqual(['db']);
      expect(res.skippedConflicts).toEqual([]);
      expect(existsSync(join(globalCfg, 'plugins/demo-plug/plugin.json'))).toBe(true);
      expect(existsSync(join(proj, '.agents/plugins/demo-plug'))).toBe(false);
      expect(existsSync(join(proj, '.agents/plugins/local-mcps'))).toBe(false);

      const globalMcp = JSON.parse(readFileSync(join(globalCfg, 'mcp_config.json'), 'utf8'));
      expect(globalMcp.mcpServers.existing).toBeDefined();
      expect(globalMcp.mcpServers.db).toBeDefined();

      const policy = loadPolicyState(statePath);
      expect(policy.projectDefaults['proj-uuid-1']?.plugins['demo-plug']).toBe('on');
      expect(policy.projectDefaults['proj-uuid-1']?.mcps.db).toBe('on');

      // Rollback restores original project and global state
      const rb = rollbackMigration(res.backupPath);
      expect(rb.restored).toBe(true);
      expect(existsSync(join(proj, '.agents/plugins/demo-plug/plugin.json'))).toBe(true);
      expect(existsSync(join(proj, '.agents/plugins/local-mcps/mcp_config.json'))).toBe(true);
      expect(existsSync(join(globalCfg, 'plugins/demo-plug'))).toBe(false);
      const restoredGlobalMcp = JSON.parse(readFileSync(join(globalCfg, 'mcp_config.json'), 'utf8'));
      expect(restoredGlobalMcp.mcpServers.db).toBeUndefined();
      expect(restoredGlobalMcp.mcpServers.existing).toBeDefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('skips conflicting global plugin and MCP by default without overwriting', () => {
    const root = makeTmpDir();
    try {
      const proj = join(root, 'proj');
      const globalCfg = join(root, 'global');
      const statePath = join(root, 'policy-state.json');
      const backupRoot = join(root, 'backups');

      mkdirSync(join(proj, '.agents/plugins/dup'), { recursive: true });
      writeFileSync(join(proj, '.agents/plugins/dup/plugin.json'), JSON.stringify({ name: 'dup', version: '1.0' }));
      mkdirSync(join(proj, '.agents/plugins/local-mcps'), { recursive: true });
      writeFileSync(join(proj, '.agents/plugins/local-mcps/plugin.json'), JSON.stringify({ name: 'local-mcps' }));
      writeFileSync(
        join(proj, '.agents/plugins/local-mcps/mcp_config.json'),
        JSON.stringify({ mcpServers: { dupMcp: { command: 'proj-cmd' } } }),
      );

      mkdirSync(join(globalCfg, 'plugins/dup'), { recursive: true });
      writeFileSync(join(globalCfg, 'plugins/dup/plugin.json'), JSON.stringify({ name: 'dup', version: '2.0' }));
      writeFileSync(
        join(globalCfg, 'mcp_config.json'),
        JSON.stringify({ mcpServers: { dupMcp: { command: 'global-cmd' } } }),
      );

      const res = migrateProjectAssetsToGlobal('proj-uuid-2', proj, {
        globalConfigDir: globalCfg,
        statePath,
        backupRoot,
      });

      expect(res.skippedConflicts).toContain('plugin:dup');
      expect(res.skippedConflicts).toContain('mcp:dupMcp');
      expect(res.movedPlugins).toEqual([]);
      expect(res.movedMcps).toEqual([]);

      const globalPlug = JSON.parse(readFileSync(join(globalCfg, 'plugins/dup/plugin.json'), 'utf8'));
      expect(globalPlug.version).toBe('2.0');
      const globalMcp = JSON.parse(readFileSync(join(globalCfg, 'mcp_config.json'), 'utf8'));
      expect(globalMcp.mcpServers.dupMcp.command).toBe('global-cmd');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

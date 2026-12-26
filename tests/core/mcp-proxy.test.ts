import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTargetItemState, updatePolicyState } from '../../src/core/policy.js';
import {
  extractHostRootConversationId,
  takeoverGlobalMcpConfig,
  restoreGlobalMcpConfig,
  McpRouterProxy,
} from '../../src/core/mcp-proxy.js';

function makeTmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'lift-proxy-test-'));
}

describe('Lift MCP Router Proxy (Task 3)', () => {
  it('extracts host-verified root_conversation_id from _meta and ignores missing/empty values', () => {
    expect(
      extractHostRootConversationId({
        'antigravity.google/root_conversation_id': 'root-abc',
        'antigravity.google/conversation_id': 'sub-xyz',
      }),
    ).toBe('root-abc');
    expect(extractHostRootConversationId({ 'antigravity.google/conversation_id': 'conv-only' })).toBe('conv-only');
    expect(extractHostRootConversationId({})).toBeNull();
    expect(extractHostRootConversationId(undefined)).toBeNull();
  });

  it('takes over global mcp_config.json excluding lift-router itself, backs up, and restores cleanly', () => {
    const dir = makeTmpDir();
    try {
      const globalMcpPath = join(dir, 'mcp_config.json');
      const upstreamsPath = join(dir, 'mcp-upstreams.json');
      const backupDir = join(dir, 'backups');

      const original = {
        mcpServers: {
          github: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] },
          'lift-router': { command: 'node', args: ['./old-router.mjs'] },
        },
      };
      writeFileSync(globalMcpPath, JSON.stringify(original, null, 2), 'utf8');

      const res = takeoverGlobalMcpConfig({
        globalMcpPath,
        upstreamsPath,
        backupDir,
        routerCommand: 'node',
        routerArgs: ['./mcp/lift_server.mjs'],
      });

      expect(res.movedServers).toEqual(['github']);
      const upstreams = JSON.parse(readFileSync(upstreamsPath, 'utf8'));
      expect(upstreams.mcpServers.github).toBeDefined();
      expect(upstreams.mcpServers['lift-router']).toBeUndefined();

      const rewritten = JSON.parse(readFileSync(globalMcpPath, 'utf8'));
      expect(Object.keys(rewritten.mcpServers)).toEqual(['lift-router']);

      restoreGlobalMcpConfig({ globalMcpPath, backupPath: res.backupPath });
      const restored = JSON.parse(readFileSync(globalMcpPath, 'utf8'));
      expect(restored).toEqual(original);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed when host _meta rootConversationId is missing', async () => {
    const dir = makeTmpDir();
    try {
      const proxy = new McpRouterProxy({
        statePath: join(dir, 'policy.json'),
        clients: {
          s1: { listTools: async () => [{ name: 'ping', inputSchema: {} }], callTool: async () => ({ ok: true }), close: async () => {} },
        },
      });

      await expect(proxy.discoverForConversation('proj-1', null)).rejects.toThrow(/fail-closed|conversation/i);
      await expect(proxy.callUpstreamForConversation('proj-1', null, 's1', 'ping', {})).rejects.toThrow(/fail-closed|conversation/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('filters discover per conversation, enforces disabled calls, and isolates crashed/hung upstreams', async () => {
    const dir = makeTmpDir();
    try {
      const statePath = join(dir, 'policy.json');
      updatePolicyState(
        (s) => ({
          state: setTargetItemState(
            s,
            { projectId: 'proj-1', conversationId: 'conv-1' },
            { kind: 'mcp', id: 'disabledSrv', value: 'off' },
          ),
          result: null,
        }),
        statePath,
      );

      const proxy = new McpRouterProxy({
        statePath,
        timeoutMs: 50,
        clients: {
          good: { listTools: async () => [{ name: 'ok', inputSchema: {} }], callTool: async () => ({ pong: true }), close: async () => {} },
          disabledSrv: { listTools: async () => [{ name: 'secret', inputSchema: {} }], callTool: async () => ({}), close: async () => {} },
          hung: { listTools: () => new Promise(() => {}), callTool: async () => ({}), close: async () => {} },
          crashed: { listTools: async () => { throw new Error('ECONNREFUSED'); }, callTool: async () => ({}), close: async () => {} },
        },
      });

      const disc1 = await proxy.discoverForConversation('proj-1', 'conv-1');
      expect(disc1.tools.map((t) => `${t.serverId}:${t.name}`)).toEqual(['good:ok']);
      expect(disc1.errors.map((e) => e.serverId).sort()).toEqual(['crashed', 'hung']);

      // Disabled server is blocked in conv-1
      await expect(proxy.callUpstreamForConversation('proj-1', 'conv-1', 'disabledSrv', 'secret', {})).rejects.toThrow(/disabled/i);
      // Healthy server succeeds in conv-1
      expect(await proxy.callUpstreamForConversation('proj-1', 'conv-1', 'good', 'ok', {})).toEqual({ pong: true });
      // Concurrent conv-2 still has disabledSrv enabled!
      const disc2 = await proxy.discoverForConversation('proj-1', 'conv-2');
      expect(disc2.tools.map((t) => `${t.serverId}:${t.name}`).sort()).toEqual(['disabledSrv:secret', 'good:ok']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  applyConversationToProjectDefault,
  loadPolicyState,
  resetConversationToProjectDefault,
  setTargetItemState,
  updatePolicyState,
  type PolicyItemMutation,
} from '../core/policy.js';
import {
  extractHostRootConversationId,
  McpRouterProxy,
} from '../core/mcp-proxy.js';
import {
  LIFT_ROUTER_CALL_TOOL,
  LIFT_ROUTER_DISCOVER_TOOL,
  LIFT_ROUTER_SWITCHER_TOOL,
} from '../core/tool-naming.js';

const APP_URI = 'ui://lift/switcher.html';
const APP_MIME = 'text/html;profile=mcp-app';
const HERE = dirname(fileURLToPath(import.meta.url));
const SWITCHER_HTML_PATH = join(HERE, 'switcher.html');

const FALLBACK_HTML = `<!doctype html><html><body style="font-family:system-ui;padding:16px">
<h3>Antigravity Lift Switcher</h3>
<p>Build <code>mcp/switcher.html</code> via <code>npm run build</code> to load the interactive UI.</p>
</body></html>`;

function readSwitcherHtml(): string {
  try {
    if (existsSync(SWITCHER_HTML_PATH)) {
      return readFileSync(SWITCHER_HTML_PATH, 'utf8');
    }
  } catch {
    // fallback
  }
  return FALLBACK_HTML;
}

function send(msg: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendError(id: unknown, code: number, message: string): void {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

const proxy = new McpRouterProxy({ clients: {} });

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let req: { id?: unknown; method?: string; params?: Record<string, unknown> };
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }

  const { id, method, params } = req;

  try {
    if (method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-11-25',
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: 'antigravity-lift-router', version: '2.0.0' },
        },
      });
      return;
    }

    if (method === 'notifications/initialized') return;

    if (method === 'resources/list') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          resources: [
            {
              uri: APP_URI,
              name: 'Antigravity Lift Switcher',
              description: 'Per-conversation hierarchical switcher for Skills, Plugins, and MCP servers.',
              mimeType: APP_MIME,
              _meta: { ui: { prefersBorder: false, csp: {} } },
            },
          ],
        },
      });
      return;
    }

    if (method === 'resources/read') {
      if (params?.uri !== APP_URI) {
        sendError(id, -32002, `Resource not found: ${String(params?.uri ?? '')}`);
        return;
      }
      send({
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri: APP_URI,
              mimeType: APP_MIME,
              text: readSwitcherHtml(),
              _meta: { ui: { prefersBorder: false, csp: {} } },
            },
          ],
        },
      });
      return;
    }

    if (method === 'tools/list') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          tools: [
            {
              name: LIFT_ROUTER_SWITCHER_TOOL,
              title: 'Antigravity Lift Switcher',
              description: 'Open the per-conversation hierarchical Skills, Plugins, and MCP switcher UI.',
              inputSchema: {
                type: 'object',
                properties: {
                  projectId: { type: 'string', description: 'Optional project identifier or path.' },
                },
              },
              _meta: { ui: { resourceUri: APP_URI } },
            },
            {
              name: LIFT_ROUTER_DISCOVER_TOOL,
              title: 'Discover Enabled MCP Tools',
              description: 'List upstream MCP tools enabled for the current conversation.',
              inputSchema: {
                type: 'object',
                properties: {
                  projectId: { type: 'string', description: 'Project identifier or workspace path.' },
                },
              },
            },
            {
              name: LIFT_ROUTER_CALL_TOOL,
              title: 'Call Enabled MCP Tool',
              description: 'Invoke an upstream MCP tool if enabled for the current conversation.',
              inputSchema: {
                type: 'object',
                properties: {
                  projectId: { type: 'string' },
                  serverId: { type: 'string' },
                  toolName: { type: 'string' },
                  args: { type: 'object' },
                },
                required: ['serverId', 'toolName'],
              },
            },
            {
              name: 'lift_app_get_state',
              description: 'App-only: read switcher policy state for a project & conversation.',
              inputSchema: {
                type: 'object',
                properties: { projectId: { type: 'string' }, rootConversationId: { type: 'string' } },
              },
              _meta: { ui: { visibility: ['app'] } },
            },
            {
              name: 'lift_app_toggle_item',
              description: 'App-only: toggle a Skill, Plugin, or MCP for the current conversation.',
              inputSchema: {
                type: 'object',
                properties: {
                  projectId: { type: 'string' },
                  rootConversationId: { type: 'string' },
                  kind: { type: 'string', enum: ['skill', 'plugin', 'mcp'] },
                  id: { type: 'string' },
                  value: { type: 'string' },
                },
                required: ['projectId', 'kind', 'id', 'value'],
              },
              _meta: { ui: { visibility: ['app'] } },
            },
            {
              name: 'lift_app_apply_default',
              description: 'App-only: promote current conversation overrides to Project Default.',
              inputSchema: {
                type: 'object',
                properties: { projectId: { type: 'string' }, rootConversationId: { type: 'string' } },
                required: ['projectId'],
              },
              _meta: { ui: { visibility: ['app'] } },
            },
            {
              name: 'lift_app_reset_default',
              description: 'App-only: reset current conversation overrides back to Project Default.',
              inputSchema: {
                type: 'object',
                properties: { projectId: { type: 'string' }, rootConversationId: { type: 'string' } },
                required: ['projectId'],
              },
              _meta: { ui: { visibility: ['app'] } },
            },
          ],
        },
      });
      return;
    }

    if (method === 'tools/call') {
      const toolName = String(params?.name ?? '');
      const args = (params?.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>;
      const meta = (params?._meta && typeof params._meta === 'object' ? params._meta : undefined) as Record<string, unknown> | undefined;
      const hostRootId = extractHostRootConversationId(meta);
      const projectId = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim() : process.cwd();

      if (toolName === LIFT_ROUTER_SWITCHER_TOOL) {
        const state = loadPolicyState();
        const structuredContent = { projectId, rootConversationId: hostRootId, policy: state };
        send({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: `Opened Antigravity Lift Switcher for project "${projectId}" (conversation: ${hostRootId ?? 'draft'}).` }],
            structuredContent,
          },
        });
        return;
      }

      if (toolName === LIFT_ROUTER_DISCOVER_TOOL) {
        const result = await proxy.discoverForConversation(projectId, hostRootId);
        send({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            structuredContent: result,
          },
        });
        return;
      }

      if (toolName === LIFT_ROUTER_CALL_TOOL) {
        const serverId = String(args.serverId ?? '');
        const targetTool = String(args.toolName ?? '');
        const innerArgs = (args.args && typeof args.args === 'object' ? args.args : {}) as Record<string, unknown>;
        const result = await proxy.callUpstreamForConversation(projectId, hostRootId, serverId, targetTool, innerArgs);
        send({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            structuredContent: { result },
          },
        });
        return;
      }

      if (toolName === 'lift_app_get_state') {
        const convId = hostRootId ?? (typeof args.rootConversationId === 'string' ? args.rootConversationId : null);
        const state = loadPolicyState();
        send({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: 'ok' }], structuredContent: { projectId, rootConversationId: convId, policy: state } },
        });
        return;
      }

      if (toolName === 'lift_app_toggle_item') {
        const convId = hostRootId ?? (typeof args.rootConversationId === 'string' ? args.rootConversationId : null);
        const mutation = {
          kind: String(args.kind),
          id: String(args.id),
          value: String(args.value),
        } as PolicyItemMutation;
        const next = updatePolicyState((s) => {
          const updated = setTargetItemState(s, { projectId, conversationId: convId }, mutation);
          return { state: updated, result: updated };
        });
        send({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: 'ok' }], structuredContent: { projectId, rootConversationId: convId, policy: next } },
        });
        return;
      }

      if (toolName === 'lift_app_apply_default') {
        const convId = hostRootId ?? (typeof args.rootConversationId === 'string' ? args.rootConversationId : null);
        const next = updatePolicyState((s) => {
          const updated = applyConversationToProjectDefault(s, projectId, convId);
          return { state: updated, result: updated };
        });
        send({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: 'ok' }], structuredContent: { projectId, rootConversationId: convId, policy: next } },
        });
        return;
      }

      if (toolName === 'lift_app_reset_default') {
        const convId = hostRootId ?? (typeof args.rootConversationId === 'string' ? args.rootConversationId : null);
        const next = updatePolicyState((s) => {
          const updated = resetConversationToProjectDefault(s, projectId, convId);
          return { state: updated, result: updated };
        });
        send({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: 'ok' }], structuredContent: { projectId, rootConversationId: convId, policy: next } },
        });
        return;
      }

      sendError(id, -32601, `Unknown tool: ${toolName}`);
      return;
    }

    if (id !== undefined) {
      send({ jsonrpc: '2.0', id, result: {} });
    }
  } catch (err) {
    if (id !== undefined) {
      sendError(id, -32000, err instanceof Error ? err.message : String(err));
    }
  }
});

process.on('SIGINT', () => {
  proxy.dispose().finally(() => process.exit(0));
});
process.on('SIGTERM', () => {
  proxy.dispose().finally(() => process.exit(0));
});

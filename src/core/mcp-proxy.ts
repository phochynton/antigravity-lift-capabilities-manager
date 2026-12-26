import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { loadPolicyState, resolveEffectivePolicy } from './policy.js';
import { LIFT_ROUTER_SERVER_ID } from './tool-naming.js';

export interface UpstreamToolDef {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export interface UpstreamMcpClient {
  listTools(): Promise<UpstreamToolDef[]>;
  callTool(toolName: string, args: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

export interface DiscoveredTool extends UpstreamToolDef {
  serverId: string;
}

export interface DiscoverResult {
  tools: DiscoveredTool[];
  errors: Array<{ serverId: string; message: string }>;
}

export interface McpRouterProxyOptions {
  statePath?: string;
  timeoutMs?: number;
  clients: Record<string, UpstreamMcpClient>;
}

export interface TakeoverOptions {
  globalMcpPath: string;
  upstreamsPath: string;
  backupDir: string;
  routerCommand: string;
  routerArgs: string[];
}

export function extractHostRootConversationId(
  meta?: Record<string, unknown> | null,
): string | null {
  if (!meta || typeof meta !== 'object') return null;
  const root = meta['antigravity.google/root_conversation_id'];
  if (typeof root === 'string' && root.trim().length > 0) {
    return root.trim();
  }
  const conv = meta['antigravity.google/conversation_id'];
  if (typeof conv === 'string' && conv.trim().length > 0) {
    return conv.trim();
  }
  return null;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmpPath, filePath);
}

export function takeoverGlobalMcpConfig(opts: TakeoverOptions): {
  movedServers: string[];
  backupPath: string;
} {
  mkdirSync(opts.backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = join(opts.backupDir, `mcp_config.${stamp}.json`);

  let existingServers: Record<string, unknown> = {};
  if (existsSync(opts.globalMcpPath)) {
    copyFileSync(opts.globalMcpPath, backupPath);
    const parsed = JSON.parse(readFileSync(opts.globalMcpPath, 'utf8')) as Record<string, unknown>;
    if (parsed?.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers)) {
      existingServers = parsed.mcpServers as Record<string, unknown>;
    }
  } else {
    writeFileSync(backupPath, JSON.stringify({ mcpServers: {} }, null, 2) + '\n', 'utf8');
  }

  let existingUpstreams: Record<string, unknown> = {};
  if (existsSync(opts.upstreamsPath)) {
    try {
      const parsed = JSON.parse(readFileSync(opts.upstreamsPath, 'utf8')) as Record<string, unknown>;
      if (parsed?.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers)) {
        existingUpstreams = parsed.mcpServers as Record<string, unknown>;
      }
    } catch {
      existingUpstreams = {};
    }
  }

  const movedServers: string[] = [];
  for (const [name, def] of Object.entries(existingServers)) {
    if (name === LIFT_ROUTER_SERVER_ID) continue;
    existingUpstreams[name] = def;
    movedServers.push(name);
  }

  writeJsonAtomic(opts.upstreamsPath, { mcpServers: existingUpstreams });
  writeJsonAtomic(opts.globalMcpPath, {
    mcpServers: {
      [LIFT_ROUTER_SERVER_ID]: {
        command: opts.routerCommand,
        args: opts.routerArgs,
      },
    },
  });

  return { movedServers, backupPath };
}

export function restoreGlobalMcpConfig(opts: {
  globalMcpPath: string;
  backupPath: string;
}): void {
  if (!existsSync(opts.backupPath)) {
    throw new Error(`Backup file not found: ${opts.backupPath}`);
  }
  mkdirSync(dirname(opts.globalMcpPath), { recursive: true });
  copyFileSync(opts.backupPath, opts.globalMcpPath);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout after ${timeoutMs}ms (${label})`)), timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export class McpRouterProxy {
  private readonly statePath?: string;
  private readonly timeoutMs: number;
  private readonly clients: Record<string, UpstreamMcpClient>;

  constructor(opts: McpRouterProxyOptions) {
    this.statePath = opts.statePath;
    this.timeoutMs = opts.timeoutMs ?? 5000;
    this.clients = {};
    for (const [id, client] of Object.entries(opts.clients)) {
      if (id !== LIFT_ROUTER_SERVER_ID) {
        this.clients[id] = client;
      }
    }
  }

  private assertConversationId(rootConversationId: string | null): string {
    if (!rootConversationId || !rootConversationId.trim()) {
      throw new Error(
        '[Antigravity Lift] Fail-closed: missing host-verified root conversation ID in MCP request _meta.',
      );
    }
    return rootConversationId.trim();
  }

  private getEffectiveServerStates(projectId: string, rootConversationId: string): Record<string, 'on' | 'off'> {
    const state = loadPolicyState(this.statePath);
    const inventory = {
      skills: [],
      plugins: [],
      mcps: Object.keys(this.clients).map((id) => ({ id, defaultState: 'on' as const })),
    };
    return resolveEffectivePolicy(state, projectId, rootConversationId, inventory).mcps;
  }

  async discoverForConversation(
    projectId: string,
    rootConversationId: string | null,
  ): Promise<DiscoverResult> {
    const convId = this.assertConversationId(rootConversationId);
    const effectiveMcps = this.getEffectiveServerStates(projectId, convId);

    const enabledIds = Object.keys(this.clients)
      .filter((id) => effectiveMcps[id] !== 'off')
      .sort();

    const tools: DiscoveredTool[] = [];
    const errors: Array<{ serverId: string; message: string }> = [];

    await Promise.all(
      enabledIds.map(async (serverId) => {
        try {
          const list = await withTimeout(this.clients[serverId].listTools(), this.timeoutMs, serverId);
          for (const tool of list) {
            tools.push({ serverId, ...tool });
          }
        } catch (err) {
          errors.push({
            serverId,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }),
    );

    tools.sort((a, b) => `${a.serverId}:${a.name}`.localeCompare(`${b.serverId}:${b.name}`));
    errors.sort((a, b) => a.serverId.localeCompare(b.serverId));
    return { tools, errors };
  }

  async callUpstreamForConversation(
    projectId: string,
    rootConversationId: string | null,
    serverId: string,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    const convId = this.assertConversationId(rootConversationId);
    if (serverId === LIFT_ROUTER_SERVER_ID) {
      throw new Error('[Antigravity Lift] Self-recursion blocked: lift-router cannot invoke itself.');
    }
    const client = this.clients[serverId];
    if (!client) {
      throw new Error(`[Antigravity Lift] Unknown upstream MCP server "${serverId}".`);
    }
    const effectiveMcps = this.getEffectiveServerStates(projectId, convId);
    if (effectiveMcps[serverId] === 'off') {
      throw new Error(`[Antigravity Lift] MCP server "${serverId}" is disabled for this conversation.`);
    }
    return withTimeout(client.callTool(toolName, args), this.timeoutMs, `${serverId}.${toolName}`);
  }

  async dispose(): Promise<void> {
    await Promise.all(
      Object.values(this.clients).map((c) => c.close().catch(() => {})),
    );
  }
}

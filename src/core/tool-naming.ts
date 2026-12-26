export const LIFT_ROUTER_SERVER_ID = 'lift-router';
export const LIFT_ROUTER_DISCOVER_TOOL = 'lift_mcp_discover';
export const LIFT_ROUTER_CALL_TOOL = 'lift_mcp_call';
export const LIFT_ROUTER_SWITCHER_TOOL = 'lift_open_switcher';

export interface ParsedMcpCall {
  serverId: string;
  toolName: string;
  viaRouter: boolean;
}

export function qualifyProxyToolName(serverId: string, toolName: string): string {
  return `${serverId}__${toolName}`;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

export function parseMcpToolCall(
  toolCallName: string,
  args?: Record<string, unknown>,
  knownServers: string[] = [],
): ParsedMcpCall | null {
  const name = String(toolCallName || '').trim();
  if (!name) return null;

  // 1. AGY2 native lazy MCP invocation (verified live in Task 0B)
  if (name === 'call_mcp_tool') {
    const serverName = typeof args?.ServerName === 'string' ? args.ServerName.trim() : '';
    const toolName = typeof args?.ToolName === 'string' ? args.ToolName.trim() : '';
    if (!serverName || !toolName) return null;

    if (serverName === LIFT_ROUTER_SERVER_ID && toolName === LIFT_ROUTER_CALL_TOOL) {
      const inner = asRecord(args?.Arguments);
      const targetServer = typeof inner?.serverId === 'string' ? inner.serverId.trim() : '';
      const targetTool = typeof inner?.toolName === 'string' ? inner.toolName.trim() : '';
      if (targetServer && targetTool) {
        return { serverId: targetServer, toolName: targetTool, viaRouter: true };
      }
    }

    return {
      serverId: serverName,
      toolName,
      viaRouter: serverName === LIFT_ROUTER_SERVER_ID,
    };
  }

  // 2. Proxied "<server>__<tool>" format
  const doubleIdx = name.indexOf('__');
  if (doubleIdx > 0 && !name.startsWith('mcp__')) {
    const serverId = name.slice(0, doubleIdx);
    const toolName = name.slice(doubleIdx + 2);
    if (serverId && toolName && (knownServers.length === 0 || knownServers.includes(serverId))) {
      return { serverId, toolName, viaRouter: false };
    }
  }

  // 3. Direct "mcp__<server>__<tool>" or "mcp_<server>_<tool>" fallback
  if (name.startsWith('mcp__')) {
    const rest = name.slice(5);
    const sep = rest.indexOf('__');
    if (sep > 0) {
      return { serverId: rest.slice(0, sep), toolName: rest.slice(sep + 2), viaRouter: false };
    }
  }

  if (name.startsWith('mcp_')) {
    const rest = name.slice(4);
    const sorted = [...knownServers].sort((a, b) => b.length - a.length);
    for (const srv of sorted) {
      if (rest.startsWith(`${srv}_`) && rest.length > srv.length + 1) {
        return { serverId: srv, toolName: rest.slice(srv.length + 1), viaRouter: false };
      }
    }
  }

  return null;
}

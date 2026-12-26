import { describe, it, expect } from 'vitest';
import {
  LIFT_ROUTER_SERVER_ID,
  qualifyProxyToolName,
  parseMcpToolCall,
} from '../../src/core/tool-naming.js';

describe('canonical MCP tool naming (Task 2)', () => {
  it('parses AGY2 native call_mcp_tool for direct MCP server', () => {
    const parsed = parseMcpToolCall('call_mcp_tool', {
      ServerName: 'notion',
      ToolName: 'search_pages',
      Arguments: { query: 'roadmap' },
    });
    expect(parsed).toEqual({
      serverId: 'notion',
      toolName: 'search_pages',
      viaRouter: false,
    });
  });

  it('parses AGY2 native call_mcp_tool routed through lift-router lift_mcp_call', () => {
    const parsed = parseMcpToolCall('call_mcp_tool', {
      ServerName: LIFT_ROUTER_SERVER_ID,
      ToolName: 'lift_mcp_call',
      Arguments: { serverId: 'github', toolName: 'create_issue', args: {} },
    });
    expect(parsed).toEqual({
      serverId: 'github',
      toolName: 'create_issue',
      viaRouter: true,
    });
  });

  it('parses direct mcp_<server>_<tool> and <server>__<tool> fallback formats', () => {
    expect(qualifyProxyToolName('notion', 'search')).toBe('notion__search');
    expect(parseMcpToolCall('notion__search', {}, ['notion'])).toEqual({
      serverId: 'notion',
      toolName: 'search',
      viaRouter: false,
    });
    expect(parseMcpToolCall('mcp_notion_search', {}, ['notion'])).toEqual({
      serverId: 'notion',
      toolName: 'search',
      viaRouter: false,
    });
    expect(parseMcpToolCall('read_file', { Path: '/a/b' }, ['notion'])).toBeNull();
  });
});

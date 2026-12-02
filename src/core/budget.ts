import type { ResourceScope } from './types.js';

export const DEFAULT_CONTEXT_WINDOW_TOKENS = 20_000;
export const DEFAULT_MCP_BASELINE_TOKENS = 500;
export const DEFAULT_MCP_LAZY_TOOL_TOKENS = 15;
export const SKILL_PROMPT_OVERHEAD_TOKENS = 15;

export interface BudgetMcpToolInput {
  name: string;
  description?: string;
  inputSchema?: unknown;
  eager?: boolean;
}

export interface BudgetSkillInput {
  name: string;
  description?: string;
  scope: ResourceScope;
  invocationMode?: string;
  enabled?: boolean;
  pluginName?: string;
  expandedTokens?: number;
}

export interface BudgetMcpInput {
  name?: string;
  scope: ResourceScope;
  enabled: boolean;
  pluginName?: string;
  tools?: BudgetMcpToolInput[];
  toolCount?: number;
}

export interface ContextBudgetItem {
  kind: 'skill' | 'mcp';
  name: string;
  scope: ResourceScope;
  tokens: number;
  percentOfTotal: number;
  percentOfWindow: number;
  estimated: boolean;
  pluginName?: string;
  expandedTokens?: number;
  specTokens?: number;
}

export interface ContextBudgetSummary {
  totalTokens: number;
  windowTokens: number;
  windowPercent: number;
  breakdown: ContextBudgetItem[];
}

export function formatTokenK(tokens: number): string {
  if (tokens < 1000) return String(Math.round(tokens));
  const floored = Math.floor(tokens / 100) / 10;
  return Number.isInteger(floored) ? `${floored}K` : `${floored.toFixed(1)}K`;
}

const CJK_CHAR_REGEX = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g;

export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  const cjkMatches = trimmed.match(CJK_CHAR_REGEX);
  const cjkChars = cjkMatches ? cjkMatches.length : 0;
  const nonCjkChars = trimmed.length - cjkChars;
  return Math.ceil(nonCjkChars / 4 + cjkChars / 1.5);
}

export function estimateSkillTokens(skill: {
  name: string;
  description?: string;
  invocationMode?: string;
  enabled?: boolean;
}): number {
  if (skill.enabled === false) {
    return 0;
  }
  const mode = skill.invocationMode ?? 'auto';
  if (mode !== 'auto') {
    return 0;
  }
  const text = `${skill.name} ${skill.description ?? ''}`.trim();
  return estimateTokens(text) + SKILL_PROMPT_OVERHEAD_TOKENS;
}

export function estimateMcpTokens(mcp: {
  name?: string;
  enabled: boolean;
  tools?: BudgetMcpToolInput[];
  toolCount?: number;
}): number {
  if (!mcp.enabled) {
    return 0;
  }
  if (Array.isArray(mcp.tools) && mcp.tools.length > 0) {
    const toolNames = mcp.tools.map((t) => t.name).join(' ');
    return estimateTokens(`${mcp.name ?? ''} ${toolNames}`) + 10;
  }
  if (typeof mcp.toolCount === 'number' && mcp.toolCount > 0) {
    return 10 + mcp.toolCount * DEFAULT_MCP_LAZY_TOOL_TOKENS;
  }
  return DEFAULT_MCP_BASELINE_TOKENS;
}

export function estimateMcpSpecTokens(mcp: {
  name?: string;
  enabled: boolean;
  tools?: BudgetMcpToolInput[];
}): number | undefined {
  if (!mcp.enabled || !Array.isArray(mcp.tools) || mcp.tools.length === 0) {
    return undefined;
  }
  const header = estimateTokens(mcp.name ?? '') + 10;
  let total = 0;
  for (const tool of mcp.tools) {
    const schemaStr = tool.inputSchema !== undefined ? JSON.stringify(tool.inputSchema) : '';
    total += estimateTokens(`${tool.name} ${tool.description ?? ''} ${schemaStr}`) + 10;
  }
  return header + total;
}

function roundPct(value: number): number {
  return Math.round(value * 10) / 10;
}

export function buildContextBudget(input: {
  skills: BudgetSkillInput[];
  mcps: BudgetMcpInput[];
  windowTokens?: number;
}): ContextBudgetSummary {
  const windowTokens = input.windowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS;
  const rawItems: Array<Omit<ContextBudgetItem, 'percentOfTotal' | 'percentOfWindow'>> = [];

  for (const skill of input.skills) {
    const tokens = estimateSkillTokens(skill);
    if (tokens > 0) {
      rawItems.push({
        kind: 'skill',
        name: skill.name,
        scope: skill.scope,
        tokens,
        estimated: false,
        ...(skill.pluginName ? { pluginName: skill.pluginName } : {}),
        ...(typeof skill.expandedTokens === 'number'
          ? { expandedTokens: skill.expandedTokens }
          : {}),
      });
    }
  }

  for (const mcp of input.mcps) {
    const tokens = estimateMcpTokens(mcp);
    if (tokens > 0) {
      const hasKnownTools = Array.isArray(mcp.tools) && mcp.tools.length > 0;
      const specTokens = estimateMcpSpecTokens(mcp);
      rawItems.push({
        kind: 'mcp',
        name: mcp.name ?? 'mcp',
        scope: mcp.scope,
        tokens,
        estimated: !hasKnownTools,
        ...(mcp.pluginName ? { pluginName: mcp.pluginName } : {}),
        ...(typeof specTokens === 'number' ? { specTokens } : {}),
      });
    }
  }

  const totalTokens = rawItems.reduce((sum, item) => sum + item.tokens, 0);
  const breakdown: ContextBudgetItem[] = rawItems
    .map((item) => ({
      ...item,
      percentOfTotal: totalTokens > 0 ? roundPct((item.tokens / totalTokens) * 100) : 0,
      percentOfWindow: windowTokens > 0 ? roundPct((item.tokens / windowTokens) * 100) : 0,
    }))
    .sort((a, b) => {
      if (b.tokens !== a.tokens) return b.tokens - a.tokens;
      return a.name.localeCompare(b.name);
    });

  return {
    totalTokens,
    windowTokens,
    windowPercent: windowTokens > 0 ? roundPct((totalTokens / windowTokens) * 100) : 0,
    breakdown,
  };
}

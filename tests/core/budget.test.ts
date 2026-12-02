import { describe, it, expect } from 'vitest';
import {
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  DEFAULT_MCP_BASELINE_TOKENS,
  estimateTokens,
  estimateSkillTokens,
  estimateMcpTokens,
  buildContextBudget,
} from '../../src/core/budget.js';

describe('Context Budget Calculator', () => {
  it('estimateTokens handles empty, ASCII, and CJK text without NaN', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('   ')).toBe(0);
    // 16 ASCII chars -> ceil(16 / 4) = 4
    expect(estimateTokens('abcdefghijklmnop')).toBe(4);
    // 3 CJK chars -> ceil(3 / 1.5) = 2
    expect(estimateTokens('擴充能')).toBe(2);
    // Mixed text
    expect(estimateTokens('Skill 擴充能')).toBeGreaterThan(0);
  });

  it('estimateSkillTokens counts enabled auto-invoked skills and returns 0 for manual or disabled skills', () => {
    expect(
      estimateSkillTokens({
        name: 'brainstorming',
        description: 'Collaborative design before implementation.',
        invocationMode: 'auto',
        enabled: true,
      }),
    ).toBeGreaterThan(15);

    expect(
      estimateSkillTokens({
        name: 'deploy-prod',
        description: 'Deploy to production',
        invocationMode: 'manual',
        enabled: true,
      }),
    ).toBe(0);

    expect(
      estimateSkillTokens({
        name: 'stashed-skill',
        description: 'Disabled skill',
        invocationMode: 'auto',
        enabled: false,
      }),
    ).toBe(0);
  });

  it('estimateMcpTokens returns baseline for enabled MCPs and 0 for disabled', () => {
    expect(estimateMcpTokens({ enabled: true })).toBe(DEFAULT_MCP_BASELINE_TOKENS);
    expect(estimateMcpTokens({ enabled: false })).toBe(0);
  });

  it('buildContextBudget sums atomic units without double-counting plugins, sorts descending, and handles zero total', () => {
    const empty = buildContextBudget({ skills: [], mcps: [] });
    expect(empty.totalTokens).toBe(0);
    expect(empty.windowTokens).toBe(DEFAULT_CONTEXT_WINDOW_TOKENS);
    expect(empty.windowPercent).toBe(0);
    expect(empty.breakdown).toEqual([]);

    const summary = buildContextBudget({
      skills: [
        {
          name: 'small-skill',
          description: 'Short',
          scope: 'project',
          invocationMode: 'auto',
          enabled: true,
        },
        {
          name: 'large-skill',
          description: 'A'.repeat(400),
          scope: 'global',
          invocationMode: 'auto',
          enabled: true,
          pluginName: 'my-plugin',
        },
        {
          name: 'manual-skill',
          description: 'B'.repeat(400),
          scope: 'global',
          invocationMode: 'manual',
          enabled: true,
        },
      ],
      mcps: [
        {
          name: 'github-mcp',
          scope: 'global',
          enabled: true,
        },
        {
          name: 'disabled-mcp',
          scope: 'project',
          enabled: false,
        },
      ],
    });

    // github-mcp = 500, large-skill > 100, small-skill ~ 20; manual & disabled excluded from active breakdown
    expect(summary.breakdown.map((b) => b.name)).toEqual([
      'github-mcp',
      'large-skill',
      'small-skill',
    ]);
    expect(summary.breakdown[0].tokens).toBe(500);
    expect(summary.totalTokens).toBe(
      summary.breakdown.reduce((acc, item) => acc + item.tokens, 0),
    );
    const totalPct = summary.breakdown.reduce((acc, item) => acc + item.percentOfTotal, 0);
    expect(totalPct).toBeCloseTo(100, 0);
    expect(summary.windowPercent).toBeGreaterThan(0);
    expect(DEFAULT_CONTEXT_WINDOW_TOKENS).toBe(20_000);
  });

  it('supports MCP index (索引) vs spec (規格) token estimation, Skill expandedTokens, and formatTokenK', async () => {
    const { estimateMcpSpecTokens, formatTokenK } = await import('../../src/core/budget.js');
    const tools = [
      {
        name: 'search_code',
        description: 'Search across workspace files with regex',
        inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
      },
      { name: 'read_file', description: 'Read a file' },
    ];

    const indexTokens = estimateMcpTokens({
      name: 'codegraph',
      enabled: true,
      tools,
    });
    const specTokens = estimateMcpSpecTokens({
      name: 'codegraph',
      enabled: true,
      tools,
    });
    expect(indexTokens).toBeGreaterThan(0);
    expect(indexTokens).toBeLessThan(100);
    expect(specTokens).toBeGreaterThan(indexTokens);

    const budget = buildContextBudget({
      skills: [
        {
          name: 'my-skill',
          description: 'Short desc',
          scope: 'project',
          invocationMode: 'auto',
          enabled: true,
          expandedTokens: 850,
        },
      ],
      mcps: [
        {
          name: 'codegraph',
          scope: 'global',
          enabled: true,
          tools,
        },
      ],
    });
    expect(budget.breakdown.find((b) => b.name === 'my-skill')?.expandedTokens).toBe(850);
    const mcpItem = budget.breakdown.find((b) => b.name === 'codegraph');
    expect(mcpItem?.estimated).toBe(false);
    expect(mcpItem?.tokens).toBe(indexTokens);
    expect(mcpItem?.specTokens).toBe(specTokens);

    expect(formatTokenK(500)).toBe('500');
    expect(formatTokenK(1840)).toBe('1.8K');
    expect(formatTokenK(3450)).toBe('3.4K');
    expect(formatTokenK(3120)).toBe('3.1K');
    expect(formatTokenK(20000)).toBe('20K');
  });
});

import { Activity, ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { Messages } from '../i18n';
import type { ContextBudgetSummary } from '../types';

interface ContextBudgetBarProps {
  budget?: ContextBudgetSummary;
  t: Messages;
}

export function ContextBudgetBar({ budget, t }: ContextBudgetBarProps) {
  const [expanded, setExpanded] = useState(false);

  if (!budget) return null;

  const { totalTokens, windowTokens, windowPercent, breakdown } = budget;
  const skillTokens = breakdown
    .filter((b) => b.kind === 'skill')
    .reduce((sum, b) => sum + b.tokens, 0);
  const mcpTokens = breakdown
    .filter((b) => b.kind === 'mcp')
    .reduce((sum, b) => sum + b.tokens, 0);
  const safeWindow = windowTokens > 0 ? windowTokens : 20_000;
  const skillWidth = Math.min(100, (skillTokens / safeWindow) * 100);
  const mcpWidth = Math.min(Math.max(0, 100 - skillWidth), (mcpTokens / safeWindow) * 100);

  return (
    <div className="budget-bar">
      <button
        type="button"
        className="budget-summary-btn"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <div className="budget-summary-left">
          <Activity size={13} className="budget-icon" />
          <span className="budget-title">{t.contextBudgetTitle}</span>
          <span className="budget-total tabular-nums">
            ~{totalTokens.toLocaleString()} {t.tokensUnit}
          </span>
          <span className="budget-window tabular-nums">
            ({windowPercent.toFixed(1)}% / {Math.round(safeWindow / 1000)}k)
          </span>
          <span className="budget-legend tabular-nums">
            <span className="budget-dot skill" />
            <span>Skill {skillTokens.toLocaleString()}</span>
            <span className="budget-dot mcp" />
            <span>MCP {mcpTokens.toLocaleString()}</span>
          </span>
        </div>
        <div className="budget-summary-right">
          <span className="budget-toggle-label">
            {t.contextBudgetBreakdown} ({breakdown.length})
          </span>
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </div>
      </button>

      <div className="budget-track" aria-hidden="true">
        <div className="budget-fill-skill" style={{ width: `${skillWidth}%` }} />
        <div className="budget-fill-mcp" style={{ width: `${mcpWidth}%` }} />
      </div>

      {expanded && (
        <div className="budget-breakdown">
          {breakdown.length === 0 ? (
            <div className="budget-empty">{t.contextBudgetEmpty}</div>
          ) : (
            <>
              <div className="budget-sub">{t.contextBudgetSub}</div>
              <div className="budget-list">
                {breakdown.map((item) => (
                  <div
                    key={`${item.kind}:${item.scope}:${item.pluginName ?? ''}:${item.name}`}
                    className="budget-row"
                  >
                    <div className="budget-row-meta">
                      <span
                        className={`mini-tag ${item.kind === 'mcp' ? 'mcp-purple' : 'skill-green'}`}
                      >
                        {item.kind === 'mcp' ? 'MCP' : 'Skill'}
                      </span>
                      <span className="budget-row-name" title={item.name}>
                        {item.name}
                      </span>
                      <span className="mini-tag">
                        {item.scope === 'project' ? t.originProject : t.originGlobal}
                      </span>
                      {item.pluginName && (
                        <span className="mini-tag" title={t.managedByPlugin}>
                          {item.pluginName}
                        </span>
                      )}
                    </div>
                    <div className="budget-row-bar-wrap">
                      <div
                        className={`budget-row-bar ${item.kind === 'mcp' ? 'mcp' : 'skill'}`}
                        style={{ width: `${Math.min(100, Math.max(2, item.percentOfTotal))}%` }}
                      />
                    </div>
                    <div
                      className="budget-row-stats tabular-nums"
                      title={
                        typeof item.expandedTokens === 'number'
                          ? `SKILL.md: ~${item.expandedTokens.toLocaleString()} tokens`
                          : undefined
                      }
                    >
                      <span>
                        {item.estimated ? '~' : ''}
                        {item.tokens.toLocaleString()}
                      </span>
                      <span className="budget-row-pct">{item.percentOfTotal.toFixed(1)}%</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

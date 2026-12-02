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
    .filter((i) => i.kind === 'skill')
    .reduce((acc, i) => acc + i.tokens, 0);
  const mcpTokens = breakdown
    .filter((i) => i.kind === 'mcp')
    .reduce((acc, i) => acc + i.tokens, 0);
  const safeWindow = windowTokens > 0 ? windowTokens : 20_000;
  const skillPct = Math.min(100, (skillTokens / safeWindow) * 100);
  const mcpPct = Math.min(Math.max(0, 100 - skillPct), (mcpTokens / safeWindow) * 100);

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
            ({windowPercent.toFixed(1)}% / {Math.round(windowTokens / 1000)}k)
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
        {skillTokens > 0 && (
          <div
            className="budget-fill-skill"
            style={{ width: `${Math.max(1.5, skillPct)}%` }}
          />
        )}
        {mcpTokens > 0 && (
          <div
            className="budget-fill-mcp"
            style={{ width: `${Math.max(1.5, mcpPct)}%` }}
          />
        )}
      </div>

      {totalTokens > 0 && (
        <div className="budget-legend tabular-nums">
          <span className="budget-legend-item">
            <span className="budget-dot skill" />
            <span>Skill ~{skillTokens.toLocaleString()}</span>
          </span>
          <span className="budget-legend-item">
            <span className="budget-dot mcp" />
            <span>MCP ~{mcpTokens.toLocaleString()}</span>
          </span>
        </div>
      )}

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
                        className={`mini-tag ${item.kind === 'mcp' ? 'mcp-tag' : 'skill-tag'}`}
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
                    <div className="budget-row-stats tabular-nums">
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

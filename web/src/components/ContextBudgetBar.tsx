import { Activity, ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { Messages } from '../i18n';
import type { ContextBudgetItem, ContextBudgetSummary } from '../types';

interface ContextBudgetBarProps {
  budget?: ContextBudgetSummary;
  t: Messages;
}

function formatTokenK(tokens: number): string {
  if (tokens < 1000) return String(Math.round(tokens));
  const floored = Math.floor(tokens / 100) / 10;
  return Number.isInteger(floored) ? `${floored}K` : `${floored.toFixed(1)}K`;
}

function TokenValue({
  value,
  bold = false,
}: {
  value: number;
  bold?: boolean;
}) {
  const formatted = formatTokenK(value);
  const exact = Math.round(value).toLocaleString();
  const isAbbreviated = value >= 1000;
  return (
    <span
      className={`budget-num tabular-nums ${bold ? 'bold' : 'muted'} ${isAbbreviated ? 'tok-tip dotted' : ''}`}
      data-exact={isAbbreviated ? exact : undefined}
      title={isAbbreviated ? exact : undefined}
    >
      {formatted}
    </span>
  );
}

export function ContextBudgetBar({ budget, t }: ContextBudgetBarProps) {
  const [expanded, setExpanded] = useState(false);

  if (!budget) return null;

  const { totalTokens, windowTokens, windowPercent, breakdown } = budget;
  const safeWindow = windowTokens > 0 ? windowTokens : 20_000;
  const mcpTokens = breakdown
    .filter((b) => b.kind === 'mcp')
    .reduce((sum, b) => sum + b.tokens, 0);
  const skillTokens = breakdown
    .filter((b) => b.kind === 'skill')
    .reduce((sum, b) => sum + b.tokens, 0);
  const mcpWidth = Math.min(100, (mcpTokens / safeWindow) * 100);
  const skillWidth = Math.min(Math.max(0, 100 - mcpWidth), (skillTokens / safeWindow) * 100);

  const exactSummary = `${Math.round(totalTokens).toLocaleString()} / ${Math.round(safeWindow).toLocaleString()} (${windowPercent.toFixed(1)}%)`;
  const shortSummary = `${formatTokenK(totalTokens)} / ${formatTokenK(safeWindow)} (${windowPercent.toFixed(1)}%)`;

  const renderRightColumn = (item: ContextBudgetItem) => {
    if (item.kind === 'skill') {
      return (
        <div className="budget-item-right">
          <span className="budget-status">{t.budgetStatusStandby}</span>
          <TokenValue value={item.tokens} bold />
          {typeof item.expandedTokens === 'number' && (
            <>
              <span className="budget-status">{t.budgetStatusExpanded}</span>
              <TokenValue value={item.expandedTokens} />
            </>
          )}
        </div>
      );
    }

    if (typeof item.specTokens === 'number' && !item.estimated) {
      return (
        <div className="budget-item-right">
          <span className="budget-status">{t.budgetStatusIndex}</span>
          <TokenValue value={item.tokens} bold />
          <span className="budget-status">{t.budgetStatusSpec}</span>
          <TokenValue value={item.specTokens} />
        </div>
      );
    }

    return (
      <div className="budget-item-right">
        <span className="budget-status">{t.budgetStatusDisconnected}</span>
        <div className="budget-est-wrap">
          <span className="mini-tag est-slate">{t.budgetStatusEstimated}</span>
          <TokenValue value={item.tokens} bold />
        </div>
      </div>
    );
  };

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
          <span className="budget-legend tabular-nums">
            <span className="budget-dot mcp" />
            <span>MCP {formatTokenK(mcpTokens)}</span>
            <span className="budget-dot skill" />
            <span>SKILL {formatTokenK(skillTokens)}</span>
          </span>
        </div>
        <div className="budget-summary-right">
          <span
            className="budget-window tabular-nums tok-tip"
            data-exact={exactSummary}
            title={exactSummary}
          >
            {shortSummary}
          </span>
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </div>
      </button>

      <div className="budget-track" aria-hidden="true">
        <div
          className="budget-fill-mcp"
          style={{ width: `${mcpWidth}%` }}
          title={`MCP ${mcpTokens.toLocaleString()}`}
        />
        <div
          className="budget-fill-skill"
          style={{ width: `${skillWidth}%` }}
          title={`SKILL ${skillTokens.toLocaleString()}`}
        />
      </div>

      {expanded && (
        <div className="budget-breakdown">
          {breakdown.length === 0 ? (
            <div className="budget-empty">{t.contextBudgetEmpty}</div>
          ) : (
            <>
              <div className="budget-sub">
                {t.contextBudgetBreakdown} ({breakdown.length}) · {t.contextBudgetSub}
              </div>
              <div className="resizable-list">
                {breakdown.map((item) => (
                  <div
                    key={`${item.kind}:${item.scope}:${item.pluginName ?? ''}:${item.name}`}
                    className="budget-item-row"
                  >
                    <div className="budget-item-left">
                      <div className="budget-item-tags">
                        <span
                          className={`mini-tag ${item.kind === 'mcp' ? 'mcp-purple' : 'skill-green'}`}
                        >
                          {item.kind === 'mcp' ? 'MCP' : 'SKILL'}
                        </span>
                        <span
                          className={`mini-tag ${item.scope === 'project' ? 'scope-project' : 'scope-global'}`}
                        >
                          {item.scope === 'project' ? t.originProject : t.originGlobal}
                        </span>
                      </div>
                      <div className="budget-item-name" title={item.name}>
                        {item.name}
                      </div>
                      {item.pluginName && (
                        <div className="budget-item-source" title={item.pluginName}>
                          {item.pluginName}
                        </div>
                      )}
                    </div>

                    {renderRightColumn(item)}
                  </div>
                ))}
              </div>
              <div className="budget-footer-hint">
                <span>{t.budgetResizeHint}</span>
                <span>{t.budgetUnitTokens}</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

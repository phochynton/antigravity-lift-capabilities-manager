import type { CapabilitySummary } from '../types';

interface CapabilityBadgesProps {
  summary?: CapabilitySummary;
}

export function CapabilityBadges({ summary }: CapabilityBadgesProps) {
  if (!summary) return null;
  const pct =
    summary.windowPercent >= 10 || summary.windowPercent === 0
      ? `${Math.round(summary.windowPercent)}%`
      : `${summary.windowPercent.toFixed(1)}%`;

  return (
    <span
      className="cap-badges tabular-nums"
      title={`Skills: ${summary.skillCount} · Plugins: ${summary.pluginCount} · MCPs: ${summary.mcpCount} · Context: ${summary.windowPercent.toFixed(1)}% (${Math.round(summary.totalTokens).toLocaleString()} tokens)`}
    >
      <span className="cap-num skill">{summary.skillCount}</span>
      <span className="cap-sep">/</span>
      <span className="cap-num plugin">{summary.pluginCount}</span>
      <span className="cap-sep">/</span>
      <span className="cap-num mcp">{summary.mcpCount}</span>
      <span className="cap-pct">{pct}</span>
    </span>
  );
}

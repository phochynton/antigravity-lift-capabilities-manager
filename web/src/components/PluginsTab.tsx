import {
  AlertTriangle,
  ArrowRightLeft,
  ChevronDown,
  ChevronRight,
  FolderGit2,
  Globe,
  Info,
  Puzzle,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Messages } from '../i18n';
import type { PluginResource, ResourceScope } from '../types';

interface PluginsTabProps {
  plugins: PluginResource[];
  selectedProject: string | null;
  t: Messages;
  onToggle: (plugin: PluginResource) => Promise<void>;
  onRemove: (plugin: PluginResource) => Promise<void>;
  onMove: (plugin: PluginResource, toScope: ResourceScope) => Promise<void>;
  onUnblockGlobal?: (plugin: PluginResource) => Promise<void>;
}

export function PluginsTab({
  plugins,
  selectedProject,
  t,
  onToggle,
  onRemove,
  onMove,
  onUnblockGlobal,
}: PluginsTabProps) {
  const [busyName, setBusyName] = useState<string | null>(null);
  const [confirmName, setConfirmName] = useState<string | null>(null);
  const [confirmDisableName, setConfirmDisableName] = useState<string | null>(null);
  const [confirmUnblockName, setConfirmUnblockName] = useState<string | null>(null);
  const [expandedNames, setExpandedNames] = useState<Set<string>>(() => new Set());

  const toggleExpanded = (name: string) => {
    setExpandedNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const projectPlugins = useMemo(
    () => (selectedProject ? plugins.filter((p) => p.scope === 'project') : []),
    [plugins, selectedProject],
  );
  const globalPlugins = useMemo(
    () => plugins.filter((p) => p.scope !== 'project'),
    [plugins],
  );

  if (plugins.length === 0) {
    return <div className="empty">{t.noPlugins}</div>;
  }

  const executeToggle = async (plugin: PluginResource) => {
    setBusyName(plugin.name);
    try {
      await onToggle(plugin);
    } finally {
      setBusyName(null);
      setConfirmDisableName(null);
    }
  };

  const renderCard = (plugin: PluginResource) => {
    const isEnabled = plugin.enabled !== false;
    const scope: ResourceScope = plugin.scope === 'project' ? 'project' : 'global';
    const isConfirmingDelete = confirmName === plugin.name;
    const isConfirmingDisable = confirmDisableName === plugin.name;
    const isExpanded = expandedNames.has(plugin.name);
    const canMove = Boolean(selectedProject) && isEnabled && plugin.writable !== false;
    const tokens = plugin.estimatedTokens ?? 0;
    const pct = plugin.budgetPercent ?? 0;
    const hasBundledItems = plugin.skills.length > 0 || (plugin.bundledMcpCount ?? 0) > 0;

    return (
      <div key={plugin.name} className={`card ${isExpanded ? 'expanded' : 'collapsed'}`}>
        <div className="card-header">
          <button
            type="button"
            className="card-toggle-btn"
            aria-expanded={isExpanded}
            aria-label={`${isExpanded ? t.collapseDetails : t.expandDetails}: ${plugin.displayName ?? plugin.name}`}
            onClick={() => toggleExpanded(plugin.name)}
          >
            <span className="card-chevron" aria-hidden="true">
              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </span>
            <div className="card-summary-main">
              <h3 className="card-title">{plugin.displayName ?? plugin.name}</h3>
              <div className="badge-row">
                <span className="badge accent">
                  {scope === 'project' ? t.originProject : t.originGlobal}
                </span>
                <span className={`badge ${isEnabled ? 'success' : 'warning'}`}>
                  <Puzzle size={11} aria-hidden="true" /> {isEnabled ? t.enabled : t.disabled}
                </span>
                {plugin.blockedByGlobalConfig && (
                  <span className="badge danger">
                    <AlertTriangle size={11} aria-hidden="true" /> {t.blockedByGlobalBadge}
                  </span>
                )}
                {plugin.lsVerified === true && (
                  <span className="badge success" title="Verified by Antigravity Language Server">
                    <ShieldCheck size={11} aria-hidden="true" /> LS Verified
                  </span>
                )}
                {plugin.version && <span className="badge">v{plugin.version}</span>}
                {tokens > 0 && (
                  <span className="badge token-badge tabular-nums">
                    ~{tokens.toLocaleString()} {t.tokensUnit} · {pct.toFixed(1)}%
                  </span>
                )}
              </div>
            </div>
          </button>
          {plugin.blockedByGlobalConfig && onUnblockGlobal && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={busyName === plugin.name}
              onClick={() =>
                setConfirmUnblockName((cur) => (cur === plugin.name ? null : plugin.name))
              }
            >
              {t.unblockGlobalBtn}
            </button>
          )}
          <button
            type="button"
            className={`switch ${isEnabled ? 'on' : ''}`}
            disabled={busyName === plugin.name}
            onClick={() => {
              if (isEnabled && scope === 'global') {
                setConfirmDisableName((cur) => (cur === plugin.name ? null : plugin.name));
                return;
              }
              void executeToggle(plugin);
            }}
            aria-label={`Toggle ${plugin.name}`}
          >
            <span className="switch-thumb" />
          </button>
        </div>

        {confirmUnblockName === plugin.name && onUnblockGlobal && (
          <div className="global-warn-box">
            <div className="global-warn-text">
              <AlertTriangle size={13} aria-hidden="true" />
              <span>{t.unblockGlobalWarning}</span>
            </div>
            <div className="global-warn-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmUnblockName(null)}
              >
                {t.cancelBtn}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={busyName === plugin.name}
                onClick={async () => {
                  setBusyName(plugin.name);
                  try {
                    await onUnblockGlobal(plugin);
                  } finally {
                    setBusyName(null);
                    setConfirmUnblockName(null);
                  }
                }}
              >
                {t.unblockGlobalBtn}
              </button>
            </div>
          </div>
        )}

        {isConfirmingDisable && (
          <div className="global-warn-box">
            <div className="global-warn-text">
              <AlertTriangle size={13} aria-hidden="true" />
              <span>{t.globalDisableWarning}</span>
            </div>
            <div className="global-warn-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmDisableName(null)}
              >
                {t.cancelBtn}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={busyName === plugin.name}
                onClick={() => executeToggle(plugin)}
              >
                {t.confirmDisableBtn}
              </button>
            </div>
          </div>
        )}

        {isExpanded && (
          <div className="card-details">
            <div className="card-meta" title={plugin.path}>
              {plugin.path}
            </div>

            {plugin.description && <div className="card-desc">{plugin.description}</div>}

            {(plugin.associatedSkills?.length ?? 0) > 0 ? (
              <div className="badge-row">
                <span className="badge accent">{t.associatedSkillsLabel}</span>
                {plugin.associatedSkills!.map((s) => (
                  <span key={s.name} className="badge">
                    {s.name} ({s.invocationMode === 'manual' ? t.skillModeManual : t.skillModeAuto}
                    {s.estimatedTokens > 0 ? ` · ~${s.estimatedTokens}` : ''})
                  </span>
                ))}
              </div>
            ) : (
              plugin.skills.length > 0 && (
                <div className="badge-row">
                  {plugin.skills.map((skill) => (
                    <span key={skill} className="badge">
                      {skill}
                    </span>
                  ))}
                </div>
              )
            )}

            {hasBundledItems && (
              <div className="plugin-budget-note">
                <Info size={12} aria-hidden="true" />
                <span>{t.pluginBudgetNote}</span>
              </div>
            )}

            <div className="card-actions">
              {canMove && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busyName === plugin.name}
                  onClick={async () => {
                    setBusyName(plugin.name);
                    try {
                      await onMove(plugin, scope === 'global' ? 'project' : 'global');
                    } finally {
                      setBusyName(null);
                    }
                  }}
                >
                  <ArrowRightLeft size={12} aria-hidden="true" />
                  {scope === 'global' ? t.moveToProject : t.moveToGlobal}
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                style={
                  isConfirmingDelete
                    ? { borderColor: 'var(--lift-danger)', color: 'var(--lift-danger)' }
                    : undefined
                }
                disabled={busyName === plugin.name}
                onClick={async () => {
                  if (!isConfirmingDelete) {
                    setConfirmName(plugin.name);
                    setTimeout(
                      () => setConfirmName((cur) => (cur === plugin.name ? null : cur)),
                      3500,
                    );
                    return;
                  }
                  setConfirmName(null);
                  setBusyName(plugin.name);
                  try {
                    await onRemove(plugin);
                  } finally {
                    setBusyName(null);
                  }
                }}
              >
                <Trash2 size={12} aria-hidden="true" />
                {isConfirmingDelete ? t.confirmDeleteBtn : t.deleteBtn}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="scope-sections">
      {selectedProject && projectPlugins.length > 0 && (
        <div className="scope-section">
          <div className="scope-section-header">
            <FolderGit2 size={13} />
            <span>
              {t.sectionProject} ({projectPlugins.length})
            </span>
          </div>
          <div className="grid">{projectPlugins.map(renderCard)}</div>
        </div>
      )}

      {globalPlugins.length > 0 && (
        <div className="scope-section">
          <div className="scope-section-header">
            <Globe size={13} />
            <span>
              {t.sectionGlobal} ({globalPlugins.length})
            </span>
          </div>
          <div className="grid">{globalPlugins.map(renderCard)}</div>
        </div>
      )}
    </div>
  );
}

import {
  AlertTriangle,
  ArrowRightLeft,
  ChevronDown,
  ChevronRight,
  FolderGit2,
  Globe,
  KeyRound,
  Save,
  Server,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Messages } from '../i18n';
import type { McpResource, ResourceScope } from '../types';

interface McpServersTabProps {
  mcps: McpResource[];
  selectedProject: string | null;
  t: Messages;
  onToggle: (mcp: McpResource) => Promise<void>;
  onSaveSecrets: (env: Record<string, string>) => Promise<void>;
  onRemove: (mcp: McpResource) => Promise<void>;
  onMove: (mcp: McpResource, toScope: ResourceScope) => Promise<void>;
}

export function McpServersTab({
  mcps,
  selectedProject,
  t,
  onToggle,
  onSaveSecrets,
  onRemove,
  onMove,
}: McpServersTabProps) {
  const [editingMcp, setEditingMcp] = useState<string | null>(null);
  const [draftEnv, setDraftEnv] = useState<Record<string, string>>({});
  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('');
  const [busyName, setBusyName] = useState<string | null>(null);
  const [confirmName, setConfirmName] = useState<string | null>(null);
  const [confirmDisableName, setConfirmDisableName] = useState<string | null>(null);
  const [expandedNames, setExpandedNames] = useState<Set<string>>(() => new Set());

  const toggleExpanded = (name: string) => {
    setExpandedNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const projectMcps = useMemo(
    () => (selectedProject ? mcps.filter((m) => m.scope === 'project') : []),
    [mcps, selectedProject],
  );
  const globalMcps = useMemo(
    () => mcps.filter((m) => m.scope !== 'project'),
    [mcps],
  );

  const openEditor = (mcp: McpResource) => {
    if (editingMcp === mcp.name) {
      setEditingMcp(null);
      return;
    }
    const initial: Record<string, string> = {};
    for (const k of mcp.envKeys) {
      initial[k] = '';
    }
    setDraftEnv(initial);
    setNewKey('');
    setNewVal('');
    setEditingMcp(mcp.name);
  };

  const handleSave = async (mcp: McpResource) => {
    const payload: Record<string, string> = {};
    for (const [k, v] of Object.entries(draftEnv)) {
      if (v.trim().length > 0) {
        payload[k] = v;
      }
    }
    if (newKey.trim().length > 0 && newVal.trim().length > 0) {
      payload[newKey.trim()] = newVal;
    }
    if (Object.keys(payload).length === 0) {
      setEditingMcp(null);
      return;
    }
    setBusyName(mcp.name);
    try {
      await onSaveSecrets(payload);
      setEditingMcp(null);
    } finally {
      setBusyName(null);
    }
  };

  const executeToggle = async (mcp: McpResource) => {
    setBusyName(mcp.name);
    try {
      await onToggle(mcp);
    } finally {
      setBusyName(null);
      setConfirmDisableName(null);
    }
  };

  if (mcps.length === 0) {
    return <div className="empty">{t.noMcps}</div>;
  }

  const renderCard = (mcp: McpResource) => {
    const isEditing = editingMcp === mcp.name;
    const isPluginManaged = Boolean(mcp.pluginName);
    const scope: ResourceScope = mcp.scope === 'project' ? 'project' : 'global';
    const canMove = Boolean(selectedProject) && mcp.enabled && !isPluginManaged && Boolean(mcp.configPath);
    const isConfirmingDisable = confirmDisableName === mcp.name;
    const isExpanded = expandedNames.has(mcp.name) || isEditing;
    const tokens = mcp.estimatedTokens ?? 0;
    const pct = mcp.budgetPercent ?? 0;
    const targetText = mcp.command
      ? `${mcp.command} ${(mcp.args ?? []).join(' ')}`.trim()
      : mcp.url ?? '—';

    return (
      <div key={mcp.name} className={`card ${isExpanded ? 'expanded' : 'collapsed'}`}>
        <div className="card-header">
          <button
            type="button"
            className="card-toggle-btn"
            aria-expanded={isExpanded}
            aria-label={`${isExpanded ? t.collapseDetails : t.expandDetails}: ${mcp.name}`}
            onClick={() => toggleExpanded(mcp.name)}
          >
            <span className="card-chevron" aria-hidden="true">
              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </span>
            <div className="card-summary-main">
              <h3 className="card-title">{mcp.name}</h3>
              <div className="badge-row">
                <span className="badge accent">
                  {scope === 'project' ? t.originProject : t.originGlobal}
                </span>
                <span className="badge">
                  <Server size={11} aria-hidden="true" /> {mcp.transport}
                </span>
                <span className={`badge ${mcp.enabled ? 'success' : 'warning'}`}>
                  {mcp.enabled ? t.enabled : t.stashed}
                </span>
                {tokens > 0 && (
                  <span className="badge token-badge tabular-nums">
                    ~{tokens.toLocaleString()} {t.tokensEstUnit} · {pct.toFixed(1)}%
                  </span>
                )}
              </div>
            </div>
          </button>
          {!isPluginManaged && (
            <button
              type="button"
              className={`switch ${mcp.enabled ? 'on' : ''}`}
              disabled={busyName === mcp.name}
              onClick={() => {
                if (mcp.enabled && scope === 'global') {
                  setConfirmDisableName((cur) => (cur === mcp.name ? null : mcp.name));
                  return;
                }
                void executeToggle(mcp);
              }}
              aria-label={`Toggle ${mcp.name}`}
            >
              <span className="switch-thumb" />
            </button>
          )}
        </div>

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
                disabled={busyName === mcp.name}
                onClick={() => executeToggle(mcp)}
              >
                {t.confirmDisableBtn}
              </button>
            </div>
          </div>
        )}

        {isExpanded && (
          <div className="card-details">
            <div className="card-meta" title={targetText}>
              {targetText}
            </div>
            {(mcp.associatedSkills?.length ?? 0) > 0 && (
              <div className="badge-row">
                <span className="badge accent">{t.associatedSkillsLabel}</span>
                {mcp.associatedSkills!.map((s) => (
                  <span key={s.name} className="badge">
                    {s.name} ({s.invocationMode === 'manual' ? t.skillModeManual : t.skillModeAuto}
                    {s.estimatedTokens > 0 ? ` · ~${s.estimatedTokens}` : ''})
                  </span>
                ))}
              </div>
            )}

            {mcp.envKeys.length > 0 && (
              <div className="badge-row">
                {mcp.envKeys.map((key) => (
                  <span key={key} className="badge">
                    <KeyRound size={11} aria-hidden="true" /> {key}: {mcp.maskedEnv[key] ?? t.unset}
                  </span>
                ))}
              </div>
            )}

            <div className="card-actions">
              {isPluginManaged && mcp.pluginName ? (
                <span className="readonly-note">
                  {t.managedByPlugin}: {mcp.pluginName}
                </span>
              ) : (
                <>
                  {canMove && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busyName === mcp.name}
                      onClick={async () => {
                        setBusyName(mcp.name);
                        try {
                          await onMove(mcp, scope === 'global' ? 'project' : 'global');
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
                      confirmName === mcp.name
                        ? { borderColor: 'var(--lift-danger)', color: 'var(--lift-danger)' }
                        : undefined
                    }
                    disabled={busyName === mcp.name}
                    onClick={async () => {
                      if (confirmName !== mcp.name) {
                        setConfirmName(mcp.name);
                        setTimeout(
                          () => setConfirmName((cur) => (cur === mcp.name ? null : cur)),
                          3500,
                        );
                        return;
                      }
                      setConfirmName(null);
                      setBusyName(mcp.name);
                      try {
                        await onRemove(mcp);
                      } finally {
                        setBusyName(null);
                      }
                    }}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                    {confirmName === mcp.name ? t.confirmDeleteBtn : t.deleteBtn}
                  </button>
                </>
              )}
              <button type="button" className="btn btn-sm" onClick={() => openEditor(mcp)}>
                <KeyRound size={12} aria-hidden="true" />
                {isEditing ? t.closeSecrets : t.editSecrets}
              </button>
            </div>

            {isEditing && (
              <div className="secret-editor">
                {mcp.envKeys.map((key) => (
                  <label key={key} className="secret-row">
                    <span>{key}</span>
                    <input
                      type="password"
                      className="input"
                      placeholder={mcp.maskedEnv[key] || t.newValPlaceholder}
                      value={draftEnv[key] ?? ''}
                      onChange={(e) =>
                        setDraftEnv((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                    />
                  </label>
                ))}

                <div className="secret-new-row">
                  <input
                    className="input"
                    placeholder={t.newKeyPlaceholder}
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value)}
                  />
                  <input
                    type="password"
                    className="input"
                    placeholder={t.newValPlaceholder}
                    value={newVal}
                    onChange={(e) => setNewVal(e.target.value)}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busyName === mcp.name}
                    onClick={() => handleSave(mcp)}
                  >
                    <Save size={13} aria-hidden="true" />
                    {t.saveSecrets}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="scope-sections">
      {selectedProject && projectMcps.length > 0 && (
        <div className="scope-section">
          <div className="scope-section-header">
            <FolderGit2 size={13} />
            <span>
              {t.sectionProject} ({projectMcps.length})
            </span>
          </div>
          <div className="grid">{projectMcps.map(renderCard)}</div>
        </div>
      )}

      {globalMcps.length > 0 && (
        <div className="scope-section">
          <div className="scope-section-header">
            <Globe size={13} />
            <span>
              {t.sectionGlobal} ({globalMcps.length})
            </span>
          </div>
          <div className="grid">{globalMcps.map(renderCard)}</div>
        </div>
      )}
    </div>
  );
}

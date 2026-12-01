import {
  AlertTriangle,
  ArrowRightLeft,
  Bot,
  Eye,
  FileText,
  FolderGit2,
  Globe,
  Terminal,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { fetchSkillContent } from '../api';
import type { Messages } from '../i18n';
import type { ResourceScope, SkillInvocationMode, SkillResource } from '../types';

type FilterMode = 'all' | 'auto' | 'manual';

interface SkillsTabProps {
  skills: SkillResource[];
  selectedProject: string | null;
  t: Messages;
  onToggle: (skill: SkillResource) => Promise<void>;
  onChangeInvocationMode: (
    skill: SkillResource,
    nextMode: 'auto' | 'manual',
  ) => Promise<void>;
  onMove: (skill: SkillResource, toScope: ResourceScope) => Promise<void>;
}

export function SkillsTab({
  skills,
  selectedProject,
  t,
  onToggle,
  onChangeInvocationMode,
  onMove,
}: SkillsTabProps) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [preview, setPreview] = useState<{ name: string; content: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmGlobalDisableKey, setConfirmGlobalDisableKey] = useState<string | null>(null);

  const counts = useMemo(() => {
    let auto = 0;
    let manual = 0;
    for (const s of skills) {
      const mode = s.invocationMode ?? 'auto';
      if (mode === 'manual') manual += 1;
      else auto += 1;
    }
    return { all: skills.length, auto, manual };
  }, [skills]);

  const filtered = useMemo(() => {
    if (filter === 'all') return skills;
    return skills.filter((s) => (s.invocationMode ?? 'auto') === filter);
  }, [skills, filter]);

  const projectSkills = useMemo(
    () => (selectedProject ? filtered.filter((s) => s.scope === 'project') : []),
    [filtered, selectedProject],
  );
  const globalSkills = useMemo(
    () => filtered.filter((s) => s.scope === 'global'),
    [filtered],
  );

  const handlePreview = async (skill: SkillResource) => {
    try {
      const data = await fetchSkillContent({
        name: skill.name,
        scope: skill.scope,
        project: selectedProject,
        path: skill.path,
      });
      setPreview(data);
    } catch (err) {
      setPreview({
        name: skill.name,
        content: err instanceof Error ? err.message : 'Unable to load SKILL.md',
      });
    }
  };

  const executeToggle = async (skill: SkillResource) => {
    const key = `${skill.path}:${skill.name}`;
    setBusyKey(key);
    try {
      await onToggle(skill);
    } finally {
      setBusyKey(null);
      setConfirmGlobalDisableKey(null);
    }
  };

  const handleToggleClick = (skill: SkillResource) => {
    const key = `${skill.path}:${skill.name}`;
    if (skill.enabled && skill.scope === 'global') {
      setConfirmGlobalDisableKey((cur) => (cur === key ? null : key));
      return;
    }
    void executeToggle(skill);
  };

  const handleModeChange = async (skill: SkillResource, nextMode: 'auto' | 'manual') => {
    const key = `${skill.path}:${skill.name}`;
    setBusyKey(key);
    try {
      await onChangeInvocationMode(skill, nextMode);
    } finally {
      setBusyKey(null);
    }
  };

  const handleMove = async (skill: SkillResource, toScope: ResourceScope) => {
    const key = `${skill.path}:${skill.name}`;
    setBusyKey(key);
    try {
      await onMove(skill, toScope);
    } finally {
      setBusyKey(null);
    }
  };

  const originLabel = (skill: SkillResource): string => {
    switch (skill.origin) {
      case 'project':
        return t.originProject;
      case 'global':
        return t.originGlobal;
      case 'plugin':
        return skill.pluginName ? `${t.originPlugin}: ${skill.pluginName}` : t.originPlugin;
      case 'workflow':
        return t.originWorkflow;
      default:
        return skill.scope === 'project' ? t.originProject : t.originGlobal;
    }
  };

  const renderCard = (skill: SkillResource) => {
    const key = `${skill.path}:${skill.name}`;
    const mode: SkillInvocationMode = skill.invocationMode ?? 'auto';
    const isPluginManaged = skill.origin === 'plugin' || Boolean(skill.pluginName);
    const isWorkflow = skill.origin === 'workflow';
    const canToggleEnable = skill.writable !== false && !isPluginManaged && !isWorkflow;
    const canSwitchMode = skill.writable !== false && !isPluginManaged && !isWorkflow && skill.hasSkillMd;
    const canMove =
      Boolean(selectedProject) &&
      skill.enabled &&
      skill.writable !== false &&
      !isPluginManaged &&
      !isWorkflow;
    const tokens = skill.estimatedTokens ?? 0;
    const pct = skill.budgetPercent ?? 0;
    const isConfirmingDisable = confirmGlobalDisableKey === key;

    return (
      <div key={`${key}:${skill.enabled}`} className="card">
        <div className="card-header">
          <div style={{ minWidth: 0 }}>
            <h3 className="card-title">{skill.name}</h3>
            <div className="card-meta" title={skill.path}>
              {skill.path}
            </div>
          </div>
          {canToggleEnable && (
            <button
              type="button"
              className={`switch ${skill.enabled ? 'on' : ''}`}
              disabled={busyKey === key}
              onClick={() => handleToggleClick(skill)}
              aria-label={`Toggle ${skill.name}`}
            >
              <span className="switch-thumb" />
            </button>
          )}
        </div>

        {skill.description && <div className="card-desc">{skill.description}</div>}

        <div className="badge-row">
          <span className="badge accent">{originLabel(skill)}</span>
          <span className={`badge ${mode === 'auto' ? 'success' : 'warning'}`}>
            {mode === 'auto' ? t.skillModeAuto : t.skillModeManual}
          </span>
          {canToggleEnable && (
            <span className={`badge ${skill.enabled ? 'success' : 'warning'}`}>
              {skill.enabled ? t.enabled : t.stashed}
            </span>
          )}
          <span className="badge token-badge tabular-nums">
            {tokens > 0
              ? `~${tokens.toLocaleString()} ${t.tokensUnit} · ${pct.toFixed(1)}%`
              : t.onDemandZeroTokens}
          </span>
        </div>

        {isConfirmingDisable && (
          <div className="global-warn-box">
            <div className="global-warn-text">
              <AlertTriangle size={13} />
              <span>{t.globalDisableWarning}</span>
            </div>
            <div className="global-warn-actions">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setConfirmGlobalDisableKey(null)}
              >
                {t.cancelBtn}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={busyKey === key}
                onClick={() => executeToggle(skill)}
              >
                {t.confirmDisableBtn}
              </button>
            </div>
          </div>
        )}

        <div className="card-actions">
          {canSwitchMode ? (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busyKey === key}
              onClick={() => handleModeChange(skill, mode === 'auto' ? 'manual' : 'auto')}
            >
              {mode === 'auto' ? (
                <>
                  <Terminal size={12} /> {t.switchToManual}
                </>
              ) : (
                <>
                  <Bot size={12} /> {t.switchToAuto}
                </>
              )}
            </button>
          ) : (
            <span className="readonly-note">
              {isPluginManaged && skill.pluginName
                ? `${t.managedByPlugin}: ${skill.pluginName}`
                : t.originWorkflow}
            </span>
          )}

          {canMove && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busyKey === key}
              onClick={() =>
                handleMove(skill, skill.scope === 'global' ? 'project' : 'global')
              }
            >
              <ArrowRightLeft size={12} />
              {skill.scope === 'global' ? t.moveToProject : t.moveToGlobal}
            </button>
          )}

          {skill.hasSkillMd && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => handlePreview(skill)}
            >
              <Eye size={12} />
              <FileText size={12} />
              {t.previewSkillMd}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <div className="filter-pills">
        <button
          type="button"
          className={`pill-btn ${filter === 'all' ? 'active' : ''}`}
          onClick={() => setFilter('all')}
        >
          {t.skillFilterAll} ({counts.all})
        </button>
        <button
          type="button"
          className={`pill-btn ${filter === 'auto' ? 'active' : ''}`}
          onClick={() => setFilter('auto')}
        >
          <Bot size={12} />
          {t.skillFilterAuto} ({counts.auto})
        </button>
        <button
          type="button"
          className={`pill-btn ${filter === 'manual' ? 'active' : ''}`}
          onClick={() => setFilter('manual')}
        >
          <Terminal size={12} />
          {t.skillFilterManual} ({counts.manual})
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="empty">{t.noSkillsInFilter}</div>
      ) : (
        <div className="scope-sections">
          {selectedProject && projectSkills.length > 0 && (
            <div className="scope-section">
              <div className="scope-section-header">
                <FolderGit2 size={13} />
                <span>
                  {t.sectionProject} ({projectSkills.length})
                </span>
              </div>
              <div className="grid">{projectSkills.map(renderCard)}</div>
            </div>
          )}

          {globalSkills.length > 0 && (
            <div className="scope-section">
              <div className="scope-section-header">
                <Globe size={13} />
                <span>
                  {t.sectionGlobal} ({globalSkills.length})
                </span>
              </div>
              <div className="grid">{globalSkills.map(renderCard)}</div>
            </div>
          )}
        </div>
      )}

      {preview && (
        <div className="modal-backdrop" onClick={() => setPreview(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <h3 className="card-title">{preview.name} — SKILL.md</h3>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPreview(null)}
              >
                <X size={14} />
              </button>
            </div>
            <pre className="pre-box">{preview.content}</pre>
          </div>
        </div>
      )}
    </>
  );
}

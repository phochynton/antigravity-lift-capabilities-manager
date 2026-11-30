import { Bot, Cpu, Eye, FileText, Terminal, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { fetchSkillContent } from '../api';
import type { Messages } from '../i18n';
import type { SkillInvocationMode, SkillResource } from '../types';

type FilterMode = 'all' | SkillInvocationMode;

interface SkillsTabProps {
  skills: SkillResource[];
  selectedProject: string | null;
  t: Messages;
  onToggle: (skill: SkillResource) => Promise<void>;
  onChangeInvocationMode: (
    skill: SkillResource,
    nextMode: 'auto' | 'manual',
  ) => Promise<void>;
}

export function SkillsTab({
  skills,
  selectedProject,
  t,
  onToggle,
  onChangeInvocationMode,
}: SkillsTabProps) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [preview, setPreview] = useState<{ name: string; content: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const counts = useMemo(() => {
    let auto = 0;
    let manual = 0;
    let builtin = 0;
    for (const s of skills) {
      const mode = s.invocationMode ?? 'auto';
      if (mode === 'auto') auto += 1;
      else if (mode === 'manual') manual += 1;
      else builtin += 1;
    }
    return { all: skills.length, auto, manual, builtin };
  }, [skills]);

  const filtered = useMemo(() => {
    if (filter === 'all') return skills;
    return skills.filter((s) => (s.invocationMode ?? 'auto') === filter);
  }, [skills, filter]);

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

  const handleToggle = async (skill: SkillResource) => {
    const key = `${skill.path}:${skill.name}`;
    setBusyKey(key);
    try {
      await onToggle(skill);
    } finally {
      setBusyKey(null);
    }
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

  const originLabel = (skill: SkillResource): string => {
    switch (skill.origin) {
      case 'project':
        return t.originProject;
      case 'global':
        return t.originGlobal;
      case 'builtin':
        return t.originBuiltin;
      case 'plugin':
        return skill.pluginName ? `${t.originPlugin}: ${skill.pluginName}` : t.originPlugin;
      case 'workflow':
        return t.originWorkflow;
      default:
        return skill.scope === 'project' ? t.originProject : t.originGlobal;
    }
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
        <button
          type="button"
          className={`pill-btn ${filter === 'builtin' ? 'active' : ''}`}
          onClick={() => setFilter('builtin')}
        >
          <Cpu size={12} />
          {t.skillFilterBuiltin} ({counts.builtin})
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="empty">{t.noSkillsInFilter}</div>
      ) : (
        <div className="grid">
          {filtered.map((skill) => {
            const key = `${skill.path}:${skill.name}`;
            const mode: SkillInvocationMode = skill.invocationMode ?? 'auto';
            const canToggleEnable = skill.writable !== false && mode !== 'builtin';
            const canSwitchMode = skill.writable !== false && mode !== 'builtin' && skill.hasSkillMd;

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
                      onClick={() => handleToggle(skill)}
                      aria-label={`Toggle ${skill.name}`}
                    >
                      <span className="switch-thumb" />
                    </button>
                  )}
                </div>

                {skill.description && (
                  <div className="card-desc">{skill.description}</div>
                )}

                <div className="badge-row">
                  <span className="badge accent">{originLabel(skill)}</span>
                  <span
                    className={`badge ${
                      mode === 'auto'
                        ? 'success'
                        : mode === 'manual'
                          ? 'warning'
                          : ''
                    }`}
                  >
                    {mode === 'auto'
                      ? t.skillModeAuto
                      : mode === 'manual'
                        ? t.skillModeManual
                        : t.skillModeBuiltin}
                  </span>
                  {canToggleEnable && (
                    <span className={`badge ${skill.enabled ? 'success' : 'warning'}`}>
                      {skill.enabled ? t.enabled : t.stashed}
                    </span>
                  )}
                </div>

                <div className="card-actions">
                  {canSwitchMode ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busyKey === key}
                      onClick={() =>
                        handleModeChange(skill, mode === 'auto' ? 'manual' : 'auto')
                      }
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
                    <span className="readonly-note">{t.readOnlyBuiltin}</span>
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
          })}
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

import { Eye, FileText, X } from 'lucide-react';
import { useState } from 'react';
import { fetchSkillContent } from '../api';
import type { SkillResource } from '../types';

interface SkillsTabProps {
  skills: SkillResource[];
  selectedProject: string | null;
  onToggle: (skill: SkillResource) => Promise<void>;
}

export function SkillsTab({ skills, selectedProject, onToggle }: SkillsTabProps) {
  const [preview, setPreview] = useState<{ name: string; content: string } | null>(null);
  const [busyName, setBusyName] = useState<string | null>(null);

  const handlePreview = async (skill: SkillResource) => {
    try {
      const data = await fetchSkillContent({
        name: skill.name,
        scope: skill.scope,
        project: selectedProject,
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
    setBusyName(skill.name);
    try {
      await onToggle(skill);
    } finally {
      setBusyName(null);
    }
  };

  if (skills.length === 0) {
    return (
      <div className="empty">
        No skills found in this scope. Install or vendor a skill into{' '}
        <code>.gemini/skills/</code> or <code>~/.gemini/skills/</code>.
      </div>
    );
  }

  return (
    <>
      <div className="grid">
        {skills.map((skill) => (
          <div key={`${skill.scope}:${skill.name}:${skill.enabled}`} className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">{skill.name}</h3>
                <div className="card-meta">{skill.path}</div>
              </div>
              <button
                type="button"
                className={`switch ${skill.enabled ? 'on' : ''}`}
                disabled={busyName === skill.name}
                onClick={() => handleToggle(skill)}
                aria-label={`Toggle ${skill.name}`}
                title={
                  skill.enabled
                    ? 'Disable (stash safely in ~/.lift/disabled/skills)'
                    : 'Enable (restore from ~/.lift/disabled/skills)'
                }
              >
                <span className="switch-thumb" />
              </button>
            </div>

            <div className="badge-row">
              <span className="badge accent">{skill.scope}</span>
              <span className={`badge ${skill.enabled ? 'success' : 'warning'}`}>
                {skill.enabled ? 'Enabled' : 'Stashed'}
              </span>
              {skill.hasSkillMd && (
                <span className="badge">
                  <FileText size={11} /> SKILL.md
                </span>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!skill.hasSkillMd}
                onClick={() => handlePreview(skill)}
              >
                <Eye size={13} />
                Preview SKILL.md
              </button>
            </div>
          </div>
        ))}
      </div>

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

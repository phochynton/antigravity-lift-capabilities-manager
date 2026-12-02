import {
  Check,
  ChevronDown,
  ChevronUp,
  FolderClock,
  FolderGit2,
  Globe,
  Pencil,
  Sparkles,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { computeClientWorkspaceRelation } from '../appearance';
import type { Messages } from '../i18n';
import type { ProjectInfo } from '../types';

interface SidebarProps {
  projects: ProjectInfo[];
  selectedProjectId: string | null;
  activeWorkspacePaths: string[];
  t: Messages;
  onSelectProject: (projectId: string | null) => void;
  onRenameProject: (id: string, name: string) => Promise<void>;
}

export function Sidebar({
  projects,
  selectedProjectId,
  activeWorkspacePaths,
  t,
  onSelectProject,
  onRenameProject,
}: SidebarProps) {
  const [expanded, setExpanded] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmingRename, setConfirmingRename] = useState(false);

  const visibleProjects = (() => {
    if (expanded || projects.length <= 3) return projects;
    const firstThree = projects.slice(0, 3);
    if (
      selectedProjectId &&
      !firstThree.some((p) => p.id === selectedProjectId)
    ) {
      const selected = projects.find((p) => p.id === selectedProjectId);
      if (selected) {
        return [...projects.slice(0, 2), selected];
      }
    }
    return firstThree;
  })();

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameValue.trim()) return;
    setConfirmingRename(true);
  };

  const handleConfirmRename = async (id: string) => {
    await onRenameProject(id, renameValue.trim());
    setRenamingId(null);
    setRenameValue('');
    setConfirmingRename(false);
  };

  const getProjPaths = (proj: ProjectInfo): string[] =>
    proj.paths && proj.paths.length > 0 ? proj.paths : proj.path ? [proj.path] : [];

  const selectedProj = projects.find((p) => p.id === selectedProjectId) ?? null;
  const referencePaths =
    activeWorkspacePaths.length > 0
      ? activeWorkspacePaths
      : selectedProj
        ? getProjPaths(selectedProj)
        : [];

  const currentProjectId = (() => {
    if (activeWorkspacePaths.length > 0) {
      if (selectedProj && selectedProj.source === 'workspace') {
        return selectedProj.id;
      }
      return projects.find((p) => p.source === 'workspace')?.id ?? null;
    }
    return selectedProjectId;
  })();

  const relationTag = (proj: ProjectInfo): { label: string; title?: string; isCurrent?: boolean } | null => {
    const res = computeClientWorkspaceRelation(
      getProjPaths(proj),
      referencePaths,
      proj.id === currentProjectId,
    );
    if (res.relation === 'current') {
      return { label: t.relationCurrent, isCurrent: true };
    }
    if (res.relation === 'same') {
      return { label: t.relationSame };
    }
    if (res.relation === 'superset') {
      return {
        label: t.relationSuperset,
        title: `${t.extraFoldersLabel}:\n${res.extraPaths.join('\n')}`,
      };
    }
    if (res.relation === 'subset') {
      return {
        label: t.relationSubset,
        title: `${t.missingFoldersLabel}:\n${res.missingPaths.join('\n')}`,
      };
    }
    return null;
  };

  return (
    <section className="panel-header">
      <div className="brand-row">
        <div className="brand">
          <div className="brand-icon">
            <Sparkles size={15} />
          </div>
          <div>
            <div className="brand-title">{t.brandTitle}</div>
            <div className="brand-sub">{t.brandSub}</div>
          </div>
        </div>
      </div>

      <div className="project-controls">
        <div className="sidebar-heading">
          <span>
            {t.projects} ({projects.length})
          </span>
        </div>

        <div className="project-list">
          <button
            type="button"
            className={`nav-item ${selectedProjectId === null ? 'active' : ''}`}
            onClick={() => onSelectProject(null)}
          >
            <span className="nav-item-label">
              <Globe size={14} style={{ flexShrink: 0 }} />
              <span className="nav-item-text">{t.globalScope}</span>
            </span>
          </button>

          {projects.length === 0 ? (
            <div className="empty-inline">{t.noProjects}</div>
          ) : (
            visibleProjects.map((proj) =>
              renamingId === proj.id ? (
                <div key={proj.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <form
                    onSubmit={handleRenameSubmit}
                    className="inline-form"
                    style={{ padding: '2px 0' }}
                  >
                    <input
                      className="input"
                      autoFocus
                      placeholder={t.renameProjectPlaceholder}
                      value={renameValue}
                      onChange={(e) => {
                        setRenameValue(e.target.value);
                        setConfirmingRename(false);
                      }}
                    />
                    <button type="submit" className="btn btn-primary btn-sm" title={t.saveBtn}>
                      <Check size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setRenamingId(null);
                        setRenameValue('');
                        setConfirmingRename(false);
                      }}
                      title={t.cancelBtn}
                    >
                      <X size={12} />
                    </button>
                  </form>
                  {confirmingRename && (
                    <div className="context-banner warn" style={{ margin: 0 }}>
                      <div style={{ marginBottom: 6 }}>{t.renameProjectWarning}</div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => void handleConfirmRename(proj.id)}
                        >
                          {t.saveBtn}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setConfirmingRename(false)}
                        >
                          {t.cancelBtn}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div
                  key={proj.id}
                  className={`nav-item ${selectedProjectId === proj.id ? 'active' : ''}`}
                  style={{ paddingRight: 4 }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectProject(proj.id)}
                    title={proj.path ? `${proj.name}\n${proj.path}` : proj.name}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      flex: 1,
                      minWidth: 0,
                      border: 'none',
                      background: 'transparent',
                      padding: 0,
                      cursor: 'pointer',
                      textAlign: 'left',
                      color: 'inherit',
                      font: 'inherit',
                    }}
                  >
                    <span className="nav-item-label">
                      {proj.isScheduled ? (
                        <FolderClock size={14} style={{ flexShrink: 0 }} />
                      ) : (
                        <FolderGit2 size={14} style={{ flexShrink: 0 }} />
                      )}
                      <span className="nav-item-text">{proj.name}</span>
                    </span>
                    <span className="nav-item-badges">
                      {(() => {
                        const rel = relationTag(proj);
                        if (!rel) return null;
                        return (
                          <span
                            className="mini-tag"
                            title={rel.title}
                            style={
                              rel.isCurrent
                                ? { background: 'var(--accent-soft)', color: 'var(--accent)' }
                                : undefined
                            }
                          >
                            {rel.label}
                          </span>
                        );
                      })()}
                      {proj.inheritsGlobal && (
                        <span className="mini-tag warn">{t.inheritsGlobalBadge}</span>
                      )}
                    </span>
                  </button>
                  {proj.configJsonPath && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '2px 5px', flexShrink: 0 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setRenamingId(proj.id);
                        setRenameValue(proj.name);
                        setConfirmingRename(false);
                      }}
                      title={t.renameProjectTitle}
                    >
                      <Pencil size={11} />
                    </button>
                  )}
                </div>
              ),
            )
          )}
        </div>

        {projects.length > 3 && (
          <button
            type="button"
            className="project-expand-btn"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? (
              <>
                <ChevronUp size={13} aria-hidden="true" />
                <span>{t.collapseProjects}</span>
              </>
            ) : (
              <>
                <ChevronDown size={13} aria-hidden="true" />
                <span>{t.expandProjects}</span>
              </>
            )}
          </button>
        )}
      </div>
    </section>
  );
}

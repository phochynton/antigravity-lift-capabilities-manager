import { Bookmark, Check, FolderGit2, Globe, MessageSquareText, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { Messages } from '../i18n';
import type { LiftProfile, ProjectInfo } from '../types';

interface SidebarProps {
  projects: ProjectInfo[];
  profiles: LiftProfile[];
  selectedProject: string | null;
  t: Messages;
  onSelectProject: (project: string | null) => void;
  onRegisterProject: (path: string) => Promise<void>;
  onRenameProject: (path: string, name: string) => Promise<void>;
  onRemoveProject: (path: string) => Promise<void>;
  onSaveProfile: (name: string) => Promise<void>;
  onApplyProfile: (name: string) => Promise<void>;
}

export function Sidebar({
  projects,
  profiles,
  selectedProject,
  t,
  onSelectProject,
  onRegisterProject,
  onRenameProject,
  onRemoveProject,
  onSaveProfile,
  onApplyProfile,
}: SidebarProps) {
  const [addingProject, setAddingProject] = useState(false);
  const [projectPath, setProjectPath] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [addingProfile, setAddingProfile] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [showProfiles, setShowProfiles] = useState(false);

  const handleAddProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectPath.trim()) return;
    await onRegisterProject(projectPath.trim());
    setProjectPath('');
    setAddingProject(false);
  };

  const handleRenameSubmit = async (e: React.FormEvent, path: string) => {
    e.preventDefault();
    await onRenameProject(path, renameValue.trim());
    setRenamingPath(null);
    setRenameValue('');
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileName.trim()) return;
    await onSaveProfile(profileName.trim());
    setProfileName('');
    setAddingProfile(false);
  };

  const sourceTag = (proj: ProjectInfo): string => {
    if (proj.source === 'workspace') return t.sourceWorkspace;
    if (proj.source === 'antigravity') return t.sourceAntigravity;
    return t.sourceRegistered;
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
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setAddingProject((v) => !v)}
              title={t.addProject}
            >
              <Plus size={12} />
            </button>
            <button
              type="button"
              className={`btn btn-sm ${showProfiles ? 'active-btn' : ''}`}
              onClick={() => setShowProfiles((v) => !v)}
              title={t.profiles}
            >
              <Bookmark size={12} />
            </button>
          </div>
        </div>

        <div className="project-load-hint" role="note">
          <MessageSquareText size={13} style={{ flexShrink: 0 }} aria-hidden="true" />
          <span>{t.readChatProjectHint}</span>
        </div>

        {addingProject && (
          <form onSubmit={handleAddProject} className="inline-form">
            <input
              className="input"
              placeholder={t.addProjectPlaceholder}
              value={projectPath}
              onChange={(e) => setProjectPath(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm">
              {t.addBtn}
            </button>
          </form>
        )}

        <div className="project-list">
          <button
            type="button"
            className={`nav-item ${selectedProject === null ? 'active' : ''}`}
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
            projects.map((proj) =>
              renamingPath === proj.path ? (
                <form
                  key={proj.path}
                  onSubmit={(e) => void handleRenameSubmit(e, proj.path)}
                  className="inline-form"
                  style={{ padding: '2px 0' }}
                >
                  <input
                    className="input"
                    autoFocus
                    placeholder={t.renameProjectPlaceholder}
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                  />
                  <button type="submit" className="btn btn-primary btn-sm" title={t.saveBtn}>
                    <Check size={12} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setRenamingPath(null);
                      setRenameValue('');
                    }}
                    title={t.cancelBtn}
                  >
                    <X size={12} />
                  </button>
                </form>
              ) : (
                <div
                  key={proj.path}
                  className={`nav-item ${selectedProject === proj.path ? 'active' : ''}`}
                  style={{ paddingRight: 4 }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectProject(proj.path)}
                    title={`${proj.name}\n${proj.path}`}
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
                      <FolderGit2 size={14} style={{ flexShrink: 0 }} />
                      <span className="nav-item-text">{proj.name}</span>
                    </span>
                    <span className="nav-item-badges">
                      <span className="mini-tag">{sourceTag(proj)}</span>
                      {proj.inheritsGlobal && (
                        <span className="mini-tag warn">{t.inheritsGlobalBadge}</span>
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ padding: '2px 5px', flexShrink: 0 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenamingPath(proj.path);
                      setRenameValue(proj.name);
                    }}
                    title={t.renameProjectTitle}
                  >
                    <Pencil size={11} />
                  </button>
                  {proj.source !== 'workspace' && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '2px 5px', flexShrink: 0 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        void onRemoveProject(proj.path);
                      }}
                      title={t.removeProjectTitle}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              ),
            )
          )}
        </div>
      </div>

      {showProfiles && (
        <div className="profiles-drawer">
          <div className="sidebar-heading">
            <span>{t.profiles}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setAddingProfile((v) => !v)}
            >
              <Plus size={11} />
            </button>
          </div>

          {addingProfile && (
            <form onSubmit={handleSaveProfile} className="inline-form">
              <input
                className="input"
                placeholder={t.saveProfilePlaceholder}
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
              />
              <button type="submit" className="btn btn-primary btn-sm">
                {t.saveBtn}
              </button>
            </form>
          )}

          {profiles.length === 0 ? (
            <div className="empty-inline">{t.noProfiles}</div>
          ) : (
            profiles.map((profile) => (
              <div key={profile.name} className="nav-item" style={{ cursor: 'default' }}>
                <span className="nav-item-label">
                  <Bookmark size={12} />
                  <span>{profile.name}</span>
                </span>
                {selectedProject && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onApplyProfile(profile.name)}
                  >
                    {t.applyBtn}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}

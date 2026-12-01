import { Bookmark, FolderGit2, Globe, Plus, RefreshCw, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { Messages, SupportedLocale } from '../i18n';
import type { LiftProfile, ProjectInfo } from '../types';

interface SidebarProps {
  projects: ProjectInfo[];
  profiles: LiftProfile[];
  selectedProject: string | null;
  locale: SupportedLocale;
  t: Messages;
  onSelectProject: (project: string | null) => void;
  onRescanProjects: () => Promise<void>;
  onRegisterProject: (path: string) => Promise<void>;
  onSaveProfile: (name: string) => Promise<void>;
  onApplyProfile: (name: string) => Promise<void>;
  onChangeLocale: (locale: SupportedLocale) => Promise<void>;
}

export function Sidebar({
  projects,
  profiles,
  selectedProject,
  locale,
  t,
  onSelectProject,
  onRescanProjects,
  onRegisterProject,
  onSaveProfile,
  onApplyProfile,
  onChangeLocale,
}: SidebarProps) {
  const [addingProject, setAddingProject] = useState(false);
  const [projectPath, setProjectPath] = useState('');
  const [addingProfile, setAddingProfile] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [showProfiles, setShowProfiles] = useState(false);
  const [scanning, setScanning] = useState(false);

  const handleAddProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectPath.trim()) return;
    await onRegisterProject(projectPath.trim());
    setProjectPath('');
    setAddingProject(false);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileName.trim()) return;
    await onSaveProfile(profileName.trim());
    setProfileName('');
    setAddingProfile(false);
  };

  const handleRescan = async () => {
    setScanning(true);
    try {
      await onRescanProjects();
    } finally {
      setScanning(false);
    }
  };

  const sourceTag = (proj: ProjectInfo): string => {
    if (proj.source === 'workspace') return t.sourceWorkspace;
    if (proj.source === 'registered') return t.sourceRegistered;
    return t.sourceScanned;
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

        <select
          className="lang-select"
          value={locale}
          aria-label={t.langLabel}
          onChange={(e) => onChangeLocale(e.target.value as SupportedLocale)}
        >
          <option value="zh-TW">繁體中文</option>
          <option value="zh-CN">简体中文</option>
          <option value="en">English</option>
        </select>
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
              onClick={handleRescan}
              disabled={scanning}
              title={t.rescanProjects}
            >
              <RefreshCw size={11} className={scanning ? 'spin' : ''} />
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setAddingProject((v) => !v)}
              title={t.addProject}
            >
              <Plus size={11} />
            </button>
            <button
              type="button"
              className={`btn btn-sm ${showProfiles ? 'active-btn' : ''}`}
              onClick={() => setShowProfiles((v) => !v)}
              title={t.profiles}
            >
              <Bookmark size={11} />
            </button>
          </div>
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
              <Globe size={13} />
              <span>{t.globalScope}</span>
            </span>
          </button>

          {projects.length === 0 ? (
            <div className="empty-inline">{t.noProjects}</div>
          ) : (
            projects.map((proj) => (
              <button
                key={proj.path}
                type="button"
                className={`nav-item ${selectedProject === proj.path ? 'active' : ''}`}
                onClick={() => onSelectProject(proj.path)}
                title={proj.path}
              >
                <span className="nav-item-label">
                  <FolderGit2 size={13} />
                  <span>{proj.name}</span>
                </span>
                <span className="nav-item-badges">
                  <span className="mini-tag">{sourceTag(proj)}</span>
                  {proj.inheritsGlobal && (
                    <span className="mini-tag warn">{t.inheritsGlobalBadge}</span>
                  )}
                </span>
              </button>
            ))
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

import { Bookmark, FolderGit2, Globe, Plus, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { LiftProfile } from '../types';

interface SidebarProps {
  projects: string[];
  profiles: LiftProfile[];
  selectedProject: string | null;
  onSelectProject: (project: string | null) => void;
  onRegisterProject: (path: string) => Promise<void>;
  onSaveProfile: (name: string) => Promise<void>;
  onApplyProfile: (name: string) => Promise<void>;
}

function projectDisplayName(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function Sidebar({
  projects,
  profiles,
  selectedProject,
  onSelectProject,
  onRegisterProject,
  onSaveProfile,
  onApplyProfile,
}: SidebarProps) {
  const [addingProject, setAddingProject] = useState(false);
  const [projectPath, setProjectPath] = useState('');
  const [addingProfile, setAddingProfile] = useState(false);
  const [profileName, setProfileName] = useState('');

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

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-icon">
          <Sparkles size={18} />
        </div>
        <div>
          <div className="brand-title">Antigravity Lift</div>
          <div className="brand-sub">Toolkit & Bundle Manager</div>
        </div>
      </div>

      <div className="sidebar-section">
        <div className="sidebar-heading">Workspace</div>
        <button
          type="button"
          className={`nav-item ${selectedProject === null ? 'active' : ''}`}
          onClick={() => onSelectProject(null)}
        >
          <span className="nav-item-label">
            <Globe size={15} />
            <span>Global (~/.gemini)</span>
          </span>
        </button>
      </div>

      <div className="sidebar-section">
        <div className="sidebar-heading">
          <span>Projects</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setAddingProject((v) => !v)}
            title="Register project"
          >
            <Plus size={12} />
          </button>
        </div>

        {addingProject && (
          <form onSubmit={handleAddProject} style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
            <input
              className="input"
              placeholder="/path/to/project"
              value={projectPath}
              onChange={(e) => setProjectPath(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm">
              Add
            </button>
          </form>
        )}

        {projects.length === 0 ? (
          <div style={{ padding: '4px 10px', fontSize: 12, color: 'var(--text-dim)' }}>
            No registered projects yet
          </div>
        ) : (
          projects.map((proj) => (
            <button
              key={proj}
              type="button"
              className={`nav-item ${selectedProject === proj ? 'active' : ''}`}
              onClick={() => onSelectProject(proj)}
              title={proj}
            >
              <span className="nav-item-label">
                <FolderGit2 size={15} />
                <span>{projectDisplayName(proj)}</span>
              </span>
            </button>
          ))
        )}
      </div>

      <div className="sidebar-section">
        <div className="sidebar-heading">
          <span>Profiles</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setAddingProfile((v) => !v)}
            title="Save current project as profile"
          >
            <Plus size={12} />
          </button>
        </div>

        {addingProfile && (
          <form onSubmit={handleSaveProfile} style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
            <input
              className="input"
              placeholder="profile-name"
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm">
              Save
            </button>
          </form>
        )}

        {profiles.length === 0 ? (
          <div style={{ padding: '4px 10px', fontSize: 12, color: 'var(--text-dim)' }}>
            No saved profiles
          </div>
        ) : (
          profiles.map((profile) => (
            <div
              key={profile.name}
              className="nav-item"
              style={{ cursor: 'default' }}
            >
              <span className="nav-item-label">
                <Bookmark size={14} />
                <span>{profile.name}</span>
              </span>
              {selectedProject && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onApplyProfile(profile.name)}
                >
                  Apply
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </aside>
  );
}

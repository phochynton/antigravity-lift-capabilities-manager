import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Folder,
  FolderClock,
  FolderGit2,
  FolderPlus,
  Globe,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { Messages } from '../i18n';
import type { CapabilitySummary, HistoryFolderEntry, ProjectInfo } from '../types';
import { CapabilityBadges } from './CapabilityBadges';

interface SidebarProps {
  projects: ProjectInfo[];
  globalSummary?: CapabilitySummary;
  historyFolders: HistoryFolderEntry[];
  selectedProjectId: string | null;
  t: Messages;
  onSelectProject: (projectId: string | null) => void;
  onRenameProject: (id: string, name: string) => Promise<void>;
  onMountFolder: (id: string, folderPath: string) => Promise<void>;
  onUnmountFolder: (id: string, folderPath: string) => Promise<void>;
}

function folderDisplayName(folderPath: string): string {
  const parts = folderPath.replace(/[/\\]+$/, '').split(/[/\\]/);
  return parts[parts.length - 1] || folderPath;
}

export function Sidebar({
  projects,
  globalSummary,
  historyFolders,
  selectedProjectId,
  t,
  onSelectProject,
  onRenameProject,
  onMountFolder,
  onUnmountFolder,
}: SidebarProps) {
  const [expanded, setExpanded] = useState(false);
  const [expandedFolderIds, setExpandedFolderIds] = useState<Record<string, boolean>>({});
  const [settingsProjectId, setSettingsProjectId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmingRename, setConfirmingRename] = useState(false);
  const [selectedUsedFolder, setSelectedUsedFolder] = useState('');
  const [newFolderPath, setNewFolderPath] = useState('');
  const [mounting, setMounting] = useState(false);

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
    setConfirmingRename(false);
  };

  const getProjPaths = (proj: ProjectInfo): string[] =>
    proj.paths && proj.paths.length > 0 ? proj.paths : proj.path ? [proj.path] : [];

  const handleProjectClick = (proj: ProjectInfo) => {
    if (selectedProjectId === proj.id) {
      setExpandedFolderIds((prev) => ({ ...prev, [proj.id]: !prev[proj.id] }));
    } else {
      setExpandedFolderIds((prev) => ({ ...prev, [proj.id]: true }));
      onSelectProject(proj.id);
    }
  };

  const openProjectSettings = (proj: ProjectInfo) => {
    if (settingsProjectId === proj.id) {
      setSettingsProjectId(null);
      return;
    }
    setSettingsProjectId(proj.id);
    setRenameValue(proj.name);
    setConfirmingRename(false);
    setSelectedUsedFolder('');
    setNewFolderPath('');
  };

  const handleMount = async (id: string, folderPath: string) => {
    const trimmed = folderPath.trim();
    if (!trimmed) return;
    setMounting(true);
    try {
      await onMountFolder(id, trimmed);
      setSelectedUsedFolder('');
      setNewFolderPath('');
    } finally {
      setMounting(false);
    }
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
            <span className="nav-item-badges">
              <CapabilityBadges summary={globalSummary} />
            </span>
          </button>

          {projects.length === 0 ? (
            <div className="empty-inline">{t.noProjects}</div>
          ) : (
            visibleProjects.map((proj) => {
              const mountedPaths = getProjPaths(proj);
              const isFoldersExpanded =
                expandedFolderIds[proj.id] ?? selectedProjectId === proj.id;
              const isSettingsOpen = settingsProjectId === proj.id;
              const mountedNormSet = new Set(mountedPaths.map((p) => p.toLowerCase()));
              const availableHistory = historyFolders.filter(
                (h) => h.exists && !mountedNormSet.has(h.path.toLowerCase()),
              );

              return (
                <div key={proj.id} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div
                    className={`nav-item ${selectedProjectId === proj.id ? 'active' : ''}`}
                    style={{ paddingRight: 4 }}
                  >
                    <button
                      type="button"
                      onClick={() => handleProjectClick(proj)}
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
                        {isFoldersExpanded ? (
                          <ChevronDown size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
                        ) : (
                          <ChevronRight size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
                        )}
                        {proj.isScheduled ? (
                          <FolderClock size={14} style={{ flexShrink: 0 }} />
                        ) : (
                          <FolderGit2 size={14} style={{ flexShrink: 0 }} />
                        )}
                        <span className="nav-item-text">{proj.name}</span>
                      </span>
                      <span className="nav-item-badges">
                        <CapabilityBadges summary={proj.summary} />
                      </span>
                    </button>
                    {proj.configJsonPath && (
                      <button
                        type="button"
                        className={`btn btn-sm ${isSettingsOpen ? 'btn-primary' : ''}`}
                        style={{ padding: '2px 5px', flexShrink: 0 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          openProjectSettings(proj);
                        }}
                        title={t.projectSettingsTitle}
                        aria-label={t.projectSettingsTitle}
                      >
                        <Settings size={11} />
                      </button>
                    )}
                  </div>

                  {isFoldersExpanded && (
                    <div className="mounted-folder-list">
                      {mountedPaths.length === 0 ? (
                        <div className="mounted-folder-empty">{t.noMountedFolders}</div>
                      ) : (
                        mountedPaths.map((dir) => (
                          <div key={dir} className="mounted-folder-row" title={dir}>
                            <span className="nav-item-label">
                              <Folder size={12} style={{ flexShrink: 0, opacity: 0.75 }} />
                              <span className="nav-item-text">{folderDisplayName(dir)}</span>
                            </span>
                            <CapabilityBadges summary={proj.folderSummaries?.[dir]} />
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {isSettingsOpen && (
                    <div className="project-settings-panel">
                      <div className="project-settings-header">
                        <span>{t.projectSettingsTitle}</span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ padding: '2px 5px' }}
                          onClick={() => setSettingsProjectId(null)}
                          title={t.cancelBtn}
                        >
                          <X size={11} />
                        </button>
                      </div>

                      {/* Rename project */}
                      <div className="project-settings-section">
                        <label className="project-settings-label">{t.renameProjectTitle}</label>
                        <form onSubmit={handleRenameSubmit} className="inline-form">
                          <input
                            className="input"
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
                        </form>
                        {confirmingRename && (
                          <div className="context-banner warn" style={{ margin: '4px 0 0' }}>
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

                      {/* Mounted folders */}
                      <div className="project-settings-section">
                        <label className="project-settings-label">
                          {t.mountedFoldersLabel} ({mountedPaths.length})
                        </label>
                        {mountedPaths.length === 0 ? (
                          <div className="card-meta">{t.noMountedFolders}</div>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            {mountedPaths.map((dir) => (
                              <div key={dir} className="mounted-settings-item">
                                <span className="nav-item-text" title={dir} style={{ flex: 1, minWidth: 0 }}>
                                  {folderDisplayName(dir)}
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  style={{ padding: '2px 6px' }}
                                  onClick={() => void onUnmountFolder(proj.id, dir)}
                                  title={t.unmountBtn}
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Mount used folder */}
                      <div className="project-settings-section">
                        <label className="project-settings-label">{t.mountUsedFolderLabel}</label>
                        <div className="inline-form">
                          <select
                            className="input"
                            value={selectedUsedFolder}
                            onChange={(e) => setSelectedUsedFolder(e.target.value)}
                            disabled={mounting || availableHistory.length === 0}
                          >
                            <option value="">{t.mountUsedFolderPlaceholder}</option>
                            {availableHistory.map((h) => (
                              <option key={h.path} value={h.path}>
                                {h.name} ({h.path})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={mounting || !selectedUsedFolder}
                            onClick={() => void handleMount(proj.id, selectedUsedFolder)}
                          >
                            <FolderPlus size={12} />
                            <span>{t.mountBtn}</span>
                          </button>
                        </div>
                      </div>

                      {/* Mount new folder */}
                      <div className="project-settings-section">
                        <label className="project-settings-label">{t.mountNewFolderLabel}</label>
                        <form
                          className="inline-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleMount(proj.id, newFolderPath);
                          }}
                        >
                          <input
                            className="input"
                            placeholder={t.mountNewFolderPlaceholder}
                            value={newFolderPath}
                            onChange={(e) => setNewFolderPath(e.target.value)}
                            disabled={mounting}
                          />
                          <button
                            type="submit"
                            className="btn btn-primary btn-sm"
                            disabled={mounting || !newFolderPath.trim()}
                          >
                            <FolderPlus size={12} />
                            <span>{t.mountBtn}</span>
                          </button>
                        </form>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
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

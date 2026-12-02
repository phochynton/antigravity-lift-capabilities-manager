import { FolderGit2, Layers, Puzzle, RefreshCw, Server, Settings, Terminal } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyProfile,
  applyUpdate,
  checkForUpdates,
  exportBundle,
  fetchHistoryFolders,
  fetchInitState,
  fetchResources,
  moveMcp,
  movePlugin,
  moveSkill,
  removeHistoryFolder,
  removeMcp,
  removePlugin,
  renameProject,
  rescanProjects,
  saveMcpSecrets,
  saveProfile,
  setSkillInvocationMode,
  subscribeExtensionEvents,
  syncBundle,
  toggleMcp,
  togglePlugin,
  toggleSkill,
  updateSettings,
} from './api';
import {
  applyAppearanceAttributes,
  findCurrentWorkspaceProjectId,
} from './appearance';
import { CommandsTab } from './components/CommandsTab';
import { ContextBudgetBar } from './components/ContextBudgetBar';
import { McpServersTab } from './components/McpServersTab';
import { PluginsTab } from './components/PluginsTab';
import { SettingsTab } from './components/SettingsTab';
import { Sidebar } from './components/Sidebar';
import { SkillsTab } from './components/SkillsTab';
import { SyncRemoteTab } from './components/SyncRemoteTab';
import { detectBrowserLocale, MESSAGES, type SupportedLocale } from './i18n';
import type {
  HistoryFolderEntry,
  HostAppearance,
  LiftProfile,
  LiftSettings,
  McpResource,
  PluginResource,
  ProjectInfo,
  ResourceScope,
  ResourcesResponse,
  SkillResource,
} from './types';

type TabKey = 'skills' | 'plugins' | 'mcps' | 'commands' | 'sync' | 'settings';

export function App() {
  const [locale, setLocale] = useState<SupportedLocale>(() => detectBrowserLocale());
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [profiles, setProfiles] = useState<LiftProfile[]>([]);
  const [activeWorkspacePaths, setActiveWorkspacePaths] = useState<string[]>([]);
  const [historyFolders, setHistoryFolders] = useState<HistoryFolderEntry[]>([]);
  const [hostAppearance, setHostAppearance] = useState<HostAppearance | undefined>(undefined);
  const [settings, setSettings] = useState<LiftSettings>({
    locale: 'auto',
    autoUpdateWeekly: false,
    theme: 'auto',
    fontSize: 'md',
  });
  const [version, setVersion] = useState<string>('0.1.0');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [inspectedFolderPath, setInspectedFolderPath] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('skills');
  const [resources, setResources] = useState<ResourcesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; error?: boolean } | null>(null);

  const prevActiveWorkspaceRef = useRef<string | null>(null);
  const selectedProjectIdRef = useRef<string | null>(null);
  selectedProjectIdRef.current = selectedProjectId;

  const selectedProjectObj = projects.find((p) => p.id === selectedProjectId) ?? null;
  const selectedProject = selectedProjectObj?.path || inspectedFolderPath || null;
  const selectedProjectPaths =
    selectedProjectObj?.paths && selectedProjectObj.paths.length > 0
      ? selectedProjectObj.paths
      : selectedProject
        ? [selectedProject]
        : undefined;
  const isPathlessProject = Boolean(selectedProjectObj && !selectedProjectObj.path);

  const t = MESSAGES[locale];

  const showToast = useCallback((message: string, error = false) => {
    setToast({ message, error });
    setTimeout(() => setToast(null), 3200);
  }, []);

  const loadResources = useCallback(
    async (
      projectPath: string | null,
      projectId: string | null = null,
      projectPaths?: string[],
    ) => {
      const data = await fetchResources(projectPath, projectId, projectPaths);
      setResources(data);
      setLoadError(null);
    },
    [],
  );

  const syncActiveConversationProject = useCallback(async () => {
    try {
      const data = await rescanProjects();
      setProjects(data.projects);
      setProfiles(data.profiles);
      const nextWsPaths =
        data.activeWorkspacePaths ?? (data.activeWorkspace ? [data.activeWorkspace] : []);
      setActiveWorkspacePaths(nextWsPaths);
      const nextActive = data.activeWorkspace ?? null;
      if (nextActive !== prevActiveWorkspaceRef.current) {
        prevActiveWorkspaceRef.current = nextActive;
        const nextId = findCurrentWorkspaceProjectId(data.projects, nextWsPaths, null);
        const matched = nextId ? data.projects.find((p) => p.id === nextId) : undefined;
        setSelectedProjectId(nextId);
        setInspectedFolderPath(null);
        await loadResources(matched?.path || null, nextId, matched?.paths);
        return;
      }
      const currentSelectedId = selectedProjectIdRef.current;
      if (currentSelectedId) {
        const updatedProj = data.projects.find((p) => p.id === currentSelectedId);
        if (updatedProj) {
          setResources((prev) => {
            if (!prev?.projectInfo || prev.projectInfo.name === updatedProj.name) {
              return prev;
            }
            return {
              ...prev,
              projectInfo: { ...prev.projectInfo, name: updatedProj.name },
            };
          });
        }
      }
    } catch {
      // ignore silent background sync errors
    }
  }, [loadResources]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const init = await fetchInitState();
        if (!mounted) return;
        setLocale(init.locale);
        setProjects(init.projects);
        setProfiles(init.profiles);
        const initWsPaths =
          init.activeWorkspacePaths ?? (init.activeWorkspace ? [init.activeWorkspace] : []);
        setActiveWorkspacePaths(initWsPaths);
        if (init.settings) setSettings(init.settings);
        if (init.hostAppearance) setHostAppearance(init.hostAppearance);
        if (init.version) setVersion(init.version);
        if (init.autoUpdateResult?.status === 'updated') {
          showToast(init.autoUpdateResult.message);
        }
        const activeWs = init.activeWorkspace ?? null;
        prevActiveWorkspaceRef.current = activeWs;
        const exactId = findCurrentWorkspaceProjectId(init.projects, initWsPaths, null);
        const matchedActive = exactId
          ? init.projects.find((p) => p.id === exactId)
          : undefined;
        const initialProj = init.hasHostWorkspace
          ? matchedActive ?? null
          : (matchedActive ?? init.projects[0] ?? null);
        const initialId = initialProj?.id ?? null;
        setSelectedProjectId(initialId);
        setInspectedFolderPath(null);
        await loadResources(initialProj?.path || null, initialId, initialProj?.paths);
      } catch (err) {
        if (mounted) {
          const msg = err instanceof Error ? err.message : 'Failed to load Lift panel';
          setLoadError(msg);
          showToast(msg, true);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    const unsub = subscribeExtensionEvents((event, data) => {
      if (event === 'workspaceChange') {
        void syncActiveConversationProject();
      } else if (event === 'projectsUpdated' && Array.isArray(data.projects)) {
        setProjects(data.projects as ProjectInfo[]);
      } else if (
        event === 'localeUpdated' &&
        (data.locale === 'zh-TW' || data.locale === 'zh-CN' || data.locale === 'en')
      ) {
        setLocale(data.locale);
      }
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, [loadResources, showToast, syncActiveConversationProject]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
  }, [locale]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      applyAppearanceAttributes(
        document.documentElement,
        settings.theme ?? 'auto',
        settings.fontSize ?? 'md',
        hostAppearance,
      );
    }
  }, [settings.theme, settings.fontSize, hostAppearance]);

  useEffect(() => {
    if (activeTab !== 'settings') return;
    let cancelled = false;
    fetchHistoryFolders()
      .then((res) => {
        if (!cancelled) setHistoryFolders(res.folders);
      })
      .catch(() => {
        // ignore history fetch failure
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  useEffect(() => {
    const handleFocus = () => {
      void syncActiveConversationProject();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncActiveConversationProject();
      }
    };

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncActiveConversationProject();
      }
    }, 3000);

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [syncActiveConversationProject]);

  const handleSelectProject = async (projectId: string | null) => {
    setSelectedProjectId(projectId);
    setInspectedFolderPath(null);
    const target = projectId ? projects.find((p) => p.id === projectId) : undefined;
    try {
      await loadResources(target?.path || null, projectId, target?.paths);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load resources', true);
    }
  };

  const handleInspectHistoryFolder = async (folderPath: string) => {
    setSelectedProjectId(null);
    setInspectedFolderPath(folderPath);
    try {
      await loadResources(folderPath, null, [folderPath]);
      setActiveTab('skills');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load resources', true);
    }
  };

  const handleRemoveHistoryFolder = async (folderPath: string) => {
    try {
      const res = await removeHistoryFolder(folderPath);
      setHistoryFolders(res.folders);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove history folder', true);
    }
  };

  const handleRenameProject = async (id: string, name: string) => {
    try {
      const data = await renameProject(id, name);
      setProjects(data.projects);
      if (selectedProjectId === data.renamedId) {
        await loadResources(data.renamedPath || null, data.renamedId);
      }
      showToast(t.toastProjectRenamed);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to rename project', true);
    }
  };

  const handleSaveProfile = async () => {
    if (!selectedProject || !selectedProjectObj) {
      showToast(t.noFolderPathHint, true);
      return;
    }
    try {
      const res = await saveProfile({
        projectName: selectedProjectObj.name,
        project: selectedProject,
      });
      const data = await rescanProjects();
      setProfiles(data.profiles);
      showToast(`${t.saveBtn}: ${res.profile.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save profile', true);
    }
  };

  const handleApplyProfile = async (name: string) => {
    if (!selectedProject) {
      showToast(t.noFolderPathHint, true);
      return;
    }
    try {
      await applyProfile({ name, project: selectedProject });
      await loadResources(selectedProject, selectedProjectId);
      showToast(`${t.applyBtn}: ${name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to apply profile', true);
    }
  };

  const handleUpdateSettings = async (patch: Partial<LiftSettings>) => {
    try {
      const res = await updateSettings(patch);
      setSettings(res.settings);
      setLocale(res.locale);
      showToast(t.toastSettingsSaved);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update settings', true);
    }
  };

  const handleCheckUpdate = async () => {
    const res = await checkForUpdates();
    setSettings(res.settings);
    return res.result;
  };

  const handleApplyUpdate = async () => {
    const res = await applyUpdate();
    setSettings(res.settings);
    if (res.result.status === 'updated') {
      showToast(res.result.message);
    }
    return res.result;
  };

  const handleToggleSkill = async (skill: SkillResource) => {
    if (isPathlessProject) {
      showToast(t.noFolderPathHint, true);
      return;
    }
    try {
      await toggleSkill({
        name: skill.name,
        scope: skill.scope,
        project: selectedProject,
        enable: !skill.enabled,
        path: skill.path,
      });
      await loadResources(selectedProject, selectedProjectId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to toggle skill', true);
    }
  };

  const handleChangeInvocationMode = async (
    skill: SkillResource,
    nextMode: 'auto' | 'manual',
  ) => {
    if (isPathlessProject) {
      showToast(t.noFolderPathHint, true);
      return;
    }
    try {
      await setSkillInvocationMode({
        path: skill.path,
        mode: nextMode,
        writable: skill.writable,
      });
      await loadResources(selectedProject, selectedProjectId);
      showToast(`${t.toastModeUpdated}: ${skill.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update skill mode', true);
    }
  };

  const handleTogglePlugin = async (plugin: PluginResource) => {
    if (isPathlessProject) {
      showToast(t.noFolderPathHint, true);
      return;
    }
    try {
      await togglePlugin({
        name: plugin.name,
        path: plugin.path,
        enable: plugin.enabled === false,
      });
      await loadResources(selectedProject, selectedProjectId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to toggle plugin', true);
    }
  };

  const handleRemovePlugin = async (plugin: PluginResource) => {
    if (isPathlessProject) {
      showToast(t.noFolderPathHint, true);
      return;
    }
    try {
      await removePlugin({ name: plugin.name, path: plugin.path });
      await loadResources(selectedProject, selectedProjectId);
      showToast(`${t.toastPluginRemoved}: ${plugin.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove plugin', true);
    }
  };

  const handleToggleMcp = async (mcp: McpResource) => {
    if (isPathlessProject) {
      showToast(t.noFolderPathHint, true);
      return;
    }
    try {
      await toggleMcp({
        name: mcp.name,
        enable: !mcp.enabled,
        configPath: mcp.configPath,
      });
      await loadResources(selectedProject, selectedProjectId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to toggle MCP', true);
    }
  };

  const handleRemoveMcp = async (mcp: McpResource) => {
    if (isPathlessProject) {
      showToast(t.noFolderPathHint, true);
      return;
    }
    try {
      await removeMcp({ name: mcp.name, configPath: mcp.configPath });
      await loadResources(selectedProject, selectedProjectId);
      showToast(`${t.toastMcpRemoved}: ${mcp.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove MCP', true);
    }
  };

  const handleMoveSkill = async (skill: SkillResource, toScope: ResourceScope) => {
    if (isPathlessProject) {
      showToast(t.noFolderPathHint, true);
      return;
    }
    try {
      await moveSkill({
        name: skill.name,
        path: skill.path,
        toScope,
        project: selectedProject,
      });
      await loadResources(selectedProject, selectedProjectId);
      showToast(toScope === 'project' ? t.toastMovedToProject : t.toastMovedToGlobal);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to move skill', true);
    }
  };

  const handleMovePlugin = async (plugin: PluginResource, toScope: ResourceScope) => {
    if (isPathlessProject) {
      showToast(t.noFolderPathHint, true);
      return;
    }
    try {
      await movePlugin({
        name: plugin.name,
        path: plugin.path,
        toScope,
        project: selectedProject,
      });
      await loadResources(selectedProject, selectedProjectId);
      showToast(toScope === 'project' ? t.toastMovedToProject : t.toastMovedToGlobal);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to move plugin', true);
    }
  };

  const handleMoveMcp = async (mcp: McpResource, toScope: ResourceScope) => {
    if (isPathlessProject) {
      showToast(t.noFolderPathHint, true);
      return;
    }
    if (!mcp.configPath) return;
    try {
      await moveMcp({
        name: mcp.name,
        configPath: mcp.configPath,
        toScope,
        project: selectedProject,
      });
      await loadResources(selectedProject, selectedProjectId);
      showToast(toScope === 'project' ? t.toastMovedToProject : t.toastMovedToGlobal);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to move MCP', true);
    }
  };

  const handleSaveSecrets = async (env: Record<string, string>) => {
    if (isPathlessProject) {
      showToast(t.noFolderPathHint, true);
      return;
    }
    try {
      await saveMcpSecrets({ project: selectedProject, env });
      await loadResources(selectedProject, selectedProjectId);
      showToast(t.toastSecretsSaved);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save secrets', true);
    }
  };

  const handleExportBundle = async () => {
    if (!selectedProject) return;
    try {
      await exportBundle({ project: selectedProject });
      await loadResources(selectedProject, selectedProjectId);
      showToast(t.toastBundleExported);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to export bundle', true);
    }
  };

  const handleSyncBundle = async (additive: boolean) => {
    if (!selectedProject) {
      throw new Error('No project selected');
    }
    const res = await syncBundle({
      project: selectedProject,
      additive,
      allowMissingEnv: true,
    });
    await loadResources(selectedProject, selectedProjectId);
    showToast(res.ok ? t.syncComplete : t.syncWarnings, !res.ok);
    return res.report;
  };

  return (
    <div className="panel-layout">
      <Sidebar
        projects={projects}
        selectedProjectId={selectedProjectId}
        activeWorkspacePaths={activeWorkspacePaths}
        t={t}
        onSelectProject={handleSelectProject}
        onRenameProject={handleRenameProject}
      />

      <main className="panel-main">
        {resources?.projectInfo && (
          <div className={`context-banner ${resources.projectInfo.inheritsGlobal ? 'warn' : 'ok'}`}>
            <div className="context-banner-title">
              <FolderGit2 size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
              <span className="nav-item-text" title={resources.projectInfo.name}>
                {resources.projectInfo.name}
              </span>
              <span className="mini-tag" style={{ flexShrink: 0 }}>
                {resources.projectInfo.inheritsGlobal
                  ? t.inheritsGlobalBadge
                  : `${t.projectConfigBadge} (${resources.projectInfo.detectedDirs.join(', ')})`}
              </span>
            </div>
            {(isPathlessProject || resources.projectInfo.inheritsGlobal) && (
              <div className="context-banner-desc">
                {isPathlessProject ? t.noFolderPathHint : t.inheritsGlobalHint}
              </div>
            )}
          </div>
        )}

        <ContextBudgetBar budget={resources?.budget} t={t} />

        <nav className="tabs" role="tablist" aria-label={t.brandSub}>
          <button
            type="button"
            id="tab-skills"
            role="tab"
            aria-selected={activeTab === 'skills'}
            className={`tab-btn ${activeTab === 'skills' ? 'active' : ''}`}
            onClick={() => setActiveTab('skills')}
          >
            <Layers size={13} aria-hidden="true" />
            <span>{t.tabSkills} ({resources?.skills.length ?? 0})</span>
          </button>
          <button
            type="button"
            id="tab-plugins"
            role="tab"
            aria-selected={activeTab === 'plugins'}
            className={`tab-btn ${activeTab === 'plugins' ? 'active' : ''}`}
            onClick={() => setActiveTab('plugins')}
          >
            <Puzzle size={13} aria-hidden="true" />
            <span>{t.tabPlugins} ({resources?.plugins.length ?? 0})</span>
          </button>
          <button
            type="button"
            id="tab-mcps"
            role="tab"
            aria-selected={activeTab === 'mcps'}
            className={`tab-btn ${activeTab === 'mcps' ? 'active' : ''}`}
            onClick={() => setActiveTab('mcps')}
          >
            <Server size={13} aria-hidden="true" />
            <span>{t.tabMcps} ({resources?.mcps.length ?? 0})</span>
          </button>
          <button
            type="button"
            id="tab-commands"
            role="tab"
            aria-selected={activeTab === 'commands'}
            className={`tab-btn ${activeTab === 'commands' ? 'active' : ''}`}
            onClick={() => setActiveTab('commands')}
          >
            <Terminal size={13} aria-hidden="true" />
            <span>{t.tabCommands}</span>
          </button>
          <button
            type="button"
            id="tab-sync"
            role="tab"
            aria-selected={activeTab === 'sync'}
            className={`tab-btn ${activeTab === 'sync' ? 'active' : ''}`}
            onClick={() => setActiveTab('sync')}
          >
            <RefreshCw size={13} aria-hidden="true" />
            <span>{t.tabSync}</span>
          </button>
          <button
            type="button"
            id="tab-settings"
            role="tab"
            aria-selected={activeTab === 'settings'}
            className={`tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <Settings size={13} aria-hidden="true" />
            <span>{t.tabSettings}</span>
          </button>
        </nav>

        <section className="content" role="tabpanel" aria-labelledby={`tab-${activeTab}`}>
          {loadError ? (
            <div className="empty" style={{ color: 'var(--danger)' }}>
              {loadError}
            </div>
          ) : loading || !resources ? (
            <div className="empty">{t.loading}</div>
          ) : activeTab === 'skills' ? (
            <SkillsTab
              skills={resources.skills}
              selectedProject={selectedProject}
              t={t}
              onToggle={handleToggleSkill}
              onChangeInvocationMode={handleChangeInvocationMode}
              onMove={handleMoveSkill}
            />
          ) : activeTab === 'plugins' ? (
            <PluginsTab
              plugins={resources.plugins}
              selectedProject={selectedProject}
              t={t}
              onToggle={handleTogglePlugin}
              onRemove={handleRemovePlugin}
              onMove={handleMovePlugin}
            />
          ) : activeTab === 'mcps' ? (
            <McpServersTab
              mcps={resources.mcps}
              selectedProject={selectedProject}
              t={t}
              onToggle={handleToggleMcp}
              onSaveSecrets={handleSaveSecrets}
              onRemove={handleRemoveMcp}
              onMove={handleMoveMcp}
            />
          ) : activeTab === 'commands' ? (
            <CommandsTab
              selectedProject={selectedProject}
              t={t}
              onRefresh={() => loadResources(selectedProject, selectedProjectId)}
              onNotify={showToast}
            />
          ) : activeTab === 'sync' ? (
            <SyncRemoteTab
              selectedProject={selectedProject}
              selectedProjectName={selectedProjectObj?.name ?? null}
              bundle={resources.bundle}
              profiles={profiles}
              t={t}
              onExportBundle={handleExportBundle}
              onSyncBundle={handleSyncBundle}
              onSaveProfile={handleSaveProfile}
              onApplyProfile={handleApplyProfile}
            />
          ) : (
            <SettingsTab
              settings={settings}
              version={version}
              historyFolders={historyFolders}
              t={t}
              onUpdateSettings={handleUpdateSettings}
              onCheckUpdate={handleCheckUpdate}
              onApplyUpdate={handleApplyUpdate}
              onInspectHistoryFolder={handleInspectHistoryFolder}
              onRemoveHistoryFolder={handleRemoveHistoryFolder}
            />
          )}
        </section>
      </main>

      {toast && (
        <div
          className={`toast ${toast.error ? 'error' : ''}`}
          role="status"
          aria-live="polite"
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}

export default App;

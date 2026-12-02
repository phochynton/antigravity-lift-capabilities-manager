import { FolderGit2, Layers, Puzzle, RefreshCw, Server, Settings, Terminal } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyProfile,
  applyUpdate,
  checkForUpdates,
  exportBundle,
  fetchInitState,
  fetchResources,
  moveMcp,
  movePlugin,
  moveSkill,
  registerProject,
  removeMcp,
  removePlugin,
  removeProject,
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
  const [settings, setSettings] = useState<LiftSettings>({
    locale: 'auto',
    autoUpdateWeekly: false,
  });
  const [version, setVersion] = useState<string>('0.1.0');
  const [selectedProject, setSelectedProject] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('skills');
  const [resources, setResources] = useState<ResourcesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; error?: boolean } | null>(null);

  const prevActiveWorkspaceRef = useRef<string | null>(null);
  const selectedProjectRef = useRef<string | null>(null);
  selectedProjectRef.current = selectedProject;

  const t = MESSAGES[locale];

  const showToast = useCallback((message: string, error = false) => {
    setToast({ message, error });
    setTimeout(() => setToast(null), 3200);
  }, []);

  const loadResources = useCallback(async (project: string | null) => {
    const data = await fetchResources(project);
    setResources(data);
    setLoadError(null);
  }, []);

  const syncActiveConversationProject = useCallback(async () => {
    try {
      const data = await rescanProjects();
      setProjects(data.projects);
      setProfiles(data.profiles);
      const nextActive = data.activeWorkspace ?? null;
      if (nextActive !== prevActiveWorkspaceRef.current) {
        prevActiveWorkspaceRef.current = nextActive;
        setSelectedProject(nextActive);
        await loadResources(nextActive);
        return;
      }
      const currentSelected = selectedProjectRef.current;
      if (currentSelected) {
        const updatedProj = data.projects.find((p) => p.path === currentSelected);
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
        if (init.settings) setSettings(init.settings);
        if (init.version) setVersion(init.version);
        if (init.autoUpdateResult?.status === 'updated') {
          showToast(init.autoUpdateResult.message);
        }
        const activeWs = init.activeWorkspace ?? null;
        prevActiveWorkspaceRef.current = activeWs;
        const initialProject = init.hasHostWorkspace
          ? activeWs
          : (activeWs ?? init.projects[0]?.path ?? null);
        setSelectedProject(initialProject);
        await loadResources(initialProject);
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

  const handleSelectProject = async (project: string | null) => {
    setSelectedProject(project);
    try {
      await loadResources(project);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load resources', true);
    }
  };

  const handleRegisterProject = async (path: string) => {
    try {
      const data = await registerProject(path);
      setProjects(data.projects);
      setSelectedProject(data.registeredPath);
      await loadResources(data.registeredPath);
      showToast(t.toastProjectAdded);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add project', true);
    }
  };

  const handleRenameProject = async (path: string, name: string) => {
    try {
      const data = await renameProject(path, name);
      setProjects(data.projects);
      if (selectedProject === data.renamedPath) {
        await loadResources(data.renamedPath);
      }
      showToast(t.toastProjectRenamed);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to rename project', true);
    }
  };

  const handleRemoveProject = async (path: string) => {
    try {
      const data = await removeProject(path);
      setProjects(data.projects);
      if (selectedProject === data.removedPath) {
        const fallback = data.activeWorkspace ?? null;
        setSelectedProject(fallback);
        await loadResources(fallback);
      }
      showToast(t.toastProjectRemoved);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove project', true);
    }
  };

  const handleSaveProfile = async (name: string) => {
    try {
      await saveProfile({ name, project: selectedProject });
      const data = await rescanProjects();
      setProfiles(data.profiles);
      showToast(`${t.saveBtn}: ${name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save profile', true);
    }
  };

  const handleApplyProfile = async (name: string) => {
    if (!selectedProject) return;
    try {
      await applyProfile({ name, project: selectedProject });
      await loadResources(selectedProject);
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
    try {
      await toggleSkill({
        name: skill.name,
        scope: skill.scope,
        project: selectedProject,
        enable: !skill.enabled,
        path: skill.path,
      });
      await loadResources(selectedProject);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to toggle skill', true);
    }
  };

  const handleChangeInvocationMode = async (
    skill: SkillResource,
    nextMode: 'auto' | 'manual',
  ) => {
    try {
      await setSkillInvocationMode({
        path: skill.path,
        mode: nextMode,
        writable: skill.writable,
      });
      await loadResources(selectedProject);
      showToast(`${t.toastModeUpdated}: ${skill.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update skill mode', true);
    }
  };

  const handleTogglePlugin = async (plugin: PluginResource) => {
    try {
      await togglePlugin({
        name: plugin.name,
        path: plugin.path,
        enable: plugin.enabled === false,
      });
      await loadResources(selectedProject);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to toggle plugin', true);
    }
  };

  const handleRemovePlugin = async (plugin: PluginResource) => {
    try {
      await removePlugin({ name: plugin.name, path: plugin.path });
      await loadResources(selectedProject);
      showToast(`${t.toastPluginRemoved}: ${plugin.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove plugin', true);
    }
  };

  const handleToggleMcp = async (mcp: McpResource) => {
    try {
      await toggleMcp({
        name: mcp.name,
        enable: !mcp.enabled,
        configPath: mcp.configPath,
      });
      await loadResources(selectedProject);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to toggle MCP', true);
    }
  };

  const handleRemoveMcp = async (mcp: McpResource) => {
    try {
      await removeMcp({ name: mcp.name, configPath: mcp.configPath });
      await loadResources(selectedProject);
      showToast(`${t.toastMcpRemoved}: ${mcp.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove MCP', true);
    }
  };

  const handleMoveSkill = async (skill: SkillResource, toScope: ResourceScope) => {
    try {
      await moveSkill({
        name: skill.name,
        path: skill.path,
        toScope,
        project: selectedProject,
      });
      await loadResources(selectedProject);
      showToast(toScope === 'project' ? t.toastMovedToProject : t.toastMovedToGlobal);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to move skill', true);
    }
  };

  const handleMovePlugin = async (plugin: PluginResource, toScope: ResourceScope) => {
    try {
      await movePlugin({
        name: plugin.name,
        path: plugin.path,
        toScope,
        project: selectedProject,
      });
      await loadResources(selectedProject);
      showToast(toScope === 'project' ? t.toastMovedToProject : t.toastMovedToGlobal);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to move plugin', true);
    }
  };

  const handleMoveMcp = async (mcp: McpResource, toScope: ResourceScope) => {
    if (!mcp.configPath) return;
    try {
      await moveMcp({
        name: mcp.name,
        configPath: mcp.configPath,
        toScope,
        project: selectedProject,
      });
      await loadResources(selectedProject);
      showToast(toScope === 'project' ? t.toastMovedToProject : t.toastMovedToGlobal);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to move MCP', true);
    }
  };

  const handleSaveSecrets = async (env: Record<string, string>) => {
    try {
      await saveMcpSecrets({ project: selectedProject, env });
      await loadResources(selectedProject);
      showToast(t.toastSecretsSaved);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save secrets', true);
    }
  };

  const handleExportBundle = async () => {
    if (!selectedProject) return;
    try {
      await exportBundle({ project: selectedProject });
      await loadResources(selectedProject);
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
    await loadResources(selectedProject);
    showToast(res.ok ? t.syncComplete : t.syncWarnings, !res.ok);
    return res.report;
  };

  return (
    <div className="panel-layout">
      <Sidebar
        projects={projects}
        profiles={profiles}
        selectedProject={selectedProject}
        t={t}
        onSelectProject={handleSelectProject}
        onRegisterProject={handleRegisterProject}
        onRenameProject={handleRenameProject}
        onRemoveProject={handleRemoveProject}
        onSaveProfile={handleSaveProfile}
        onApplyProfile={handleApplyProfile}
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
            {resources.projectInfo.inheritsGlobal && (
              <div className="context-banner-desc">{t.inheritsGlobalHint}</div>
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
              onRefresh={() => loadResources(selectedProject)}
              onNotify={showToast}
            />
          ) : activeTab === 'sync' ? (
            <SyncRemoteTab
              selectedProject={selectedProject}
              bundle={resources.bundle}
              t={t}
              onExportBundle={handleExportBundle}
              onSyncBundle={handleSyncBundle}
            />
          ) : (
            <SettingsTab
              settings={settings}
              version={version}
              t={t}
              onUpdateSettings={handleUpdateSettings}
              onCheckUpdate={handleCheckUpdate}
              onApplyUpdate={handleApplyUpdate}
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

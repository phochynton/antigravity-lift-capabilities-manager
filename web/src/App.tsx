import { AlertTriangle, FolderGit2, Layers, Puzzle, RefreshCw, Server, Settings, Terminal, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyProfile,
  applyUpdate,
  checkForUpdates,
  deleteProfile,
  exportBundle,
  fetchHistoryFolders,
  fetchInitState,
  fetchResources,
  fetchRevision,
  isSidecarHost,
  mountProjectFolder,
  moveMcp,
  movePlugin,
  moveSkill,
  removeHistoryFolder,
  removeMcp,
  removePlugin,
  renameProject,
  rescanProjects,
  resolveProjectConflict,
  saveMcpSecrets,
  saveProfile,
  setSkillInvocationMode,
  subscribeExtensionEvents,
  syncBundle,
  syncWorktreeFromMain,
  toggleMcp,
  togglePlugin,
  toggleSkill,
  unblockPluginGlobal,
  unmountProjectFolder,
  updateSettings,
} from './api';
import { applyAppearanceAttributes } from './appearance';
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
  CapabilitySummary,
  FolderConflictItem,
  GlobalConflictItem,
  HistoryFolderEntry,
  HostAppearance,
  LiftProfile,
  LiftSettings,
  McpResource,
  PluginResource,
  ProjectInfo,
  ResourceScope,
  ResourcesResponse,
  RuntimeEnvironment,
  SkillResource,
} from './types';

type TabKey = 'skills' | 'plugins' | 'mcps' | 'commands' | 'sync' | 'settings';

export function App() {
  const [locale, setLocale] = useState<SupportedLocale>(() => detectBrowserLocale());
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [globalSummary, setGlobalSummary] = useState<CapabilitySummary | undefined>(undefined);
  const [profiles, setProfiles] = useState<LiftProfile[]>([]);
  const [historyFolders, setHistoryFolders] = useState<HistoryFolderEntry[]>([]);
  const [globalConflicts, setGlobalConflicts] = useState<GlobalConflictItem[]>([]);
  const [folderConflicts, setFolderConflicts] = useState<FolderConflictItem[]>([]);
  const [hostAppearance, setHostAppearance] = useState<HostAppearance | undefined>(undefined);
  const [runtimeEnvironment, setRuntimeEnvironment] = useState<RuntimeEnvironment | undefined>(
    undefined,
  );
  const [settings, setSettings] = useState<LiftSettings>({
    locale: 'auto',
    autoUpdateWeekly: false,
    theme: 'auto',
    fontSize: 'md',
  });
  const [version, setVersion] = useState<string>('1.0.0');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [inspectedFolderPath, setInspectedFolderPath] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('skills');
  const [resources, setResources] = useState<ResourcesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; error?: boolean } | null>(null);

  const selectedProjectIdRef = useRef<string | null>(null);
  selectedProjectIdRef.current = selectedProjectId;
  const lastRevisionRef = useRef<string | undefined>(undefined);
  const selectedProjectRef = useRef<string | null>(null);
  const selectedProjectPathsRef = useRef<string[] | undefined>(undefined);

  const selectedProjectObj = projects.find((p) => p.id === selectedProjectId) ?? null;
  const selectedProject = selectedProjectObj?.path || inspectedFolderPath || null;
  selectedProjectRef.current = selectedProject;
  selectedProjectPathsRef.current =
    selectedProjectObj?.paths ?? (inspectedFolderPath ? [inspectedFolderPath] : undefined);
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

  const syncProjectsInBackground = useCallback(async () => {
    try {
      const data = await rescanProjects();
      setProjects(data.projects);
      if (data.globalSummary) setGlobalSummary(data.globalSummary);
      setProfiles(data.profiles);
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
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const init = await fetchInitState();
        if (!mounted) return;
        setLocale(init.locale);
        setProjects(init.projects);
        if (init.globalSummary) setGlobalSummary(init.globalSummary);
        setProfiles(init.profiles);
        if (init.settings) setSettings(init.settings);
        if (init.hostAppearance) setHostAppearance(init.hostAppearance);
        if (init.runtimeEnvironment) setRuntimeEnvironment(init.runtimeEnvironment);
        if (init.version) setVersion(init.version);
        if (init.autoUpdateResult?.status === 'updated') {
          showToast(init.autoUpdateResult.message);
          window.setTimeout(() => window.location.reload(), 1500);
        }
        setSelectedProjectId(null);
        setInspectedFolderPath(null);
        await loadResources(null, null);
        fetchHistoryFolders()
          .then((histRes) => {
            if (mounted) setHistoryFolders(histRes.folders);
          })
          .catch(() => {});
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
        void syncProjectsInBackground();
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
  }, [loadResources, showToast, syncProjectsInBackground]);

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
    const refreshActiveView = async () => {
      await syncProjectsInBackground();
      try {
        await loadResources(
          selectedProjectRef.current,
          selectedProjectIdRef.current,
          selectedProjectPathsRef.current,
        );
      } catch {
        // ignore silent background resource refresh errors
      }
    };

    const checkRevisionAndSync = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const rev = await fetchRevision({
          revision: lastRevisionRef.current,
          project: selectedProjectRef.current,
        });
        if (!rev.unchanged) {
          lastRevisionRef.current = rev.revision;
          await refreshActiveView();
        }
      } catch {
        // ignore silent revision check errors
      }
    };

    const handleFocus = () => {
      void checkRevisionAndSync();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkRevisionAndSync();
      }
    };

    const revisionTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkRevisionAndSync();
      }
    }, 5000);

    const fallbackTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncProjectsInBackground();
      }
    }, 30_000);

    let eventSource: EventSource | null = null;
    if (!isSidecarHost() && typeof EventSource !== 'undefined') {
      try {
        eventSource = new EventSource('/events');
        eventSource.addEventListener('refresh', () => {
          void refreshActiveView();
        });
      } catch {
        eventSource = null;
      }
    }

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(revisionTimer);
      window.clearInterval(fallbackTimer);
      if (eventSource) {
        eventSource.close();
      }
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [loadResources, syncProjectsInBackground]);

  const handleSelectProject = async (projectId: string | null) => {
    setSelectedProjectId(projectId);
    setInspectedFolderPath(null);
    setGlobalConflicts([]);
    setFolderConflicts([]);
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
      if (data.globalSummary) setGlobalSummary(data.globalSummary);
      if (selectedProjectId === data.renamedId) {
        await loadResources(data.renamedPath || null, data.renamedId);
      }
      showToast(t.toastProjectRenamed);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to rename project', true);
    }
  };

  const refreshSelectedProjectResources = async (nextProjects: ProjectInfo[]) => {
    const currentId = selectedProjectIdRef.current;
    if (currentId) {
      const matched = nextProjects.find((p) => p.id === currentId);
      await loadResources(matched?.path || null, currentId, matched?.paths);
    } else {
      await loadResources(inspectedFolderPath, null, inspectedFolderPath ? [inspectedFolderPath] : undefined);
    }
  };

  const handleMountFolder = async (id: string, folderPath: string) => {
    try {
      const data = await mountProjectFolder(id, folderPath);
      setProjects(data.projects);
      if (data.globalSummary) setGlobalSummary(data.globalSummary);
      if (data.globalConflicts.length > 0) {
        setGlobalConflicts((prev) => [...prev, ...data.globalConflicts]);
      }
      if (data.folderConflicts.length > 0) {
        setFolderConflicts((prev) => [...prev, ...data.folderConflicts]);
      }
      fetchHistoryFolders()
        .then((res) => setHistoryFolders(res.folders))
        .catch(() => {});
      await refreshSelectedProjectResources(data.projects);
      showToast(t.toastFolderMounted);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to mount folder', true);
    }
  };

  const handleUnmountFolder = async (id: string, folderPath: string) => {
    try {
      const data = await unmountProjectFolder(id, folderPath);
      setProjects(data.projects);
      if (data.globalSummary) setGlobalSummary(data.globalSummary);
      await refreshSelectedProjectResources(data.projects);
      showToast(t.toastFolderUnmounted);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to unmount folder', true);
    }
  };

  const handlePromoteToGlobal = async (conflict: GlobalConflictItem) => {
    try {
      const data = await resolveProjectConflict({
        action: 'promoteToGlobal',
        kind: conflict.kind,
        name: conflict.name,
        folderPath: conflict.folderPath,
      });
      setProjects(data.projects);
      if (data.globalSummary) setGlobalSummary(data.globalSummary);
      setGlobalConflicts((prev) =>
        prev.filter(
          (c) =>
            !(
              c.kind === conflict.kind &&
              c.name === conflict.name &&
              c.folderPath === conflict.folderPath
            ),
        ),
      );
      await refreshSelectedProjectResources(data.projects);
      showToast(t.toastMovedToGlobal);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to move to global', true);
    }
  };

  const handleResolveFolderConflict = async (
    conflict: FolderConflictItem,
    keep: 'existing' | 'incoming',
  ) => {
    const loser = keep === 'existing' ? conflict.incoming : conflict.existing;
    try {
      const data = await resolveProjectConflict({
        action: 'keepFolder',
        kind: conflict.kind,
        name: conflict.name,
        loser,
      });
      setProjects(data.projects);
      if (data.globalSummary) setGlobalSummary(data.globalSummary);
      setFolderConflicts((prev) =>
        prev.filter(
          (c) =>
            !(
              c.kind === conflict.kind &&
              c.name === conflict.name &&
              c.existing.folderPath === conflict.existing.folderPath &&
              c.incoming.folderPath === conflict.incoming.folderPath
            ),
        ),
      );
      await refreshSelectedProjectResources(data.projects);
      showToast(t.toastConflictResolved);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to resolve conflict', true);
    }
  };

  const handleSaveProfile = async (opts?: { name?: string; description?: string }) => {
    if (!selectedProject || !selectedProjectObj) {
      showToast(t.noFolderPathHint, true);
      return;
    }
    try {
      const res = await saveProfile({
        name: opts?.name,
        projectName: selectedProjectObj.name,
        description: opts?.description,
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
      return undefined;
    }
    try {
      const res = await applyProfile({ name, project: selectedProject });
      await loadResources(selectedProject, selectedProjectId);
      void syncProjectsInBackground();
      const addedCount = res.report?.added.length ?? 0;
      showToast(`${t.applyBtn}: ${name} (+${addedCount})`);
      return res.report;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to apply profile', true);
      return undefined;
    }
  };

  const handleSyncFromMain = async () => {
    if (!selectedProject) {
      showToast(t.noFolderPathHint, true);
      return undefined;
    }
    try {
      const res = await syncWorktreeFromMain({ project: selectedProject });
      await loadResources(selectedProject, selectedProjectId);
      void syncProjectsInBackground();
      showToast(`${t.syncFromMainTitle}: +${res.report.added.length}`);
      return res.report;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to sync from main repo', true);
      return undefined;
    }
  };

  const handleUnblockPluginGlobal = async (plugin: { name: string }) => {
    try {
      await unblockPluginGlobal({ name: plugin.name });
      await loadResources(selectedProject, selectedProjectId);
      showToast(`${t.unblockGlobalBtn}: ${plugin.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to unblock plugin', true);
    }
  };

  const handleDeleteProfile = async (name: string) => {
    try {
      await deleteProfile({ name });
      const data = await rescanProjects();
      setProfiles(data.profiles);
      showToast(`${t.toastProfileDeleted}: ${name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete profile', true);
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
      window.setTimeout(() => window.location.reload(), 1500);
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
      void syncProjectsInBackground();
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
        writable: skill.canSwitchMode ? true : skill.writable,
      });
      await loadResources(selectedProject, selectedProjectId);
      void syncProjectsInBackground();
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
      void syncProjectsInBackground();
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
      void syncProjectsInBackground();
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
      void syncProjectsInBackground();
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
      void syncProjectsInBackground();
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
      void syncProjectsInBackground();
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
      void syncProjectsInBackground();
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
      void syncProjectsInBackground();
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
        globalSummary={globalSummary}
        historyFolders={historyFolders}
        selectedProjectId={selectedProjectId}
        t={t}
        onSelectProject={handleSelectProject}
        onRenameProject={handleRenameProject}
        onMountFolder={handleMountFolder}
        onUnmountFolder={handleUnmountFolder}
      />

      <main className="panel-main">
        {globalConflicts.length > 0 && (
          <div className="context-banner warn" style={{ margin: '8px 12px 0' }}>
            <div className="context-banner-title" style={{ justifyContent: 'space-between' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                <span>{t.globalConflictNotice}</span>
              </span>
              <button
                type="button"
                className="btn btn-sm"
                style={{ padding: '2px 5px' }}
                onClick={() => setGlobalConflicts([])}
                title={t.cancelBtn}
              >
                <X size={11} />
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
              {globalConflicts.map((c) => (
                <div
                  key={`${c.kind}:${c.name}:${c.folderPath}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <span>
                    <strong>[{c.kind.toUpperCase()}] {c.name}</strong>
                    {c.folderVersion && (
                      <span className="card-meta" style={{ marginLeft: 6 }}>
                        ({c.folderVersion} vs Global {c.globalVersion ?? '—'})
                      </span>
                    )}
                  </span>
                  {c.newerInFolder && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void handlePromoteToGlobal(c)}
                    >
                      {t.promoteToGlobalBtn}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {folderConflicts.length > 0 && (
          <div className="context-banner warn" style={{ margin: '8px 12px 0' }}>
            <div className="context-banner-title">
              <AlertTriangle size={14} style={{ flexShrink: 0 }} />
              <span>{t.folderConflictTitle}</span>
            </div>
            <div className="context-banner-desc">{t.folderConflictDesc}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
              {folderConflicts.map((c) => (
                <div
                  key={`${c.kind}:${c.name}:${c.existing.folderPath}:${c.incoming.folderPath}`}
                  className="conflict-card"
                >
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>
                    [{c.kind.toUpperCase()}] {c.name}
                  </div>
                  <div className="conflict-options">
                    <div className="conflict-option">
                      <div className="card-meta" title={c.existing.folderPath}>
                        {c.existing.folderPath}
                      </div>
                      <div className="card-meta">
                        {t.versionLabel}: {c.existing.version ?? '—'}
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleResolveFolderConflict(c, 'existing')}
                      >
                        {t.keepExistingBtn}
                      </button>
                    </div>
                    <div className="conflict-option">
                      <div className="card-meta" title={c.incoming.folderPath}>
                        {c.incoming.folderPath}
                      </div>
                      <div className="card-meta">
                        {t.versionLabel}: {c.incoming.version ?? '—'}
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void handleResolveFolderConflict(c, 'incoming')}
                      >
                        {t.keepIncomingBtn}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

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
            <div className="empty" style={{ color: 'var(--lift-danger)' }}>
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
              onUnblockGlobal={handleUnblockPluginGlobal}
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
              projectInfo={resources.projectInfo}
              bundle={resources.bundle}
              profiles={profiles}
              t={t}
              onExportBundle={handleExportBundle}
              onSyncBundle={handleSyncBundle}
              onSaveProfile={handleSaveProfile}
              onApplyProfile={handleApplyProfile}
              onSyncFromMain={handleSyncFromMain}
              onDeleteProfile={handleDeleteProfile}
            />
          ) : (
            <SettingsTab
              settings={settings}
              hostAppearance={hostAppearance}
              runtimeEnvironment={runtimeEnvironment}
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

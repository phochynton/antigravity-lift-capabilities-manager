import { Globe, Layers, Puzzle, RefreshCw, Server } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  applyProfile,
  exportBundle,
  fetchInitState,
  fetchResources,
  registerProject,
  rescanProjects,
  saveMcpSecrets,
  saveProfile,
  setLocaleSetting,
  setSkillInvocationMode,
  subscribeExtensionEvents,
  syncBundle,
  toggleMcp,
  toggleSkill,
} from './api';
import { McpServersTab } from './components/McpServersTab';
import { PluginsTab } from './components/PluginsTab';
import { Sidebar } from './components/Sidebar';
import { SkillsTab } from './components/SkillsTab';
import { SyncRemoteTab } from './components/SyncRemoteTab';
import { detectBrowserLocale, MESSAGES, type SupportedLocale } from './i18n';
import type {
  LiftProfile,
  McpResource,
  ProjectInfo,
  ResourcesResponse,
  SkillResource,
} from './types';

type TabKey = 'skills' | 'plugins' | 'mcps' | 'sync';

export function App() {
  const [locale, setLocale] = useState<SupportedLocale>(() => detectBrowserLocale());
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [profiles, setProfiles] = useState<LiftProfile[]>([]);
  const [selectedProject, setSelectedProject] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('skills');
  const [resources, setResources] = useState<ResourcesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; error?: boolean } | null>(null);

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

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const init = await fetchInitState();
        if (!mounted) return;
        setLocale(init.locale);
        setProjects(init.projects);
        setProfiles(init.profiles);
        const initialProject = init.activeWorkspace ?? init.projects[0]?.path ?? null;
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
      if (event === 'projectsUpdated' && Array.isArray(data.projects)) {
        setProjects(data.projects as ProjectInfo[]);
      } else if (event === 'localeUpdated' && (data.locale === 'zh-TW' || data.locale === 'en')) {
        setLocale(data.locale);
      }
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, [loadResources, showToast]);

  const handleSelectProject = async (project: string | null) => {
    setSelectedProject(project);
    try {
      await loadResources(project);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load resources', true);
    }
  };

  const handleRescanProjects = async () => {
    try {
      const data = await rescanProjects();
      setProjects(data.projects);
      setProfiles(data.profiles);
      showToast(t.toastProjectsRescanned);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Scan failed', true);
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

  const handleChangeLocale = async (nextLocale: SupportedLocale) => {
    setLocale(nextLocale);
    try {
      await setLocaleSetting(nextLocale);
    } catch {
      // Ignore if running in standalone preview
    }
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

  const handleToggleMcp = async (mcp: McpResource) => {
    try {
      await toggleMcp({ name: mcp.name, enable: !mcp.enabled });
      await loadResources(selectedProject);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to toggle MCP', true);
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
        locale={locale}
        t={t}
        onSelectProject={handleSelectProject}
        onRescanProjects={handleRescanProjects}
        onRegisterProject={handleRegisterProject}
        onSaveProfile={handleSaveProfile}
        onApplyProfile={handleApplyProfile}
        onChangeLocale={handleChangeLocale}
      />

      <main className="panel-main">
        {resources?.projectInfo && (
          <div className={`context-banner ${resources.projectInfo.inheritsGlobal ? 'warn' : 'ok'}`}>
            <div className="context-banner-title">
              <Globe size={13} />
              <span>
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

        <nav className="tabs">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'skills' ? 'active' : ''}`}
            onClick={() => setActiveTab('skills')}
          >
            <Layers size={13} />
            {t.tabSkills} ({resources?.skills.length ?? 0})
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'plugins' ? 'active' : ''}`}
            onClick={() => setActiveTab('plugins')}
          >
            <Puzzle size={13} />
            {t.tabPlugins} ({resources?.plugins.length ?? 0})
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'mcps' ? 'active' : ''}`}
            onClick={() => setActiveTab('mcps')}
          >
            <Server size={13} />
            {t.tabMcps} ({resources?.mcps.length ?? 0})
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'sync' ? 'active' : ''}`}
            onClick={() => setActiveTab('sync')}
          >
            <RefreshCw size={13} />
            {t.tabSync}
          </button>
        </nav>

        <section className="content">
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
            />
          ) : activeTab === 'plugins' ? (
            <PluginsTab plugins={resources.plugins} t={t} />
          ) : activeTab === 'mcps' ? (
            <McpServersTab
              mcps={resources.mcps}
              t={t}
              onToggle={handleToggleMcp}
              onSaveSecrets={handleSaveSecrets}
            />
          ) : (
            <SyncRemoteTab
              selectedProject={selectedProject}
              bundle={resources.bundle}
              t={t}
              onExportBundle={handleExportBundle}
              onSyncBundle={handleSyncBundle}
            />
          )}
        </section>
      </main>

      {toast && (
        <div className={`toast ${toast.error ? 'error' : ''}`}>
          {toast.message}
        </div>
      )}
    </div>
  );
}

export default App;

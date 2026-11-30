import { Layers, Puzzle, RefreshCw, Server } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  applyProfile,
  exportBundle,
  fetchProjects,
  fetchResources,
  registerProject,
  saveMcpSecrets,
  saveProfile,
  syncBundle,
  toggleMcp,
  toggleSkill,
} from './api';
import { McpServersTab } from './components/McpServersTab';
import { PluginsTab } from './components/PluginsTab';
import { Sidebar } from './components/Sidebar';
import { SkillsTab } from './components/SkillsTab';
import { SyncRemoteTab } from './components/SyncRemoteTab';
import type {
  LiftProfile,
  McpResource,
  ResourcesResponse,
  SkillResource,
} from './types';

type TabKey = 'skills' | 'plugins' | 'mcps' | 'sync';

export function App() {
  const [projects, setProjects] = useState<string[]>([]);
  const [profiles, setProfiles] = useState<LiftProfile[]>([]);
  const [selectedProject, setSelectedProject] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('skills');
  const [resources, setResources] = useState<ResourcesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ message: string; error?: boolean } | null>(
    null,
  );

  const showToast = useCallback((message: string, error = false) => {
    setToast({ message, error });
    setTimeout(() => setToast(null), 3200);
  }, []);

  const loadSidebar = useCallback(async () => {
    const data = await fetchProjects();
    setProjects(data.projects);
    setProfiles(data.profiles);
    return data.projects;
  }, []);

  const loadResources = useCallback(async (project: string | null) => {
    const data = await fetchResources(project);
    setResources(data);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const projs = await loadSidebar();
        const initialProject = projs[0] ?? null;
        if (mounted) {
          setSelectedProject(initialProject);
          await loadResources(initialProject);
        }
      } catch (err) {
        if (mounted) {
          showToast(
            err instanceof Error ? err.message : 'Failed to load dashboard',
            true,
          );
        }
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [loadResources, loadSidebar, showToast]);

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
      setSelectedProject(path);
      await loadResources(path);
      showToast('Project registered');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to register project', true);
    }
  };

  const handleSaveProfile = async (name: string) => {
    try {
      await saveProfile({ name, project: selectedProject });
      await loadSidebar();
      showToast(`Saved profile "${name}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save profile', true);
    }
  };

  const handleApplyProfile = async (name: string) => {
    if (!selectedProject) return;
    try {
      await applyProfile({ name, project: selectedProject });
      await loadResources(selectedProject);
      showToast(`Applied profile "${name}" to project bundle`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to apply profile', true);
    }
  };

  const handleToggleSkill = async (skill: SkillResource) => {
    try {
      await toggleSkill({
        name: skill.name,
        scope: skill.scope,
        project: selectedProject,
        enable: !skill.enabled,
      });
      await loadResources(selectedProject);
      showToast(
        skill.enabled
          ? `Stashed "${skill.name}" to ~/.lift/disabled/skills`
          : `Restored "${skill.name}"`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to toggle skill', true);
    }
  };

  const handleToggleMcp = async (mcp: McpResource) => {
    try {
      await toggleMcp({ name: mcp.name, enable: !mcp.enabled });
      await loadResources(selectedProject);
      showToast(
        mcp.enabled
          ? `Stashed "${mcp.name}" to ~/.lift/disabled/mcps`
          : `Restored "${mcp.name}"`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to toggle MCP', true);
    }
  };

  const handleSaveSecrets = async (env: Record<string, string>) => {
    try {
      await saveMcpSecrets({ project: selectedProject, env });
      await loadResources(selectedProject);
      showToast('Secrets saved to ~/.lift/secrets.local.json');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save secrets', true);
    }
  };

  const handleExportBundle = async () => {
    if (!selectedProject) return;
    try {
      await exportBundle({ project: selectedProject });
      await loadResources(selectedProject);
      showToast('Exported .antigravity/bundle.json');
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
    showToast(res.ok ? 'Sync completed' : 'Sync completed with warnings', !res.ok);
    return res.report;
  };

  return (
    <div className="layout">
      <Sidebar
        projects={projects}
        profiles={profiles}
        selectedProject={selectedProject}
        onSelectProject={handleSelectProject}
        onRegisterProject={handleRegisterProject}
        onSaveProfile={handleSaveProfile}
        onApplyProfile={handleApplyProfile}
      />

      <main className="main">
        <header className="topbar">
          <div className="topbar-header">
            <div>
              <h1 className="context-title">
                {selectedProject
                  ? selectedProject.split('/').filter(Boolean).pop() ?? selectedProject
                  : 'Global Scope'}
              </h1>
              <div className="context-path">
                {selectedProject ?? '~/.gemini'}
              </div>
            </div>
          </div>

          <nav className="tabs">
            <button
              type="button"
              className={`tab-btn ${activeTab === 'skills' ? 'active' : ''}`}
              onClick={() => setActiveTab('skills')}
            >
              <Layers size={15} />
              Skills ({resources?.skills.length ?? 0})
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'plugins' ? 'active' : ''}`}
              onClick={() => setActiveTab('plugins')}
            >
              <Puzzle size={15} />
              Plugins ({resources?.plugins.length ?? 0})
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'mcps' ? 'active' : ''}`}
              onClick={() => setActiveTab('mcps')}
            >
              <Server size={15} />
              MCP Servers ({resources?.mcps.length ?? 0})
            </button>
            <button
              type="button"
              className={`tab-btn ${activeTab === 'sync' ? 'active' : ''}`}
              onClick={() => setActiveTab('sync')}
            >
              <RefreshCw size={15} />
              Sync & Remote
            </button>
          </nav>
        </header>

        <section className="content">
          {loading || !resources ? (
            <div className="empty">Loading Lift dashboard…</div>
          ) : activeTab === 'skills' ? (
            <SkillsTab
              skills={resources.skills}
              selectedProject={selectedProject}
              onToggle={handleToggleSkill}
            />
          ) : activeTab === 'plugins' ? (
            <PluginsTab plugins={resources.plugins} />
          ) : activeTab === 'mcps' ? (
            <McpServersTab
              mcps={resources.mcps}
              onToggle={handleToggleMcp}
              onSaveSecrets={handleSaveSecrets}
            />
          ) : (
            <SyncRemoteTab
              selectedProject={selectedProject}
              bundle={resources.bundle}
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

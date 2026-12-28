import {
  Activity,
  AlertTriangle,
  ExternalLink,
  Layers,
  Radio,
  RefreshCw,
  Server,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchConversationTelemetry,
  fetchInitState,
  fetchResources,
  fetchRevision,
  getSidecarConversationId,
  isSidecarHost,
  openFileInHost,
  setSkillInvocationMode,
  subscribeExtensionEvents,
  toggleMcp,
  toggleSkill,
} from '../api';
import { applyAppearanceAttributes } from '../appearance';
import { detectBrowserLocale, MESSAGES, type SupportedLocale } from '../i18n';
import { resolveDisplayConversationId } from '../routing';
import type {
  ConversationTelemetry,
  HostAppearance,
  LiftSettings,
  McpResource,
  ResourcesResponse,
  SkillResource,
} from '../types';

function formatTokenK(tokens: number): string {
  if (tokens < 1000) return String(Math.round(tokens));
  const floored = Math.floor(tokens / 100) / 10;
  return Number.isInteger(floored) ? `${floored}K` : `${floored.toFixed(1)}K`;
}

function truncateId(id: string, maxLen = 18): string {
  if (id.length <= maxLen) return id;
  return `${id.slice(0, maxLen - 1)}…`;
}

export function AuxQuickPane() {
  const [locale, setLocale] = useState<SupportedLocale>(() => detectBrowserLocale());
  const [settings, setSettings] = useState<LiftSettings>({
    locale: 'auto',
    autoUpdateWeekly: false,
    theme: 'auto',
    fontSize: 'md',
  });
  const [hostAppearance, setHostAppearance] = useState<HostAppearance | undefined>(undefined);
  const [activeProjectPath, setActiveProjectPath] = useState<string | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeProjectPaths, setActiveProjectPaths] = useState<string[] | undefined>(undefined);
  const [displayConversationId, setDisplayConversationId] = useState<string | undefined>(undefined);
  const [resources, setResources] = useState<ResourcesResponse | null>(null);
  const [telemetry, setTelemetry] = useState<ConversationTelemetry | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmGlobalDisableKey, setConfirmGlobalDisableKey] = useState<string | null>(null);
  const [confirmPluginManualKey, setConfirmPluginManualKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; error?: boolean } | null>(null);

  const lastRevisionRef = useRef<string | undefined>(undefined);
  const activeProjectPathRef = useRef<string | null>(null);
  activeProjectPathRef.current = activeProjectPath;
  const activeProjectIdRef = useRef<string | null>(null);
  activeProjectIdRef.current = activeProjectId;
  const activeProjectPathsRef = useRef<string[] | undefined>(undefined);
  activeProjectPathsRef.current = activeProjectPaths;
  const displayConvIdRef = useRef<string | undefined>(undefined);
  displayConvIdRef.current = displayConversationId;

  const sidecarHost = isSidecarHost();
  const t = MESSAGES[locale];

  const showToast = useCallback((message: string, error = false) => {
    setToast({ message, error });
    window.setTimeout(() => setToast(null), 2800);
  }, []);

  const loadData = useCallback(
    async (
      projectPath: string | null,
      projectId: string | null,
      projectPaths?: string[],
      convId?: string,
    ) => {
      const [resData, telData] = await Promise.all([
        fetchResources(projectPath, projectId, projectPaths),
        convId
          ? fetchConversationTelemetry({ conversationId: convId }).catch(() => null)
          : Promise.resolve(null),
      ]);
      setResources(resData);
      if (telData?.telemetry) {
        setTelemetry(telData.telemetry);
      } else if (!convId) {
        setTelemetry(null);
      }
    },
    [],
  );

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadData(
        activeProjectPathRef.current,
        activeProjectIdRef.current,
        activeProjectPathsRef.current,
        displayConvIdRef.current,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to refresh', true);
    } finally {
      setRefreshing(false);
    }
  }, [loadData, showToast]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [init, sidecarConvId] = await Promise.all([
          fetchInitState(),
          getSidecarConversationId(),
        ]);
        if (!mounted) return;
        setLocale(init.locale);
        if (init.settings) setSettings(init.settings);
        if (init.hostAppearance) setHostAppearance(init.hostAppearance);

        const search = typeof window !== 'undefined' ? window.location.search : '';
        const convId = resolveDisplayConversationId(
          init.hostConversationId,
          sidecarConvId,
          search,
        );
        setDisplayConversationId(convId);

        const activeProj =
          init.activeWorkspace
            ? init.projects.find(
                (p) =>
                  p.path === init.activeWorkspace ||
                  (Array.isArray(p.paths) && p.paths.includes(init.activeWorkspace!)),
              ) ?? null
            : null;
        const projPath = activeProj?.path ?? init.activeWorkspace ?? null;
        const projId = activeProj?.id ?? null;
        const projPaths = activeProj?.paths ?? init.activeWorkspacePaths;

        setActiveProjectPath(projPath);
        setActiveProjectId(projId);
        setActiveProjectPaths(projPaths);

        await loadData(projPath, projId, projPaths, convId);
        const rev = await fetchRevision({ project: projPath }).catch(() => null);
        if (mounted && rev?.revision) {
          lastRevisionRef.current = rev.revision;
        }
      } catch (err) {
        if (mounted) {
          showToast(err instanceof Error ? err.message : 'Failed to load Quick Pane', true);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    const unsub = subscribeExtensionEvents((event) => {
      if (event === 'workspaceChange') {
        void refreshAll();
      }
    });

    return () => {
      mounted = false;
      unsub();
    };
  }, [loadData, refreshAll, showToast]);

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
    const checkRevision = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const rev = await fetchRevision({
          revision: lastRevisionRef.current,
          project: activeProjectPathRef.current,
        });
        if (!rev.unchanged) {
          lastRevisionRef.current = rev.revision;
          await loadData(
            activeProjectPathRef.current,
            activeProjectIdRef.current,
            activeProjectPathsRef.current,
            displayConvIdRef.current,
          );
        }
      } catch {
        // ignore background revision poll errors
      }
    };

    const revTimer = window.setInterval(() => {
      void checkRevision();
    }, 5000);

    const fallbackTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadData(
          activeProjectPathRef.current,
          activeProjectIdRef.current,
          activeProjectPathsRef.current,
          displayConvIdRef.current,
        ).catch(() => {});
      }
    }, 30_000);

    let eventSource: EventSource | null = null;
    if (!sidecarHost && typeof EventSource !== 'undefined') {
      try {
        eventSource = new EventSource('/events');
        eventSource.addEventListener('refresh', () => {
          void loadData(
            activeProjectPathRef.current,
            activeProjectIdRef.current,
            activeProjectPathsRef.current,
            displayConvIdRef.current,
          ).catch(() => {});
        });
      } catch {
        eventSource = null;
      }
    }

    return () => {
      window.clearInterval(revTimer);
      window.clearInterval(fallbackTimer);
      if (eventSource) {
        eventSource.close();
      }
    };
  }, [loadData, sidecarHost]);

  const executeSkillState = async (
    skill: SkillResource,
    target: 'auto' | 'manual' | 'off',
  ) => {
    const key = `skill:${skill.scope}:${skill.name}`;
    setBusyKey(key);
    setConfirmGlobalDisableKey(null);
    setConfirmPluginManualKey(null);
    try {
      if (target === 'off') {
        if (skill.enabled) {
          await toggleSkill({
            name: skill.name,
            scope: skill.scope,
            project: activeProjectPath,
            enable: false,
            path: skill.path,
          });
        }
      } else {
        const currentMode = skill.invocationMode ?? 'auto';
        const canSwitch =
          skill.canSwitchMode ??
          (skill.writable !== false &&
            skill.origin !== 'plugin' &&
            !skill.pluginName &&
            skill.origin !== 'workflow' &&
            skill.hasSkillMd);
        // Set invocation mode BEFORE enabling so stashed skills are edited at their current path first.
        if (currentMode !== target && canSwitch) {
          await setSkillInvocationMode({
            path: skill.path,
            mode: target,
            writable: skill.canSwitchMode ? true : skill.writable,
          });
        }
        if (!skill.enabled) {
          await toggleSkill({
            name: skill.name,
            scope: skill.scope,
            project: activeProjectPath,
            enable: true,
            path: skill.path,
          });
        }
      }
      await loadData(
        activeProjectPath,
        activeProjectId,
        activeProjectPaths,
        displayConversationId,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update skill', true);
    } finally {
      setBusyKey(null);
    }
  };

  const requestSkillState = (
    skill: SkillResource,
    target: 'auto' | 'manual' | 'off',
  ) => {
    const key = `skill:${skill.scope}:${skill.name}`;
    const isPluginManaged = skill.origin === 'plugin' || Boolean(skill.pluginName);
    if (target === 'off' && skill.enabled && skill.scope === 'global') {
      setConfirmPluginManualKey(null);
      setConfirmGlobalDisableKey((cur) => (cur === key ? null : key));
      return;
    }
    if (target === 'manual' && isPluginManaged && (skill.invocationMode ?? 'auto') !== 'manual') {
      setConfirmGlobalDisableKey(null);
      setConfirmPluginManualKey((cur) => (cur === key ? null : key));
      return;
    }
    void executeSkillState(skill, target);
  };

  const executeToggleMcp = async (mcp: McpResource) => {
    const key = `mcp:${mcp.scope}:${mcp.name}`;
    setBusyKey(key);
    setConfirmGlobalDisableKey(null);
    try {
      await toggleMcp({
        name: mcp.name,
        enable: !mcp.enabled,
        configPath: mcp.configPath,
      });
      await loadData(
        activeProjectPath,
        activeProjectId,
        activeProjectPaths,
        displayConversationId,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to toggle MCP', true);
    } finally {
      setBusyKey(null);
    }
  };

  const requestToggleMcp = (mcp: McpResource) => {
    const key = `mcp:${mcp.scope}:${mcp.name}`;
    if (mcp.enabled && mcp.scope === 'global') {
      setConfirmPluginManualKey(null);
      setConfirmGlobalDisableKey((cur) => (cur === key ? null : key));
      return;
    }
    void executeToggleMcp(mcp);
  };

  const budget = resources?.budget;
  const standbyTotal = budget?.totalTokens ?? 0;
  const standbyCap = budget?.windowTokens && budget.windowTokens > 0 ? budget.windowTokens : 20_000;
  const mcpTokens =
    budget?.breakdown.filter((b) => b.kind === 'mcp').reduce((sum, b) => sum + b.tokens, 0) ?? 0;
  const skillTokens =
    budget?.breakdown.filter((b) => b.kind === 'skill').reduce((sum, b) => sum + b.tokens, 0) ?? 0;
  const mcpWidth = Math.min(100, (mcpTokens / standbyCap) * 100);
  const skillWidth = Math.min(Math.max(0, 100 - mcpWidth), (skillTokens / standbyCap) * 100);

  const isRemoteControl = Boolean(displayConversationId?.startsWith('rc~'));
  const hasLiveTelemetry = Boolean(
    telemetry &&
      telemetry.source !== 'unavailable' &&
      typeof telemetry.currentContextTokens === 'number',
  );

  const skills = resources?.skills ?? [];
  const mcps = resources?.mcps ?? [];

  return (
    <div className="panel-layout" style={{ maxWidth: 480 }}>
      <header className="panel-header" style={{ padding: '8px 10px', gap: 6 }}>
        <div className="brand-row">
          <div className="brand">
            <div className="brand-icon" style={{ width: 24, height: 24 }}>
              <Sparkles size={14} aria-hidden="true" />
            </div>
            <div>
              <div className="brand-title" style={{ fontSize: '0.93rem' }}>
                {t.brandTitle}
              </div>
              <div className="brand-sub" style={{ fontSize: '0.78rem' }}>
                Quick Pane
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {displayConversationId ? (
              <span
                className={`badge ${isRemoteControl ? 'accent' : 'success'}`}
                title={displayConversationId}
                style={{ fontSize: '0.78rem' }}
              >
                {isRemoteControl && <Radio size={11} aria-hidden="true" />}
                <span>
                  {isRemoteControl
                    ? `rc~ ${truncateId(displayConversationId.slice(3), 14)}`
                    : truncateId(displayConversationId, 16)}
                </span>
              </span>
            ) : (
              <span className="badge" style={{ fontSize: '0.78rem' }}>
                專案預設
              </span>
            )}

            <button
              type="button"
              className="btn btn-sm"
              style={{ padding: '3px 6px' }}
              onClick={() => void refreshAll()}
              disabled={refreshing}
              title={t.rescanProjects}
              aria-label={t.rescanProjects}
            >
              <RefreshCw size={12} className={refreshing ? 'spin' : ''} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main className="panel-main" style={{ padding: '8px 10px', gap: 10 }}>
        {/* Dual Budget Bar: Static Standby Budget + Live Conversation Telemetry */}
        <div className="budget-bar" style={{ margin: 0 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600, fontSize: '0.86rem' }}>
              <Activity size={13} className="budget-icon" aria-hidden="true" />
              <span>靜態待機預算</span>
            </span>
            <span className="budget-window tabular-nums" title={`${standbyTotal.toLocaleString()} / ${standbyCap.toLocaleString()}`}>
              {formatTokenK(standbyTotal)} / {formatTokenK(standbyCap)}
            </span>
          </div>

          <div className="budget-track" aria-hidden="true">
            <div className="budget-fill-mcp" style={{ width: `${mcpWidth}%` }} />
            <div className="budget-fill-skill" style={{ width: `${skillWidth}%` }} />
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              paddingTop: 5,
              borderTop: '1px dashed var(--lift-border)',
              fontSize: '0.82rem',
            }}
          >
            <span style={{ color: 'var(--lift-text-muted)', fontWeight: 500 }}>
              即時對話用量
            </span>
            {hasLiveTelemetry && telemetry ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <span className="tabular-nums" style={{ fontWeight: 600 }}>
                  {formatTokenK(telemetry.currentContextTokens ?? 0)} tokens
                </span>
                {typeof telemetry.cacheHitRate === 'number' && (
                  <span className="mini-tag skill-green tabular-nums">
                    Cache {Math.round(telemetry.cacheHitRate * 100)}%
                  </span>
                )}
                {telemetry.estimated && (
                  <span className="mini-tag est-slate">(估算)</span>
                )}
              </span>
            ) : (
              <span className="card-meta" style={{ margin: 0 }}>
                即時用量不可用
              </span>
            )}
          </div>
        </div>

        {loading ? (
          <div className="empty">{t.loading}</div>
        ) : (
          <>
            {/* Compact Skills Toggles */}
            <section className="scope-section" style={{ gap: 6 }}>
              <div className="scope-section-header">
                <Layers size={12} aria-hidden="true" />
                <span>
                  {t.tabSkills} ({skills.length})
                </span>
              </div>

              {skills.length === 0 ? (
                <div className="empty-inline">{t.noSkillsInFilter}</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {skills.map((skill) => {
                    const key = `skill:${skill.scope}:${skill.name}`;
                    const currentState: 'auto' | 'manual' | 'off' = !skill.enabled
                      ? 'off'
                      : skill.invocationMode === 'manual'
                        ? 'manual'
                        : 'auto';
                    const isPluginManaged = skill.origin === 'plugin' || Boolean(skill.pluginName);
                    const isWorkflow = skill.origin === 'workflow';
                    const canToggleEnable =
                      skill.writable !== false && !isPluginManaged && !isWorkflow;
                    const canSwitch =
                      skill.canSwitchMode ??
                      (skill.writable !== false &&
                        !isPluginManaged &&
                        !isWorkflow &&
                        skill.hasSkillMd);
                    const isBusy = busyKey === key;
                    const isConfirmingGlobalDisable = confirmGlobalDisableKey === key;
                    const isConfirmingPluginManual = confirmPluginManualKey === key;

                    return (
                      <div
                        key={key}
                        className="card collapsed"
                        style={{ padding: '6px 8px', gap: 6 }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 6,
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              className="nav-item-text"
                              style={{ fontWeight: 600, fontSize: '0.88rem' }}
                              title={skill.name}
                            >
                              {skill.name}
                            </div>
                            <div style={{ display: 'flex', gap: 4, marginTop: 2 }}>
                              <span
                                className={`mini-tag ${
                                  skill.scope === 'project' ? 'scope-project' : 'scope-global'
                                }`}
                              >
                                {skill.scope === 'project' ? t.originProject : t.originGlobal}
                              </span>
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                            <div className="segmented-mini" role="group" aria-label={skill.name}>
                              <button
                                type="button"
                                className={`pill-btn ${currentState === 'auto' ? 'active' : ''}`}
                                style={{ padding: '2px 6px', fontSize: '0.76rem' }}
                                disabled={isBusy || (!canSwitch && currentState !== 'auto')}
                                onClick={() => requestSkillState(skill, 'auto')}
                              >
                                auto
                              </button>
                              <button
                                type="button"
                                className={`pill-btn ${currentState === 'manual' ? 'active' : ''}`}
                                style={{ padding: '2px 6px', fontSize: '0.76rem' }}
                                disabled={isBusy || (!canSwitch && currentState !== 'manual')}
                                onClick={() => requestSkillState(skill, 'manual')}
                              >
                                manual
                              </button>
                              {canToggleEnable && (
                                <button
                                  type="button"
                                  className={`pill-btn ${currentState === 'off' ? 'active' : ''}`}
                                  style={{ padding: '2px 6px', fontSize: '0.76rem' }}
                                  disabled={isBusy}
                                  onClick={() => requestSkillState(skill, 'off')}
                                >
                                  off
                                </button>
                              )}
                            </div>

                            {sidecarHost && skill.path && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ padding: '3px 5px' }}
                                onClick={() => void openFileInHost(skill.path)}
                                title={`Open ${skill.path}`}
                                aria-label={`Open ${skill.name}`}
                              >
                                <ExternalLink size={11} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>

                        {isConfirmingGlobalDisable && (
                          <div className="global-warn-box">
                            <div className="global-warn-text">
                              <AlertTriangle size={13} aria-hidden="true" />
                              <span>{t.globalDisableWarning}</span>
                            </div>
                            <div className="global-warn-actions">
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setConfirmGlobalDisableKey(null)}
                              >
                                {t.cancelBtn}
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                disabled={isBusy}
                                onClick={() => void executeSkillState(skill, 'off')}
                              >
                                {t.confirmDisableBtn}
                              </button>
                            </div>
                          </div>
                        )}

                        {isConfirmingPluginManual && (
                          <div className="global-warn-box">
                            <div className="global-warn-text">
                              <AlertTriangle size={13} aria-hidden="true" />
                              <span>{t.pluginSkillModeWarning}</span>
                            </div>
                            <div className="global-warn-actions">
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setConfirmPluginManualKey(null)}
                              >
                                {t.cancelBtn}
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                disabled={isBusy}
                                onClick={() => void executeSkillState(skill, 'manual')}
                              >
                                {t.confirmSwitchBtn}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Compact MCP Toggles */}
            <section className="scope-section" style={{ gap: 6 }}>
              <div className="scope-section-header">
                <Server size={12} aria-hidden="true" />
                <span>
                  {t.tabMcps} ({mcps.length})
                </span>
              </div>

              {mcps.length === 0 ? (
                <div className="empty-inline">{t.noMcps}</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {mcps.map((mcp) => {
                    const key = `mcp:${mcp.scope}:${mcp.name}`;
                    const isBusy = busyKey === key;
                    const isConfirmingGlobalDisable = confirmGlobalDisableKey === key;

                    return (
                      <div
                        key={key}
                        className="card collapsed"
                        style={{ padding: '6px 8px', gap: 6 }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 6,
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              className="nav-item-text"
                              style={{ fontWeight: 600, fontSize: '0.88rem' }}
                              title={mcp.name}
                            >
                              {mcp.name}
                            </div>
                            <div style={{ display: 'flex', gap: 4, marginTop: 2 }}>
                              <span
                                className={`mini-tag ${
                                  mcp.scope === 'project' ? 'scope-project' : 'scope-global'
                                }`}
                              >
                                {mcp.scope === 'project' ? t.originProject : t.originGlobal}
                              </span>
                              <span className="mini-tag mcp-purple">{mcp.transport}</span>
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                            {sidecarHost && mcp.configPath && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ padding: '3px 5px' }}
                                onClick={() => void openFileInHost(mcp.configPath!)}
                                title={`Open ${mcp.configPath}`}
                                aria-label={`Open ${mcp.name}`}
                              >
                                <ExternalLink size={11} aria-hidden="true" />
                              </button>
                            )}

                            <button
                              type="button"
                              className={`switch ${mcp.enabled ? 'on' : ''}`}
                              disabled={isBusy}
                              onClick={() => requestToggleMcp(mcp)}
                              aria-label={`Toggle ${mcp.name}`}
                            >
                              <span className="switch-thumb" />
                            </button>
                          </div>
                        </div>

                        {isConfirmingGlobalDisable && (
                          <div className="global-warn-box">
                            <div className="global-warn-text">
                              <AlertTriangle size={13} aria-hidden="true" />
                              <span>{t.globalDisableWarning}</span>
                            </div>
                            <div className="global-warn-actions">
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setConfirmGlobalDisableKey(null)}
                              >
                                {t.cancelBtn}
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                disabled={isBusy}
                                onClick={() => void executeToggleMcp(mcp)}
                              >
                                {t.confirmDisableBtn}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}

        {/* Footer pointing to Full Console */}
        <footer
          style={{
            marginTop: 'auto',
            paddingTop: 8,
            borderTop: '1px solid var(--lift-border)',
            fontSize: '0.8rem',
            color: 'var(--lift-text-muted)',
            textAlign: 'center',
          }}
        >
          {sidecarHost ? (
            <span>
              完整管理介面：<strong>Plugins → Antigravity Lift Console</strong>
            </span>
          ) : (
            <a
              href="/full"
              style={{
                color: 'var(--lift-accent)',
                textDecoration: 'none',
                fontWeight: 500,
              }}
            >
              開啟完整控制台（Antigravity Lift Console →）
            </a>
          )}
        </footer>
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

export default AuxQuickPane;

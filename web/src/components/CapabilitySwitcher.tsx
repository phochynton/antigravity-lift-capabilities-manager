import React, { useEffect, useState } from 'react';

export type SkillState = 'auto' | 'manual' | 'off';
export type ToggleState = 'on' | 'off';

export interface SwitcherSkillItem {
  id: string;
  name: string;
  scope: 'project' | 'global';
  state: SkillState;
  tokens: number;
  pluginId?: string;
}

export interface SwitcherMcpItem {
  id: string;
  name: string;
  state: ToggleState;
  tokens: number;
  pluginId?: string;
  unmanaged?: boolean;
}

export interface SwitcherPluginItem {
  id: string;
  name: string;
  state: ToggleState;
  bundledSkills: SwitcherSkillItem[];
  bundledMcps: SwitcherMcpItem[];
}

export interface SwitcherState {
  projectId: string;
  conversationId: string | null;
  isDirty: boolean;
  budgetTokens: number;
  budgetCap: number;
  skills: SwitcherSkillItem[];
  plugins: SwitcherPluginItem[];
  mcps: SwitcherMcpItem[];
}

export interface ToggleItemRequest {
  kind: 'skill' | 'plugin' | 'mcp';
  id: string;
  value: SkillState | ToggleState;
}

export interface SwitcherAdapter {
  getState(): Promise<SwitcherState>;
  toggleItem(req: ToggleItemRequest): Promise<SwitcherState>;
  applyDefault(): Promise<SwitcherState>;
  resetDefault(): Promise<SwitcherState>;
  openSidecar(): Promise<void>;
}

const STYLES: Record<string, React.CSSProperties> = {
  root: {
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft JhengHei", sans-serif',
    fontSize: '13px',
    color: 'var(--lift-fg, #e6eaf2)',
    background: 'var(--lift-bg, #151821)',
    borderRadius: '10px',
    border: '1px solid var(--lift-border, #2a3042)',
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    maxHeight: '560px',
    minWidth: '340px',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '10px 12px',
    borderBottom: '1px solid var(--lift-border, #2a3042)',
    background: 'var(--lift-surface, #1b2030)',
  },
  body: {
    overflowY: 'auto',
    padding: '8px 10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  section: {
    border: '1px solid var(--lift-border, #2a3042)',
    borderRadius: '8px',
    background: 'rgba(255,255,255,0.02)',
  },
  sectionBtn: {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '7px 10px',
    background: 'transparent',
    border: 'none',
    color: 'inherit',
    fontWeight: 600,
    cursor: 'pointer',
    textAlign: 'left',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '5px 10px',
    borderTop: '1px solid rgba(255,255,255,0.05)',
  },
  subGroup: {
    fontSize: '11px',
    fontWeight: 700,
    textTransform: 'uppercase',
    color: '#9aa4b8',
    padding: '4px 10px',
    background: 'rgba(255,255,255,0.03)',
  },
  segGroup: {
    display: 'inline-flex',
    borderRadius: '6px',
    overflow: 'hidden',
    border: '1px solid #353d54',
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '8px 12px',
    borderTop: '1px solid var(--lift-border, #2a3042)',
    background: 'var(--lift-surface, #1b2030)',
  },
};

function segBtnStyle(active: boolean, tone: 'auto' | 'manual' | 'off' | 'on'): React.CSSProperties {
  const colors: Record<string, string> = {
    auto: '#f5b942',
    manual: '#3dd68c',
    on: '#6c8cff',
    off: '#ff6b8b',
  };
  return {
    border: 'none',
    padding: '2px 7px',
    fontSize: '11px',
    fontWeight: active ? 700 : 500,
    cursor: 'pointer',
    background: active ? colors[tone] : 'transparent',
    color: active ? '#0f1117' : '#9aa4b8',
  };
}

export function CapabilitySwitcher({ adapter }: { adapter: SwitcherAdapter }) {
  const [state, setState] = useState<SwitcherState | null>(null);
  const [busy, setBusy] = useState(false);
  const [openSections, setOpenSections] = useState({ skills: true, plugins: true, mcps: true });
  const [expandedPlugins, setExpandedPlugins] = useState<Record<string, boolean>>({});

  useEffect(() => {
    adapter.getState().then(setState).catch(() => {});
  }, [adapter]);

  async function handleToggle(req: ToggleItemRequest) {
    setBusy(true);
    try {
      const next = await adapter.toggleItem(req);
      setState(next);
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyDefault() {
    setBusy(true);
    try {
      setState(await adapter.applyDefault());
    } finally {
      setBusy(false);
    }
  }

  async function handleResetDefault() {
    setBusy(true);
    try {
      setState(await adapter.resetDefault());
    } finally {
      setBusy(false);
    }
  }

  if (!state) {
    return <div style={{ ...STYLES.root, padding: '14px' }}>Loading Antigravity Lift...</div>;
  }

  const pct = Math.min(100, Math.round((state.budgetTokens / (state.budgetCap || 20000)) * 100));
  const projectSkills = state.skills.filter((s) => s.scope === 'project');
  const globalSkills = state.skills.filter((s) => s.scope === 'global');

  return (
    <div style={STYLES.root} data-lift-switcher="true">
      {/* Header: Context Budget + Settings Gear */}
      <div style={STYLES.header}>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '4px' }}>
            <strong>Context 預算</strong>
            <span>
              ~{state.budgetTokens.toLocaleString()} / {(state.budgetCap || 20000).toLocaleString()} ({pct}%)
            </span>
          </div>
          <div style={{ height: '6px', background: '#262c3d', borderRadius: '999px', overflow: 'hidden' }}>
            <div
              style={{
                width: `${pct}%`,
                height: '100%',
                background: pct > 85 ? '#ff6b8b' : pct > 60 ? '#f5b942' : '#3dd68c',
              }}
            />
          </div>
          <div style={{ fontSize: '11px', color: '#9aa4b8', marginTop: '3px' }}>
            {state.conversationId ? '本對話獨立開關' : '新對話草稿（首輪發話自動綁定）'}
          </div>
        </div>
        <button
          type="button"
          title="開啟 Lift 設定面板 (Sidecar)"
          onClick={() => void adapter.openSidecar()}
          style={{
            background: '#262c3d',
            color: '#e6eaf2',
            border: '1px solid #39425c',
            borderRadius: '7px',
            padding: '6px 9px',
            cursor: 'pointer',
            fontSize: '13px',
          }}
        >
          ⚙ 設定
        </button>
      </div>

      {/* Body: 3 Collapsible Sections */}
      <div style={STYLES.body}>
        {/* 1. Skills (Project / Global) */}
        <div style={STYLES.section}>
          <button
            type="button"
            style={STYLES.sectionBtn}
            onClick={() => setOpenSections((s) => ({ ...s, skills: !s.skills }))}
          >
            <span>Skills（{state.skills.length}）</span>
            <span>{openSections.skills ? '▾' : '▸'}</span>
          </button>
          {openSections.skills && (
            <div>
              {projectSkills.length > 0 && <div style={STYLES.subGroup}>專案範圍</div>}
              {projectSkills.map((sk) => (
                <div key={sk.id} style={STYLES.row}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sk.name}</span>
                  <div style={STYLES.segGroup}>
                    {(['auto', 'manual', 'off'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={busy}
                        style={segBtnStyle(sk.state === m, m)}
                        onClick={() => void handleToggle({ kind: 'skill', id: sk.id, value: m })}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {globalSkills.length > 0 && <div style={STYLES.subGroup}>全域範圍</div>}
              {globalSkills.map((sk) => (
                <div key={sk.id} style={STYLES.row}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sk.name}</span>
                  <div style={STYLES.segGroup}>
                    {(['auto', 'manual', 'off'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={busy}
                        style={segBtnStyle(sk.state === m, m)}
                        onClick={() => void handleToggle({ kind: 'skill', id: sk.id, value: m })}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {state.skills.length === 0 && (
                <div style={{ ...STYLES.row, color: '#9aa4b8' }}>尚無可管理的 Skill</div>
              )}
            </div>
          )}
        </div>

        {/* 2. Plugins (Global, expandable to bundled Skills & MCPs) */}
        <div style={STYLES.section}>
          <button
            type="button"
            style={STYLES.sectionBtn}
            onClick={() => setOpenSections((s) => ({ ...s, plugins: !s.plugins }))}
          >
            <span>Plugins（全域・{state.plugins.length}）</span>
            <span>{openSections.plugins ? '▾' : '▸'}</span>
          </button>
          {openSections.plugins && (
            <div>
              {state.plugins.map((pl) => {
                const isExp = Boolean(expandedPlugins[pl.id]);
                const hasChildren = pl.bundledSkills.length > 0 || pl.bundledMcps.length > 0;
                return (
                  <div key={pl.id}>
                    <div style={STYLES.row}>
                      <button
                        type="button"
                        onClick={() =>
                          hasChildren && setExpandedPlugins((prev) => ({ ...prev, [pl.id]: !prev[pl.id] }))
                        }
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: 'inherit',
                          cursor: hasChildren ? 'pointer' : 'default',
                          padding: 0,
                          textAlign: 'left',
                        }}
                      >
                        {hasChildren ? (isExp ? '▾ ' : '▸ ') : '• '}
                        {pl.name}
                      </button>
                      <div style={STYLES.segGroup}>
                        {(['on', 'off'] as const).map((v) => (
                          <button
                            key={v}
                            type="button"
                            disabled={busy}
                            style={segBtnStyle(pl.state === v, v)}
                            onClick={() => void handleToggle({ kind: 'plugin', id: pl.id, value: v })}
                          >
                            {v}
                          </button>
                        ))}
                      </div>
                    </div>
                    {isExp && (
                      <div style={{ paddingLeft: '14px', background: 'rgba(0,0,0,0.14)' }}>
                        {pl.bundledSkills.map((bs) => (
                          <div key={bs.id} style={STYLES.row}>
                            <span style={{ fontSize: '12px', color: '#cbd5e8' }}>Skill: {bs.name}</span>
                            <div style={STYLES.segGroup}>
                              {(['auto', 'manual', 'off'] as const).map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  disabled={busy}
                                  style={segBtnStyle(bs.state === m, m)}
                                  onClick={() => void handleToggle({ kind: 'skill', id: bs.id, value: m })}
                                >
                                  {m}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                        {pl.bundledMcps.map((bm) => (
                          <div key={bm.id} style={STYLES.row}>
                            <span style={{ fontSize: '12px', color: '#cbd5e8' }}>
                              MCP: {bm.name} {bm.unmanaged ? '(Unmanaged)' : ''}
                            </span>
                            <div style={STYLES.segGroup}>
                              {(['on', 'off'] as const).map((v) => (
                                <button
                                  key={v}
                                  type="button"
                                  disabled={busy}
                                  style={segBtnStyle(bm.state === v, v)}
                                  onClick={() => void handleToggle({ kind: 'mcp', id: bm.id, value: v })}
                                >
                                  {v}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
              {state.plugins.length === 0 && (
                <div style={{ ...STYLES.row, color: '#9aa4b8' }}>尚無全域 Plugin</div>
              )}
            </div>
          )}
        </div>

        {/* 3. Standalone Global MCP Servers */}
        <div style={STYLES.section}>
          <button
            type="button"
            style={STYLES.sectionBtn}
            onClick={() => setOpenSections((s) => ({ ...s, mcps: !s.mcps }))}
          >
            <span>MCP 伺服器（全域・{state.mcps.length}）</span>
            <span>{openSections.mcps ? '▾' : '▸'}</span>
          </button>
          {openSections.mcps && (
            <div>
              {state.mcps.map((m) => (
                <div key={m.id} style={STYLES.row}>
                  <span>{m.name}</span>
                  <div style={STYLES.segGroup}>
                    {(['on', 'off'] as const).map((v) => (
                      <button
                        key={v}
                        type="button"
                        disabled={busy}
                        style={segBtnStyle(m.state === v, v)}
                        onClick={() => void handleToggle({ kind: 'mcp', id: m.id, value: v })}
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {state.mcps.length === 0 && (
                <div style={{ ...STYLES.row, color: '#9aa4b8' }}>尚無全域 MCP 伺服器</div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Sticky Dirty Footer */}
      {state.isDirty && (
        <div style={STYLES.footer}>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleResetDefault()}
            style={{
              background: 'transparent',
              color: '#cbd5e8',
              border: '1px solid #39425c',
              borderRadius: '7px',
              padding: '5px 10px',
              cursor: 'pointer',
              fontSize: '12px',
            }}
          >
            重設為預設
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleApplyDefault()}
            style={{
              background: '#6c8cff',
              color: '#0f1117',
              fontWeight: 700,
              border: 'none',
              borderRadius: '7px',
              padding: '5px 10px',
              cursor: 'pointer',
              fontSize: '12px',
            }}
          >
            套用為 Project 預設
          </button>
        </div>
      )}
    </div>
  );
}

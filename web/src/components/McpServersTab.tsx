import { KeyRound, Save, Server } from 'lucide-react';
import { useState } from 'react';
import type { McpResource } from '../types';

interface McpServersTabProps {
  mcps: McpResource[];
  onToggle: (mcp: McpResource) => Promise<void>;
  onSaveSecrets: (env: Record<string, string>) => Promise<void>;
}

export function McpServersTab({
  mcps,
  onToggle,
  onSaveSecrets,
}: McpServersTabProps) {
  const [editingMcp, setEditingMcp] = useState<string | null>(null);
  const [draftEnv, setDraftEnv] = useState<Record<string, string>>({});
  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('');
  const [busyName, setBusyName] = useState<string | null>(null);

  const openEditor = (mcp: McpResource) => {
    if (editingMcp === mcp.name) {
      setEditingMcp(null);
      return;
    }
    const initial: Record<string, string> = {};
    for (const k of mcp.envKeys) {
      initial[k] = '';
    }
    setDraftEnv(initial);
    setNewKey('');
    setNewVal('');
    setEditingMcp(mcp.name);
  };

  const handleSave = async (mcp: McpResource) => {
    const payload: Record<string, string> = {};
    for (const [k, v] of Object.entries(draftEnv)) {
      if (v.trim().length > 0) {
        payload[k] = v;
      }
    }
    if (newKey.trim().length > 0 && newVal.trim().length > 0) {
      payload[newKey.trim()] = newVal;
    }
    if (Object.keys(payload).length === 0) {
      setEditingMcp(null);
      return;
    }
    setBusyName(mcp.name);
    try {
      await onSaveSecrets(payload);
      setEditingMcp(null);
    } finally {
      setBusyName(null);
    }
  };

  if (mcps.length === 0) {
    return (
      <div className="empty">
        No MCP servers configured in <code>mcp_config.json</code> or{' '}
        <code>~/.lift/disabled/mcps/</code>.
      </div>
    );
  }

  return (
    <div className="grid">
      {mcps.map((mcp) => {
        const isEditing = editingMcp === mcp.name;
        const targetText = mcp.command
          ? `${mcp.command} ${(mcp.args ?? []).join(' ')}`.trim()
          : mcp.url ?? '—';

        return (
          <div key={mcp.name} className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">{mcp.name}</h3>
                <div className="card-meta">{targetText}</div>
              </div>
              <button
                type="button"
                className={`switch ${mcp.enabled ? 'on' : ''}`}
                disabled={busyName === mcp.name}
                onClick={async () => {
                  setBusyName(mcp.name);
                  try {
                    await onToggle(mcp);
                  } finally {
                    setBusyName(null);
                  }
                }}
                aria-label={`Toggle ${mcp.name}`}
                title={
                  mcp.enabled
                    ? 'Disable (stash safely in ~/.lift/disabled/mcps)'
                    : 'Enable (restore to mcp_config.json)'
                }
              >
                <span className="switch-thumb" />
              </button>
            </div>

            <div className="badge-row">
              <span className="badge accent">
                <Server size={11} /> {mcp.transport}
              </span>
              <span className={`badge ${mcp.enabled ? 'success' : 'warning'}`}>
                {mcp.enabled ? 'Enabled' : 'Stashed'}
              </span>
              {mcp.envKeys.map((key) => (
                <span key={key} className="badge">
                  <KeyRound size={11} /> {key}: {mcp.maskedEnv[key] ?? 'unset'}
                </span>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => openEditor(mcp)}
              >
                <KeyRound size={13} />
                {isEditing ? 'Close Secrets' : 'Configure Secrets'}
              </button>
            </div>

            {isEditing && (
              <div
                style={{
                  borderTop: '1px solid var(--border)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  Saved locally to <code>~/.lift/secrets.local.json</code> (never
                  committed to <code>bundle.json</code>).
                </div>
                {mcp.envKeys.map((key) => (
                  <div key={key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <label style={{ fontSize: 12, fontFamily: 'var(--font-mono)' }}>
                      {key}
                    </label>
                    <input
                      type="password"
                      className="input"
                      placeholder={mcp.maskedEnv[key] ? `Current: ${mcp.maskedEnv[key]}` : 'Enter secret value'}
                      value={draftEnv[key] ?? ''}
                      onChange={(e) =>
                        setDraftEnv((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                    />
                  </div>
                ))}
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    placeholder="NEW_ENV_KEY"
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value)}
                  />
                  <input
                    type="password"
                    className="input"
                    placeholder="Value"
                    value={newVal}
                    onChange={(e) => setNewVal(e.target.value)}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busyName === mcp.name}
                    onClick={() => handleSave(mcp)}
                  >
                    <Save size={13} />
                    Save to secrets.local.json
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

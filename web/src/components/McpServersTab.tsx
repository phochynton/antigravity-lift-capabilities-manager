import { KeyRound, Save, Server, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Messages } from '../i18n';
import type { McpResource } from '../types';

interface McpServersTabProps {
  mcps: McpResource[];
  t: Messages;
  onToggle: (mcp: McpResource) => Promise<void>;
  onSaveSecrets: (env: Record<string, string>) => Promise<void>;
  onRemove: (mcp: McpResource) => Promise<void>;
}

export function McpServersTab({
  mcps,
  t,
  onToggle,
  onSaveSecrets,
  onRemove,
}: McpServersTabProps) {
  const [editingMcp, setEditingMcp] = useState<string | null>(null);
  const [draftEnv, setDraftEnv] = useState<Record<string, string>>({});
  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('');
  const [busyName, setBusyName] = useState<string | null>(null);
  const [confirmName, setConfirmName] = useState<string | null>(null);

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
    return <div className="empty">{t.noMcps}</div>;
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
              <div style={{ minWidth: 0 }}>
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
              >
                <span className="switch-thumb" />
              </button>
            </div>

            <div className="badge-row">
              <span className="badge accent">
                <Server size={11} /> {mcp.transport}
              </span>
              <span className={`badge ${mcp.enabled ? 'success' : 'warning'}`}>
                {mcp.enabled ? t.enabled : t.stashed}
              </span>
              {mcp.envKeys.map((key) => (
                <span key={key} className="badge">
                  <KeyRound size={11} /> {key}: {mcp.maskedEnv[key] ?? t.unset}
                </span>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                style={
                  confirmName === mcp.name
                    ? { borderColor: 'var(--danger)', color: 'var(--danger)' }
                    : undefined
                }
                disabled={busyName === mcp.name}
                onClick={async () => {
                  if (confirmName !== mcp.name) {
                    setConfirmName(mcp.name);
                    setTimeout(() => setConfirmName((cur) => (cur === mcp.name ? null : cur)), 3500);
                    return;
                  }
                  setConfirmName(null);
                  setBusyName(mcp.name);
                  try {
                    await onRemove(mcp);
                  } finally {
                    setBusyName(null);
                  }
                }}
              >
                <Trash2 size={12} />
                {confirmName === mcp.name ? t.confirmDeleteBtn : t.deleteBtn}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => openEditor(mcp)}
              >
                <KeyRound size={12} />
                {isEditing ? t.closeSecrets : t.editSecrets}
              </button>
            </div>

            {isEditing && (
              <div className="secret-editor">
                {mcp.envKeys.map((key) => (
                  <label key={key} className="secret-row">
                    <span>{key}</span>
                    <input
                      type="password"
                      className="input"
                      placeholder={mcp.maskedEnv[key] || t.newValPlaceholder}
                      value={draftEnv[key] ?? ''}
                      onChange={(e) =>
                        setDraftEnv((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                    />
                  </label>
                ))}

                <div className="secret-new-row">
                  <input
                    className="input"
                    placeholder={t.newKeyPlaceholder}
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value)}
                  />
                  <input
                    type="password"
                    className="input"
                    placeholder={t.newValPlaceholder}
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
                    {t.saveSecrets}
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

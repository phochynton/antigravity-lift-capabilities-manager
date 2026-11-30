import { Lock, Puzzle, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Messages } from '../i18n';
import type { PluginResource } from '../types';

interface PluginsTabProps {
  plugins: PluginResource[];
  t: Messages;
  onToggle: (plugin: PluginResource) => Promise<void>;
  onRemove: (plugin: PluginResource) => Promise<void>;
}

export function PluginsTab({ plugins, t, onToggle, onRemove }: PluginsTabProps) {
  const [busyName, setBusyName] = useState<string | null>(null);
  const [confirmName, setConfirmName] = useState<string | null>(null);

  if (plugins.length === 0) {
    return <div className="empty">{t.noPlugins}</div>;
  }

  return (
    <div className="grid">
      {plugins.map((plugin) => {
        const isEnabled = plugin.enabled !== false;
        const canToggle = plugin.writable !== false;
        const isConfirming = confirmName === plugin.name;
        return (
          <div key={plugin.name} className="card">
            <div className="card-header">
              <div style={{ minWidth: 0 }}>
                <h3 className="card-title">{plugin.displayName ?? plugin.name}</h3>
                <div className="card-meta">{plugin.path}</div>
              </div>
              {canToggle ? (
                <button
                  type="button"
                  className={`switch ${isEnabled ? 'on' : ''}`}
                  disabled={busyName === plugin.name}
                  onClick={async () => {
                    setBusyName(plugin.name);
                    try {
                      await onToggle(plugin);
                    } finally {
                      setBusyName(null);
                    }
                  }}
                  aria-label={`Toggle ${plugin.name}`}
                >
                  <span className="switch-thumb" />
                </button>
              ) : (
                <span className="badge success">
                  <Lock size={11} /> {t.installed}
                </span>
              )}
            </div>

            {plugin.description && (
              <div className="card-desc">{plugin.description}</div>
            )}

            <div className="badge-row">
              <span className={`badge ${isEnabled ? 'success' : ''}`}>
                <Puzzle size={11} /> {isEnabled ? t.installed : 'Disabled'}
              </span>
              {plugin.version && <span className="badge accent">v{plugin.version}</span>}
              {plugin.skills.map((skill) => (
                <span key={skill} className="badge">
                  {skill}
                </span>
              ))}
            </div>

            {canToggle && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={isConfirming ? { borderColor: 'var(--danger)', color: 'var(--danger)' } : undefined}
                  disabled={busyName === plugin.name}
                  onClick={async () => {
                    if (!isConfirming) {
                      setConfirmName(plugin.name);
                      setTimeout(() => setConfirmName((cur) => (cur === plugin.name ? null : cur)), 3500);
                      return;
                    }
                    setConfirmName(null);
                    setBusyName(plugin.name);
                    try {
                      await onRemove(plugin);
                    } finally {
                      setBusyName(null);
                    }
                  }}
                >
                  <Trash2 size={12} />
                  {isConfirming ? t.confirmDeleteBtn : t.deleteBtn}
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

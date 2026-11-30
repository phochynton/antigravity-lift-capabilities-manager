import { Puzzle } from 'lucide-react';
import type { Messages } from '../i18n';
import type { PluginResource } from '../types';

interface PluginsTabProps {
  plugins: PluginResource[];
  t: Messages;
}

export function PluginsTab({ plugins, t }: PluginsTabProps) {
  if (plugins.length === 0) {
    return <div className="empty">{t.noPlugins}</div>;
  }

  return (
    <div className="grid">
      {plugins.map((plugin) => (
        <div key={plugin.name} className="card">
          <div className="card-header">
            <div style={{ minWidth: 0 }}>
              <h3 className="card-title">{plugin.displayName ?? plugin.name}</h3>
              <div className="card-meta">{plugin.path}</div>
            </div>
            <span className="badge success">
              <Puzzle size={11} /> {t.installed}
            </span>
          </div>

          {plugin.description && (
            <div className="card-desc">{plugin.description}</div>
          )}

          <div className="badge-row">
            {plugin.version && <span className="badge accent">v{plugin.version}</span>}
            {plugin.skills.map((skill) => (
              <span key={skill} className="badge">
                {skill}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

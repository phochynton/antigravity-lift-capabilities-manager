import { Puzzle } from 'lucide-react';
import type { PluginResource } from '../types';

interface PluginsTabProps {
  plugins: PluginResource[];
}

export function PluginsTab({ plugins }: PluginsTabProps) {
  if (plugins.length === 0) {
    return (
      <div className="empty">
        No official plugins detected in <code>/opt/antigravity/plugins</code>.
      </div>
    );
  }

  return (
    <div className="grid">
      {plugins.map((plugin) => (
        <div key={plugin.name} className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                {plugin.displayName ?? plugin.name}
              </h3>
              <div className="card-meta">{plugin.path}</div>
            </div>
            <span className="badge success">
              <Puzzle size={11} /> Installed
            </span>
          </div>

          {plugin.description && (
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              {plugin.description}
            </div>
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

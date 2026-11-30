import { Check, Copy, Download, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { BundleManifest, SyncReport } from '../types';

interface SyncRemoteTabProps {
  selectedProject: string | null;
  bundle: BundleManifest | null;
  onExportBundle: () => Promise<void>;
  onSyncBundle: (additive: boolean) => Promise<SyncReport>;
}

export function SyncRemoteTab({
  selectedProject,
  bundle,
  onExportBundle,
  onSyncBundle,
}: SyncRemoteTabProps) {
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [additive, setAdditive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<SyncReport | null>(null);

  const strictCmd = 'npx antigravity-lift sync';
  const additiveCmd = 'npx antigravity-lift sync --additive';

  const copyCommand = async (cmd: string) => {
    await navigator.clipboard.writeText(cmd);
    setCopiedCmd(cmd);
    setTimeout(() => setCopiedCmd(null), 1800);
  };

  if (!selectedProject) {
    return (
      <div className="empty">
        Select a registered project from the left sidebar to export or sync its{' '}
        <code>.antigravity/bundle.json</code>.
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Remote & Team Sync Command</h3>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
              Run this in your project root on any machine or remote devbox to hydrate
              Skills, verify Plugins, and configure MCPs from{' '}
              <code>.antigravity/bundle.json</code>.
            </div>
          </div>
        </div>

        <div className="code-box">
          <code>{strictCmd}</code>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => copyCommand(strictCmd)}
          >
            {copiedCmd === strictCmd ? <Check size={13} /> : <Copy size={13} />}
            {copiedCmd === strictCmd ? 'Copied' : 'Copy'}
          </button>
        </div>

        <div className="code-box">
          <code>{additiveCmd}</code>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => copyCommand(additiveCmd)}
          >
            {copiedCmd === additiveCmd ? <Check size={13} /> : <Copy size={13} />}
            {copiedCmd === additiveCmd ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Project Bundle Actions</h3>
            <div className="card-meta">{selectedProject}/.antigravity/bundle.json</div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onExportBundle();
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Download size={14} />
              Export bundle.json
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await onSyncBundle(additive);
                  setReport(res);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <RefreshCw size={14} />
              Run Sync
            </button>
          </div>
        </div>

        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
            color: 'var(--text-muted)',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={additive}
            onChange={(e) => setAdditive(e.target.checked)}
          />
          Additive mode (keep extra local skills/MCPs instead of stashing in{' '}
          <code>~/.lift/disabled/</code>)
        </label>

        {report && (
          <pre className="pre-box">{JSON.stringify(report, null, 2)}</pre>
        )}
      </div>

      <div className="card">
        <h3 className="card-title">Current bundle.json Manifest</h3>
        {bundle ? (
          <pre className="pre-box">{JSON.stringify(bundle, null, 2)}</pre>
        ) : (
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            No <code>.antigravity/bundle.json</code> found yet. Click{' '}
            <strong>Export bundle.json</strong> to generate one without secrets.
          </div>
        )}
      </div>
    </div>
  );
}

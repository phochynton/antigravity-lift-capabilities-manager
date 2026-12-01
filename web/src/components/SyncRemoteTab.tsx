import { Check, Copy, Download, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { Messages } from '../i18n';
import type { BundleManifest, SyncReport } from '../types';

interface SyncRemoteTabProps {
  selectedProject: string | null;
  bundle: BundleManifest | null;
  t: Messages;
  onExportBundle: () => Promise<void>;
  onSyncBundle: (additive: boolean) => Promise<SyncReport>;
}

export function SyncRemoteTab({
  selectedProject,
  bundle,
  t,
  onExportBundle,
  onSyncBundle,
}: SyncRemoteTabProps) {
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [additive, setAdditive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<SyncReport | null>(null);

  const strictCmd = 'npx antigravity-lift-capabilities-manager sync';
  const additiveCmd = 'npx antigravity-lift-capabilities-manager sync --additive';

  const copyCommand = async (cmd: string) => {
    await navigator.clipboard.writeText(cmd);
    setCopiedCmd(cmd);
    setTimeout(() => setCopiedCmd(null), 1800);
  };

  if (!selectedProject) {
    return <div className="empty">{t.syncSelectProject}</div>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">{t.remoteSyncTitle}</h3>
            <div className="card-desc" style={{ marginTop: 4 }}>
              {t.remoteSyncDesc}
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
            {copiedCmd === strictCmd ? <Check size={12} /> : <Copy size={12} />}
            {copiedCmd === strictCmd ? t.copied : t.copy}
          </button>
        </div>

        <div className="code-box">
          <code>{additiveCmd}</code>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => copyCommand(additiveCmd)}
          >
            {copiedCmd === additiveCmd ? <Check size={12} /> : <Copy size={12} />}
            {copiedCmd === additiveCmd ? t.copied : t.copy}
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div style={{ minWidth: 0 }}>
            <h3 className="card-title">{t.bundleActionsTitle}</h3>
            <div className="card-meta">{selectedProject}/.antigravity/bundle.json</div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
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
            <Download size={13} />
            {t.exportBundle}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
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
            <RefreshCw size={13} />
            {t.runSync}
          </button>
        </div>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 12,
            color: 'var(--text-muted)',
          }}
        >
          <input
            type="checkbox"
            checked={additive}
            onChange={(e) => setAdditive(e.target.checked)}
          />
          {t.additiveSync}
        </label>

        {bundle ? (
          <pre className="pre-box">{JSON.stringify(bundle, null, 2)}</pre>
        ) : (
          <div className="empty">{t.noBundleYet}</div>
        )}

        {report && (
          <pre className="pre-box">{JSON.stringify(report, null, 2)}</pre>
        )}
      </div>
    </div>
  );
}

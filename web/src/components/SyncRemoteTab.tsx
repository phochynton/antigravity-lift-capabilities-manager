import { Bookmark, Check, Copy, Download, RefreshCw, Save } from 'lucide-react';
import { useState } from 'react';
import type { Messages } from '../i18n';
import type { BundleManifest, LiftProfile, SyncReport } from '../types';

interface SyncRemoteTabProps {
  selectedProject: string | null;
  selectedProjectName: string | null;
  bundle: BundleManifest | null;
  profiles: LiftProfile[];
  t: Messages;
  onExportBundle: () => Promise<void>;
  onSyncBundle: (additive: boolean) => Promise<SyncReport>;
  onSaveProfile: () => Promise<void>;
  onApplyProfile: (name: string) => Promise<void>;
}

export function SyncRemoteTab({
  selectedProject,
  selectedProjectName,
  bundle,
  profiles,
  t,
  onExportBundle,
  onSyncBundle,
  onSaveProfile,
  onApplyProfile,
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bookmark size={15} />
            <h3 className="card-title">{t.profiles}</h3>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={busy || !selectedProject || !selectedProjectName}
            onClick={async () => {
              setBusy(true);
              try {
                await onSaveProfile();
              } finally {
                setBusy(false);
              }
            }}
          >
            <Save size={12} />
            <span>{t.saveCurrentProjectProfile}</span>
          </button>
        </div>

        {selectedProjectName && selectedProject && (
          <div className="card-meta" style={{ marginTop: 6 }}>
            {selectedProjectName}
          </div>
        )}

        {profiles.length === 0 ? (
          <div className="empty-inline" style={{ marginTop: 6 }}>
            {t.noProfiles}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
            {profiles.map((profile) => (
              <div
                key={profile.name}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '6px 8px',
                  borderRadius: 6,
                  background: 'var(--lift-surface-2)',
                }}
              >
                <span className="nav-item-label">
                  <Bookmark size={12} style={{ flexShrink: 0 }} />
                  <span className="nav-item-text">{profile.name}</span>
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || !selectedProject}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onApplyProfile(profile.name);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {t.applyBtn}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {!selectedProject ? (
        <div className="empty">{t.syncSelectProject}</div>
      ) : (
        <>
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
                color: 'var(--lift-text-muted)',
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
        </>
      )}
    </div>
  );
}

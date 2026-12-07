import { AlertTriangle, Bookmark, Check, Copy, Download, FolderGit2, RefreshCw, Save, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Messages } from '../i18n';
import type { ApplySyncReport, BundleManifest, LiftProfile, ProjectInfo, SyncReport } from '../types';

interface SyncRemoteTabProps {
  selectedProject: string | null;
  selectedProjectName: string | null;
  projectInfo?: ProjectInfo | null;
  bundle: BundleManifest | null;
  profiles: LiftProfile[];
  t: Messages;
  onExportBundle: () => Promise<void>;
  onSyncBundle: (additive: boolean) => Promise<SyncReport>;
  onSaveProfile: (opts?: { name?: string; description?: string }) => Promise<void>;
  onApplyProfile: (name: string) => Promise<ApplySyncReport | undefined>;
  onSyncFromMain?: () => Promise<ApplySyncReport | undefined>;
  onDeleteProfile: (name: string) => Promise<void>;
}

function sanitizeProfileNameClient(raw: string): string {
  return raw
    .trim()
    .replace(/\.\./g, '-')
    .replace(/[\s/\\:*?"<>|]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .trim();
}

export function SyncRemoteTab({
  selectedProject,
  selectedProjectName,
  projectInfo,
  bundle,
  profiles,
  t,
  onExportBundle,
  onSyncBundle,
  onSaveProfile,
  onApplyProfile,
  onSyncFromMain,
  onDeleteProfile,
}: SyncRemoteTabProps) {
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [additive, setAdditive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<SyncReport | null>(null);
  const [applyReport, setApplyReport] = useState<ApplySyncReport | null>(null);
  const [profileNameInput, setProfileNameInput] = useState(selectedProjectName ?? '');
  const [profileDescInput, setProfileDescInput] = useState('');
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);

  useEffect(() => {
    setProfileNameInput(selectedProjectName ?? '');
    setConfirmOverwrite(false);
    setApplyReport(null);
  }, [selectedProject, selectedProjectName]);

  const strictCmd = 'npx antigravity-lift-capabilities-manager sync';
  const additiveCmd = 'npx antigravity-lift-capabilities-manager sync --additive';

  const copyCommand = async (cmd: string) => {
    await navigator.clipboard.writeText(cmd);
    setCopiedCmd(cmd);
    setTimeout(() => setCopiedCmd(null), 1800);
  };

  const executeSaveProfile = async () => {
    setBusy(true);
    try {
      await onSaveProfile({
        name: profileNameInput.trim() || selectedProjectName || undefined,
        description: profileDescInput.trim() || undefined,
      });
      setProfileDescInput('');
      setConfirmOverwrite(false);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveClick = async (e: React.FormEvent) => {
    e.preventDefault();
    const candidate = sanitizeProfileNameClient(
      profileNameInput.trim() || selectedProjectName || '',
    );
    if (!candidate) return;
    const exists = profiles.some((p) => p.name === candidate);
    if (exists && !confirmOverwrite) {
      setConfirmOverwrite(true);
      return;
    }
    await executeSaveProfile();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <Bookmark size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <h3 className="card-title">{t.profiles}</h3>
              <div className="card-desc" style={{ marginTop: 2 }}>
                {t.profilesDesc}
              </div>
            </div>
          </div>
        </div>

        {selectedProject && selectedProjectName && (
          <form
            onSubmit={(e) => void handleSaveClick(e)}
            style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}
          >
            <div className="inline-form">
              <input
                className="input"
                placeholder={t.saveProfilePlaceholder}
                value={profileNameInput}
                onChange={(e) => {
                  setProfileNameInput(e.target.value);
                  setConfirmOverwrite(false);
                }}
                disabled={busy}
              />
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={busy || (!profileNameInput.trim() && !selectedProjectName)}
              >
                <Save size={12} />
                <span>{t.saveBtn}</span>
              </button>
            </div>
            <input
              className="input"
              placeholder={t.profileDescPlaceholder}
              value={profileDescInput}
              onChange={(e) => setProfileDescInput(e.target.value)}
              disabled={busy}
            />
            {confirmOverwrite && (
              <div className="context-banner warn" style={{ margin: 0 }}>
                <div style={{ marginBottom: 6 }}>{t.profileOverwriteConfirm}</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={() => void executeSaveProfile()}
                  >
                    {t.saveBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={() => setConfirmOverwrite(false)}
                  >
                    {t.cancelBtn}
                  </button>
                </div>
              </div>
            )}
          </form>
        )}

        {profiles.length === 0 ? (
          <div className="empty-inline" style={{ marginTop: 8 }}>
            {t.noProfiles}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
            {profiles.map((profile) => {
              const isConfirmingDelete = confirmDeleteName === profile.name;
              return (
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
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <span className="nav-item-label">
                      <Bookmark size={12} style={{ flexShrink: 0 }} />
                      <span className="nav-item-text">{profile.name}</span>
                    </span>
                    {profile.description && (
                      <div className="card-meta" style={{ marginTop: 2, paddingLeft: 18 }}>
                        {profile.description}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy || !selectedProject}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const res = await onApplyProfile(profile.name);
                          if (res) setApplyReport(res);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      {t.applyBtn}
                    </button>
                    {isConfirmingDelete ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ borderColor: 'var(--lift-danger)', color: 'var(--lift-danger)' }}
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await onDeleteProfile(profile.name);
                              setConfirmDeleteName(null);
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          {t.confirmDeleteBtn}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={() => setConfirmDeleteName(null)}
                          title={t.cancelBtn}
                          aria-label={t.cancelBtn}
                        >
                          <X size={12} />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() => setConfirmDeleteName(profile.name)}
                        title={t.deleteBtn}
                        aria-label={t.deleteBtn}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {applyReport && (
          <div className="global-warn-box" style={{ marginTop: 8 }}>
            <div className="global-warn-text" style={{ flexWrap: 'wrap' }}>
              <span>
                +{applyReport.added.length} ({applyReport.added.map((i) => `${i.kind}:${i.name}`).join(', ') || '0'}) ·{' '}
                Skipped: {applyReport.skipped.length} ·{' '}
                Errors: {applyReport.errors.length}
              </span>
              {(applyReport.blockedPlugins?.length ?? 0) > 0 && (
                <span style={{ color: 'var(--lift-danger)' }}>
                  <AlertTriangle size={12} aria-hidden="true" /> {t.blockedByGlobalBadge}:{' '}
                  {applyReport.blockedPlugins!.join(', ')}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {projectInfo?.worktreeInfo?.isWorktree && projectInfo.worktreeInfo.mainHasAgents && onSyncFromMain && (
        <div className="card">
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <FolderGit2 size={14} aria-hidden="true" />
              <h3 className="card-title">{t.syncFromMainTitle}</h3>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await onSyncFromMain();
                  if (res) setApplyReport(res);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <RefreshCw size={12} aria-hidden="true" /> {t.syncFromMainBtn}
            </button>
          </div>
          <div className="card-meta" title={projectInfo.worktreeInfo.mainRepoPath}>
            {projectInfo.worktreeInfo.mainRepoPath}
          </div>
        </div>
      )}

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

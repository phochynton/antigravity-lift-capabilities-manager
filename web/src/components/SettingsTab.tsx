import { Download, FolderOpen, Globe, Palette, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Messages } from '../i18n';
import type {
  FontSizePreference,
  HistoryFolderEntry,
  HostAppearance,
  LiftSettings,
  ThemePreference,
  UpdateCheckResult,
} from '../types';
import { CapabilityBadges } from './CapabilityBadges';

interface SettingsTabProps {
  settings: LiftSettings;
  hostAppearance?: HostAppearance;
  version: string;
  historyFolders: HistoryFolderEntry[];
  t: Messages;
  onUpdateSettings: (patch: Partial<LiftSettings>) => Promise<void>;
  onCheckUpdate: () => Promise<UpdateCheckResult>;
  onApplyUpdate: () => Promise<UpdateCheckResult>;
  onInspectHistoryFolder: (path: string) => Promise<void>;
  onRemoveHistoryFolder: (path: string) => Promise<void>;
}

export function SettingsTab({
  settings,
  hostAppearance,
  version,
  historyFolders,
  t,
  onUpdateSettings,
  onCheckUpdate,
  onApplyUpdate,
  onInspectHistoryFolder,
  onRemoveHistoryFolder,
}: SettingsTabProps) {
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);

  const handleCheck = async () => {
    setChecking(true);
    try {
      const res = await onCheckUpdate();
      setUpdateResult(res);
    } finally {
      setChecking(false);
    }
  };

  const handleApply = async () => {
    setUpdating(true);
    try {
      const res = await onApplyUpdate();
      setUpdateResult(res);
    } finally {
      setUpdating(false);
    }
  };

  const formatDate = (iso?: string) => {
    if (!iso) return t.neverChecked;
    try {
      return new Date(iso).toLocaleString();
    } catch {
      return iso;
    }
  };

  const statusMessage = updateResult?.message ?? settings.lastUpdateMessage;
  const statusKind = updateResult?.status ?? settings.lastUpdateStatus;
  const hasUpdate = updateResult?.status === 'update-available' && updateResult.commitsBehind > 0;
  const currentTheme: ThemePreference = settings.theme ?? 'auto';
  const currentFontSize: FontSizePreference =
    settings.fontSize && settings.fontSize !== 'auto'
      ? settings.fontSize
      : (hostAppearance?.fontSize ?? 'md');

  return (
    <div className="settings-tab" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <Palette size={15} />
            <div>
              <h3 className="card-title">{t.settingsAppearanceTitle}</h3>
              <div className="card-desc" style={{ marginTop: 2 }}>
                {t.settingsAppearanceDesc}
              </div>
            </div>
          </div>
        </div>

        <div style={{ marginTop: 10 }}>
          <select
            className="input"
            value={currentTheme}
            aria-label={t.settingsAppearanceTitle}
            onChange={(e) =>
              onUpdateSettings({ theme: e.target.value as ThemePreference })
            }
          >
            <option value="auto">{t.themeAuto}</option>
            <option value="light">{t.themeLight}</option>
            <option value="dark">{t.themeDark}</option>
          </select>
        </div>

        <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="card-meta" style={{ minWidth: 64 }}>{t.fontSizeLabel}</span>
          <div style={{ display: 'flex', gap: 6 }}>
            {(['sm', 'md', 'lg'] as const).map((size) => {
              const label =
                size === 'sm' ? t.fontSizeSm : size === 'md' ? t.fontSizeMd : t.fontSizeLg;
              return (
                <button
                  key={size}
                  type="button"
                  className={`btn btn-sm ${currentFontSize === size ? 'btn-primary' : ''}`}
                  onClick={() => void onUpdateSettings({ fontSize: size })}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <Globe size={15} />
            <div>
              <h3 className="card-title">{t.settingsLanguageTitle}</h3>
              <div className="card-desc" style={{ marginTop: 2 }}>
                {t.settingsLanguageDesc}
              </div>
            </div>
          </div>
        </div>

        <div style={{ marginTop: 10 }}>
          <select
            className="input"
            value={settings.locale}
            aria-label={t.langLabel}
            onChange={(e) =>
              onUpdateSettings({ locale: e.target.value as LiftSettings['locale'] })
            }
          >
            <option value="auto">{t.langAuto}</option>
            <option value="zh-TW">繁體中文（台灣）</option>
            <option value="zh-CN">简体中文</option>
            <option value="en">English</option>
          </select>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <FolderOpen size={15} />
            <div>
              <h3 className="card-title">{t.settingsHistoryTitle}</h3>
              <div className="card-desc" style={{ marginTop: 2 }}>
                {t.settingsHistoryDesc}
              </div>
            </div>
          </div>
          <span className="badge badge-square">{historyFolders.length}</span>
        </div>

        {historyFolders.length === 0 ? (
          <div className="card-meta" style={{ marginTop: 10 }}>
            {t.settingsHistoryEmpty}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
            {historyFolders.map((folder) => (
              <div
                key={folder.path}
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
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className="nav-item-text" style={{ fontSize: '0.9em', fontWeight: 500 }}>
                      {folder.name}
                    </span>
                    <CapabilityBadges summary={folder.summary} />
                  </div>
                  <div className="card-meta nav-item-text" title={folder.path}>
                    {folder.path}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void onInspectHistoryFolder(folder.path)}
                    title={folder.path}
                  >
                    {t.inspectFolderBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void onRemoveHistoryFolder(folder.path)}
                    title={t.removeHistoryBtn}
                    aria-label={t.removeHistoryBtn}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <RefreshCw size={15} />
            <div>
              <h3 className="card-title">{t.settingsUpdateTitle}</h3>
              <div className="card-desc" style={{ marginTop: 2 }}>
                {t.settingsUpdateDesc}
              </div>
            </div>
          </div>
          <span className="badge badge-square">
            {t.currentVersion}: v{version}
          </span>
        </div>

        <label
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 8,
            marginTop: 10,
            cursor: 'pointer',
            fontSize: 12,
          }}
        >
          <input
            type="checkbox"
            checked={settings.autoUpdateWeekly}
            onChange={(e) => onUpdateSettings({ autoUpdateWeekly: e.target.checked })}
            style={{ marginTop: 2 }}
          />
          <div>
            <div style={{ fontWeight: 500 }}>{t.weeklyAutoUpdate}</div>
            <div className="card-meta" style={{ marginTop: 2 }}>
              {t.weeklyAutoUpdateDesc}
            </div>
          </div>
        </label>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            marginTop: 12,
          }}
        >
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleCheck}
            disabled={checking || updating}
          >
            <RefreshCw size={12} className={checking ? 'spin' : ''} />
            <span>{checking ? t.checkingUpdate : t.checkUpdateBtn}</span>
          </button>

          {hasUpdate && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleApply}
              disabled={updating || checking}
            >
              <Download size={12} />
              <span>{updating ? t.updatingNow : t.applyUpdateBtn}</span>
            </button>
          )}

          <span className="card-meta">
            {t.lastChecked}: {formatDate(updateResult?.checkedAt ?? settings.lastUpdateCheckAt)}
          </span>
        </div>

        {statusMessage && (
          <div
            className="card-meta"
            style={{
              marginTop: 8,
              color:
                statusKind === 'error'
                  ? 'var(--lift-danger)'
                  : statusKind === 'updated' || statusKind === 'update-available'
                    ? 'var(--lift-accent)'
                    : undefined,
            }}
          >
            {statusMessage}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">頂部工具列快捷按鈕（Electron CDP・選用）</h3>
            <div className="card-desc" style={{ marginTop: 2 }}>
              在主視窗頂部 <code>...</code> 左側顯示階層開關按鈕（無 CDP 時自動靜默降級，不影響 Sidecar 與 <code>/lift</code>）。
            </div>
          </div>
        </div>

        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.autoOpenOnNewChat ?? true}
              onChange={(e) => onUpdateSettings({ autoOpenOnNewChat: e.target.checked })}
            />
            <span>開啟空白新對話時自動展開選單（輸入或點外部自動收合）</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={Boolean(settings.cdpEnabled)}
              onChange={(e) => onUpdateSettings({ cdpEnabled: e.target.checked })}
            />
            <span>啟用本機 CDP 連線（127.0.0.1:{settings.cdpPort ?? 9222}）</span>
          </label>

          <div className="card-meta" style={{ fontSize: 11, opacity: 0.85 }}>
            安全提示：開啟 <code>--remote-debugging-port={settings.cdpPort ?? 9222} --remote-allow-origins=http://127.0.0.1</code> 後，本機同使用者行程可存取 Electron 視窗，請確認環境安全再手動啟用。
          </div>
        </div>
      </div>
    </div>
  );
}

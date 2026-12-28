import { Download, FolderOpen, Globe, Palette, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { fetchCdpGuide, fetchCdpStatus, provisionCdpShortcut } from '../api';
import type { Messages } from '../i18n';
import type {
  FontSizePreference,
  HistoryFolderEntry,
  HostAppearance,
  LiftSettings,
  RuntimeEnvironment,
  ThemePreference,
  UpdateCheckResult,
} from '../types';
import { CapabilityBadges } from './CapabilityBadges';

interface SettingsTabProps {
  settings: LiftSettings;
  hostAppearance?: HostAppearance;
  runtimeEnvironment?: RuntimeEnvironment;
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
  runtimeEnvironment,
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
  const [cdpStatus, setCdpStatus] = useState<'disabled' | 'connected' | 'unavailable' | 'reconnecting'>(
    settings.cdpEnabled ? 'unavailable' : 'disabled',
  );
  const [cdpActivePort, setCdpActivePort] = useState<number | undefined>(undefined);
  const [cdpInjected, setCdpInjected] = useState<boolean>(false);
  const [cdpChecking, setCdpChecking] = useState(false);
  const [cdpProvisioning, setCdpProvisioning] = useState(false);
  const [cdpNotice, setCdpNotice] = useState<string | null>(null);
  const [cdpNoticeError, setCdpNoticeError] = useState<boolean>(false);
  const [cdpLaunchCommand, setCdpLaunchCommand] = useState<string>('');

  const refreshCdpInfo = useCallback(async () => {
    setCdpChecking(true);
    try {
      const [statusRes, guideRes] = await Promise.all([
        fetchCdpStatus().catch(() => null),
        fetchCdpGuide().catch(() => null),
      ]);
      if (statusRes) {
        setCdpStatus(statusRes.status);
        setCdpActivePort(statusRes.activePort);
        setCdpInjected(Boolean(statusRes.injected));
      }
      if (guideRes?.launchCommand) setCdpLaunchCommand(guideRes.launchCommand);
    } finally {
      setCdpChecking(false);
    }
  }, []);

  const handleProvisionCdp = async (enable: boolean) => {
    setCdpProvisioning(true);
    setCdpNotice(null);
    setCdpNoticeError(false);
    try {
      const res = await provisionCdpShortcut(enable);
      setCdpStatus(res.status);
      setCdpActivePort(res.activePort);
      setCdpNotice(res.message);
      setCdpNoticeError(res.ok === false);
      await onUpdateSettings({ cdpEnabled: enable });
    } catch (err) {
      setCdpNotice(err instanceof Error ? err.message : String(err));
      setCdpNoticeError(true);
    } finally {
      setCdpProvisioning(false);
    }
  };

  useEffect(() => {
    void refreshCdpInfo();
  }, [refreshCdpInfo, settings.cdpEnabled, settings.cdpPort]);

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
          <span
            className={`badge ${
              cdpStatus === 'connected' && cdpInjected
                ? 'success'
                : settings.cdpEnabled
                  ? 'warning'
                  : ''
            }`}
          >
            {cdpStatus === 'connected' && cdpInjected
              ? `已連線${cdpActivePort ? ` (埠 ${cdpActivePort})` : ''}`
              : cdpStatus === 'reconnecting'
                ? `等待視窗掛載${cdpActivePort ? ` (埠 ${cdpActivePort})` : ''}`
                : settings.cdpEnabled
                  ? '等待重啟 Antigravity'
                  : '已停用'}
          </span>
        </div>

        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.autoOpenOnNewChat ?? true}
              onChange={(e) => void onUpdateSettings({ autoOpenOnNewChat: e.target.checked })}
            />
            <span>開啟空白新對話時自動展開選單（輸入或點外部自動收合）</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={Boolean(settings.cdpEnabled)}
              onChange={(e) => void onUpdateSettings({ cdpEnabled: e.target.checked })}
            />
            <span>啟用本機 CDP 連線（自動偵測 DevToolsActivePort，備用埠 {settings.cdpPort ?? 9222}）</span>
          </label>

          {runtimeEnvironment?.cdpProvisionSupported === false ? (
            <div className="card-meta" style={{ fontSize: 12, color: 'var(--lift-warning)' }}>
              目前偵測為{' '}
              {runtimeEnvironment.isRemoteSsh
                ? 'Remote SSH'
                : runtimeEnvironment.isWsl
                  ? 'WSL'
                  : '遠端'}{' '}
              環境，不支援自動修改桌面啟動捷徑（CDP 捷徑佈建已隱藏；若需使用請在本機端桌面環境手動設定）。
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleProvisionCdp(true)}
                disabled={cdpProvisioning}
              >
                <span>{cdpProvisioning ? '設定中…' : '一鍵設定啟動捷徑（自動開啟 CDP）'}</span>
              </button>

              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleProvisionCdp(false)}
                disabled={cdpProvisioning}
              >
                <span>還原捷徑</span>
              </button>

              {settings.cdpEnabled && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void refreshCdpInfo()}
                  disabled={cdpChecking}
                >
                  <RefreshCw size={12} className={cdpChecking ? 'spin' : ''} />
                  <span>{cdpChecking ? '檢查中…' : '重新檢查連線'}</span>
                </button>
              )}
            </div>
          )}

          {cdpNotice && (
            <div
              className="card-meta"
              style={{
                fontSize: 12,
                color: cdpNoticeError ? 'var(--lift-danger)' : 'var(--lift-accent)',
              }}
            >
              {cdpNotice}
            </div>
          )}

          {settings.cdpEnabled && cdpStatus !== 'connected' && cdpLaunchCommand && (
            <div className="card-meta" style={{ fontSize: 11 }}>
              手動啟動指令（備用）：<code>{cdpLaunchCommand}</code>
            </div>
          )}

          <div className="card-meta" style={{ fontSize: 11, opacity: 0.85 }}>
            安全提示：點擊「一鍵設定啟動捷徑」會為 Antigravity 捷徑加上 <code>--remote-debugging-port=0 --remote-allow-origins=http://127.0.0.1</code>（動態埠，重啟後自動偵測連線），本機同使用者行程可存取 Electron 視窗，請確認環境安全再手動啟用。
          </div>
        </div>
      </div>
    </div>
  );
}

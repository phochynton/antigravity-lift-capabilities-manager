import { Download, Globe, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { Messages } from '../i18n';
import type { LiftSettings, UpdateCheckResult } from '../types';

interface SettingsTabProps {
  settings: LiftSettings;
  version: string;
  t: Messages;
  onUpdateSettings: (patch: Partial<LiftSettings>) => Promise<void>;
  onCheckUpdate: () => Promise<UpdateCheckResult>;
  onApplyUpdate: () => Promise<UpdateCheckResult>;
}

export function SettingsTab({
  settings,
  version,
  t,
  onUpdateSettings,
  onCheckUpdate,
  onApplyUpdate,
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
                  ? 'var(--danger)'
                  : statusKind === 'updated' || statusKind === 'update-available'
                    ? 'var(--accent)'
                    : undefined,
            }}
          >
            {statusMessage}
          </div>
        )}
      </div>
    </div>
  );
}

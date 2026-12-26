import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { SupportedLocale } from './i18n.js';

const execFileAsync = promisify(execFile);

export type LocalePreference = 'auto' | SupportedLocale;
export type ThemePreference = 'auto' | 'light' | 'dark';
export type FontSizePreference = 'auto' | 'sm' | 'md' | 'lg';

export interface LiftSettings {
  locale: LocalePreference;
  autoUpdateWeekly: boolean;
  theme: ThemePreference;
  fontSize: FontSizePreference;
  autoOpenOnNewChat?: boolean;
  cdpEnabled?: boolean;
  cdpPort?: number;
  recordedHistoryPaths?: string[];
  dismissedHistoryPaths?: string[];
  lastUpdateCheckAt?: string;
  lastUpdateStatus?: 'up-to-date' | 'update-available' | 'updated' | 'error';
  lastUpdateMessage?: string;
}

export interface UpdateCheckResult {
  ok: boolean;
  status: 'up-to-date' | 'update-available' | 'updated' | 'error';
  currentCommit?: string;
  remoteCommit?: string;
  commitsBehind: number;
  version?: string;
  checkedAt: string;
  message: string;
}

const DEFAULT_SETTINGS: LiftSettings = {
  locale: 'auto',
  autoUpdateWeekly: false,
  theme: 'auto',
  fontSize: 'auto',
  autoOpenOnNewChat: true,
  cdpEnabled: false,
  cdpPort: 9222,
};

const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function isValidLocalePref(value: unknown): value is LocalePreference {
  return value === 'auto' || value === 'zh-TW' || value === 'zh-CN' || value === 'en';
}

function isValidThemePref(value: unknown): value is ThemePreference {
  return value === 'auto' || value === 'light' || value === 'dark';
}

function isValidFontSizePref(value: unknown): value is FontSizePreference {
  return value === 'auto' || value === 'sm' || value === 'md' || value === 'lg';
}

function sanitizeDismissedPaths(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const cleaned = Array.from(
    new Set(
      value
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim()),
    ),
  );
  return cleaned.length > 0 ? cleaned : undefined;
}

export async function readLiftSettings(liftHome: string): Promise<LiftSettings> {
  const settingsPath = join(liftHome, 'settings.json');
  try {
    const raw = await readFile(settingsPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LiftSettings>;
    const recordedHistoryPaths = sanitizeDismissedPaths(parsed.recordedHistoryPaths);
    const dismissedHistoryPaths = sanitizeDismissedPaths(parsed.dismissedHistoryPaths);
    return {
      locale: isValidLocalePref(parsed.locale) ? parsed.locale : 'auto',
      autoUpdateWeekly: Boolean(parsed.autoUpdateWeekly),
      theme: isValidThemePref(parsed.theme) ? parsed.theme : 'auto',
      fontSize: isValidFontSizePref(parsed.fontSize) ? parsed.fontSize : 'auto',
      autoOpenOnNewChat:
        typeof parsed.autoOpenOnNewChat === 'boolean' ? parsed.autoOpenOnNewChat : true,
      cdpEnabled: typeof parsed.cdpEnabled === 'boolean' ? parsed.cdpEnabled : false,
      cdpPort:
        typeof parsed.cdpPort === 'number' && parsed.cdpPort >= 1024 && parsed.cdpPort <= 65535
          ? Math.floor(parsed.cdpPort)
          : 9222,
      ...(recordedHistoryPaths ? { recordedHistoryPaths } : {}),
      ...(dismissedHistoryPaths ? { dismissedHistoryPaths } : {}),
      lastUpdateCheckAt:
        typeof parsed.lastUpdateCheckAt === 'string' ? parsed.lastUpdateCheckAt : undefined,
      lastUpdateStatus:
        parsed.lastUpdateStatus === 'up-to-date' ||
        parsed.lastUpdateStatus === 'update-available' ||
        parsed.lastUpdateStatus === 'updated' ||
        parsed.lastUpdateStatus === 'error'
          ? parsed.lastUpdateStatus
          : undefined,
      lastUpdateMessage:
        typeof parsed.lastUpdateMessage === 'string' ? parsed.lastUpdateMessage : undefined,
    };
  } catch {
    // Fallback: migrate legacy locale.json if it exists
    try {
      const legacyRaw = await readFile(join(liftHome, 'locale.json'), 'utf8');
      const legacy = JSON.parse(legacyRaw) as { locale?: unknown };
      if (isValidLocalePref(legacy.locale)) {
        return { ...DEFAULT_SETTINGS, locale: legacy.locale };
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_SETTINGS };
  }
}

export async function writeLiftSettings(
  liftHome: string,
  patch: Partial<LiftSettings>,
): Promise<LiftSettings> {
  const current = await readLiftSettings(liftHome);
  const nextRecorded =
    patch.recordedHistoryPaths !== undefined
      ? sanitizeDismissedPaths(patch.recordedHistoryPaths)
      : current.recordedHistoryPaths;
  const nextDismissed =
    patch.dismissedHistoryPaths !== undefined
      ? sanitizeDismissedPaths(patch.dismissedHistoryPaths)
      : current.dismissedHistoryPaths;
  const next: LiftSettings = {
    ...current,
    ...patch,
    locale: patch.locale !== undefined && isValidLocalePref(patch.locale) ? patch.locale : current.locale,
    autoUpdateWeekly:
      patch.autoUpdateWeekly !== undefined ? Boolean(patch.autoUpdateWeekly) : current.autoUpdateWeekly,
    theme: patch.theme !== undefined && isValidThemePref(patch.theme) ? patch.theme : current.theme,
    fontSize:
      patch.fontSize !== undefined && isValidFontSizePref(patch.fontSize)
        ? patch.fontSize
        : current.fontSize,
    autoOpenOnNewChat:
      patch.autoOpenOnNewChat !== undefined
        ? Boolean(patch.autoOpenOnNewChat)
        : (current.autoOpenOnNewChat ?? true),
    cdpEnabled:
      patch.cdpEnabled !== undefined ? Boolean(patch.cdpEnabled) : (current.cdpEnabled ?? false),
    cdpPort:
      typeof patch.cdpPort === 'number' && patch.cdpPort >= 1024 && patch.cdpPort <= 65535
        ? Math.floor(patch.cdpPort)
        : (current.cdpPort ?? 9222),
  };
  if (nextRecorded) {
    next.recordedHistoryPaths = nextRecorded;
  } else {
    delete next.recordedHistoryPaths;
  }
  if (nextDismissed) {
    next.dismissedHistoryPaths = nextDismissed;
  } else {
    delete next.dismissedHistoryPaths;
  }
  const settingsPath = join(liftHome, 'settings.json');
  await mkdir(dirname(settingsPath), { recursive: true });
  await writeFile(settingsPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return next;
}

export async function recordHistoryFolders(
  liftHome: string,
  paths: string[],
  opts?: { undismiss?: boolean },
): Promise<LiftSettings> {
  const current = await readLiftSettings(liftHome);
  const norm = (p: string) => {
    let resolved = resolve(p);
    try {
      if (existsSync(resolved)) {
        resolved = realpathSync(resolved);
      }
    } catch {
      // fallback to resolve()
    }
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  const dismissedSet = new Set((current.dismissedHistoryPaths ?? []).map(norm));
  const recorded = [...(current.recordedHistoryPaths ?? [])];
  const recordedSet = new Set(recorded.map(norm));
  let changed = false;
  let nextDismissed = current.dismissedHistoryPaths ? [...current.dismissedHistoryPaths] : [];

  for (const raw of paths) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const resolved = resolve(trimmed);
    const key = norm(resolved);
    if (opts?.undismiss && dismissedSet.has(key)) {
      dismissedSet.delete(key);
      nextDismissed = nextDismissed.filter((p) => norm(p) !== key);
      changed = true;
    }
    if (dismissedSet.has(key)) continue;
    if (!recordedSet.has(key)) {
      recordedSet.add(key);
      recorded.push(resolved);
      changed = true;
    }
  }

  if (!changed) return current;
  return writeLiftSettings(liftHome, {
    recordedHistoryPaths: recorded,
    dismissedHistoryPaths: nextDismissed,
  });
}

export interface HostAppearance {
  theme?: 'light' | 'dark';
  fontSize: FontSizePreference;
}

export async function readHostAppearance(geminiHome: string): Promise<HostAppearance> {
  const configPath = join(geminiHome, 'config', 'config.json');
  try {
    const raw = await readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      userSettings?: { themeMode?: unknown; fontSize?: unknown };
    };
    const us = parsed.userSettings;
    let theme: 'light' | 'dark' | undefined;
    if (typeof us?.themeMode === 'string') {
      const upper = us.themeMode.toUpperCase();
      if (upper.includes('LIGHT')) theme = 'light';
      else if (upper.includes('DARK')) theme = 'dark';
    }
    let fontSize: FontSizePreference = 'md';
    if (us?.fontSize === 12) fontSize = 'sm';
    else if (us?.fontSize === 16) fontSize = 'lg';
    else if (us?.fontSize === 14) fontSize = 'md';
    return { ...(theme ? { theme } : {}), fontSize };
  } catch {
    return { fontSize: 'md' };
  }
}

export function isWeeklyUpdateDue(
  settings: Pick<LiftSettings, 'autoUpdateWeekly' | 'lastUpdateCheckAt'>,
  nowMs = Date.now(),
): boolean {
  if (!settings.autoUpdateWeekly) return false;
  if (!settings.lastUpdateCheckAt) return true;
  const parsed = Date.parse(settings.lastUpdateCheckAt);
  if (Number.isNaN(parsed)) return true;
  return nowMs - parsed >= ONE_WEEK_MS;
}

export async function readPluginVersion(repoDir: string): Promise<string> {
  try {
    const raw = await readFile(join(repoDir, 'plugin.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // ignore
  }
  return '1.0.0';
}

async function runGit(repoDir: string, args: string[], timeoutMs = 20000): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', repoDir, ...args], {
    timeout: timeoutMs,
    windowsHide: true,
  });
  return stdout.trim();
}

export async function checkPluginUpdate(opts: {
  repoDir: string;
  liftHome: string;
  timeoutMs?: number;
}): Promise<UpdateCheckResult> {
  const repoDir = resolve(opts.repoDir);
  const checkedAt = new Date().toISOString();
  const version = await readPluginVersion(repoDir);
  const timeoutMs = opts.timeoutMs ?? 20000;

  if (!existsSync(join(repoDir, '.git'))) {
    const msg = 'Not a git installation; automatic update check is unavailable.';
    await writeLiftSettings(opts.liftHome, {
      lastUpdateCheckAt: checkedAt,
      lastUpdateStatus: 'error',
      lastUpdateMessage: msg,
    });
    return {
      ok: false,
      status: 'error',
      commitsBehind: 0,
      version,
      checkedAt,
      message: msg,
    };
  }

  try {
    const branch = (await runGit(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD'], timeoutMs)) || 'main';
    if (branch === 'HEAD') {
      const msg = 'Repository is in detached HEAD state; switch to a branch to check updates.';
      await writeLiftSettings(opts.liftHome, {
        lastUpdateCheckAt: checkedAt,
        lastUpdateStatus: 'error',
        lastUpdateMessage: msg,
      });
      return {
        ok: false,
        status: 'error',
        commitsBehind: 0,
        version,
        checkedAt,
        message: msg,
      };
    }
    await runGit(repoDir, ['fetch', 'origin', branch, '--quiet'], timeoutMs);
    const currentCommit = await runGit(repoDir, ['rev-parse', '--short', 'HEAD'], timeoutMs);
    const remoteRef = `origin/${branch}`;
    const remoteCommit = await runGit(repoDir, ['rev-parse', '--short', remoteRef], timeoutMs);
    const behindRaw = await runGit(repoDir, ['rev-list', '--count', `HEAD..${remoteRef}`], timeoutMs);
    const commitsBehind = Number.parseInt(behindRaw, 10) || 0;

    const status = commitsBehind > 0 ? 'update-available' : 'up-to-date';
    const message =
      commitsBehind > 0
        ? `${commitsBehind} new commit(s) available (${currentCommit} -> ${remoteCommit})`
        : `Already up to date (${currentCommit})`;

    await writeLiftSettings(opts.liftHome, {
      lastUpdateCheckAt: checkedAt,
      lastUpdateStatus: status,
      lastUpdateMessage: message,
    });

    return {
      ok: true,
      status,
      currentCommit,
      remoteCommit,
      commitsBehind,
      version,
      checkedAt,
      message,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await writeLiftSettings(opts.liftHome, {
      lastUpdateCheckAt: checkedAt,
      lastUpdateStatus: 'error',
      lastUpdateMessage: message,
    });
    return {
      ok: false,
      status: 'error',
      commitsBehind: 0,
      version,
      checkedAt,
      message,
    };
  }
}

export async function applyPluginUpdate(opts: {
  repoDir: string;
  liftHome: string;
}): Promise<UpdateCheckResult> {
  const repoDir = resolve(opts.repoDir);
  const checkedAt = new Date().toISOString();

  const check = await checkPluginUpdate(opts);
  if (!check.ok) {
    return check;
  }
  if (check.commitsBehind === 0) {
    return check;
  }

  try {
    const branch = (await runGit(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD'])) || 'main';
    await runGit(repoDir, ['pull', '--ff-only', 'origin', branch]);
    const newCommit = await runGit(repoDir, ['rev-parse', '--short', 'HEAD']);
    const version = await readPluginVersion(repoDir);
    const message = `Updated to ${newCommit} (restart Antigravity or reload panel to apply)`;

    await writeLiftSettings(opts.liftHome, {
      lastUpdateCheckAt: checkedAt,
      lastUpdateStatus: 'updated',
      lastUpdateMessage: message,
    });

    return {
      ok: true,
      status: 'updated',
      currentCommit: newCommit,
      remoteCommit: check.remoteCommit,
      commitsBehind: 0,
      version,
      checkedAt,
      message,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await writeLiftSettings(opts.liftHome, {
      lastUpdateCheckAt: checkedAt,
      lastUpdateStatus: 'error',
      lastUpdateMessage: message,
    });
    return {
      ok: false,
      status: 'error',
      currentCommit: check.currentCommit,
      remoteCommit: check.remoteCommit,
      commitsBehind: check.commitsBehind,
      version: check.version,
      checkedAt,
      message,
    };
  }
}

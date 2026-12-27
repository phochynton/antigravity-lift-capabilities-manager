import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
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

export interface UpdateRecoveryResult {
  recovered: boolean;
  reason?:
    | 'no-marker'
    | 'in-progress'
    | 'already-applied'
    | 'completed-advancing'
    | 'head-diverged'
    | 'user-modified'
    | 'index-locked'
    | 'restored'
    | 'error';
  restoredCommit?: string;
  error?: string;
}

interface UpdateLockPayload {
  pid: number;
  startedAt: string;
}

interface UpdateMarker {
  pid: number;
  origHead: string;
  targetSha: string;
  phase: 'staging' | 'manifest' | 'advancing';
  addedPaths: string[];
  startedAt: string;
}

const UPDATE_LOCK_FILE = 'lift-update.lock';
const UPDATE_MARKER_FILE = 'lift-update-in-progress.json';
const INDEX_LOCK_STALE_WINDOW_MS = 60_000;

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

async function runGitRaw(repoDir: string, args: string[], timeoutMs = 20000): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', repoDir, ...args], {
    timeout: timeoutMs,
    windowsHide: true,
  });
  return stdout;
}

async function runGit(repoDir: string, args: string[], timeoutMs = 20000): Promise<string> {
  return (await runGitRaw(repoDir, args, timeoutMs)).trim();
}

async function tryRunGit(repoDir: string, args: string[], timeoutMs = 20000): Promise<string | null> {
  try {
    return await runGit(repoDir, args, timeoutMs);
  } catch {
    return null;
  }
}

function parseNulList(raw: string): string[] {
  return raw.split('\0').filter((entry) => entry.length > 0);
}

function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === 'EPERM';
  }
}

async function safeUnlink(filePath: string): Promise<void> {
  try {
    await unlink(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw err;
    }
  }
}

async function acquireUpdateLock(
  repoDir: string,
  isPidAlive: (pid: number) => boolean,
): Promise<{ acquired: true; release: () => Promise<void> } | { acquired: false }> {
  const lockPath = join(repoDir, '.git', UPDATE_LOCK_FILE);
  const payload: UpdateLockPayload = {
    pid: process.pid,
    startedAt: new Date().toISOString(),
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await writeFile(lockPath, `${JSON.stringify(payload, null, 2)}\n`, {
        encoding: 'utf8',
        flag: 'wx',
      });
      return {
        acquired: true,
        release: async () => {
          await safeUnlink(lockPath);
        },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') {
        throw err;
      }
      let existingPid: number | undefined;
      try {
        const raw = await readFile(lockPath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<UpdateLockPayload>;
        if (typeof parsed.pid === 'number') {
          existingPid = parsed.pid;
        }
      } catch {
        // Corrupt or concurrently removed lock file; treat as dead/stale
      }
      if (existingPid !== undefined && isPidAlive(existingPid)) {
        return { acquired: false };
      }
      await safeUnlink(lockPath);
    }
  }
  return { acquired: false };
}

async function writeUpdateMarker(markerPath: string, marker: UpdateMarker): Promise<void> {
  await writeFile(markerPath, `${JSON.stringify(marker, null, 2)}\n`, 'utf8');
}

async function gitBlobHash(repoDir: string, ref: string, relPath: string): Promise<string | null> {
  return tryRunGit(repoDir, ['rev-parse', '--verify', `${ref}:${relPath}`]);
}

async function worktreeBlobHash(repoDir: string, relPath: string): Promise<string | null> {
  return tryRunGit(repoDir, ['hash-object', `--path=${relPath}`, '--', relPath]);
}

async function allChangedFilesMatchTarget(
  repoDir: string,
  origHead: string,
  targetSha: string,
): Promise<boolean> {
  const diffRaw = await runGitRaw(repoDir, [
    'diff',
    '--no-renames',
    '--name-status',
    '-z',
    origHead,
    targetSha,
  ]);
  const tokens = parseNulList(diffRaw);
  const pathsToCheck = new Set<string>();
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    pathsToCheck.add(tokens[i + 1]!);
  }

  const unstaged = parseNulList(await runGitRaw(repoDir, ['diff', '--name-only', '-z', 'HEAD']));
  const staged = parseNulList(await runGitRaw(repoDir, ['diff', '--cached', '--name-only', '-z']));
  for (const p of [...unstaged, ...staged]) {
    pathsToCheck.add(p);
  }

  for (const relPath of pathsToCheck) {
    const targetHash = await gitBlobHash(repoDir, targetSha, relPath);
    const fullPath = join(repoDir, relPath);
    const onDisk = existsSync(fullPath);
    if (targetHash === null) {
      if (onDisk) return false;
    } else {
      if (!onDisk) return false;
      const wtHash = await worktreeBlobHash(repoDir, relPath);
      if (wtHash !== targetHash) return false;
    }
  }

  return true;
}

async function recoverInterruptedPluginUpdateUnlocked(
  repoDir: string,
  isPidAlive: (pid: number) => boolean,
): Promise<UpdateRecoveryResult> {
  const gitDir = join(repoDir, '.git');
  const markerPath = join(gitDir, UPDATE_MARKER_FILE);
  if (!existsSync(markerPath)) {
    return { recovered: false, reason: 'no-marker' };
  }

  let marker: UpdateMarker;
  try {
    const raw = await readFile(markerPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<UpdateMarker>;
    if (
      typeof parsed.origHead !== 'string' ||
      !parsed.origHead ||
      typeof parsed.targetSha !== 'string' ||
      !parsed.targetSha ||
      (parsed.phase !== 'staging' && parsed.phase !== 'manifest' && parsed.phase !== 'advancing')
    ) {
      return { recovered: false, reason: 'error', error: 'Invalid update marker format' };
    }
    marker = {
      pid: typeof parsed.pid === 'number' ? parsed.pid : -1,
      origHead: parsed.origHead,
      targetSha: parsed.targetSha,
      phase: parsed.phase,
      addedPaths: Array.isArray(parsed.addedPaths)
        ? parsed.addedPaths.filter((p): p is string => typeof p === 'string' && p.length > 0)
        : [],
      startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : '',
    };
  } catch (err) {
    return {
      recovered: false,
      reason: 'error',
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (marker.pid > 0 && marker.pid !== process.pid && isPidAlive(marker.pid)) {
    return { recovered: false, reason: 'in-progress' };
  }

  const indexLockPath = join(gitDir, 'index.lock');
  if (existsSync(indexLockPath)) {
    try {
      const st = await stat(indexLockPath);
      const startedMs = Date.parse(marker.startedAt);
      if (!Number.isNaN(startedMs) && st.mtimeMs <= startedMs + INDEX_LOCK_STALE_WINDOW_MS) {
        await safeUnlink(indexLockPath);
      } else {
        return { recovered: false, reason: 'index-locked' };
      }
    } catch {
      return { recovered: false, reason: 'index-locked' };
    }
  }

  const currentHead = await runGit(repoDir, ['rev-parse', 'HEAD']);
  if (currentHead === marker.targetSha) {
    await safeUnlink(markerPath);
    return { recovered: true, reason: 'already-applied', restoredCommit: marker.targetSha };
  }

  if (currentHead !== marker.origHead) {
    return { recovered: false, reason: 'head-diverged' };
  }

  if (marker.phase === 'advancing') {
    const matchesTarget = await allChangedFilesMatchTarget(
      repoDir,
      marker.origHead,
      marker.targetSha,
    );
    if (matchesTarget) {
      await runGit(repoDir, ['reset', '--soft', marker.targetSha]);
      await safeUnlink(markerPath);
      return {
        recovered: true,
        reason: 'completed-advancing',
        restoredCommit: marker.targetSha,
      };
    }
  }

  // Verify every modified tracked file matches either origHead or targetSha before resetting
  const unstaged = parseNulList(await runGitRaw(repoDir, ['diff', '--name-only', '-z', 'HEAD']));
  const staged = parseNulList(await runGitRaw(repoDir, ['diff', '--cached', '--name-only', '-z']));
  const dirtyPaths = new Set([...unstaged, ...staged]);

  for (const relPath of dirtyPaths) {
    const origHash = await gitBlobHash(repoDir, marker.origHead, relPath);
    const targetHash = await gitBlobHash(repoDir, marker.targetSha, relPath);
    const fullPath = join(repoDir, relPath);
    if (!existsSync(fullPath)) {
      if (origHash !== null && targetHash !== null) {
        return { recovered: false, reason: 'user-modified' };
      }
    } else {
      const wtHash = await worktreeBlobHash(repoDir, relPath);
      if (wtHash === null || (wtHash !== origHash && wtHash !== targetHash)) {
        return { recovered: false, reason: 'user-modified' };
      }
    }
  }

  // Remove ONLY addedPaths whose content matches targetSha (CRLF-safe via git hash-object --path)
  for (const relPath of marker.addedPaths) {
    const fullPath = join(repoDir, relPath);
    if (!existsSync(fullPath)) continue;
    const targetHash = await gitBlobHash(repoDir, marker.targetSha, relPath);
    const wtHash = await worktreeBlobHash(repoDir, relPath);
    if (targetHash !== null && wtHash === targetHash) {
      await safeUnlink(fullPath);
    }
  }

  await runGit(repoDir, ['reset', '--hard', marker.origHead]);
  await safeUnlink(markerPath);
  return { recovered: true, reason: 'restored', restoredCommit: marker.origHead };
}

export async function recoverInterruptedPluginUpdate(
  repoDir: string,
  opts?: { isPidAlive?: (pid: number) => boolean },
): Promise<UpdateRecoveryResult> {
  const resolvedDir = resolve(repoDir);
  if (!existsSync(join(resolvedDir, '.git'))) {
    return { recovered: false, reason: 'no-marker' };
  }

  const isPidAlive = opts?.isPidAlive ?? defaultIsPidAlive;
  const lock = await acquireUpdateLock(resolvedDir, isPidAlive);
  if (!lock.acquired) {
    return { recovered: false, reason: 'in-progress' };
  }

  try {
    return await recoverInterruptedPluginUpdateUnlocked(resolvedDir, isPidAlive);
  } catch (err) {
    return {
      recovered: false,
      reason: 'error',
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await lock.release();
  }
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
  onPhase?: (phase: 'staging' | 'manifest' | 'advancing') => void | Promise<void>;
}): Promise<UpdateCheckResult> {
  const repoDir = resolve(opts.repoDir);
  const checkedAt = new Date().toISOString();
  const initialVersion = await readPluginVersion(repoDir);

  const fail = async (
    message: string,
    extra?: Partial<Pick<UpdateCheckResult, 'currentCommit' | 'remoteCommit' | 'commitsBehind'>>,
  ): Promise<UpdateCheckResult> => {
    await writeLiftSettings(opts.liftHome, {
      lastUpdateCheckAt: checkedAt,
      lastUpdateStatus: 'error',
      lastUpdateMessage: message,
    });
    return {
      ok: false,
      status: 'error',
      currentCommit: extra?.currentCommit,
      remoteCommit: extra?.remoteCommit,
      commitsBehind: extra?.commitsBehind ?? 0,
      version: await readPluginVersion(repoDir),
      checkedAt,
      message,
    };
  };

  if (!existsSync(join(repoDir, '.git'))) {
    return fail('Not a git installation; automatic update is unavailable.');
  }

  const lock = await acquireUpdateLock(repoDir, defaultIsPidAlive);
  if (!lock.acquired) {
    return fail('Another plugin update is already in progress.');
  }

  let currentCommit: string | undefined;
  let remoteCommit: string | undefined;
  let commitsBehind = 0;
  let rollbackState: {
    origHead: string;
    targetSha: string;
    addedPaths: string[];
    markerPath: string;
  } | null = null;

  try {
    // 1. Recover any previously interrupted update before pre-flight
    const recovery = await recoverInterruptedPluginUpdateUnlocked(repoDir, defaultIsPidAlive);
    if (!recovery.recovered && recovery.reason !== 'no-marker') {
      const detail = recovery.error ? `: ${recovery.error}` : '';
      return fail(
        `Cannot start update due to unrecovered interrupted update (${recovery.reason ?? 'unknown'}${detail}).`,
      );
    }

    // 2. Pre-flight checks
    const branch = (await runGit(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD'])) || 'main';
    if (branch === 'HEAD') {
      return fail('Repository is in detached HEAD state; switch to a branch to update.');
    }

    const porcelain = await runGit(repoDir, ['status', '--porcelain']);
    if (porcelain.length > 0) {
      return fail('Working tree has uncommitted changes; commit or stash them before updating.');
    }

    const origHead = await runGit(repoDir, ['rev-parse', 'HEAD']);
    currentCommit = await runGit(repoDir, ['rev-parse', '--short', origHead]);

    await runGit(repoDir, ['fetch', 'origin', branch, '--quiet']);
    const targetSha = await runGit(repoDir, ['rev-parse', `origin/${branch}`]);
    remoteCommit = await runGit(repoDir, ['rev-parse', '--short', targetSha]);

    if (origHead === targetSha) {
      const version = await readPluginVersion(repoDir);
      const message = `Already up to date (${currentCommit})`;
      await writeLiftSettings(opts.liftHome, {
        lastUpdateCheckAt: checkedAt,
        lastUpdateStatus: 'up-to-date',
        lastUpdateMessage: message,
      });
      return {
        ok: true,
        status: 'up-to-date',
        currentCommit,
        remoteCommit,
        commitsBehind: 0,
        version,
        checkedAt,
        message,
      };
    }

    const isAncestor =
      (await tryRunGit(repoDir, ['merge-base', '--is-ancestor', origHead, targetSha])) !== null;
    if (!isAncestor) {
      return fail(
        `Local branch "${branch}" has diverged from origin/${branch}; cannot fast-forward.`,
        { currentCommit, remoteCommit, commitsBehind: 0 },
      );
    }

    const behindRaw = await runGit(repoDir, ['rev-list', '--count', `${origHead}..${targetSha}`]);
    commitsBehind = Number.parseInt(behindRaw, 10) || 0;

    // 3. Compute added paths (including rename destinations via --no-renames)
    const addedPaths = parseNulList(
      await runGitRaw(repoDir, [
        'diff',
        '--no-renames',
        '--name-only',
        '--diff-filter=A',
        '-z',
        origHead,
        targetSha,
      ]),
    );

    // 4. Write crash-recovery marker and execute staged update
    const markerPath = join(repoDir, '.git', UPDATE_MARKER_FILE);
    const marker: UpdateMarker = {
      pid: process.pid,
      origHead,
      targetSha,
      phase: 'staging',
      addedPaths,
      startedAt: new Date().toISOString(),
    };
    await writeUpdateMarker(markerPath, marker);
    rollbackState = { origHead, targetSha, addedPaths, markerPath };

    await opts.onPhase?.('staging');
    await runGit(repoDir, ['checkout', '--no-overlay', targetSha, '--', '.', ':(exclude)plugin.json']);

    marker.phase = 'manifest';
    await writeUpdateMarker(markerPath, marker);
    await opts.onPhase?.('manifest');
    if ((await gitBlobHash(repoDir, targetSha, 'plugin.json')) !== null) {
      await runGit(repoDir, ['checkout', targetSha, '--', 'plugin.json']);
    }

    marker.phase = 'advancing';
    await writeUpdateMarker(markerPath, marker);
    await opts.onPhase?.('advancing');
    await runGit(repoDir, ['reset', '--soft', targetSha]);

    rollbackState = null;
    await safeUnlink(markerPath);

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
      remoteCommit,
      commitsBehind: 0,
      version,
      checkedAt,
      message,
    };
  } catch (err) {
    if (rollbackState) {
      try {
        const headNow = await tryRunGit(repoDir, ['rev-parse', 'HEAD']);
        if (headNow === rollbackState.targetSha) {
          await safeUnlink(rollbackState.markerPath);
        } else {
          for (const relPath of rollbackState.addedPaths) {
            const fullPath = join(repoDir, relPath);
            if (!existsSync(fullPath)) continue;
            const targetHash = await gitBlobHash(repoDir, rollbackState.targetSha, relPath);
            const wtHash = await worktreeBlobHash(repoDir, relPath);
            if (targetHash !== null && wtHash === targetHash) {
              await safeUnlink(fullPath);
            }
          }
          await runGit(repoDir, ['reset', '--hard', rollbackState.origHead]);
          await safeUnlink(rollbackState.markerPath);
        }
      } catch {
        // Leave marker on disk so next startup crash-recovery can reconcile
      }
    }

    const message = err instanceof Error ? err.message : String(err);
    await writeLiftSettings(opts.liftHome, {
      lastUpdateCheckAt: checkedAt,
      lastUpdateStatus: 'error',
      lastUpdateMessage: message,
    });
    return {
      ok: false,
      status: 'error',
      currentCommit,
      remoteCommit,
      commitsBehind,
      version: initialVersion,
      checkedAt,
      message,
    };
  } finally {
    await lock.release();
  }
}

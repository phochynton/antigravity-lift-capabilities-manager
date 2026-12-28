import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyPluginUpdate,
  isWeeklyUpdateDue,
  readLiftSettings,
  recoverInterruptedPluginUpdate,
  writeLiftSettings,
} from '../../src/core/settings.js';

describe('Lift Settings & Weekly Auto-Update', () => {
  const createdDirs: string[] = [];

  function makeTempDir(prefix = 'lift-settings-'): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    createdDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of createdDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('persists locale and autoUpdateWeekly in settings.json', async () => {
    const liftHome = makeTempDir();
    const initial = await readLiftSettings(liftHome);
    expect(initial.locale).toBe('auto');
    expect(initial.autoUpdateWeekly).toBe(false);

    const updated = await writeLiftSettings(liftHome, {
      locale: 'zh-TW',
      autoUpdateWeekly: true,
    });
    expect(updated.locale).toBe('zh-TW');
    expect(updated.autoUpdateWeekly).toBe(true);

    const reloaded = await readLiftSettings(liftHome);
    expect(reloaded).toEqual(updated);
  });

  it('migrates legacy locale.json when settings.json is absent', async () => {
    const liftHome = makeTempDir();
    writeFileSync(join(liftHome, 'locale.json'), JSON.stringify({ locale: 'en' }), 'utf8');
    const settings = await readLiftSettings(liftHome);
    expect(settings.locale).toBe('en');
  });

  it('computes weekly update due state accurately', () => {
    const now = Date.parse('2026-12-01T00:00:00.000Z');
    expect(isWeeklyUpdateDue({ locale: 'auto', autoUpdateWeekly: false }, now)).toBe(false);
    expect(isWeeklyUpdateDue({ locale: 'auto', autoUpdateWeekly: true }, now)).toBe(true);
    expect(
      isWeeklyUpdateDue(
        {
          locale: 'auto',
          autoUpdateWeekly: true,
          lastUpdateCheckAt: '2026-11-28T00:00:00.000Z',
        },
        now,
      ),
    ).toBe(false);
    expect(
      isWeeklyUpdateDue(
        {
          locale: 'auto',
          autoUpdateWeekly: true,
          lastUpdateCheckAt: '2026-11-20T00:00:00.000Z',
        },
        now,
      ),
    ).toBe(true);
  });

  it('persists theme, fontSize, and dismissedHistoryPaths with defaults and validation', async () => {
    const liftHome = makeTempDir();
    const initial = await readLiftSettings(liftHome);
    expect(initial.theme).toBe('auto');
    expect(initial.fontSize).toBe('auto');
    expect(initial.dismissedHistoryPaths).toBeUndefined();

    const updated = await writeLiftSettings(liftHome, {
      theme: 'light',
      fontSize: 'lg',
      dismissedHistoryPaths: ['/tmp/old-proj', '/tmp/old-proj'],
    });
    expect(updated.theme).toBe('light');
    expect(updated.fontSize).toBe('lg');
    expect(updated.dismissedHistoryPaths).toEqual(['/tmp/old-proj']);

    const reloaded = await readLiftSettings(liftHome);
    expect(reloaded).toEqual(updated);

    // Invalid values fall back to safe defaults
    writeFileSync(
      join(liftHome, 'settings.json'),
      JSON.stringify({ locale: 'en', theme: 'neon', fontSize: 'xl', dismissedHistoryPaths: [123, '/tmp/ok'] }),
      'utf8',
    );
    const sanitized = await readLiftSettings(liftHome);
    expect(sanitized.theme).toBe('auto');
    expect(sanitized.fontSize).toBe('auto');
    expect(sanitized.dismissedHistoryPaths).toEqual(['/tmp/ok']);
  });

  it('reads Antigravity host userSettings (themeMode and fontSize 12/14/16) read-only from config.json', async () => {
    const { mkdirSync } = await import('node:fs');
    const { readHostAppearance } = await import('../../src/core/settings.js');
    const geminiHome = makeTempDir('lift-gemini-');
    expect(await readHostAppearance(geminiHome)).toEqual({ fontSize: 'md' });

    mkdirSync(join(geminiHome, 'config'), { recursive: true });
    writeFileSync(
      join(geminiHome, 'config', 'config.json'),
      JSON.stringify({
        userSettings: {
          themeMode: 'THEME_MODE_LIGHT',
          fontSize: 16,
        },
      }),
      'utf8',
    );
    expect(await readHostAppearance(geminiHome)).toEqual({
      theme: 'light',
      fontSize: 'lg',
    });

    writeFileSync(
      join(geminiHome, 'config', 'config.json'),
      JSON.stringify({
        userSettings: {
          themeMode: 'THEME_MODE_DARK',
          fontSize: 12,
        },
      }),
      'utf8',
    );
    expect(await readHostAppearance(geminiHome)).toEqual({
      theme: 'dark',
      fontSize: 'sm',
    });
  });
});

describe('Staged applyPluginUpdate & crash recovery', { timeout: 30000 }, () => {
  const createdDirs: string[] = [];

  function makeTempDir(prefix = 'lift-update-'): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    createdDirs.push(dir);
    return dir;
  }

  function git(cwd: string, args: string[]): string {
    return execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      windowsHide: true,
    }).trim();
  }

  function createFixtureRepos(opts?: { autocrlf?: boolean }): {
    bareDir: string;
    seedDir: string;
    clientDir: string;
    liftHome: string;
    origHead: string;
    targetSha: string;
  } {
    const bareDir = makeTempDir('lift-bare-');
    const seedDir = makeTempDir('lift-seed-');
    const clientDir = makeTempDir('lift-client-');
    const liftHome = makeTempDir('lift-home-');

    git(bareDir, ['init', '--bare', '--initial-branch=main']);

    git(seedDir, ['init', '--initial-branch=main']);
    git(seedDir, ['config', 'user.email', 'test@example.com']);
    git(seedDir, ['config', 'user.name', 'Test User']);
    git(seedDir, ['config', 'core.autocrlf', 'false']);
    git(seedDir, ['remote', 'add', 'origin', bareDir]);

    // Initial commit (v1.0.0)
    writeFileSync(
      join(seedDir, 'plugin.json'),
      JSON.stringify({ name: 'lift', version: '1.0.0' }, null, 2) + '\n',
      'utf8',
    );
    writeFileSync(join(seedDir, 'keep.txt'), 'line1\nline2\noriginal\n', 'utf8');
    writeFileSync(join(seedDir, 'to-rename.txt'), 'rename-me\nline2\n', 'utf8');
    writeFileSync(join(seedDir, 'to-delete.txt'), 'delete-me\n', 'utf8');
    git(seedDir, ['add', '.']);
    git(seedDir, ['commit', '-m', 'v1.0.0']);
    git(seedDir, ['push', '-u', 'origin', 'main']);
    const origHead = git(seedDir, ['rev-parse', 'HEAD']);

    // Clone to clientDir BEFORE pushing v2.0.0
    execFileSync(
      'git',
      [
        'clone',
        ...(opts?.autocrlf ? ['-c', 'core.autocrlf=true'] : ['-c', 'core.autocrlf=false']),
        bareDir,
        clientDir,
      ],
      { encoding: 'utf8', windowsHide: true },
    );
    git(clientDir, ['config', 'user.email', 'test@example.com']);
    git(clientDir, ['config', 'user.name', 'Test User']);
    if (opts?.autocrlf) {
      git(clientDir, ['config', 'core.autocrlf', 'true']);
    }

    // Second commit (v2.0.0) with addition, modification, rename, deletion, and plugin.json change
    writeFileSync(join(seedDir, 'keep.txt'), 'line1\nline2\nupdated-v2\n', 'utf8');
    git(seedDir, ['mv', 'to-rename.txt', 'renamed.txt']);
    git(seedDir, ['rm', 'to-delete.txt']);
    writeFileSync(join(seedDir, 'added.txt'), 'brand-new-file\nsecond-line\n', 'utf8');
    writeFileSync(
      join(seedDir, 'plugin.json'),
      JSON.stringify({ name: 'lift', version: '2.0.0' }, null, 2) + '\n',
      'utf8',
    );
    git(seedDir, ['add', '.']);
    git(seedDir, ['commit', '-m', 'v2.0.0']);
    git(seedDir, ['push', 'origin', 'main']);
    const targetSha = git(seedDir, ['rev-parse', 'HEAD']);

    return { bareDir, seedDir, clientDir, liftHome, origHead, targetSha };
  }

  afterEach(() => {
    for (const dir of createdDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('1. clean fast-forward with additions, modifications, renames, and deletions succeeds and writes plugin.json last', async () => {
    const { clientDir, liftHome, targetSha } = createFixtureRepos();

    const result = await applyPluginUpdate({ repoDir: clientDir, liftHome });
    expect(result.ok).toBe(true);
    expect(result.status).toBe('updated');
    expect(result.version).toBe('2.0.0');
    expect(result.commitsBehind).toBe(0);

    expect(git(clientDir, ['rev-parse', 'HEAD'])).toBe(targetSha);
    expect(git(clientDir, ['status', '--porcelain'])).toBe('');
    expect(readFileSync(join(clientDir, 'keep.txt'), 'utf8')).toContain('updated-v2');
    expect(existsSync(join(clientDir, 'renamed.txt'))).toBe(true);
    expect(existsSync(join(clientDir, 'to-rename.txt'))).toBe(false);
    expect(existsSync(join(clientDir, 'to-delete.txt'))).toBe(false);
    expect(existsSync(join(clientDir, 'added.txt'))).toBe(true);
    expect(JSON.parse(readFileSync(join(clientDir, 'plugin.json'), 'utf8')).version).toBe('2.0.0');
    expect(statSync(join(clientDir, 'plugin.json')).mtimeMs).toBeGreaterThanOrEqual(
      statSync(join(clientDir, 'added.txt')).mtimeMs,
    );

    expect(existsSync(join(clientDir, '.git', 'lift-update-in-progress.json'))).toBe(false);
    expect(existsSync(join(clientDir, '.git', 'lift-update.lock'))).toBe(false);
  });

  it('2. dirty working tree or diverged branch aborts cleanly without modifying tracked files', async () => {
    // 2a. Dirty working tree
    const dirty = createFixtureRepos();
    writeFileSync(join(dirty.clientDir, 'keep.txt'), 'local-uncommitted-edit\n', 'utf8');
    const dirtyRes = await applyPluginUpdate({ repoDir: dirty.clientDir, liftHome: dirty.liftHome });
    expect(dirtyRes.ok).toBe(false);
    expect(dirtyRes.status).toBe('error');
    expect(readFileSync(join(dirty.clientDir, 'keep.txt'), 'utf8')).toBe('local-uncommitted-edit\n');
    expect(git(dirty.clientDir, ['rev-parse', 'HEAD'])).toBe(dirty.origHead);
    expect(existsSync(join(dirty.clientDir, '.git', 'lift-update.lock'))).toBe(false);

    // 2b. Diverged branch
    const diverged = createFixtureRepos();
    writeFileSync(join(diverged.clientDir, 'local-only.txt'), 'diverged-commit\n', 'utf8');
    git(diverged.clientDir, ['add', 'local-only.txt']);
    git(diverged.clientDir, ['commit', '-m', 'local diverged commit']);
    const localHead = git(diverged.clientDir, ['rev-parse', 'HEAD']);

    const divRes = await applyPluginUpdate({ repoDir: diverged.clientDir, liftHome: diverged.liftHome });
    expect(divRes.ok).toBe(false);
    expect(divRes.status).toBe('error');
    expect(git(diverged.clientDir, ['rev-parse', 'HEAD'])).toBe(localHead);
    expect(existsSync(join(diverged.clientDir, 'local-only.txt'))).toBe(true);
    expect(existsSync(join(diverged.clientDir, '.git', 'lift-update.lock'))).toBe(false);
  });

  it('3. active update lock returns in-progress without touching working tree; dead-PID lock is reclaimed safely', async () => {
    const { clientDir, origHead, targetSha } = createFixtureRepos();
    git(clientDir, ['fetch', 'origin', 'main', '--quiet']);
    git(clientDir, ['checkout', '--no-overlay', targetSha, '--', '.', ':(exclude)plugin.json']);

    const lockPath = join(clientDir, '.git', 'lift-update.lock');
    const markerPath = join(clientDir, '.git', 'lift-update-in-progress.json');
    const fakePid = 987654;
    writeFileSync(
      lockPath,
      JSON.stringify({ pid: fakePid, startedAt: new Date().toISOString() }),
      'utf8',
    );
    writeFileSync(
      markerPath,
      JSON.stringify({
        pid: fakePid,
        origHead,
        targetSha,
        phase: 'staging',
        addedPaths: ['added.txt', 'renamed.txt'],
        startedAt: new Date().toISOString(),
      }),
      'utf8',
    );

    // Live PID: must return in-progress and leave working tree & marker untouched
    const liveRes = await recoverInterruptedPluginUpdate(clientDir, {
      isPidAlive: (pid) => pid === fakePid,
    });
    expect(liveRes).toEqual({ recovered: false, reason: 'in-progress' });
    expect(existsSync(markerPath)).toBe(true);
    expect(existsSync(lockPath)).toBe(true);
    expect(existsSync(join(clientDir, 'added.txt'))).toBe(true);

    // Dead PID: stale lock is reclaimed and recovery restores origHead
    const deadRes = await recoverInterruptedPluginUpdate(clientDir, {
      isPidAlive: () => false,
    });
    expect(deadRes.recovered).toBe(true);
    expect(deadRes.reason).toBe('restored');
    expect(deadRes.restoredCommit).toBe(origHead);
    expect(existsSync(markerPath)).toBe(false);
    expect(existsSync(lockPath)).toBe(false);
    expect(existsSync(join(clientDir, 'added.txt'))).toBe(false);
    expect(existsSync(join(clientDir, 'to-rename.txt'))).toBe(true);
  });

  it('4. killed mid-update (staging, CRLF core.autocrlf=true, renamed/added files + notes.tmp) restores cleanly and preserves notes.tmp', async () => {
    const { clientDir, origHead, targetSha } = createFixtureRepos({ autocrlf: true });
    git(clientDir, ['fetch', 'origin', 'main', '--quiet']);
    git(clientDir, ['checkout', '--no-overlay', targetSha, '--', '.', ':(exclude)plugin.json']);
    // Unstage added.txt so it is an untracked addedPath on disk with CRLF line endings
    git(clientDir, ['reset', '--', 'added.txt']);
    // Unrelated user untracked file
    writeFileSync(join(clientDir, 'notes.tmp'), 'user personal notes\n', 'utf8');

    const markerPath = join(clientDir, '.git', 'lift-update-in-progress.json');
    writeFileSync(
      markerPath,
      JSON.stringify({
        pid: 987654,
        origHead,
        targetSha,
        phase: 'staging',
        addedPaths: ['added.txt', 'renamed.txt'],
        startedAt: new Date().toISOString(),
      }),
      'utf8',
    );

    const res = await recoverInterruptedPluginUpdate(clientDir, {
      isPidAlive: () => false,
    });
    expect(res.recovered).toBe(true);
    expect(res.reason).toBe('restored');
    expect(res.restoredCommit).toBe(origHead);

    expect(existsSync(join(clientDir, 'added.txt'))).toBe(false);
    expect(existsSync(join(clientDir, 'renamed.txt'))).toBe(false);
    expect(existsSync(join(clientDir, 'to-rename.txt'))).toBe(true);
    expect(existsSync(join(clientDir, 'to-delete.txt'))).toBe(true);
    expect(readFileSync(join(clientDir, 'keep.txt'), 'utf8')).toContain('original');
    expect(readFileSync(join(clientDir, 'notes.tmp'), 'utf8')).toBe('user personal notes\n');
    expect(existsSync(markerPath)).toBe(false);
  });

  it('5. manual user edit after crash aborts with user-modified, preserves marker and user edit', async () => {
    const { clientDir, origHead, targetSha } = createFixtureRepos();
    git(clientDir, ['fetch', 'origin', 'main', '--quiet']);
    git(clientDir, ['checkout', '--no-overlay', targetSha, '--', '.', ':(exclude)plugin.json']);

    // Simulate user editing a tracked file after the crash
    writeFileSync(join(clientDir, 'keep.txt'), 'manual-user-edit-after-crash\n', 'utf8');

    const markerPath = join(clientDir, '.git', 'lift-update-in-progress.json');
    writeFileSync(
      markerPath,
      JSON.stringify({
        pid: 987654,
        origHead,
        targetSha,
        phase: 'staging',
        addedPaths: ['added.txt', 'renamed.txt'],
        startedAt: new Date().toISOString(),
      }),
      'utf8',
    );

    const res = await recoverInterruptedPluginUpdate(clientDir, {
      isPidAlive: () => false,
    });
    expect(res).toEqual({ recovered: false, reason: 'user-modified' });
    expect(readFileSync(join(clientDir, 'keep.txt'), 'utf8')).toBe('manual-user-edit-after-crash\n');
    expect(existsSync(markerPath)).toBe(true);
  });

  it('6. crash right after plugin.json write before reset --soft completes advancing and deletes marker', async () => {
    const { clientDir, origHead, targetSha } = createFixtureRepos();
    git(clientDir, ['fetch', 'origin', 'main', '--quiet']);
    git(clientDir, ['checkout', '--no-overlay', targetSha, '--', '.', ':(exclude)plugin.json']);
    git(clientDir, ['checkout', targetSha, '--', 'plugin.json']);

    const markerPath = join(clientDir, '.git', 'lift-update-in-progress.json');
    writeFileSync(
      markerPath,
      JSON.stringify({
        pid: 987654,
        origHead,
        targetSha,
        phase: 'advancing',
        addedPaths: ['added.txt', 'renamed.txt'],
        startedAt: new Date().toISOString(),
      }),
      'utf8',
    );

    const res = await recoverInterruptedPluginUpdate(clientDir, {
      isPidAlive: () => false,
    });
    expect(res.recovered).toBe(true);
    expect(res.reason).toBe('completed-advancing');
    expect(res.restoredCommit).toBe(targetSha);
    expect(git(clientDir, ['rev-parse', 'HEAD'])).toBe(targetSha);
    expect(git(clientDir, ['status', '--porcelain'])).toBe('');
    expect(JSON.parse(readFileSync(join(clientDir, 'plugin.json'), 'utf8')).version).toBe('2.0.0');
    expect(existsSync(markerPath)).toBe(false);
  });

  it('7. killed after reset --soft (HEAD == targetSha) deletes marker only without resetting', async () => {
    const { clientDir, origHead, targetSha } = createFixtureRepos();
    git(clientDir, ['fetch', 'origin', 'main', '--quiet']);
    git(clientDir, ['reset', '--hard', targetSha]);

    const markerPath = join(clientDir, '.git', 'lift-update-in-progress.json');
    writeFileSync(
      markerPath,
      JSON.stringify({
        pid: 987654,
        origHead,
        targetSha,
        phase: 'advancing',
        addedPaths: ['added.txt', 'renamed.txt'],
        startedAt: new Date().toISOString(),
      }),
      'utf8',
    );

    const res = await recoverInterruptedPluginUpdate(clientDir, {
      isPidAlive: () => false,
    });
    expect(res.recovered).toBe(true);
    expect(res.reason).toBe('already-applied');
    expect(res.restoredCommit).toBe(targetSha);
    expect(git(clientDir, ['rev-parse', 'HEAD'])).toBe(targetSha);
    expect(existsSync(markerPath)).toBe(false);
  });

  it('8. user made new commits after crash (HEAD diverged) refuses reset and preserves user commits', async () => {
    const { clientDir, origHead, targetSha } = createFixtureRepos();
    git(clientDir, ['fetch', 'origin', 'main', '--quiet']);

    writeFileSync(join(clientDir, 'user-commit.txt'), 'my new work\n', 'utf8');
    git(clientDir, ['add', 'user-commit.txt']);
    git(clientDir, ['commit', '-m', 'user commit after crash']);
    const userHead = git(clientDir, ['rev-parse', 'HEAD']);

    const markerPath = join(clientDir, '.git', 'lift-update-in-progress.json');
    writeFileSync(
      markerPath,
      JSON.stringify({
        pid: 987654,
        origHead,
        targetSha,
        phase: 'staging',
        addedPaths: ['added.txt', 'renamed.txt'],
        startedAt: new Date().toISOString(),
      }),
      'utf8',
    );

    const res = await recoverInterruptedPluginUpdate(clientDir, {
      isPidAlive: () => false,
    });
    expect(res).toEqual({ recovered: false, reason: 'head-diverged' });
    expect(git(clientDir, ['rev-parse', 'HEAD'])).toBe(userHead);
    expect(existsSync(join(clientDir, 'user-commit.txt'))).toBe(true);
  });

  it('9. .git/index.lock safety: refuses fresh index.lock (index-locked) and cleans stale index.lock from crashed update', async () => {
    const { clientDir, origHead, targetSha } = createFixtureRepos();
    git(clientDir, ['fetch', 'origin', 'main', '--quiet']);
    git(clientDir, ['checkout', '--no-overlay', targetSha, '--', '.', ':(exclude)plugin.json']);

    const startedAtMs = Date.now() - 120_000;
    const markerPath = join(clientDir, '.git', 'lift-update-in-progress.json');
    const indexLockPath = join(clientDir, '.git', 'index.lock');
    writeFileSync(
      markerPath,
      JSON.stringify({
        pid: 987654,
        origHead,
        targetSha,
        phase: 'staging',
        addedPaths: ['added.txt', 'renamed.txt'],
        startedAt: new Date(startedAtMs).toISOString(),
      }),
      'utf8',
    );
    // Fresh index.lock (mtime > startedAt + 60s): must abort with index-locked and preserve marker
    writeFileSync(indexLockPath, '', 'utf8');
    const freshRes = await recoverInterruptedPluginUpdate(clientDir, {
      isPidAlive: () => false,
    });
    expect(freshRes).toEqual({ recovered: false, reason: 'index-locked' });
    expect(existsSync(markerPath)).toBe(true);
    expect(existsSync(indexLockPath)).toBe(true);

    // Stale index.lock (mtime <= startedAt + 60s): unlinked and recovery completes
    const staleDate = new Date(startedAtMs + 5_000);
    utimesSync(indexLockPath, staleDate, staleDate);
    const staleRes = await recoverInterruptedPluginUpdate(clientDir, {
      isPidAlive: () => false,
    });
    expect(staleRes.recovered).toBe(true);
    expect(staleRes.reason).toBe('restored');
    expect(existsSync(indexLockPath)).toBe(false);
    expect(existsSync(markerPath)).toBe(false);
  });

  it('10. in-process error during staged update rolls back to origHead, removes marker, and preserves unrelated untracked files', async () => {
    const { clientDir, liftHome, origHead } = createFixtureRepos();
    // Place an unrelated untracked user file ignored via .git/info/exclude so pre-flight porcelain is clean
    writeFileSync(join(clientDir, '.git', 'info', 'exclude'), 'notes.tmp\n', 'utf8');
    writeFileSync(join(clientDir, 'notes.tmp'), 'user personal notes\n', 'utf8');

    const result = await applyPluginUpdate({
      repoDir: clientDir,
      liftHome,
      onPhase: (phase) => {
        if (phase === 'manifest') {
          throw new Error('Simulated failure during manifest checkout');
        }
      },
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('error');
    expect(result.message).toContain('Simulated failure during manifest checkout');
    expect(git(clientDir, ['rev-parse', 'HEAD'])).toBe(origHead);
    expect(git(clientDir, ['status', '--porcelain'])).toBe('');
    expect(readFileSync(join(clientDir, 'keep.txt'), 'utf8')).toContain('original');
    expect(existsSync(join(clientDir, 'added.txt'))).toBe(false);
    expect(existsSync(join(clientDir, 'renamed.txt'))).toBe(false);
    expect(existsSync(join(clientDir, 'to-rename.txt'))).toBe(true);
    expect(existsSync(join(clientDir, 'to-delete.txt'))).toBe(true);
    expect(JSON.parse(readFileSync(join(clientDir, 'plugin.json'), 'utf8')).version).toBe('1.0.0');
    expect(existsSync(join(clientDir, '.git', 'lift-update-in-progress.json'))).toBe(false);
    expect(existsSync(join(clientDir, '.git', 'lift-update.lock'))).toBe(false);
    expect(readFileSync(join(clientDir, 'notes.tmp'), 'utf8')).toBe('user personal notes\n');
  });
});

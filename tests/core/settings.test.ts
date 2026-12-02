import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  isWeeklyUpdateDue,
  readLiftSettings,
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
    expect(initial.fontSize).toBe('md');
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
    expect(sanitized.fontSize).toBe('md');
    expect(sanitized.dismissedHistoryPaths).toEqual(['/tmp/ok']);
  });

  it('reads Antigravity host appearance from config/config.json userSettings (themeMode & fontSize 12/14/16)', async () => {
    const { mkdirSync } = await import('node:fs');
    const { readAntigravityHostAppearance } = await import('../../src/core/settings.js');
    const geminiHome = makeTempDir('lift-gemini-cfg-');
    mkdirSync(join(geminiHome, 'config'), { recursive: true });

    // Missing config.json -> dark, 14
    expect(await readAntigravityHostAppearance(geminiHome)).toEqual({ theme: 'dark', fontSize: 14 });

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
    expect(await readAntigravityHostAppearance(geminiHome)).toEqual({ theme: 'light', fontSize: 16 });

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
    expect(await readAntigravityHostAppearance(geminiHome)).toEqual({ theme: 'dark', fontSize: 12 });
  });
});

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

  it('persists locale, autoUpdateWeekly, and customScanRoots in settings.json', async () => {
    const liftHome = makeTempDir();
    const initial = await readLiftSettings(liftHome);
    expect(initial.locale).toBe('auto');
    expect(initial.autoUpdateWeekly).toBe(false);
    expect(initial.customScanRoots).toEqual([]);

    const updated = await writeLiftSettings(liftHome, {
      locale: 'zh-TW',
      autoUpdateWeekly: true,
      customScanRoots: ['/tmp/work', '/tmp/work'],
    });
    expect(updated.locale).toBe('zh-TW');
    expect(updated.autoUpdateWeekly).toBe(true);
    expect(updated.customScanRoots).toEqual(['/tmp/work']);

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
    expect(isWeeklyUpdateDue({ locale: 'auto', autoUpdateWeekly: false, customScanRoots: [] }, now)).toBe(false);
    expect(isWeeklyUpdateDue({ locale: 'auto', autoUpdateWeekly: true, customScanRoots: [] }, now)).toBe(true);
    expect(
      isWeeklyUpdateDue(
        {
          locale: 'auto',
          autoUpdateWeekly: true,
          lastUpdateCheckAt: '2026-11-28T00:00:00.000Z',
          customScanRoots: [],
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
          customScanRoots: [],
        },
        now,
      ),
    ).toBe(true);
  });
});

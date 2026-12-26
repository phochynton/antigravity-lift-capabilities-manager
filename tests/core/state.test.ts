import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  getLiftHome,
  readRegistry,
  registerProject,
  saveProfile,
  loadProfile,
  writeLocalSecrets,
  readLocalSecrets,
} from '../../src/core/state.js';

describe('Lift local state', () => {
  const createdDirs: string[] = [];

  function makeTempHome(): string {
    const dir = mkdtempSync(join(tmpdir(), 'lift-home-'));
    createdDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('registers projects without duplicates and saves/loads profiles & secrets', async () => {
    const home = makeTempHome();
    const projA = resolve('/tmp/proj-a');
    await registerProject(home, '/tmp/proj-a');
    const reg = await registerProject(home, '/tmp/proj-a');
    expect(reg.projects).toEqual([projA]);

    await saveProfile(home, { name: 'py', skills: [], plugins: [], mcps: [] });
    const prof = await loadProfile(home, 'py');
    expect(prof.name).toBe('py');

    await writeLocalSecrets(home, '/tmp/proj-a', { GITHUB_TOKEN: 'secret' });
    const secrets = await readLocalSecrets(home);
    expect(secrets['/tmp/proj-a'].GITHUB_TOKEN).toBe('secret');
  });

  it('resolves getLiftHome with override, LIFT_HOME env, or default ~/.lift', () => {
    expect(getLiftHome('/custom/lift')).toBe('/custom/lift');
    const prev = process.env.LIFT_HOME;
    try {
      process.env.LIFT_HOME = '/env/lift';
      expect(getLiftHome()).toBe('/env/lift');
      delete process.env.LIFT_HOME;
      expect(getLiftHome()).toMatch(/\.lift$/);
    } finally {
      if (prev === undefined) delete process.env.LIFT_HOME;
      else process.env.LIFT_HOME = prev;
    }
  });

  it('returns an empty registry when registry.json does not exist yet', async () => {
    const home = makeTempHome();
    const reg = await readRegistry(home);
    expect(reg).toEqual({ projects: [] });
  });

  it('registers multiple distinct projects and persists registry.json on disk', async () => {
    const home = makeTempHome();
    const projA = resolve('/tmp/proj-a');
    const projB = resolve('/tmp/proj-b');
    await registerProject(home, '/tmp/proj-a');
    const reg = await registerProject(home, '/tmp/proj-b');
    expect(reg.projects).toEqual([projA, projB]);

    const raw = JSON.parse(readFileSync(join(home, 'registry.json'), 'utf8'));
    expect(raw.projects).toEqual([projA, projB]);
  });

  it('merges secrets across keys and projects without overwriting unrelated secrets', async () => {
    const home = makeTempHome();
    expect(await readLocalSecrets(home)).toEqual({});

    await writeLocalSecrets(home, '/tmp/proj-a', { KEY_1: 'val1' });
    await writeLocalSecrets(home, '/tmp/proj-a', { KEY_2: 'val2' });
    await writeLocalSecrets(home, '/tmp/proj-b', { OTHER: 'val3' });

    const secrets = await readLocalSecrets(home);
    expect(secrets['/tmp/proj-a']).toEqual({ KEY_1: 'val1', KEY_2: 'val2' });
    expect(secrets['/tmp/proj-b']).toEqual({ OTHER: 'val3' });

    if (process.platform !== 'win32') {
      const mode = statSync(join(home, 'secrets.local.json')).mode & 0o777;
      expect(mode).toBe(0o600);
    }
  });

  it('throws clear errors on missing profile, invalid profile name, or malformed JSON', async () => {
    const home = makeTempHome();
    await expect(loadProfile(home, 'nonexistent')).rejects.toThrow(/nonexistent/i);
    await expect(saveProfile(home, { name: '../evil', skills: [], plugins: [], mcps: [] })).rejects.toThrow();

    const regPath = join(home, 'registry.json');
    writeFileSync(regPath, '{broken json', 'utf8');
    await expect(readRegistry(home)).rejects.toThrow(/Malformed JSON/);
    expect(readFileSync(regPath, 'utf8')).toBe('{broken json');
  });

  it('retries atomicWriteJson up to 3 times on EPERM/EBUSY and cleans up temp file on permanent failure', async () => {
    const { readdirSync } = await import('node:fs');
    const { atomicWriteJson } = await import('../../src/core/state.js');
    const home = makeTempHome();
    const target = join(home, 'retry.json');

    let attempts = 0;
    await atomicWriteJson(
      target,
      { ok: true },
      undefined,
      async (from, to) => {
        attempts++;
        if (attempts <= 2) {
          const err = new Error('EPERM') as NodeJS.ErrnoException;
          err.code = attempts === 1 ? 'EPERM' : 'EBUSY';
          throw err;
        }
        const { rename } = await import('node:fs/promises');
        await rename(from, to);
      },
    );
    expect(attempts).toBe(3);
    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ ok: true });
    expect(readdirSync(home).filter((f) => f.startsWith('.tmp-'))).toEqual([]);

    let failAttempts = 0;
    await expect(
      atomicWriteJson(target, { ok: false }, undefined, async () => {
        failAttempts++;
        const err = new Error('EPERM persistent') as NodeJS.ErrnoException;
        err.code = 'EPERM';
        throw err;
      }),
    ).rejects.toThrow(/EPERM persistent/);
    expect(failAttempts).toBe(4); // 1 initial + 3 retries
    expect(readdirSync(home).filter((f) => f.startsWith('.tmp-'))).toEqual([]);
  });

  it('saves/omits profile description and deletes profiles safely & idempotently', async () => {
    const { deleteProfile } = await import('../../src/core/state.js');
    const home = makeTempHome();

    await saveProfile(home, {
      name: 'with-desc',
      description: '  Backend preset  ',
      skills: [],
      plugins: [],
      mcps: [],
    });
    expect((await loadProfile(home, 'with-desc')).description).toBe('Backend preset');

    await saveProfile(home, {
      name: 'empty-desc',
      description: '   ',
      skills: [],
      plugins: [],
      mcps: [],
    });
    expect((await loadProfile(home, 'empty-desc')).description).toBeUndefined();

    expect(await deleteProfile(home, 'with-desc')).toEqual({ deleted: true });
    await expect(loadProfile(home, 'with-desc')).rejects.toThrow(/not found/i);

    // Idempotent when already deleted / missing
    expect(await deleteProfile(home, 'with-desc')).toEqual({ deleted: false });

    // Rejects path traversal
    await expect(deleteProfile(home, '../evil')).rejects.toThrow(/Invalid profile name/i);
  });
});

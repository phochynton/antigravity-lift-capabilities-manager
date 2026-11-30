import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
    await registerProject(home, '/tmp/proj-a');
    const reg = await registerProject(home, '/tmp/proj-a');
    expect(reg.projects).toEqual(['/tmp/proj-a']);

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
    await registerProject(home, '/tmp/proj-a');
    const reg = await registerProject(home, '/tmp/proj-b');
    expect(reg.projects).toEqual(['/tmp/proj-a', '/tmp/proj-b']);

    const raw = JSON.parse(readFileSync(join(home, 'registry.json'), 'utf8'));
    expect(raw.projects).toEqual(['/tmp/proj-a', '/tmp/proj-b']);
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

    const mode = statSync(join(home, 'secrets.local.json')).mode & 0o777;
    expect(mode).toBe(0o600);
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
});

import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectProjectConfig, scanLocalProjects } from '../../src/core/projects.js';
import { registerProject } from '../../src/core/state.js';

describe('Project Scanner & Global Inheritance', () => {
  const createdDirs: string[] = [];

  function makeTempDir(prefix = 'lift-proj-'): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    createdDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of createdDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('marks projects without .agents/.gemini/.antigravity dirs as inheriting global', async () => {
    const plainRepo = makeTempDir('lift-plain-');
    mkdirSync(join(plainRepo, '.git'), { recursive: true });

    const info = await inspectProjectConfig(plainRepo, 'workspace');
    expect(info.hasProjectConfig).toBe(false);
    expect(info.inheritsGlobal).toBe(true);
    expect(info.detectedDirs).toEqual([]);

    const configuredRepo = makeTempDir('lift-configured-');
    mkdirSync(join(configuredRepo, '.agents', 'skills'), { recursive: true });

    const configuredInfo = await inspectProjectConfig(configuredRepo, 'workspace');
    expect(configuredInfo.hasProjectConfig).toBe(true);
    expect(configuredInfo.inheritsGlobal).toBe(false);
    expect(configuredInfo.detectedDirs).toContain('.agents');
  });

  it('auto-scans local roots, merges workspaces & registry, and skips node_modules', async () => {
    const scanRoot = makeTempDir('lift-scanroot-');
    const liftHome = makeTempDir('lift-home-');
    const wsDir = makeTempDir('lift-ws-');
    const regDir = makeTempDir('lift-reg-');

    mkdirSync(join(scanRoot, 'app-one', '.git'), { recursive: true });
    mkdirSync(join(scanRoot, 'org', 'app-two', '.agents'), { recursive: true });
    mkdirSync(join(scanRoot, 'node_modules', 'pkg', '.git'), { recursive: true });
    await registerProject(liftHome, regDir);

    const projects = await scanLocalProjects({
      workspaceFolders: [wsDir],
      scanRoots: [scanRoot],
      liftHome,
      maxDepth: 2,
    });

    const paths = projects.map((p) => p.path);
    expect(paths).toContain(wsDir);
    expect(paths).toContain(regDir);
    expect(paths).toContain(join(scanRoot, 'app-one'));
    expect(paths).toContain(join(scanRoot, 'org', 'app-two'));
    expect(paths).not.toContain(join(scanRoot, 'node_modules', 'pkg'));
    expect(projects[0].source).toBe('workspace');
  });

  it('reads Antigravity left-hand project list from state.vscdb (Option B) and storage.json', async () => {
    const storageDir = makeTempDir('lift-ag-storage-');
    const liftHome = makeTempDir('lift-home-');
    const agProj1 = makeTempDir('lift-ag-proj1-');
    const agProj2 = makeTempDir('lift-ag-proj2-');

    // Create real SQLite state.vscdb using Node 22 built-in node:sqlite
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(join(storageDir, 'state.vscdb'));
    db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB);');
    const payload = JSON.stringify({
      entries: [{ folderUri: `file://${agProj1}` }],
    });
    db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run(
      'history.recentlyOpenedPathsList',
      payload,
    );
    db.close();

    // Also test storage.json fallback
    const { writeFileSync } = await import('node:fs');
    writeFileSync(
      join(storageDir, 'storage.json'),
      JSON.stringify({
        openedPathsList: {
          entries: [{ folderUri: `file://${agProj2}` }],
        },
      }),
      'utf8',
    );

    const projects = await scanLocalProjects({
      antigravityStorageDirs: [storageDir],
      scanRoots: [],
      liftHome,
    });

    const byPath = new Map(projects.map((p) => [p.path, p]));
    expect(byPath.get(agProj1)?.source).toBe('antigravity');
    expect(byPath.get(agProj2)?.source).toBe('antigravity');
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectProjectConfig, scanLocalProjects } from '../../src/core/projects.js';
import { registerProject } from '../../src/core/state.js';

describe('Project Detection & Folder Settings', () => {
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

  it('detects folder settings (.agents, .gemini, .antigravity, .mcp.json) and global inheritance', async () => {
    const plainRepo = makeTempDir('lift-plain-');
    mkdirSync(join(plainRepo, '.git'), { recursive: true });

    const info = await inspectProjectConfig(plainRepo, 'workspace');
    expect(info.hasProjectConfig).toBe(false);
    expect(info.inheritsGlobal).toBe(true);
    expect(info.detectedDirs).toEqual([]);

    const configuredRepo = makeTempDir('lift-configured-');
    mkdirSync(join(configuredRepo, '.agents', 'skills'), { recursive: true });
    writeFileSync(join(configuredRepo, '.mcp.json'), '{}', 'utf8');

    const configuredInfo = await inspectProjectConfig(configuredRepo, 'workspace');
    expect(configuredInfo.hasProjectConfig).toBe(true);
    expect(configuredInfo.inheritsGlobal).toBe(false);
    expect(configuredInfo.detectedDirs).toContain('.agents');
    expect(configuredInfo.detectedDirs).toContain('.mcp.json');
  });

  it('merges active conversation workspaces and registered projects without filesystem crawling', async () => {
    const liftHome = makeTempDir('lift-home-');
    const wsDir = makeTempDir('lift-ws-');
    const regDir = makeTempDir('lift-reg-');
    const emptyStorageDir = makeTempDir('lift-empty-storage-');

    await registerProject(liftHome, regDir);

    const projects = await scanLocalProjects({
      workspaceFolders: [wsDir],
      antigravityStorageDirs: [emptyStorageDir],
      liftHome,
    });

    const paths = projects.map((p) => p.path);
    expect(paths).toContain(wsDir);
    expect(paths).toContain(regDir);
    expect(projects[0].source).toBe('workspace');
  });

  it('reads Antigravity projects from state.vscdb, storage.json, and workspaceStorage/*/workspace.json', async () => {
    const userDir = makeTempDir('lift-ag-user-');
    const storageDir = join(userDir, 'globalStorage');
    const wsStorageDir = join(userDir, 'workspaceStorage');
    mkdirSync(storageDir, { recursive: true });
    mkdirSync(join(wsStorageDir, 'ws-old'), { recursive: true });
    mkdirSync(join(wsStorageDir, 'ws-new'), { recursive: true });

    const liftHome = makeTempDir('lift-home-');
    const agProj1 = makeTempDir('lift-ag-proj1-');
    const agProj2 = makeTempDir('lift-ag-proj2-');
    const wsOldProj = makeTempDir('lift-ag-ws-old-');
    const wsNewProj = makeTempDir('lift-ag-ws-new-');

    // 1. state.vscdb
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(join(storageDir, 'state.vscdb'));
    db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB);');
    db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run(
      'history.recentlyOpenedPathsList',
      JSON.stringify({ entries: [{ folderUri: `file://${agProj1}` }] }),
    );
    db.close();

    // 2. storage.json
    writeFileSync(
      join(storageDir, 'storage.json'),
      JSON.stringify({
        openedPathsList: { entries: [{ folderUri: `file://${agProj2}` }] },
      }),
      'utf8',
    );

    // 3. workspaceStorage/*/workspace.json (newer mtime should appear before older)
    const oldJson = join(wsStorageDir, 'ws-old', 'workspace.json');
    const newJson = join(wsStorageDir, 'ws-new', 'workspace.json');
    writeFileSync(oldJson, JSON.stringify({ folder: `file://${wsOldProj}` }), 'utf8');
    writeFileSync(newJson, JSON.stringify({ folder: `file://${wsNewProj}` }), 'utf8');
    utimesSync(oldJson, new Date('2026-11-01T00:00:00Z'), new Date('2026-11-01T00:00:00Z'));
    utimesSync(newJson, new Date('2026-12-01T00:00:00Z'), new Date('2026-12-01T00:00:00Z'));

    const projects = await scanLocalProjects({
      antigravityStorageDirs: [storageDir],
      liftHome,
    });

    const byPath = new Map(projects.map((p) => [p.path, p]));
    expect(byPath.get(agProj1)?.source).toBe('antigravity');
    expect(byPath.get(agProj2)?.source).toBe('antigravity');
    expect(byPath.get(wsOldProj)?.source).toBe('antigravity');
    expect(byPath.get(wsNewProj)?.source).toBe('antigravity');
    const paths = projects.map((p) => p.path);
    expect(paths.indexOf(wsNewProj)).toBeLessThan(paths.indexOf(wsOldProj));
  });

  it('auto-loads full project name from bundle.json, package.json, pyproject.toml, and Cargo.toml', async () => {
    const pkgProj = makeTempDir('lift-pkg-');
    writeFileSync(
      join(pkgProj, 'package.json'),
      JSON.stringify({ name: '@my-org/very-long-package-name' }),
      'utf8',
    );
    const pkgInfo = await inspectProjectConfig(pkgProj, 'workspace');
    expect(pkgInfo.name).toBe('@my-org/very-long-package-name');

    // bundle.json takes precedence over package.json
    mkdirSync(join(pkgProj, '.antigravity'), { recursive: true });
    writeFileSync(
      join(pkgProj, '.antigravity', 'bundle.json'),
      JSON.stringify({ name: 'bundle-custom-name', skills: [], plugins: [], mcps: [] }),
      'utf8',
    );
    const bundleInfo = await inspectProjectConfig(pkgProj, 'workspace');
    expect(bundleInfo.name).toBe('bundle-custom-name');

    const pyProj = makeTempDir('lift-py-');
    writeFileSync(join(pyProj, 'pyproject.toml'), '[project]\nname = "my-python-app"\n', 'utf8');
    expect((await inspectProjectConfig(pyProj, 'workspace')).name).toBe('my-python-app');

    const cargoProj = makeTempDir('lift-cargo-');
    writeFileSync(join(cargoProj, 'Cargo.toml'), '[package]\nname = "my-rust-crate"\n', 'utf8');
    expect((await inspectProjectConfig(cargoProj, 'workspace')).name).toBe('my-rust-crate');
  });

  it('persists detected conversation projects and preserves projects without local folders', async () => {
    const liftHome = makeTempDir('lift-home-');
    const emptyStorageDir = makeTempDir('lift-empty-storage-');
    const wsProj = makeTempDir('lift-ws-persist-');
    writeFileSync(join(wsProj, 'package.json'), JSON.stringify({ name: '@team/chat-project' }), 'utf8');

    // First detection persists to registry.json
    const first = await scanLocalProjects({
      workspaceFolders: [wsProj],
      antigravityStorageDirs: [emptyStorageDir],
      liftHome,
    });
    expect(first.find((p) => p.path === wsProj)?.name).toBe('@team/chat-project');

    // Remove the folder from disk; subsequent scan without workspaceFolders should still preserve it
    rmSync(wsProj, { recursive: true, force: true });
    const second = await scanLocalProjects({
      workspaceFolders: [],
      antigravityStorageDirs: [emptyStorageDir],
      liftHome,
    });
    const preserved = second.find((p) => p.path === wsProj);
    expect(preserved).toBeDefined();
    expect(preserved?.name).toBe('@team/chat-project');
    expect(preserved?.source).toBe('registered');
  });
});

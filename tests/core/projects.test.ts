import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  inspectProjectConfig,
  readAntigravityProjectConfigs,
  renameAntigravityProjectJson,
  scanLocalProjects,
} from '../../src/core/projects.js';
import { registerProject, renameProject, unregisterProject } from '../../src/core/state.js';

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

  it('resolves custom project name from customName, Antigravity label, .antigravity/project.json, and bundle.json (ignoring package.json)', async () => {
    const proj = makeTempDir('lift-custom-name-');
    writeFileSync(join(proj, 'package.json'), JSON.stringify({ name: 'ignored-pkg-name' }), 'utf8');

    // Without custom config, falls back to folder basename (not package.json)
    const baseInfo = await inspectProjectConfig(proj, 'workspace');
    expect(baseInfo.name).not.toBe('ignored-pkg-name');

    // .antigravity/bundle.json
    mkdirSync(join(proj, '.antigravity'), { recursive: true });
    writeFileSync(
      join(proj, '.antigravity', 'bundle.json'),
      JSON.stringify({ name: 'Bundle Custom Name', skills: [], plugins: [], mcps: [] }),
      'utf8',
    );
    expect((await inspectProjectConfig(proj, 'workspace')).name).toBe('Bundle Custom Name');

    // .antigravity/project.json overrides bundle.json
    writeFileSync(
      join(proj, '.antigravity', 'project.json'),
      JSON.stringify({ name: 'Project JSON Name' }),
      'utf8',
    );
    expect((await inspectProjectConfig(proj, 'workspace')).name).toBe('Project JSON Name');

    // Antigravity label overrides project.json
    expect(
      (await inspectProjectConfig(proj, 'workspace', { antigravityLabel: 'AG Sidebar Name' })).name,
    ).toBe('AG Sidebar Name');

    // Lift customName has highest priority
    expect(
      (
        await inspectProjectConfig(proj, 'workspace', {
          customName: 'User Custom Name',
          antigravityLabel: 'AG Sidebar Name',
        })
      ).name,
    ).toBe('User Custom Name');
  });

  it('updates immediately when Antigravity label changes or renameProject is called, and preserves projects without local folders', async () => {
    const liftHome = makeTempDir('lift-home-');
    const storageDir = makeTempDir('lift-ag-live-');
    const wsProj = makeTempDir('lift-ws-persist-');

    const { DatabaseSync } = await import('node:sqlite');
    const dbPath = join(storageDir, 'state.vscdb');
    const db1 = new DatabaseSync(dbPath);
    db1.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB);');
    db1
      .prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)')
      .run(
        'history.recentlyOpenedPathsList',
        JSON.stringify({ entries: [{ folderUri: `file://${wsProj}`, label: 'Initial Custom Name' }] }),
      );
    db1.close();

    // 1. Picks up Antigravity custom label
    const first = await scanLocalProjects({
      workspaceFolders: [wsProj],
      antigravityStorageDirs: [storageDir],
      liftHome,
    });
    expect(first.find((p) => p.path === wsProj)?.name).toBe('Initial Custom Name');

    // 2. Updates immediately when Antigravity custom label changes
    const db2 = new DatabaseSync(dbPath);
    db2
      .prepare('UPDATE ItemTable SET value = ? WHERE key = ?')
      .run(
        JSON.stringify({ entries: [{ folderUri: `file://${wsProj}`, label: 'Updated AG Name' }] }),
        'history.recentlyOpenedPathsList',
      );
    db2.close();

    const updated = await scanLocalProjects({
      workspaceFolders: [wsProj],
      antigravityStorageDirs: [storageDir],
      liftHome,
    });
    expect(updated.find((p) => p.path === wsProj)?.name).toBe('Updated AG Name');

    // 3. renameProject overrides & persists even if folder is later removed
    await renameProject(liftHome, wsProj, 'Renamed In Lift');
    rmSync(wsProj, { recursive: true, force: true });

    const afterDelete = await scanLocalProjects({
      workspaceFolders: [],
      antigravityStorageDirs: [storageDir],
      liftHome,
    });
    const preserved = afterDelete.find((p) => p.path === wsProj);
    expect(preserved).toBeDefined();
    expect(preserved?.name).toBe('Renamed In Lift');
    expect(preserved?.source).toBe('registered');
  });

  it('removes dismissed projects from scanLocalProjects until explicitly re-registered', async () => {
    const liftHome = makeTempDir('lift-home-');
    const storageDir = makeTempDir('lift-ag-dismiss-');
    const proj = makeTempDir('lift-dismiss-proj-');

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(join(storageDir, 'state.vscdb'));
    db.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB);');
    db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run(
      'history.recentlyOpenedPathsList',
      JSON.stringify({ entries: [{ folderUri: `file://${proj}`, label: 'Temp Proj' }] }),
    );
    db.close();

    const first = await scanLocalProjects({ antigravityStorageDirs: [storageDir], liftHome });
    expect(first.some((p) => p.path === proj)).toBe(true);

    await unregisterProject(liftHome, proj);
    const afterRemove = await scanLocalProjects({ antigravityStorageDirs: [storageDir], liftHome });
    expect(afterRemove.some((p) => p.path === proj)).toBe(false);

    await registerProject(liftHome, proj);
    const afterReAdd = await scanLocalProjects({ antigravityStorageDirs: [storageDir], liftHome });
    expect(afterReAdd.some((p) => p.path === proj)).toBe(true);
  });

  it('scans config/projects/*.json with UUID primary key, excludes sidecar/outside-of-project, preserves shared folderUri & empty-resource projects', async () => {
    const liftHome = makeTempDir('lift-home-');
    const geminiHome = makeTempDir('lift-gemini-');
    const configDir = join(geminiHome, 'config', 'projects');
    mkdirSync(configDir, { recursive: true });
    const sharedRepo = makeTempDir('lift-shared-repo-');

    // Two projects sharing one folderUri
    writeFileSync(
      join(configDir, 'id-1.json'),
      JSON.stringify({
        id: 'id-1',
        name: 'Beta Project',
        projectResources: { resources: [{ gitFolder: { folderUri: `file://${sharedRepo}` } }] },
      }),
      'utf8',
    );
    writeFileSync(
      join(configDir, 'id-2.json'),
      JSON.stringify({
        id: 'id-2',
        name: 'Alpha Project',
        projectResources: { resources: [{ folderUri: `file://${sharedRepo}` }] },
      }),
      'utf8',
    );
    // Empty-resource project (no sidecar, no folderUri) -> should be included as inheritsGlobal
    writeFileSync(
      join(configDir, 'id-empty.json'),
      JSON.stringify({
        id: 'id-empty',
        name: 'Empty Project',
        projectResources: {},
      }),
      'utf8',
    );
    // Sidecar entry -> excluded
    writeFileSync(
      join(configDir, 'sidecar-1.json'),
      JSON.stringify({
        id: 'sidecar-1',
        name: 'antigravity-lift/panel',
        projectResources: {},
        sidecar: { sidecarId: 'antigravity-lift/panel' },
      }),
      'utf8',
    );
    // outside-of-project -> excluded
    writeFileSync(
      join(configDir, 'outside-of-project.json'),
      JSON.stringify({
        id: 'outside-of-project',
        name: 'Outside',
        projectResources: {},
      }),
      'utf8',
    );
    // Malformed JSON -> skipped gracefully
    writeFileSync(join(configDir, 'broken.json'), '{not-valid-json', 'utf8');

    const configs = await readAntigravityProjectConfigs(configDir);
    expect(configs.map((c) => c.id).sort()).toEqual(['id-1', 'id-2', 'id-empty']);

    const projects = await scanLocalProjects({
      antigravityStorageDirs: [],
      antigravityProjectConfigDir: configDir,
      liftHome,
    });

    expect(projects.map((p) => p.id)).toEqual(['id-2', 'id-1', 'id-empty']);
    expect(projects[0].name).toBe('Alpha Project');
    expect(projects[0].path).toBe(sharedRepo);
    expect(projects[1].name).toBe('Beta Project');
    expect(projects[1].path).toBe(sharedRepo);
    expect(projects[2].name).toBe('Empty Project');
    expect(projects[2].path).toBe('');
    expect(projects[2].inheritsGlobal).toBe(true);
  });

  it('renameAntigravityProjectJson updates existing JSON preserving fields/indentation and rejects missing/traversal ids', async () => {
    const geminiHome = makeTempDir('lift-gemini-rename-');
    const configDir = join(geminiHome, 'config', 'projects');
    mkdirSync(configDir, { recursive: true });
    const filePath = join(configDir, 'file-a.json');
    writeFileSync(
      filePath,
      '{\n    "id": "uuid-real",\n    "name": "Old Name",\n    "customField": {\n        "keep": true\n    }\n}\n',
      'utf8',
    );

    const updated = await renameAntigravityProjectJson(geminiHome, 'uuid-real', 'New Name');
    expect(updated.id).toBe('uuid-real');
    expect(updated.name).toBe('New Name');
    expect(updated.configJsonPath).toBe(filePath);

    const rawAfter = (await import('node:fs/promises')).readFile(filePath, 'utf8');
    const content = await rawAfter;
    expect(content).toContain('    "name": "New Name"');
    expect(content).toContain('"keep": true');

    await expect(
      renameAntigravityProjectJson(geminiHome, '../outside', 'Evil'),
    ).rejects.toThrow(/not found/i);
    await expect(
      renameAntigravityProjectJson(geminiHome, 'non-existent-id', 'Nope'),
    ).rejects.toThrow(/not found/i);
  });

  it('does not rewrite registry.json repeatedly when two config/projects entries share a folderUri', async () => {
    const liftHome = makeTempDir('lift-home-');
    const geminiHome = makeTempDir('lift-gemini-');
    const configDir = join(geminiHome, 'config', 'projects');
    mkdirSync(configDir, { recursive: true });
    const sharedRepo = makeTempDir('lift-shared-repo-');

    writeFileSync(
      join(configDir, 'id-1.json'),
      JSON.stringify({
        id: 'id-1',
        name: 'Alpha',
        projectResources: { resources: [{ folderUri: `file://${sharedRepo}` }] },
      }),
      'utf8',
    );
    writeFileSync(
      join(configDir, 'id-2.json'),
      JSON.stringify({
        id: 'id-2',
        name: 'Beta',
        projectResources: { resources: [{ folderUri: `file://${sharedRepo}` }] },
      }),
      'utf8',
    );

    await scanLocalProjects({
      antigravityStorageDirs: [],
      antigravityProjectConfigDir: configDir,
      liftHome,
    });

    const registryPath = join(liftHome, 'registry.json');
    const { statSync, existsSync } = await import('node:fs');
    const firstMtime = existsSync(registryPath) ? statSync(registryPath).mtimeMs : null;

    await new Promise((r) => setTimeout(r, 20));

    await scanLocalProjects({
      antigravityStorageDirs: [],
      antigravityProjectConfigDir: configDir,
      liftHome,
    });

    const secondMtime = existsSync(registryPath) ? statSync(registryPath).mtimeMs : null;
    expect(secondMtime).toBe(firstMtime);
  });
});

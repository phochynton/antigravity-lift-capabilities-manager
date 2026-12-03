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

  it('detects AGY2 folder settings (.agents, .antigravity) and ignores legacy (.mcp.json, .gemini, .agent)', async () => {
    const plainRepo = makeTempDir('lift-plain-');
    mkdirSync(join(plainRepo, '.git'), { recursive: true });
    mkdirSync(join(plainRepo, '.gemini', 'skills'), { recursive: true });
    mkdirSync(join(plainRepo, '.agent', 'skills'), { recursive: true });
    writeFileSync(join(plainRepo, '.mcp.json'), '{}', 'utf8');

    const info = await inspectProjectConfig(plainRepo, 'workspace');
    expect(info.hasProjectConfig).toBe(false);
    expect(info.inheritsGlobal).toBe(true);
    expect(info.detectedDirs).toEqual([]);

    const configuredRepo = makeTempDir('lift-configured-');
    mkdirSync(join(configuredRepo, '.agents', 'skills'), { recursive: true });
    mkdirSync(join(configuredRepo, '.antigravity'), { recursive: true });

    const configuredInfo = await inspectProjectConfig(configuredRepo, 'workspace');
    expect(configuredInfo.hasProjectConfig).toBe(true);
    expect(configuredInfo.inheritsGlobal).toBe(false);
    expect(configuredInfo.detectedDirs).toContain('.agents');
    expect(configuredInfo.detectedDirs).toContain('.antigravity');
  });

  it('includes active conversation workspaces without reading registry.json or IDE history', async () => {
    const liftHome = makeTempDir('lift-home-');
    const wsDir = makeTempDir('lift-ws-');
    const regDir = makeTempDir('lift-reg-');
    const emptyStorageDir = makeTempDir('lift-empty-storage-');

    await registerProject(liftHome, regDir);

    const projects = await scanLocalProjects({
      workspaceFolders: [wsDir],
      antigravityStorageDirs: [emptyStorageDir],
      antigravityProjectConfigDir: join(liftHome, 'no-configs'),
      liftHome,
    });

    const paths = projects.map((p) => p.path);
    expect(paths).toContain(wsDir);
    expect(paths).not.toContain(regDir);
    expect(projects[0].source).toBe('workspace');
    expect(projects[0].paths).toEqual([wsDir]);
  });

  it('lists Antigravity history folders from state.vscdb, storage.json, and workspaceStorage while filtering dismissedPaths', async () => {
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

    // scanLocalProjects must NOT include IDE history folders or create registry.json
    const scanned = await scanLocalProjects({
      antigravityStorageDirs: [storageDir],
      antigravityProjectConfigDir: join(liftHome, 'no-configs'),
      liftHome,
    });
    expect(scanned).toEqual([]);
    const { existsSync } = await import('node:fs');
    expect(existsSync(join(liftHome, 'registry.json'))).toBe(false);

    // listAntigravityHistoryFolders returns them and filters dismissedPaths
    const { listAntigravityHistoryFolders } = await import('../../src/core/projects.js');
    const history = await listAntigravityHistoryFolders({
      storageDirs: [storageDir],
      dismissedPaths: [agProj2],
    });
    const historyPaths = history.map((h) => h.path);
    expect(historyPaths).toContain(agProj1);
    expect(historyPaths).not.toContain(agProj2);
    expect(historyPaths).toContain(wsOldProj);
    expect(historyPaths).toContain(wsNewProj);
    expect(historyPaths.indexOf(wsNewProj)).toBeLessThan(historyPaths.indexOf(wsOldProj));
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

  it('keeps scheduled task projects (sidecar + non-empty resources) while hiding plugin panels (sidecar + empty resources)', async () => {
    const liftHome = makeTempDir('lift-home-');
    const geminiHome = makeTempDir('lift-gemini-');
    const configDir = join(geminiHome, 'config', 'projects');
    mkdirSync(configDir, { recursive: true });
    const repoA = makeTempDir('lift-repo-a-');
    const repoB = makeTempDir('lift-repo-b-');

    // Scheduled task with local folders -> kept with isScheduled=true and multi-folder paths
    writeFileSync(
      join(configDir, 'sched-1.json'),
      JSON.stringify({
        id: 'sched-1',
        name: 'weekly-ssot-spec-lib-refactoring',
        sidecar: { sidecarId: 'weekly-ssot-spec-lib-refactoring' },
        projectResources: {
          resources: [
            { gitFolder: { folderUri: `file://${repoA}` } },
            { folderUri: `file://${repoB}` },
          ],
        },
      }),
      'utf8',
    );
    // Scheduled task with non-local resources -> still kept because resources.length > 0
    writeFileSync(
      join(configDir, 'sched-remote.json'),
      JSON.stringify({
        id: 'sched-remote',
        name: 'remote-cron',
        sidecar: { sidecarId: 'remote-cron' },
        projectResources: {
          resources: [{ folderUri: 'vscode-remote://ssh-remote+box/workspace' }],
        },
      }),
      'utf8',
    );
    // Plugin panel virtual project (sidecar + empty resources) -> hidden
    writeFileSync(
      join(configDir, 'panel-1.json'),
      JSON.stringify({
        id: 'panel-1',
        name: 'antigravity-lift/panel',
        sidecar: { sidecarId: 'antigravity-lift/panel' },
        projectResources: {},
      }),
      'utf8',
    );

    const projects = await scanLocalProjects({
      antigravityProjectConfigDir: configDir,
      liftHome,
    });
    expect(projects.map((p) => p.id)).toEqual(['remote-cron' === 'remote-cron' ? 'sched-remote' : 'sched-remote', 'sched-1']);
    const sched1 = projects.find((p) => p.id === 'sched-1');
    expect(sched1?.isScheduled).toBe(true);
    expect(sched1?.paths).toEqual([repoA, repoB]);
    expect(projects.find((p) => p.id === 'sched-remote')?.isScheduled).toBe(true);
  });

  it('computes workspace relation badges (current, same, superset, subset, none)', async () => {
    const { computeWorkspaceRelation } = await import('../../src/core/projects.js');
    const a = '/tmp/ws-a';
    const b = '/tmp/ws-b';
    const c = '/tmp/ws-c';

    expect(computeWorkspaceRelation([a, b], [a, b], true).relation).toBe('current');
    expect(computeWorkspaceRelation([a, b], [a, b], false).relation).toBe('same');

    const sup = computeWorkspaceRelation([a, b, c], [a, b], false);
    expect(sup.relation).toBe('superset');
    expect(sup.extraPaths).toEqual([c]);

    const sub = computeWorkspaceRelation([a], [a, b], false);
    expect(sub.relation).toBe('subset');
    expect(sub.missingPaths).toEqual([b]);

    const overlap = computeWorkspaceRelation([a, c], [a, b], false);
    expect(overlap.relation).toBe('subset');
    expect(overlap.missingPaths).toEqual([b]);

    expect(computeWorkspaceRelation([c], [a, b], false).relation).toBe('none');
    expect(computeWorkspaceRelation([], [a, b], false).relation).toBe('none');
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

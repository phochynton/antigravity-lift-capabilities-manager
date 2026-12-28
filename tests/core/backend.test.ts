import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  computeBackendRevision,
  dispatchApi,
  validateLocalRequestAuth,
  type ApiCallerContext,
} from '../../sidecars/panel/src/backend.js';
import { clearLsPluginsCache } from '../../src/core/ls-client.js';

describe('Panel Backend API (Projects Rename, Empty-Resource Projects, Profiles)', () => {
  const createdDirs: string[] = [];
  const origEnv = { ...process.env };

  function makeTempDir(prefix = 'lift-backend-'): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    createdDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    process.env = { ...origEnv };
    for (const dir of createdDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupIsolatedEnv() {
    const root = makeTempDir();
    const liftHome = join(root, '.lift');
    const geminiHome = join(root, '.gemini');
    const configProjects = join(geminiHome, 'config', 'projects');
    mkdirSync(liftHome, { recursive: true });
    mkdirSync(configProjects, { recursive: true });
    process.env.LIFT_HOME = liftHome;
    process.env.GEMINI_HOME = geminiHome;
    process.env.LIFT_ANTIGRAVITY_STORAGE_DIRS = join(root, 'empty-storage');
    process.env.LIFT_MCP_CONFIG = join(geminiHome, 'antigravity', 'mcp_config.json');
    process.env.LIFT_PLUGINS_ROOT = join(geminiHome, 'antigravity', 'plugins');
    return { root, liftHome, geminiHome, configProjects };
  }

  it('POST /api/projects/rename requires id & name (400), returns 404 when JSON missing, and updates existing JSON (200)', async () => {
    const { configProjects } = setupIsolatedEnv();

    const missingId = await dispatchApi('/api/projects/rename', { name: 'Foo' });
    expect(missingId.status).toBe(400);

    const missingName = await dispatchApi('/api/projects/rename', { id: 'uuid-1', name: '   ' });
    expect(missingName.status).toBe(400);

    const notFound = await dispatchApi('/api/projects/rename', { id: 'no-such-id', name: 'Foo' });
    expect(notFound.status).toBe(404);

    const jsonPath = join(configProjects, 'uuid-1.json');
    writeFileSync(
      jsonPath,
      JSON.stringify({ id: 'uuid-1', name: 'Old Name', projectResources: {} }, null, 2),
      'utf8',
    );

    const okRes = await dispatchApi('/api/projects/rename', { id: 'uuid-1', name: 'Renamed' });
    expect(okRes.status).toBe(200);
    const saved = JSON.parse(readFileSync(jsonPath, 'utf8')) as { name: string };
    expect(saved.name).toBe('Renamed');
  });

  it('POST /api/resources returns projectInfo for pathless empty-resource projectId with inheritsGlobal=true', async () => {
    const { configProjects } = setupIsolatedEnv();
    writeFileSync(
      join(configProjects, 'empty-uuid.json'),
      JSON.stringify({ id: 'empty-uuid', name: 'Empty Proj', projectResources: {} }, null, 2),
      'utf8',
    );

    const res = await dispatchApi('/api/resources', { project: 'global', projectId: 'empty-uuid' });
    expect(res.status).toBe(200);
    const body = res.body as { projectInfo: { id: string; name: string; inheritsGlobal: boolean; path: string } | null };
    expect(body.projectInfo).not.toBeNull();
    expect(body.projectInfo?.id).toBe('empty-uuid');
    expect(body.projectInfo?.name).toBe('Empty Proj');
    expect(body.projectInfo?.inheritsGlobal).toBe(true);
    expect(body.projectInfo?.path).toBe('');
  });

  it('POST /api/profiles/save uses sanitized projectName when name is omitted and exports project without bundle.json', async () => {
    const { root, liftHome } = setupIsolatedEnv();
    const projDir = join(root, 'my-proj');
    mkdirSync(join(projDir, '.agents', 'skills', 'demo-skill'), { recursive: true });
    writeFileSync(
      join(projDir, '.agents', 'skills', 'demo-skill', 'SKILL.md'),
      '---\nname: demo-skill\ndescription: Demo\n---\n',
      'utf8',
    );

    const res = await dispatchApi('/api/profiles/save', {
      project: projDir,
      projectName: 'org/my-proj',
    });
    expect(res.status).toBe(200);
    const body = res.body as { ok: boolean; profile: { name: string; skills: Array<{ name: string }> } };
    expect(body.ok).toBe(true);
    expect(body.profile.name).toBe('org-my-proj');
    expect(body.profile.skills.some((s) => s.name === 'demo-skill')).toBe(true);

    const profileFile = join(liftHome, 'profiles', 'org-my-proj.json');
    const saved = JSON.parse(readFileSync(profileFile, 'utf8')) as { name: string };
    expect(saved.name).toBe('org-my-proj');
  });

  it('POST /api/profiles/save supports CJK and spaces in projectName without HTTP 500', async () => {
    const { root, liftHome } = setupIsolatedEnv();
    const projDir = join(root, 'cjk-proj');
    mkdirSync(projDir, { recursive: true });

    const res = await dispatchApi('/api/profiles/save', {
      project: projDir,
      projectName: '工項差異管理 CODING 工作台',
    });
    expect(res.status).toBe(200);
    const body = res.body as { ok: boolean; profile: { name: string } };
    expect(body.ok).toBe(true);
    expect(body.profile.name).toBe('工項差異管理-CODING-工作台');

    const profileFile = join(liftHome, 'profiles', '工項差異管理-CODING-工作台.json');
    const saved = JSON.parse(readFileSync(profileFile, 'utf8')) as { name: string };
    expect(saved.name).toBe('工項差異管理-CODING-工作台');
  });

  it('POST /api/resources aggregates multi-folder projectPaths, deduplicates symlinks, and handles paths: []', async () => {
    const { root, configProjects } = setupIsolatedEnv();
    const { symlinkSync } = await import('node:fs');
    const dirA = join(root, 'ws-a');
    const dirB = join(root, 'ws-b');
    const dirALink = join(root, 'ws-a-link');

    mkdirSync(join(dirA, '.agents', 'skills', 'skill-a'), { recursive: true });
    writeFileSync(
      join(dirA, '.agents', 'skills', 'skill-a', 'SKILL.md'),
      '---\nname: skill-a\ndescription: Skill A\n---\n',
      'utf8',
    );
    mkdirSync(join(dirB, '.agents', 'skills', 'skill-b'), { recursive: true });
    writeFileSync(
      join(dirB, '.agents', 'skills', 'skill-b', 'SKILL.md'),
      '---\nname: skill-b\ndescription: Skill B\n---\n',
      'utf8',
    );
    mkdirSync(join(dirB, '.agents', 'plugins', 'local-mcps'), { recursive: true });
    writeFileSync(
      join(dirB, '.agents', 'plugins', 'local-mcps', 'plugin.json'),
      JSON.stringify({ name: 'local-mcps', displayName: 'Local MCPs', version: '1.0.0' }),
      'utf8',
    );
    writeFileSync(
      join(dirB, '.agents', 'plugins', 'local-mcps', 'mcp_config.json'),
      JSON.stringify({ mcpServers: { 'mcp-b': { command: 'npx', args: ['-y', 'b'] } } }),
      'utf8',
    );
    symlinkSync(dirA, dirALink, process.platform === 'win32' ? 'junction' : 'dir');

    writeFileSync(
      join(configProjects, 'multi-uuid.json'),
      JSON.stringify({
        id: 'multi-uuid',
        name: 'Multi Workspace',
        projectResources: {
          resources: [
            { folderUri: `file://${dirA}` },
            { folderUri: `file://${dirB}` },
            { folderUri: `file://${dirALink}` },
          ],
        },
      }),
      'utf8',
    );

    const res = await dispatchApi('/api/resources', {
      project: dirA,
      projectId: 'multi-uuid',
      projectPaths: [dirA, dirB, dirALink],
    });
    expect(res.status).toBe(200);
    const body = res.body as {
      skills: Array<{ name: string }>;
      plugins: Array<{ name: string }>;
      mcps: Array<{ name: string }>;
      budget?: { breakdown: Array<{ name: string }> };
    };
    const skillNames = body.skills.map((s) => s.name);
    expect(skillNames).toContain('skill-a');
    expect(skillNames).toContain('skill-b');
    // Symlinked dirA must not double-count skill-a
    expect(skillNames.filter((n) => n === 'skill-a')).toHaveLength(1);
    expect(body.plugins.map((p) => p.name)).not.toContain('local-mcps');
    expect(body.mcps.map((m) => m.name)).toContain('mcp-b');
    expect(body.budget?.breakdown.filter((b) => b.name === 'skill-a')).toHaveLength(1);

    // Pathless projectPaths: [] must not crash
    const emptyRes = await dispatchApi('/api/resources', {
      project: 'global',
      projectPaths: [],
    });
    expect(emptyRes.status).toBe(200);
  });

  it('POST /api/history/list and /api/history/remove filter and validate history paths, and /api/settings/update persists theme/fontSize', async () => {
    const { root } = setupIsolatedEnv();
    const storageDir = join(root, 'ag-storage');
    mkdirSync(storageDir, { recursive: true });
    process.env.LIFT_ANTIGRAVITY_STORAGE_DIRS = storageDir;

    const histDir = join(root, 'hist-proj');
    mkdirSync(histDir, { recursive: true });
    writeFileSync(
      join(storageDir, 'storage.json'),
      JSON.stringify({ openedPathsList: { entries: [{ folderUri: `file://${histDir}` }] } }),
      'utf8',
    );

    const list1 = await dispatchApi('/api/history/list', {});
    expect(list1.status).toBe(200);
    expect((list1.body as { folders: Array<{ path: string }> }).folders.map((f) => f.path)).toContain(histDir);

    // Rejects arbitrary path not in history
    const badRemove = await dispatchApi('/api/history/remove', { path: '/etc/passwd' });
    expect(badRemove.status).toBe(400);

    const okRemove = await dispatchApi('/api/history/remove', { path: histDir });
    expect(okRemove.status).toBe(200);
    expect((okRemove.body as { folders: Array<{ path: string }> }).folders).toEqual([]);

    const settingsRes = await dispatchApi('/api/settings/update', {
      theme: 'light',
      fontSize: 'lg',
    });
    expect(settingsRes.status).toBe(200);
    const settingsBody = settingsRes.body as { settings: { theme: string; fontSize: string } };
    expect(settingsBody.settings.theme).toBe('light');
    expect(settingsBody.settings.fontSize).toBe('lg');
  });

  it('parses disabled-skills frontmatter, moves skills/MCPs with local-mcps auto-plugin, and syncs main.mjs ROUTES', async () => {
    const { existsSync } = await import('node:fs');
    const { root, geminiHome } = setupIsolatedEnv();
    const projDir = join(root, 'agy2-proj');
    mkdirSync(projDir, { recursive: true });

    // Disabled manual skill in ~/.gemini/config/disabled-skills/grill-with-docs
    const disabledSkillDir = join(geminiHome, 'config', 'disabled-skills', 'grill-with-docs');
    mkdirSync(disabledSkillDir, { recursive: true });
    writeFileSync(
      join(disabledSkillDir, 'SKILL.md'),
      '---\nname: grill-with-docs\ndescription: Grill design with docs\ndisable-model-invocation: true\n---\n',
      'utf8',
    );

    // Active global skill in ~/.gemini/config/skills/portable-skill
    const globalSkillDir = join(geminiHome, 'config', 'skills', 'portable-skill');
    mkdirSync(globalSkillDir, { recursive: true });
    writeFileSync(join(globalSkillDir, 'SKILL.md'), '---\nname: portable-skill\n---\n', 'utf8');

    // Global MCP in ~/.gemini/config/mcp_config.json
    const globalMcpPath = join(geminiHome, 'config', 'mcp_config.json');
    mkdirSync(join(geminiHome, 'config'), { recursive: true });
    process.env.LIFT_MCP_CONFIG = globalMcpPath;
    writeFileSync(
      globalMcpPath,
      JSON.stringify({ mcpServers: { myMcp: { command: 'npx', args: ['-y', 'my-mcp'] } } }),
      'utf8',
    );

    const res = await dispatchApi('/api/resources', { project: projDir });
    expect(res.status).toBe(200);
    const body = res.body as {
      skills: Array<{ name: string; enabled: boolean; invocationMode?: string; description?: string }>;
    };
    const disabledItem = body.skills.find((s) => s.name === 'grill-with-docs');
    expect(disabledItem).toMatchObject({
      enabled: false,
      invocationMode: 'manual',
      description: 'Grill design with docs',
    });

    // Move skill Global -> Project
    const moveSkillRes = await dispatchApi('/api/skills/move', {
      name: 'portable-skill',
      path: globalSkillDir,
      toScope: 'project',
      project: projDir,
    });
    expect(moveSkillRes.status).toBe(200);
    expect(existsSync(join(projDir, '.agents', 'skills', 'portable-skill', 'SKILL.md'))).toBe(true);

    // Move MCP Global -> Project (auto-creates local-mcps plugin)
    const moveMcpToProj = await dispatchApi('/api/mcps/move', {
      name: 'myMcp',
      configPath: globalMcpPath,
      toScope: 'project',
      project: projDir,
    });
    expect(moveMcpToProj.status).toBe(200);
    const localMcpsDir = join(projDir, '.agents', 'plugins', 'local-mcps');
    expect(existsSync(join(localMcpsDir, 'plugin.json'))).toBe(true);
    expect(existsSync(join(localMcpsDir, 'mcp_config.json'))).toBe(true);

    // Move MCP Project -> Global (cleans up empty local-mcps dir)
    const moveMcpToGlobal = await dispatchApi('/api/mcps/move', {
      name: 'myMcp',
      configPath: join(localMcpsDir, 'mcp_config.json'),
      toScope: 'global',
      project: projDir,
    });
    expect(moveMcpToGlobal.status).toBe(200);
    expect(existsSync(localMcpsDir)).toBe(false);

    // Bidirectional ROUTES check between main.mjs and backend.ts
    const mainMjs = readFileSync(join(process.cwd(), 'sidecars', 'panel', 'main.mjs'), 'utf8');
    const backendTs = readFileSync(join(process.cwd(), 'sidecars', 'panel', 'src', 'backend.ts'), 'utf8');
    const mainRoutes = new Set(
      Array.from(mainMjs.matchAll(/path:\s*'([^']+)'/g)).map((m) => m[1]),
    );
    const backendRoutes = new Set(
      Array.from(backendTs.matchAll(/case\s+'(\/api\/[^']+)':/g)).map((m) => m[1]),
    );
    for (const r of backendRoutes) {
      expect(mainRoutes.has(r), `main.mjs ROUTES missing ${r}`).toBe(true);
    }
    for (const r of mainRoutes) {
      expect(backendRoutes.has(r), `backend.ts missing handler for ${r}`).toBe(true);
    }
  });

  it('records used folders, computes global/project/folder summaries, mounts/unmounts folders, and resolves global & folder conflicts', async () => {
    const { root, geminiHome, configProjects } = setupIsolatedEnv();
    const folderA = join(root, 'folder-a');
    const folderB = join(root, 'folder-b');
    mkdirSync(join(folderA, '.agents', 'skills', 'shared-skill'), { recursive: true });
    mkdirSync(join(folderA, '.agents', 'skills', 'folder-only-skill'), { recursive: true });
    mkdirSync(join(folderB, '.agents', 'skills', 'shared-skill'), { recursive: true });
    mkdirSync(join(folderB, '.agents', 'skills', 'folder-only-skill'), { recursive: true });
    mkdirSync(join(geminiHome, 'config', 'skills', 'shared-skill'), { recursive: true });

    // Global shared-skill v1.0.0
    writeFileSync(
      join(geminiHome, 'config', 'skills', 'shared-skill', 'SKILL.md'),
      '---\nname: shared-skill\nversion: 1.0.0\n---\nGlobal skill',
      'utf8',
    );
    // Folder A: shared-skill v1.0.0, folder-only-skill v1.0.0
    writeFileSync(
      join(folderA, '.agents', 'skills', 'shared-skill', 'SKILL.md'),
      '---\nname: shared-skill\nversion: 1.0.0\n---\nFolder A',
      'utf8',
    );
    writeFileSync(
      join(folderA, '.agents', 'skills', 'folder-only-skill', 'SKILL.md'),
      '---\nname: folder-only-skill\nversion: 1.0.0\n---\nFolder A only',
      'utf8',
    );
    // Folder B: shared-skill v2.0.0 (newer than Global!), folder-only-skill v2.0.0 (conflicts with Folder A)
    writeFileSync(
      join(folderB, '.agents', 'skills', 'shared-skill', 'SKILL.md'),
      '---\nname: shared-skill\nversion: 2.0.0\n---\nFolder B newer',
      'utf8',
    );
    writeFileSync(
      join(folderB, '.agents', 'skills', 'folder-only-skill', 'SKILL.md'),
      '---\nname: folder-only-skill\nversion: 2.0.0\n---\nFolder B newer only',
      'utf8',
    );

    const projJsonPath = join(configProjects, 'proj-mount.json');
    writeFileSync(
      projJsonPath,
      JSON.stringify(
        {
          id: 'proj-mount',
          name: 'Mount Test',
          projectResources: { resources: [{ folderUri: `file://${folderA}` }] },
        },
        null,
        2,
      ),
      'utf8',
    );

    // /api/init records activeWorkspace (folderB) & project folders (folderA) and returns summaries
    const initRes = await dispatchApi('/api/init', {
      hasHostWorkspace: true,
      workspaceUris: [folderB],
    });
    expect(initRes.status).toBe(200);
    const initBody = initRes.body as {
      globalSummary: { skillCount: number; pluginCount: number; mcpCount: number; windowPercent: number };
      projects: Array<{
        id: string;
        summary: { skillCount: number };
        folderSummaries: Record<string, { skillCount: number }>;
      }>;
    };
    expect(initBody.globalSummary.skillCount).toBe(1);
    const proj = initBody.projects.find((p) => p.id === 'proj-mount');
    expect(proj?.summary.skillCount).toBeGreaterThanOrEqual(2);
    expect(proj?.folderSummaries[folderA]?.skillCount).toBe(2);

    // /api/history/list includes both folderA and folderB with summaries
    const histRes = await dispatchApi('/api/history/list', {});
    expect(histRes.status).toBe(200);
    const histBody = histRes.body as {
      folders: Array<{ path: string; summary: { skillCount: number } }>;
    };
    expect(histBody.folders.some((f) => f.path === folderB && f.summary.skillCount === 2)).toBe(true);

    // Mount folderB onto proj-mount -> detects globalConflict (shared-skill v2.0.0 > v1.0.0) & folderConflict (folder-only-skill)
    const mountRes = await dispatchApi('/api/projects/mount', {
      id: 'proj-mount',
      folderPath: folderB,
    });
    expect(mountRes.status).toBe(200);
    const mountBody = mountRes.body as {
      globalConflicts: Array<{ name: string; newerInFolder: boolean; folderVersion?: string; globalVersion?: string }>;
      folderConflicts: Array<{
        kind: 'skill' | 'plugin' | 'mcp';
        name: string;
        existing: { folderPath: string; itemPath: string; version?: string };
        incoming: { folderPath: string; itemPath: string; version?: string };
      }>;
    };
    expect(mountBody.globalConflicts).toHaveLength(1);
    expect(mountBody.globalConflicts[0]).toMatchObject({
      name: 'shared-skill',
      newerInFolder: true,
      folderVersion: '2.0.0',
      globalVersion: '1.0.0',
    });
    // shared-skill in folderB was disabled in favor of Global
    expect(existsSync(join(folderB, '.agents', 'skills', 'shared-skill'))).toBe(false);
    expect(existsSync(join(folderB, '.agents', 'disabled-skills', 'shared-skill'))).toBe(true);

    expect(mountBody.folderConflicts).toHaveLength(1);
    expect(mountBody.folderConflicts[0]).toMatchObject({
      kind: 'skill',
      name: 'folder-only-skill',
      existing: { folderPath: folderA, version: '1.0.0' },
      incoming: { folderPath: folderB, version: '2.0.0' },
    });

    // Promote newer shared-skill from folderB to Global
    const promoteRes = await dispatchApi('/api/projects/resolve-conflict', {
      action: 'promoteToGlobal',
      kind: 'skill',
      name: 'shared-skill',
      folderPath: folderB,
    });
    expect(promoteRes.status).toBe(200);
    const globalSkillMd = readFileSync(
      join(geminiHome, 'config', 'skills', 'shared-skill', 'SKILL.md'),
      'utf8',
    );
    expect(globalSkillMd).toContain('version: 2.0.0');

    // Keep incoming (folderB) for folder-only-skill -> disables folderA's copy
    const keepRes = await dispatchApi('/api/projects/resolve-conflict', {
      action: 'keepFolder',
      kind: 'skill',
      name: 'folder-only-skill',
      loser: mountBody.folderConflicts[0].existing,
    });
    expect(keepRes.status).toBe(200);
    expect(existsSync(join(folderA, '.agents', 'skills', 'folder-only-skill'))).toBe(false);
    expect(existsSync(join(folderA, '.agents', 'disabled-skills', 'folder-only-skill'))).toBe(true);
    expect(existsSync(join(folderB, '.agents', 'skills', 'folder-only-skill'))).toBe(true);

    // Unmount folderB
    const unmountRes = await dispatchApi('/api/projects/unmount', {
      id: 'proj-mount',
      folderPath: folderB,
    });
    expect(unmountRes.status).toBe(200);
    const savedProj = JSON.parse(readFileSync(projJsonPath, 'utf8')) as {
      projectResources: { resources: Array<{ folderUri?: string }> };
    };
    expect(savedProj.projectResources.resources).toHaveLength(1);
  });

  it('handles conflicting plugin+MCP on mount without crashing, rejects traversal & /opt/antigravity, and inspects recordedHistoryPaths folders', async () => {
    const { root, geminiHome, configProjects } = setupIsolatedEnv();
    const folderA = join(root, 'proj-a');
    const folderB = join(root, 'proj-b');
    const recordedOnly = join(root, 'recorded-only-folder');
    mkdirSync(join(folderA, '.agents', 'plugins', 'dup-plugin'), { recursive: true });
    mkdirSync(join(folderB, '.agents', 'plugins', 'dup-plugin'), { recursive: true });
    mkdirSync(join(recordedOnly, '.agents', 'skills', 'rec-skill'), { recursive: true });
    mkdirSync(join(geminiHome, 'config', 'plugins', 'dup-plugin'), { recursive: true });

    // Global plugin + bundled MCP
    writeFileSync(
      join(geminiHome, 'config', 'plugins', 'dup-plugin', 'plugin.json'),
      JSON.stringify({ name: 'dup-plugin', version: '1.0.0' }),
      'utf8',
    );
    writeFileSync(
      join(geminiHome, 'config', 'plugins', 'dup-plugin', 'mcp_config.json'),
      JSON.stringify({ mcpServers: { dupMcp: { command: 'node', args: ['a.js'] } } }),
      'utf8',
    );

    // Incoming folderB has same plugin + same bundled MCP (v2.0.0)
    writeFileSync(
      join(folderB, '.agents', 'plugins', 'dup-plugin', 'plugin.json'),
      JSON.stringify({ name: 'dup-plugin', version: '2.0.0' }),
      'utf8',
    );
    writeFileSync(
      join(folderB, '.agents', 'plugins', 'dup-plugin', 'mcp_config.json'),
      JSON.stringify({ mcpServers: { dupMcp: { command: 'node', args: ['b.js'] } } }),
      'utf8',
    );

    // Recorded-only folder has a skill
    writeFileSync(
      join(recordedOnly, '.agents', 'skills', 'rec-skill', 'SKILL.md'),
      '---\nname: rec-skill\n---\nRecorded only',
      'utf8',
    );

    const projJsonPath = join(configProjects, 'proj-plugin.json');
    writeFileSync(
      projJsonPath,
      JSON.stringify(
        {
          id: 'proj-plugin',
          name: 'Plugin Conflict Test',
          projectResources: { resources: [{ folderUri: `file://${folderA}` }] },
        },
        null,
        2,
      ),
      'utf8',
    );

    // Record recordedOnly via /api/init activeWorkspace, then inspect it via /api/resources
    const initRes = await dispatchApi('/api/init', {
      hasHostWorkspace: true,
      workspaceUris: [recordedOnly],
    });
    expect(initRes.status).toBe(200);

    const inspectRes = await dispatchApi('/api/resources', {
      project: recordedOnly,
      projectId: null,
      projectPaths: [recordedOnly],
    });
    expect(inspectRes.status).toBe(200);
    const inspectBody = inspectRes.body as { skills: Array<{ name: string }> };
    expect(inspectBody.skills.some((s) => s.name === 'rec-skill')).toBe(true);

    // Mount folderB -> dup-plugin conflicts with Global, disabled cleanly without crashing on dupMcp
    const mountRes = await dispatchApi('/api/projects/mount', {
      id: 'proj-plugin',
      folderPath: folderB,
    });
    expect(mountRes.status).toBe(200);
    const mountBody = mountRes.body as {
      globalConflicts: Array<{ kind: string; name: string; newerInFolder: boolean }>;
      folderConflicts: Array<{ kind: string; name: string }>;
    };
    expect(mountBody.globalConflicts.some((c) => c.kind === 'plugin' && c.name === 'dup-plugin' && c.newerInFolder)).toBe(true);
    expect(mountBody.folderConflicts.some((c) => c.kind === 'mcp' && c.name === 'dupMcp')).toBe(false);

    // Reject /opt/antigravity mount
    const optMount = await dispatchApi('/api/projects/mount', {
      id: 'proj-plugin',
      folderPath: '/opt/antigravity/plugins',
    });
    expect(optMount.status).toBe(400);

    // Reject path traversal in resolve-conflict plugin promoteToGlobal
    const traversalRes = await dispatchApi('/api/projects/resolve-conflict', {
      action: 'promoteToGlobal',
      kind: 'plugin',
      name: '../skills',
      folderPath: folderB,
    });
    expect(traversalRes.status).toBe(500);

    // Reject invalid MCP configPath in resolve-conflict keepFolder
    const badMcpRes = await dispatchApi('/api/projects/resolve-conflict', {
      action: 'keepFolder',
      kind: 'mcp',
      name: 'dupMcp',
      loser: { folderPath: folderB, configPath: '/etc/passwd' },
    });
    expect(badMcpRes.status).toBe(400);
  });

  it('POST /api/profiles/save persists description and POST /api/profiles/delete removes profile idempotently', async () => {
    const { root, liftHome } = setupIsolatedEnv();
    const projDir = join(root, 'desc-proj');
    mkdirSync(projDir, { recursive: true });

    const saveRes = await dispatchApi('/api/profiles/save', {
      project: projDir,
      name: 'team-preset',
      description: 'Shared team skills',
    });
    expect(saveRes.status).toBe(200);
    const savedBody = saveRes.body as { ok: boolean; profile: { name: string; description?: string } };
    expect(savedBody.profile).toMatchObject({ name: 'team-preset', description: 'Shared team skills' });

    const profilePath = join(liftHome, 'profiles', 'team-preset.json');
    expect(existsSync(profilePath)).toBe(true);

    const delRes = await dispatchApi('/api/profiles/delete', { name: 'team-preset' });
    expect(delRes.status).toBe(200);
    expect(delRes.body).toEqual({ ok: true, deleted: true });
    expect(existsSync(profilePath)).toBe(false);

    const delAgain = await dispatchApi('/api/profiles/delete', { name: 'team-preset' });
    expect(delAgain.status).toBe(200);
    expect(delAgain.body).toEqual({ ok: true, deleted: false });

    const missingName = await dispatchApi('/api/profiles/delete', { name: '  ' });
    expect(missingName.status).toBe(400);
  });

  it('deduplicates multi-folder plugin skills/plugins/MCPs without mislabeling project items as global, and keeps folderSummaries local-only', async () => {
    const { root, geminiHome, configProjects } = setupIsolatedEnv();
    process.env.HOME = root;
    process.env.USERPROFILE = root;

    const dirA = join(root, 'folder-a');
    const dirB = join(root, 'folder-b');
    mkdirSync(join(dirA, '.agents', 'plugins', 'plugin-a', 'skills', 'skill-from-a'), { recursive: true });
    writeFileSync(
      join(dirA, '.agents', 'plugins', 'plugin-a', 'plugin.json'),
      JSON.stringify({ name: 'plugin-a', version: '1.0.0' }),
      'utf8',
    );
    writeFileSync(
      join(dirA, '.agents', 'plugins', 'plugin-a', 'skills', 'skill-from-a', 'SKILL.md'),
      '---\nname: skill-from-a\ndescription: Skill from A\n---\n',
      'utf8',
    );
    writeFileSync(
      join(dirA, '.agents', 'plugins', 'plugin-a', 'mcp_config.json'),
      JSON.stringify({ mcpServers: { 'mcp-a': { command: 'npx', args: ['-y', 'a'] } } }),
      'utf8',
    );
    mkdirSync(dirB, { recursive: true });

    // Global skill + global plugin skill + global MCP
    mkdirSync(join(geminiHome, 'config', 'skills', 'global-skill'), { recursive: true });
    writeFileSync(
      join(geminiHome, 'config', 'skills', 'global-skill', 'SKILL.md'),
      '---\nname: global-skill\ndescription: Global\n---\n',
      'utf8',
    );
    mkdirSync(join(geminiHome, 'config', 'plugins', 'global-plugin', 'skills', 'global-plugin-skill'), {
      recursive: true,
    });
    writeFileSync(
      join(geminiHome, 'config', 'plugins', 'global-plugin', 'plugin.json'),
      JSON.stringify({ name: 'global-plugin', version: '1.0.0' }),
      'utf8',
    );
    writeFileSync(
      join(geminiHome, 'config', 'plugins', 'global-plugin', 'skills', 'global-plugin-skill', 'SKILL.md'),
      '---\nname: global-plugin-skill\ndescription: Global plugin skill\n---\n',
      'utf8',
    );
    const globalMcpPath = join(geminiHome, 'config', 'mcp_config.json');
    process.env.LIFT_MCP_CONFIG = globalMcpPath;
    writeFileSync(
      globalMcpPath,
      JSON.stringify({ mcpServers: { 'global-mcp': { command: 'npx', args: ['-y', 'g'] } } }),
      'utf8',
    );

    writeFileSync(
      join(configProjects, 'multi-plugin-uuid.json'),
      JSON.stringify({
        id: 'multi-plugin-uuid',
        name: 'Multi Plugin Proj',
        projectResources: {
          resources: [{ folderUri: `file://${dirA}` }, { folderUri: `file://${dirB}` }],
        },
      }),
      'utf8',
    );

    const initRes = await dispatchApi('/api/init', { workspaceUris: [dirA] });
    expect(initRes.status).toBe(200);
    const initBody = initRes.body as {
      globalSummary: { skillCount: number; pluginCount: number; mcpCount: number };
      projects: Array<{
        id: string;
        summary: { skillCount: number; pluginCount: number; mcpCount: number };
        folderSummaries: Record<string, { skillCount: number; pluginCount: number; mcpCount: number }>;
      }>;
    };

    expect(initBody.globalSummary).toMatchObject({ skillCount: 2, pluginCount: 1, mcpCount: 1 });
    const proj = initBody.projects.find((p) => p.id === 'multi-plugin-uuid');
    expect(proj).toBeDefined();
    expect(proj?.summary).toMatchObject({ skillCount: 3, pluginCount: 2, mcpCount: 2 });
    expect(proj?.folderSummaries[dirA]).toMatchObject({ skillCount: 1, pluginCount: 1, mcpCount: 1 });
    expect(proj?.folderSummaries[dirB]).toMatchObject({ skillCount: 0, pluginCount: 0, mcpCount: 0 });

    const resApi = await dispatchApi('/api/resources', {
      project: dirA,
      projectId: 'multi-plugin-uuid',
      projectPaths: [dirA, dirB],
    });
    expect(resApi.status).toBe(200);
    const resBody = resApi.body as {
      skills: Array<{ name: string; scope: string }>;
      plugins: Array<{ name: string; scope: string }>;
      mcps: Array<{ name: string }>;
    };
    const aSkills = resBody.skills.filter((s) => s.name === 'skill-from-a');
    expect(aSkills).toHaveLength(1);
    expect(aSkills[0]?.scope).toBe('project');
    expect(resBody.skills.find((s) => s.name === 'global-skill')?.scope).toBe('global');
    expect(resBody.skills.find((s) => s.name === 'global-plugin-skill')?.scope).toBe('global');
    expect(resBody.plugins.filter((p) => p.name === 'plugin-a')).toHaveLength(1);
    expect(resBody.mcps.filter((m) => m.name === 'mcp-a')).toHaveLength(1);
  });

  it('attributes external plugins.json entries to project scope and deduplicates shared/nested plugin roots', async () => {
    const { root, configProjects } = setupIsolatedEnv();
    process.env.HOME = root;
    process.env.USERPROFILE = root;

    const dirA = join(root, 'proj-a');
    const dirB = join(dirA, 'sub', 'proj-b'); // nested inside dirA
    const sharedPlugins = join(root, 'shared-external-plugins');

    mkdirSync(join(dirA, '.agents'), { recursive: true });
    mkdirSync(join(dirB, '.agents'), { recursive: true });
    mkdirSync(join(sharedPlugins, 'ext-plugin', 'skills', 'ext-skill'), { recursive: true });
    writeFileSync(
      join(sharedPlugins, 'ext-plugin', 'plugin.json'),
      JSON.stringify({ name: 'ext-plugin', version: '1.0.0' }),
      'utf8',
    );
    writeFileSync(
      join(sharedPlugins, 'ext-plugin', 'skills', 'ext-skill', 'SKILL.md'),
      '---\nname: ext-skill\ndescription: Shared external skill\n---\n',
      'utf8',
    );
    writeFileSync(
      join(sharedPlugins, 'ext-plugin', 'mcp_config.json'),
      JSON.stringify({ mcpServers: { 'ext-mcp': { command: 'npx', args: ['-y', 'ext'] } } }),
      'utf8',
    );

    // Both A and B point their plugins.json to the SAME external directory outside dirA/dirB
    writeFileSync(
      join(dirA, '.agents', 'plugins.json'),
      JSON.stringify({ entries: [{ path: sharedPlugins }] }),
      'utf8',
    );
    writeFileSync(
      join(dirB, '.agents', 'plugins.json'),
      JSON.stringify({ entries: [{ path: sharedPlugins }] }),
      'utf8',
    );

    writeFileSync(
      join(configProjects, 'shared-ext-uuid.json'),
      JSON.stringify({
        id: 'shared-ext-uuid',
        name: 'Shared Ext Proj',
        projectResources: {
          resources: [{ folderUri: `file://${dirA}` }, { folderUri: `file://${dirB}` }],
        },
      }),
      'utf8',
    );

    const initRes = await dispatchApi('/api/init', { workspaceUris: [dirA] });
    expect(initRes.status).toBe(200);
    const proj = (
      initRes.body as {
        projects: Array<{
          id: string;
          summary: { skillCount: number; pluginCount: number; mcpCount: number };
        }>;
      }
    ).projects.find((p) => p.id === 'shared-ext-uuid');
    expect(proj?.summary).toMatchObject({ skillCount: 1, pluginCount: 1, mcpCount: 1 });

    const resApi = await dispatchApi('/api/resources', {
      project: dirA,
      projectId: 'shared-ext-uuid',
      projectPaths: [dirA, dirB],
    });
    expect(resApi.status).toBe(200);
    const resBody = resApi.body as {
      skills: Array<{ name: string; scope: string }>;
      plugins: Array<{ name: string; scope: string }>;
      mcps: Array<{ name: string; scope: string }>;
    };
    const extSkills = resBody.skills.filter((s) => s.name === 'ext-skill');
    expect(extSkills).toHaveLength(1);
    expect(extSkills[0]?.scope).toBe('project');
    expect(resBody.plugins.find((p) => p.name === 'ext-plugin')?.scope).toBe('project');
    expect(resBody.mcps.find((m) => m.name === 'ext-mcp')?.scope).toBe('project');
  });

  it('detects projectInfo.hasProjectConfig=true when paths[0] has no .agents but paths[1] does', async () => {
    const { root, configProjects } = setupIsolatedEnv();
    const dirA = join(root, 'empty-first');
    const dirB = join(root, 'configured-second');
    mkdirSync(dirA, { recursive: true });
    mkdirSync(join(dirB, '.agents', 'skills', 'second-skill'), { recursive: true });
    writeFileSync(
      join(dirB, '.agents', 'skills', 'second-skill', 'SKILL.md'),
      '---\nname: second-skill\ndescription: In second folder\n---\nBody',
      'utf8',
    );
    writeFileSync(
      join(configProjects, 'multi-inherit-uuid.json'),
      JSON.stringify({
        name: 'Multi Folder Project',
        projectResources: {
          resources: [{ folderUri: `file://${dirA}` }, { folderUri: `file://${dirB}` }],
        },
      }),
      'utf8',
    );

    const resApi = await dispatchApi('/api/resources', {
      project: dirA,
      projectId: 'multi-inherit-uuid',
      projectPaths: [dirA, dirB],
    });
    expect(resApi.status).toBe(200);
    const body = resApi.body as {
      projectInfo: {
        hasProjectConfig: boolean;
        inheritsGlobal: boolean;
        detectedDirs: string[];
      } | null;
    };
    expect(body.projectInfo).not.toBeNull();
    expect(body.projectInfo?.hasProjectConfig).toBe(true);
    expect(body.projectInfo?.inheritsGlobal).toBe(false);
    expect(body.projectInfo?.detectedDirs).toContain('.agents');
  });

  it('scans <geminiHome>/skills, groups associatedSkills under plugins/MCPs, allows plugin skill mode switch, and returns budget.overview', async () => {
    const { root, geminiHome } = setupIsolatedEnv();
    const vmSkillDir = join(geminiHome, 'skills', 'vm-skill');
    mkdirSync(vmSkillDir, { recursive: true });
    writeFileSync(
      join(vmSkillDir, 'SKILL.md'),
      '---\nname: vm-skill\ndescription: VM global skill\n---\nVM body',
      'utf8',
    );

    const pluginDir = join(geminiHome, 'config', 'plugins', 'demo-plugin');
    mkdirSync(join(pluginDir, 'skills', 'demo-assoc'), { recursive: true });
    writeFileSync(
      join(pluginDir, 'plugin.json'),
      JSON.stringify({ name: 'demo-plugin', version: '1.0.0' }),
      'utf8',
    );
    writeFileSync(
      join(pluginDir, 'skills', 'demo-assoc', 'SKILL.md'),
      '---\nname: demo-assoc\ndescription: Associated skill\n---\nAssoc body',
      'utf8',
    );
    writeFileSync(
      join(pluginDir, 'mcp_config.json'),
      JSON.stringify({ mcpServers: { 'demo-mcp': { command: 'npx', args: ['-y', 'demo'] } } }),
      'utf8',
    );

    const res = await dispatchApi('/api/resources', { project: 'global' });
    expect(res.status).toBe(200);
    const body = res.body as {
      skills: Array<{ name: string; canSwitchMode?: boolean; associatedPlugin?: string }>;
      plugins: Array<{ name: string; associatedSkills?: Array<{ name: string }> }>;
      mcps: Array<{ name: string; associatedSkills?: Array<{ name: string }> }>;
      budget: {
        overview?: {
          maxTokens: number;
          nonBuiltinSkills: { count: number; standbyTokens: number };
          associatedSkills: { count: number; standbyTokens: number };
          systemBuiltinSkills: { count: number; standbyTokens: number };
          activeMcps: { count: number; standbyTokens: number };
          totalItems: number;
          totalStandbyTokens: number;
          usagePercent: number;
        };
      };
    };

    expect(body.skills.some((s) => s.name === 'vm-skill')).toBe(true);
    const assoc = body.skills.find((s) => s.name === 'demo-assoc');
    expect(assoc?.associatedPlugin).toBe('demo-plugin');
    expect(assoc?.canSwitchMode).toBe(true);

    const plugin = body.plugins.find((p) => p.name === 'demo-plugin');
    expect(plugin?.associatedSkills?.map((s) => s.name)).toContain('demo-assoc');
    const mcp = body.mcps.find((m) => m.name === 'demo-mcp');
    expect(mcp?.associatedSkills?.map((s) => s.name)).toContain('demo-assoc');

    expect(body.budget.overview?.maxTokens).toBe(20000);
    expect(body.budget.overview?.nonBuiltinSkills.count).toBe(1);
    expect(body.budget.overview?.associatedSkills.count).toBe(1);
    expect(body.budget.overview?.activeMcps.count).toBe(1);
    expect(body.budget.overview?.totalItems).toBeGreaterThanOrEqual(3);

    // Switching user plugin skill to manual succeeds
    const modeRes = await dispatchApi('/api/skills/invocation-mode', {
      path: join(pluginDir, 'skills', 'demo-assoc'),
      mode: 'manual',
      writable: true,
    });
    expect(modeRes.status).toBe(200);
  });

  it('POST /api/commands/drop-install auto-detects Skill/Plugin/MCP and warns on large files', async () => {
    const { geminiHome } = setupIsolatedEnv();

    // 1. Small SKILL.md -> installs directly
    const skillRes = await dispatchApi('/api/commands/drop-install', {
      scope: 'global',
      files: [
        {
          name: 'SKILL.md',
          content: '---\nname: dropped-skill\ndescription: Dropped\n---\nHello dropped',
          sizeBytes: 64,
        },
      ],
    });
    expect(skillRes.status).toBe(200);
    expect((skillRes.body as { ok: boolean; installed: Array<{ kind: string; name: string }> }).ok).toBe(true);
    expect(
      existsSync(join(geminiHome, 'config', 'skills', 'dropped-skill', 'SKILL.md')),
    ).toBe(true);

    // 2. Large file (> 512 KB) -> needsConfirm: true unless confirmLargeFile: true
    const largeContent = `---\nname: huge-skill\ndescription: Huge\n---\n${'x'.repeat(520 * 1024)}`;
    const warnRes = await dispatchApi('/api/commands/drop-install', {
      scope: 'global',
      files: [{ name: 'SKILL.md', content: largeContent, sizeBytes: largeContent.length }],
    });
    expect(warnRes.status).toBe(200);
    expect((warnRes.body as { needsConfirm?: boolean }).needsConfirm).toBe(true);
    expect(existsSync(join(geminiHome, 'config', 'skills', 'huge-skill'))).toBe(false);

    const confirmRes = await dispatchApi('/api/commands/drop-install', {
      scope: 'global',
      confirmLargeFile: true,
      files: [{ name: 'SKILL.md', content: largeContent, sizeBytes: largeContent.length }],
    });
    expect(confirmRes.status).toBe(200);
    expect((confirmRes.body as { ok: boolean }).ok).toBe(true);
    expect(existsSync(join(geminiHome, 'config', 'skills', 'huge-skill', 'SKILL.md'))).toBe(true);

    // 3. mcp_config.json -> installs MCP server
    const mcpRes = await dispatchApi('/api/commands/drop-install', {
      scope: 'global',
      files: [
        {
          name: 'mcp_config.json',
          content: JSON.stringify({ mcpServers: { droppedMcp: { command: 'npx', args: ['-y', 'm'] } } }),
          sizeBytes: 80,
        },
      ],
    });
    expect(mcpRes.status).toBe(200);
    expect(
      (mcpRes.body as { installed: Array<{ kind: string; name: string }> }).installed[0],
    ).toMatchObject({ kind: 'mcp', name: 'droppedMcp' });

    // 4. Malformed JSON -> 400
    const badJsonRes = await dispatchApi('/api/commands/drop-install', {
      scope: 'global',
      files: [{ name: 'bad.json', content: '{not valid json', sizeBytes: 15 }],
    });
    expect(badJsonRes.status).toBe(400);
  });

  it('Profile save scans live project (ignoring stale bundle.json), masks secrets, and apply syncs .agents/ without overwriting project name', async () => {
    const { root } = setupIsolatedEnv();
    const srcProj = join(root, 'source-coding-workspace');
    const dstProj = join(root, 'target-worktree-alpha');
    mkdirSync(join(srcProj, '.antigravity'), { recursive: true });
    mkdirSync(join(srcProj, '.agents', 'skills', 'live-skill'), { recursive: true });
    mkdirSync(join(srcProj, '.agents', 'plugins', 'live-plugin'), { recursive: true });
    mkdirSync(join(srcProj, '.agents', 'plugins', 'local-mcps'), { recursive: true });
    mkdirSync(dstProj, { recursive: true });

    // Stale bundle.json that should be ignored by saveProfile
    writeFileSync(
      join(srcProj, '.antigravity', 'bundle.json'),
      JSON.stringify({ version: 1, name: 'Stale', skills: [], plugins: [], mcps: [] }),
      'utf8',
    );
    writeFileSync(
      join(srcProj, '.agents', 'skills', 'live-skill', 'SKILL.md'),
      '---\nname: live-skill\ndescription: Live skill\n---\nBody',
      'utf8',
    );
    writeFileSync(
      join(srcProj, '.agents', 'plugins', 'live-plugin', 'plugin.json'),
      JSON.stringify({ name: 'live-plugin', version: '1.0.0' }),
      'utf8',
    );
    writeFileSync(
      join(srcProj, '.agents', 'plugins', 'local-mcps', 'mcp_config.json'),
      JSON.stringify({
        mcpServers: {
          codegraph: {
            command: join(srcProj, 'bin', 'codegraph'),
            env: { API_KEY: 'super-secret-token' },
          },
        },
      }),
      'utf8',
    );

    // Existing MCP in target project should be preserved (JSON merge)
    mkdirSync(join(dstProj, '.agents', 'plugins', 'local-mcps'), { recursive: true });
    writeFileSync(
      join(dstProj, '.agents', 'plugins', 'local-mcps', 'mcp_config.json'),
      JSON.stringify({ mcpServers: { existingMcp: { command: 'npx', args: ['-y', 'ex'] } } }),
      'utf8',
    );

    const saveRes = await dispatchApi('/api/profiles/save', {
      name: '工項差異管理-CODING-工作台',
      project: srcProj,
    });
    expect(saveRes.status).toBe(200);
    const savedProfile = (saveRes.body as {
      profile: {
        hasMaskedSecrets?: boolean;
        skills: Array<{ name: string }>;
        plugins: Array<{ name: string }>;
        mcps: Array<{ name: string }>;
      };
    }).profile;
    expect(savedProfile.hasMaskedSecrets).toBe(true);
    expect(savedProfile.skills.map((s) => s.name)).toContain('live-skill');
    expect(savedProfile.plugins.map((p) => p.name)).toContain('live-plugin');
    expect(savedProfile.mcps.map((m) => m.name)).toContain('codegraph');

    // Dry-run does not write files
    const dryRes = await dispatchApi('/api/profiles/apply', {
      name: '工項差異管理-CODING-工作台',
      project: dstProj,
      dryRun: true,
    });
    expect(dryRes.status).toBe(200);
    expect(existsSync(join(dstProj, '.agents', 'skills', 'live-skill'))).toBe(false);

    // Real apply syncs files, merges MCPs, rewrites project path, and preserves target project name
    const applyRes = await dispatchApi('/api/profiles/apply', {
      name: '工項差異管理-CODING-工作台',
      project: dstProj,
    });
    expect(applyRes.status).toBe(200);
    const applyBody = applyRes.body as {
      bundle: { name?: string; appliedProfile?: string };
      report: { added: Array<{ kind: string; name: string }>; skipped: Array<{ kind: string; name: string }> };
    };
    expect(applyBody.bundle.appliedProfile).toBe('工項差異管理-CODING-工作台');
    expect(applyBody.bundle.name).toBeUndefined();
    expect(applyBody.report.added.map((a) => `${a.kind}:${a.name}`).sort()).toEqual([
      'mcp:codegraph',
      'plugin:live-plugin',
      'skill:live-skill',
    ]);
    expect(existsSync(join(dstProj, '.agents', 'skills', 'live-skill', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(dstProj, '.agents', 'plugins', 'live-plugin', 'plugin.json'))).toBe(true);

    const mergedMcps = JSON.parse(
      readFileSync(join(dstProj, '.agents', 'plugins', 'local-mcps', 'mcp_config.json'), 'utf8'),
    ) as { mcpServers: Record<string, { command?: string; env?: Record<string, string> }> };
    expect(Object.keys(mergedMcps.mcpServers).sort()).toEqual(['codegraph', 'existingMcp']);
    expect(mergedMcps.mcpServers.codegraph.command).toBe(join(dstProj, 'bin', 'codegraph'));
    expect(mergedMcps.mcpServers.codegraph.env?.API_KEY).toBe('${API_KEY}');

    // Project display name remains target-worktree-alpha (not overwritten by profile name)
    const dstRes = await dispatchApi('/api/resources', { project: dstProj });
    expect((dstRes.body as { projectInfo: { name: string } }).projectInfo.name).toBe(
      'target-worktree-alpha',
    );

    // Second apply is idempotent (all 3 skipped)
    const secondRes = await dispatchApi('/api/profiles/apply', {
      name: '工項差異管理-CODING-工作台',
      project: dstProj,
    });
    expect(
      (secondRes.body as { report: { added: unknown[]; skipped: unknown[] } }).report.added,
    ).toHaveLength(0);
    expect(
      (secondRes.body as { report: { skipped: unknown[] } }).report.skipped,
    ).toHaveLength(3);

    // Overwrite: true replaces colliding MCP instead of silently failing
    writeFileSync(
      join(dstProj, '.agents', 'plugins', 'local-mcps', 'mcp_config.json'),
      JSON.stringify({ mcpServers: { codegraph: { command: 'old-cmd' } } }),
      'utf8',
    );
    const overwriteRes = await dispatchApi('/api/profiles/apply', {
      name: '工項差異管理-CODING-工作台',
      project: dstProj,
      overwrite: true,
    });
    expect(overwriteRes.status).toBe(200);
    const overwrittenMcps = JSON.parse(
      readFileSync(join(dstProj, '.agents', 'plugins', 'local-mcps', 'mcp_config.json'), 'utf8'),
    ) as { mcpServers: Record<string, { command?: string }> };
    expect(overwrittenMcps.mcpServers.codegraph.command).toBe(join(dstProj, 'bin', 'codegraph'));

    // Deleting profile cleans up snapshot directory too
    const delRes = await dispatchApi('/api/profiles/delete', {
      name: '工項差異管理-CODING-工作台',
    });
    expect(delRes.status).toBe(200);
    expect(
      existsSync(join(process.env.LIFT_HOME!, 'profiles', '工項差異管理-CODING-工作台')),
    ).toBe(false);
  });

  it('detects git worktree, syncs .agents/ from main repo, and detects/unblocks global config.json disabled plugins', async () => {
    const { root, geminiHome } = setupIsolatedEnv();
    const mainRepo = join(root, 'main-repo');
    const worktreeDir = join(root, 'wt-feature');
    mkdirSync(join(mainRepo, '.git', 'worktrees', 'wt-feature'), { recursive: true });
    mkdirSync(join(mainRepo, '.agents', 'skills', 'wt-skill'), { recursive: true });
    mkdirSync(join(mainRepo, '.agents', 'plugins', 'superpowers'), { recursive: true });
    mkdirSync(join(mainRepo, '.agents', 'plugins', 'local-mcps'), { recursive: true });
    mkdirSync(worktreeDir, { recursive: true });

    // Linked worktree .git file pointer
    writeFileSync(
      join(worktreeDir, '.git'),
      `gitdir: ${join(mainRepo, '.git', 'worktrees', 'wt-feature')}\n`,
      'utf8',
    );
    writeFileSync(
      join(mainRepo, '.agents', 'skills', 'wt-skill', 'SKILL.md'),
      '---\nname: wt-skill\ndescription: WT\n---\n',
      'utf8',
    );
    writeFileSync(
      join(mainRepo, '.agents', 'plugins', 'superpowers', 'plugin.json'),
      JSON.stringify({ name: 'superpowers', version: '1.0.0' }),
      'utf8',
    );
    writeFileSync(
      join(mainRepo, '.agents', 'plugins', 'local-mcps', 'mcp_config.json'),
      JSON.stringify({ mcpServers: { wtMcp: { command: 'npx', args: ['-y', 'wt'] } } }),
      'utf8',
    );

    // Global config.json disables superpowers
    writeFileSync(
      join(geminiHome, 'config', 'config.json'),
      JSON.stringify({
        theme: 'dark',
        plugins: { superpowers: { enabled: false }, otherPlugin: { enabled: true } },
      }),
      'utf8',
    );

    const wtRes = await dispatchApi('/api/resources', { project: worktreeDir });
    expect(wtRes.status).toBe(200);
    const wtInfo = (wtRes.body as {
      projectInfo: { worktreeInfo?: { isWorktree: boolean; mainRepoPath?: string; mainHasAgents?: boolean } };
    }).projectInfo.worktreeInfo;
    expect(wtInfo).toMatchObject({
      isWorktree: true,
      mainRepoPath: mainRepo,
      mainHasAgents: true,
    });

    // Sync from main repo
    const syncRes = await dispatchApi('/api/projects/sync-from-main', { project: worktreeDir });
    expect(syncRes.status).toBe(200);
    const syncBody = syncRes.body as {
      ok: boolean;
      report: { added: Array<{ kind: string; name: string }>; blockedPlugins?: string[] };
    };
    expect(syncBody.ok).toBe(true);
    expect(syncBody.report.blockedPlugins).toContain('superpowers');
    expect(existsSync(join(worktreeDir, '.agents', 'skills', 'wt-skill', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(worktreeDir, '.agents', 'plugins', 'superpowers', 'plugin.json'))).toBe(true);

    // /api/resources flags superpowers as blockedByGlobalConfig
    const afterSyncRes = await dispatchApi('/api/resources', { project: worktreeDir });
    const sp = (afterSyncRes.body as {
      plugins: Array<{ name: string; blockedByGlobalConfig?: boolean }>;
    }).plugins.find((p) => p.name === 'superpowers');
    expect(sp?.blockedByGlobalConfig).toBe(true);

    // Unblock globally preserves other fields and creates .bak
    const unblockRes = await dispatchApi('/api/plugins/unblock-global', { name: 'superpowers' });
    expect(unblockRes.status).toBe(200);
    expect(existsSync(join(geminiHome, 'config', 'config.json.bak'))).toBe(true);
    const updatedCfg = JSON.parse(
      readFileSync(join(geminiHome, 'config', 'config.json'), 'utf8'),
    ) as { theme: string; plugins: Record<string, { enabled?: boolean }> };
    expect(updatedCfg.theme).toBe('dark');
    expect(updatedCfg.plugins.superpowers.enabled).toBe(true);

    const finalRes = await dispatchApi('/api/resources', { project: worktreeDir });
    const spFinal = (finalRes.body as {
      plugins: Array<{ name: string; blockedByGlobalConfig?: boolean }>;
    }).plugins.find((p) => p.name === 'superpowers');
    expect(spFinal?.blockedByGlobalConfig).toBeUndefined();
  });

  it('persists CDP and autoOpenOnNewChat settings via /api/settings/update', async () => {
    setupIsolatedEnv();
    const updateRes = await dispatchApi('/api/settings/update', {
      autoOpenOnNewChat: false,
      cdpEnabled: true,
      cdpPort: 9333,
    });
    expect(updateRes.status).toBe(200);
    const updated = (updateRes.body as {
      settings: { autoOpenOnNewChat?: boolean; cdpEnabled?: boolean; cdpPort?: number };
    }).settings;
    expect(updated.autoOpenOnNewChat).toBe(false);
    expect(updated.cdpEnabled).toBe(true);
    expect(updated.cdpPort).toBe(9333);

    const getRes = await dispatchApi('/api/settings/get', {});
    const fetched = (getRes.body as {
      settings: { autoOpenOnNewChat?: boolean; cdpEnabled?: boolean; cdpPort?: number };
    }).settings;
    expect(fetched.autoOpenOnNewChat).toBe(false);
    expect(fetched.cdpEnabled).toBe(true);
    expect(fetched.cdpPort).toBe(9333);

    // Disable again so no lingering bridge stays active
    const disableRes = await dispatchApi('/api/settings/update', { cdpEnabled: false });
    expect(disableRes.status).toBe(200);
    expect((disableRes.body as { settings: { cdpEnabled?: boolean } }).settings.cdpEnabled).toBe(false);
  });

  it('falls back to global config.json disable when Windows EPERM locks plugin directory during togglePlugin', async () => {
    const { geminiHome, liftHome } = setupIsolatedEnv();
    const { togglePlugin } = await import('../../src/core/plugins.js');
    const pluginDir = join(geminiHome, 'config', 'plugins', 'locked-plugin');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      join(pluginDir, 'plugin.json'),
      JSON.stringify({ name: 'locked-plugin', version: '1.0.0' }),
    );
    writeFileSync(
      join(geminiHome, 'config', 'config.json'),
      JSON.stringify({ plugins: { 'locked-plugin': { installedFrom: { id: 'test/locked' } } } }),
    );

    const epermMove = async () => {
      const err = new Error('EPERM: operation not permitted, rename') as NodeJS.ErrnoException;
      err.code = 'EPERM';
      throw err;
    };

    // Disabling falls back to config.json instead of throwing EPERM
    await togglePlugin({
      name: 'locked-plugin',
      pluginPath: pluginDir,
      liftHome,
      enable: false,
      defaultTargetRoot: join(geminiHome, 'config', 'plugins'),
      geminiHome,
      moveDirFn: epermMove,
    });

    // Orphan .origin.json is cleaned up
    expect(existsSync(join(liftHome, 'disabled', 'plugins', '.locked-plugin.origin.json'))).toBe(false);
    const cfgAfterDisable = JSON.parse(
      readFileSync(join(geminiHome, 'config', 'config.json'), 'utf8'),
    ) as { plugins: Record<string, { enabled?: boolean; installedFrom?: { id: string } }> };
    expect(cfgAfterDisable.plugins['locked-plugin'].enabled).toBe(false);
    expect(cfgAfterDisable.plugins['locked-plugin'].installedFrom?.id).toBe('test/locked');

    // /api/resources reflects the global plugin as disabled
    const resDisabled = await dispatchApi('/api/resources', { project: 'global' });
    const lpDisabled = (resDisabled.body as {
      plugins: Array<{ name: string; enabled?: boolean }>;
    }).plugins.find((p) => p.name === 'locked-plugin');
    expect(lpDisabled?.enabled).toBe(false);

    // Re-enabling unblocks it in config.json cleanly
    await togglePlugin({
      name: 'locked-plugin',
      pluginPath: pluginDir,
      liftHome,
      enable: true,
      defaultTargetRoot: join(geminiHome, 'config', 'plugins'),
      geminiHome,
      moveDirFn: epermMove,
    });
    const cfgAfterEnable = JSON.parse(
      readFileSync(join(geminiHome, 'config', 'config.json'), 'utf8'),
    ) as { plugins: Record<string, { enabled?: boolean }> };
    expect(cfgAfterEnable.plugins['locked-plugin'].enabled).toBe(true);
  });

  it('POST /api/telemetry/conversation rejects invalid/traversal conversationId with 400 and prioritizes caller.trustedConversationId', async () => {
    const { geminiHome } = setupIsolatedEnv();

    const badRes = await dispatchApi(
      '/api/telemetry/conversation',
      { conversationId: '../bad' },
      undefined,
      { source: 'sidecar' },
    );
    expect(badRes.status).toBe(400);

    // Create a transcript for trusted-conv-1 and another for untrusted-conv-2
    const trustedLogDir = join(
      geminiHome,
      'antigravity',
      'brain',
      'trusted-conv-1',
      '.system_generated',
      'logs',
    );
    const untrustedLogDir = join(
      geminiHome,
      'antigravity',
      'brain',
      'untrusted-conv-2',
      '.system_generated',
      'logs',
    );
    mkdirSync(trustedLogDir, { recursive: true });
    mkdirSync(untrustedLogDir, { recursive: true });
    writeFileSync(
      join(trustedLogDir, 'transcript.jsonl'),
      `${JSON.stringify({ stepId: 's1', usage: { inputTokens: 1200, cachedInputTokens: 600, outputTokens: 300 } })}\n`,
      'utf8',
    );
    writeFileSync(
      join(untrustedLogDir, 'transcript.jsonl'),
      `${JSON.stringify({ stepId: 's1', usage: { inputTokens: 9999, outputTokens: 1 } })}\n`,
      'utf8',
    );

    const caller: ApiCallerContext = {
      source: 'sidecar',
      trustedConversationId: 'trusted-conv-1',
    };
    const okRes = await dispatchApi(
      '/api/telemetry/conversation',
      { conversationId: 'untrusted-conv-2' },
      undefined,
      caller,
    );
    expect(okRes.status).toBe(200);
    const body = okRes.body as {
      ok: boolean;
      conversationId: string;
      source: string;
      currentContextTokens: number;
      cumulativeTokens: number;
      cacheHitRate: number;
    };
    expect(body.ok).toBe(true);
    expect(body.conversationId).toBe('trusted-conv-1');
    expect(body.source).toBe('transcript');
    expect(body.currentContextTokens).toBe(1200);
    expect(body.cumulativeTokens).toBe(1500);
    expect(body.cacheHitRate).toBe(0.5);
  });

  it('enforces host identity trust boundary on per-conversation switcher mutations while allowing projectDefault', async () => {
    setupIsolatedEnv();
    const inv = {
      skills: [{ id: 'global:s1', defaultState: 'manual' }],
      plugins: [],
      mcps: [{ id: 'github', defaultState: 'on' }],
    };

    // Fail closed for source: 'serve' without trustedConversationId
    const serveRes = await dispatchApi(
      '/api/switcher/toggle',
      {
        projectId: 'proj-1',
        conversationId: 'spoofed-conv',
        targetMode: 'conversation',
        kind: 'mcp',
        id: 'github',
        value: 'off',
        inventory: inv,
      },
      undefined,
      { source: 'serve' },
    );
    expect(serveRes.status).toBe(403);
    expect((serveRes.body as { error: string }).error).toMatch(/host-verified conversationId/i);

    // Fail closed for source: 'sidecar' without trustedConversationId
    const sidecarNoConv = await dispatchApi(
      '/api/switcher/toggle',
      {
        projectId: 'proj-1',
        conversationId: 'spoofed-conv',
        targetMode: 'conversation',
        kind: 'mcp',
        id: 'github',
        value: 'off',
        inventory: inv,
      },
      undefined,
      { source: 'sidecar' },
    );
    expect(sidecarNoConv.status).toBe(403);

    // apply-default & reset-default also fail closed without trustedConversationId
    const applyBlocked = await dispatchApi(
      '/api/switcher/apply-default',
      { projectId: 'proj-1', conversationId: 'spoofed-conv', targetMode: 'conversation', inventory: inv },
      undefined,
      { source: 'serve' },
    );
    expect(applyBlocked.status).toBe(403);

    const resetBlocked = await dispatchApi(
      '/api/switcher/reset-default',
      { projectId: 'proj-1', conversationId: 'spoofed-conv', targetMode: 'conversation', inventory: inv },
      undefined,
      { source: 'sidecar' },
    );
    expect(resetBlocked.status).toBe(403);

    // Succeeds when trustedConversationId is provided
    const trustedRes = await dispatchApi(
      '/api/switcher/toggle',
      {
        projectId: 'proj-1',
        conversationId: 'spoofed-conv',
        targetMode: 'conversation',
        kind: 'mcp',
        id: 'github',
        value: 'off',
        inventory: inv,
      },
      undefined,
      { source: 'sidecar', trustedConversationId: 'verified-conv-1' },
    );
    expect(trustedRes.status).toBe(200);
    expect((trustedRes.body as { conversationId: string; isDirty: boolean })).toMatchObject({
      conversationId: 'verified-conv-1',
      isDirty: true,
    });

    // projectDefault succeeds without trustedConversationId
    const projDefaultRes = await dispatchApi(
      '/api/switcher/toggle',
      {
        projectId: 'proj-1',
        targetMode: 'projectDefault',
        kind: 'mcp',
        id: 'github',
        value: 'off',
        inventory: inv,
      },
      undefined,
      { source: 'serve' },
    );
    expect(projDefaultRes.status).toBe(200);
    expect((projDefaultRes.body as { ok: boolean; conversationId: string | null })).toMatchObject({
      ok: true,
      conversationId: null,
    });
  });

  it('protects /api/command/run and /api/telemetry/conversation with X-Lift-Token and loopback Origin', () => {
    expect(validateLocalRequestAuth('/api/command/run', {}, 'tok-1').ok).toBe(false);
    expect(validateLocalRequestAuth('/api/command/run', {}, 'tok-1').status).toBe(403);
    expect(
      validateLocalRequestAuth('/api/command/run', { 'x-lift-token': 'wrong' }, 'tok-1').ok,
    ).toBe(false);
    expect(
      validateLocalRequestAuth(
        '/api/command/run',
        { 'x-lift-token': 'tok-1', origin: 'https://evil.example' },
        'tok-1',
      ).ok,
    ).toBe(false);
    expect(
      validateLocalRequestAuth(
        '/api/command/run',
        { 'x-lift-token': 'tok-1', origin: 'http://127.0.0.1:4321' },
        'tok-1',
      ).ok,
    ).toBe(true);

    expect(validateLocalRequestAuth('/api/telemetry/conversation', {}, 'tok-1').ok).toBe(false);
    expect(validateLocalRequestAuth('/api/telemetry/conversation', {}, 'tok-1').status).toBe(403);
    expect(
      validateLocalRequestAuth(
        '/api/telemetry/conversation',
        { 'x-lift-token': 'tok-1', origin: 'http://127.0.0.1:4321' },
        'tok-1',
      ).ok,
    ).toBe(true);
  });

  it('integrates fetchLsPlugins in /api/resources and attaches lsVerified only when LS responds', async () => {
    const { geminiHome } = setupIsolatedEnv();
    clearLsPluginsCache();

    const verifiedDir = join(geminiHome, 'config', 'plugins', 'verified-plugin');
    const unverifiedDir = join(geminiHome, 'config', 'plugins', 'other-plugin');
    mkdirSync(verifiedDir, { recursive: true });
    mkdirSync(unverifiedDir, { recursive: true });
    writeFileSync(
      join(verifiedDir, 'plugin.json'),
      JSON.stringify({ name: 'verified-plugin', version: '1.0.0' }),
    );
    writeFileSync(
      join(unverifiedDir, 'plugin.json'),
      JSON.stringify({ name: 'other-plugin', version: '1.0.0' }),
    );

    const server = createServer((req, res) => {
      if (
        req.url === '/exa.language_server_pb.LanguageServerService/GetAllPlugins' &&
        req.headers['x-codeium-csrf-token'] === 'test-csrf'
      ) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            plugins: [{ name: 'verified-plugin', path: verifiedDir, enabled: true }],
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Failed to bind mock LS server');
      process.env.ANTIGRAVITY_LS_ADDRESS = `127.0.0.1:${addr.port}`;
      process.env.ANTIGRAVITY_CSRF_TOKEN = 'test-csrf';
      clearLsPluginsCache();

      const resWithLs = await dispatchApi('/api/resources', { project: 'global' });
      expect(resWithLs.status).toBe(200);
      const pluginsWithLs = (resWithLs.body as {
        plugins: Array<{ name: string; lsVerified?: boolean }>;
      }).plugins;
      expect(pluginsWithLs.find((p) => p.name === 'verified-plugin')?.lsVerified).toBe(true);
      expect(pluginsWithLs.find((p) => p.name === 'other-plugin')?.lsVerified).toBeUndefined();
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    }

    // When LS is unavailable, lsVerified is omitted
    delete process.env.ANTIGRAVITY_LS_ADDRESS;
    delete process.env.ANTIGRAVITY_CSRF_TOKEN;
    clearLsPluginsCache();

    const resNoLs = await dispatchApi('/api/resources', { project: 'global' });
    expect(resNoLs.status).toBe(200);
    const pluginsNoLs = (resNoLs.body as {
      plugins: Array<{ name: string; lsVerified?: boolean }>;
    }).plugins;
    expect(pluginsNoLs.find((p) => p.name === 'verified-plugin')?.lsVerified).toBeUndefined();
  });

  it('POST /api/revision detects external filesystem changes and returns unchanged=true on match', async () => {
    const { root, geminiHome } = setupIsolatedEnv();
    const projDir = join(root, 'rev-proj');
    mkdirSync(join(projDir, '.agents', 'skills'), { recursive: true });

    const r1 = await dispatchApi('/api/revision', { project: projDir });
    expect(r1.status).toBe(200);
    const body1 = r1.body as { revision: string; unchanged: boolean };
    expect(typeof body1.revision).toBe('string');
    expect(body1.revision.length).toBeGreaterThan(0);
    expect(body1.unchanged).toBe(false);

    // Passing matching revision returns unchanged: true
    const r2 = await dispatchApi('/api/revision', { project: projDir, revision: body1.revision });
    expect(r2.status).toBe(200);
    expect(r2.body).toEqual({ revision: body1.revision, unchanged: true });

    // Direct helper matches too
    const directRev = await computeBackendRevision(undefined, projDir);
    expect(directRev).toBe(body1.revision);

    // External change on disk in global skills produces a new revision
    const extSkillDir = join(geminiHome, 'config', 'skills', 'ext-skill');
    mkdirSync(extSkillDir, { recursive: true });
    writeFileSync(join(extSkillDir, 'SKILL.md'), '---\nname: ext-skill\n---\nhello', 'utf8');

    const r3 = await dispatchApi('/api/revision', { project: projDir, revision: body1.revision });
    expect(r3.status).toBe(200);
    const body3 = r3.body as { revision: string; unchanged: boolean };
    expect(body3.unchanged).toBe(false);
    expect(body3.revision).not.toBe(body1.revision);
  });

  it('POST /api/init returns runtimeEnvironment, hostConversationId when trusted, and runs recovery safely', async () => {
    const { root } = setupIsolatedEnv();
    process.env.LIFT_PLUGIN_ROOT = root; // non-git dir: recoverInterruptedPluginUpdate returns safely
    delete process.env.SSH_CONNECTION;
    delete process.env.SSH_CLIENT;
    delete process.env.SSH_TTY;
    delete process.env.ANTIGRAVITY_REMOTE_SSH;
    delete process.env.WSL_DISTRO_NAME;
    delete process.env.WSL_INTEROP;
    delete process.env.VSCODE_IPC_HOOK_CLI;

    const res = await dispatchApi(
      '/api/init',
      {},
      undefined,
      { source: 'sidecar', trustedConversationId: 'host-conv-42' },
    );
    expect(res.status).toBe(200);
    const body = res.body as {
      hostConversationId?: string;
      runtimeEnvironment: {
        isRemoteSsh: boolean;
        isWsl: boolean;
        cdpProvisionSupported: boolean;
        cdpProbeSupported: boolean;
      };
    };
    expect(body.hostConversationId).toBe('host-conv-42');
    expect(body.runtimeEnvironment).toEqual({
      isRemoteSsh: false,
      isWsl: false,
      cdpProvisionSupported: true,
      cdpProbeSupported: true,
    });
  });

  it('POST /api/cdp/provision returns 400 when Remote SSH or WSL disables CDP provisioning', async () => {
    setupIsolatedEnv();
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('SSH_')) delete process.env[key];
    }
    delete process.env.ANTIGRAVITY_REMOTE_SSH;
    delete process.env.WSL_DISTRO_NAME;
    delete process.env.WSL_INTEROP;

    process.env.SSH_CONNECTION = '10.0.0.1 12345 10.0.0.2 22';
    const sshRes = await dispatchApi('/api/cdp/provision', { enable: true });
    expect(sshRes.status).toBe(400);
    expect((sshRes.body as { error: string }).error).toMatch(/Remote SSH/i);

    delete process.env.SSH_CONNECTION;
    process.env.WSL_DISTRO_NAME = 'Ubuntu';
    const wslRes = await dispatchApi('/api/cdp/provision', { enable: true });
    expect(wslRes.status).toBe(400);
    expect((wslRes.body as { error: string }).error).toMatch(/WSL/i);
  });
});




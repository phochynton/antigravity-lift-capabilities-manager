import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dispatchApi } from '../../sidecars/panel/src/backend.js';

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
    symlinkSync(dirA, dirALink);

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
      mcps: Array<{ name: string }>;
      budget?: { breakdown: Array<{ name: string }> };
    };
    const skillNames = body.skills.map((s) => s.name);
    expect(skillNames).toContain('skill-a');
    expect(skillNames).toContain('skill-b');
    // Symlinked dirA must not double-count skill-a
    expect(skillNames.filter((n) => n === 'skill-a')).toHaveLength(1);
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
});

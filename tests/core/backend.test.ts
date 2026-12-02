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
});

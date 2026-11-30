import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerProject } from '../../src/core/state.js';
import { startServer, type RunningServer } from '../../src/server/app.js';

describe('Lift HTTP API server', () => {
  let tmpRoot: string;
  let liftHome: string;
  let geminiHome: string;
  let mcpConfigPath: string;
  let pluginsRoot: string;
  let projectDir: string;
  let server: RunningServer | null = null;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(join(tmpdir(), 'lift-api-test-'));
    liftHome = join(tmpRoot, 'lift-home');
    geminiHome = join(tmpRoot, 'gemini-home');
    mcpConfigPath = join(geminiHome, 'mcp_config.json');
    pluginsRoot = join(tmpRoot, 'plugins');
    projectDir = join(tmpRoot, 'my-project');

    await mkdir(liftHome, { recursive: true });
    await mkdir(join(geminiHome, 'skills', 'global-skill'), { recursive: true });
    await writeFile(
      join(geminiHome, 'skills', 'global-skill', 'SKILL.md'),
      '# Global Skill\nHelpful global skill.\n',
      'utf8',
    );

    await mkdir(join(projectDir, '.gemini', 'skills', 'proj-skill'), {
      recursive: true,
    });
    await writeFile(
      join(projectDir, '.gemini', 'skills', 'proj-skill', 'SKILL.md'),
      '# Project Skill\nHelpful project skill.\n',
      'utf8',
    );

    await mkdir(join(pluginsRoot, 'github', 'skills', 'gh-issue'), {
      recursive: true,
    });
    await writeFile(
      join(pluginsRoot, 'github', 'plugin.json'),
      JSON.stringify({
        displayName: 'GitHub',
        version: '1.0.0',
        description: 'GitHub integration',
      }),
      'utf8',
    );

    await writeFile(
      mcpConfigPath,
      JSON.stringify(
        {
          mcpServers: {
            context7: {
              command: 'npx',
              args: ['-y', '@upstash/context7-mcp'],
              env: {
                CONTEXT7_API_KEY: 'super-secret-value',
              },
            },
          },
        },
        null,
        2,
      ),
      'utf8',
    );

    await registerProject(liftHome, projectDir);
  });

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    await rm(tmpRoot, { recursive: true, force: true });
  });

  it('GET /api/projects returns registered projects', async () => {
    server = await startServer({
      port: 0,
      liftHome,
      geminiHome,
      mcpConfigPath,
      pluginsRoot,
    });

    const res = await fetch(`${server.url}/api/projects`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { projects: string[]; profiles: unknown[] };
    expect(body.projects).toContain(projectDir);
    expect(Array.isArray(body.profiles)).toBe(true);
  });

  it('GET /api/resources?project=... returns skills, plugins, and mcps with masked secrets', async () => {
    server = await startServer({
      port: 0,
      liftHome,
      geminiHome,
      mcpConfigPath,
      pluginsRoot,
    });

    const res = await fetch(
      `${server.url}/api/resources?project=${encodeURIComponent(projectDir)}`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      skills: Array<{ name: string; scope: string; enabled: boolean }>;
      plugins: Array<{ name: string; displayName?: string }>;
      mcps: Array<{
        name: string;
        enabled: boolean;
        envKeys: string[];
        maskedEnv: Record<string, string>;
      }>;
    };

    expect(body.skills.some((s) => s.name === 'proj-skill' && s.enabled)).toBe(true);
    expect(body.skills.some((s) => s.name === 'global-skill' && s.enabled)).toBe(true);
    expect(body.plugins.some((p) => p.name === 'github')).toBe(true);
    const ctx7 = body.mcps.find((m) => m.name === 'context7');
    expect(ctx7).toBeDefined();
    expect(ctx7?.enabled).toBe(true);
    expect(ctx7?.envKeys).toContain('CONTEXT7_API_KEY');
    expect(ctx7?.maskedEnv.CONTEXT7_API_KEY).not.toBe('super-secret-value');
  });

  it('POST /api/skills/toggle & POST /api/mcps/secrets update local state without writing secrets to bundle.json', async () => {
    server = await startServer({
      port: 0,
      liftHome,
      geminiHome,
      mcpConfigPath,
      pluginsRoot,
    });

    // Disable project skill -> stashes in ~/.lift/disabled/skills
    const toggleRes = await fetch(`${server.url}/api/skills/toggle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'proj-skill',
        scope: 'project',
        project: projectDir,
        enable: false,
      }),
    });
    expect(toggleRes.status).toBe(200);

    const stashedStat = await stat(join(liftHome, 'disabled', 'skills', 'proj-skill'));
    expect(stashedStat.isDirectory()).toBe(true);

    // Re-enable skill
    const enableRes = await fetch(`${server.url}/api/skills/toggle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'proj-skill',
        scope: 'project',
        project: projectDir,
        enable: true,
      }),
    });
    expect(enableRes.status).toBe(200);

    // Save secret -> writes only to ~/.lift/secrets.local.json
    const secretRes = await fetch(`${server.url}/api/mcps/secrets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        project: projectDir,
        env: {
          MY_SECRET_TOKEN: 'tok_live_123456',
        },
      }),
    });
    expect(secretRes.status).toBe(200);

    const secretsRaw = await readFile(join(liftHome, 'secrets.local.json'), 'utf8');
    expect(secretsRaw).toContain('tok_live_123456');

    // Bundle.json should not exist yet or contain secrets
    await expect(
      stat(join(projectDir, '.antigravity', 'bundle.json')),
    ).rejects.toThrow();
  });

  it('POST /api/bundle/export generates .antigravity/bundle.json without secret values', async () => {
    server = await startServer({
      port: 0,
      liftHome,
      geminiHome,
      mcpConfigPath,
      pluginsRoot,
    });

    const res = await fetch(`${server.url}/api/bundle/export`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        project: projectDir,
        name: 'my-project-bundle',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; bundle: { name: string } };
    expect(body.ok).toBe(true);
    expect(body.bundle.name).toBe('my-project-bundle');

    const bundleRaw = await readFile(
      join(projectDir, '.antigravity', 'bundle.json'),
      'utf8',
    );
    expect(bundleRaw).toContain('proj-skill');
    expect(bundleRaw).toContain('CONTEXT7_API_KEY');
    expect(bundleRaw).not.toContain('super-secret-value');
  });

  it('POST /api/mcps/toggle, GET /api/skills/content, profiles, and static serving work', async () => {
    server = await startServer({
      port: 0,
      liftHome,
      geminiHome,
      mcpConfigPath,
      pluginsRoot,
    });

    // Static HTML serving from dist/web
    const htmlRes = await fetch(`${server.url}/`);
    expect(htmlRes.status).toBe(200);
    const htmlText = await htmlRes.text();
    expect(htmlText).toContain('Antigravity');

    // SKILL.md preview
    const skillRes = await fetch(
      `${server.url}/api/skills/content?name=proj-skill&scope=project&project=${encodeURIComponent(projectDir)}`,
    );
    expect(skillRes.status).toBe(200);
    const skillBody = (await skillRes.json()) as { content: string };
    expect(skillBody.content).toContain('# Project Skill');

    // Toggle MCP off -> stashes in ~/.lift/disabled/mcps
    const mcpOffRes = await fetch(`${server.url}/api/mcps/toggle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'context7', enable: false }),
    });
    expect(mcpOffRes.status).toBe(200);
    const stashedMcp = await stat(join(liftHome, 'disabled', 'mcps', 'context7.json'));
    expect(stashedMcp.isFile()).toBe(true);

    // Toggle MCP back on
    const mcpOnRes = await fetch(`${server.url}/api/mcps/toggle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'context7', enable: true }),
    });
    expect(mcpOnRes.status).toBe(200);

    // Save profile & apply profile
    const saveProfRes = await fetch(`${server.url}/api/profiles/save`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'web-stack', project: projectDir }),
    });
    expect(saveProfRes.status).toBe(200);

    const applyProfRes = await fetch(`${server.url}/api/profiles/apply`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'web-stack', project: projectDir }),
    });
    expect(applyProfRes.status).toBe(200);

    // Sync bundle
    const syncRes = await fetch(`${server.url}/api/bundle/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ project: projectDir, allowMissingEnv: true }),
    });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as { ok: boolean };
    expect(syncBody.ok).toBe(true);
  });
});

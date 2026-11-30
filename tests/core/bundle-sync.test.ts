import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  exportProjectToBundle,
  readBundle,
  syncProject,
  writeBundle,
} from '../../src/core/bundle.js';
import { writeLocalSecrets } from '../../src/core/state.js';
import type { BundleManifest } from '../../src/core/types.js';

async function exists(targetPath: string): Promise<boolean> {
  try {
    await stat(targetPath);
    return true;
  } catch {
    return false;
  }
}

describe('bundle manifest & strict sync engine', () => {
  let rootDir: string;
  let projectDir: string;
  let geminiHome: string;
  let liftHome: string;
  let pluginsRoot: string;
  let mcpConfigPath: string;

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), 'lift-bundle-test-'));
    projectDir = join(rootDir, 'project');
    geminiHome = join(rootDir, 'gemini-home');
    liftHome = join(rootDir, 'lift-home');
    pluginsRoot = join(rootDir, 'plugins');
    mcpConfigPath = join(geminiHome, 'antigravity', 'mcp_config.json');

    await mkdir(projectDir, { recursive: true });
    await mkdir(join(geminiHome, 'antigravity'), { recursive: true });
    await mkdir(liftHome, { recursive: true });
    await mkdir(pluginsRoot, { recursive: true });
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it('readBundle and writeBundle round-trip .antigravity/bundle.json', async () => {
    const manifest: BundleManifest = {
      version: 1,
      name: 'demo-bundle',
      skills: [{ name: 'my-skill', source: 'vendored', scope: 'project' }],
      plugins: [{ name: 'github', required: true }],
      mcps: [
        {
          name: 'context7',
          scope: 'project',
          transport: 'stdio',
          command: 'npx',
          args: ['-y', '@upstash/context7-mcp'],
          envKeys: ['CONTEXT7_API_KEY'],
        },
      ],
    };

    await writeBundle(projectDir, manifest);
    const loaded = await readBundle(projectDir);
    expect(loaded).toEqual(manifest);
  });

  it('exportProjectToBundle strips MCP env values into envKeys[] only and never writes secrets', async () => {
    const secretToken = 'ghp_super_secret_token_12345';
    await writeFile(
      mcpConfigPath,
      JSON.stringify(
        {
          mcpServers: {
            github: {
              command: 'npx',
              args: ['-y', '@modelcontextprotocol/server-github'],
              env: {
                GITHUB_PERSONAL_ACCESS_TOKEN: secretToken,
                API_BASE: 'https://api.github.com',
              },
            },
          },
        },
        null,
        2,
      ),
      'utf8',
    );

    const manifest = await exportProjectToBundle({
      projectDir,
      geminiHome,
      mcpConfigPath,
      pluginsRoot,
    });

    expect(manifest.mcps).toHaveLength(1);
    expect(manifest.mcps[0]).toEqual({
      name: 'github',
      scope: 'project',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      envKeys: ['API_BASE', 'GITHUB_PERSONAL_ACCESS_TOKEN'],
    });

    const rawBundle = await readFile(
      join(projectDir, '.antigravity', 'bundle.json'),
      'utf8',
    );
    expect(rawBundle).not.toContain(secretToken);
    expect(rawBundle).not.toContain('https://api.github.com');
  });

  it('exportProjectToBundle vendors local-directory skills into <project>/.gemini/skills/ with source: "vendored"', async () => {
    const agentSkillDir = join(projectDir, '.agent', 'skills', 'local-helper');
    await mkdir(agentSkillDir, { recursive: true });
    await writeFile(join(agentSkillDir, 'SKILL.md'), '# Local Helper\n', 'utf8');

    const manifest = await exportProjectToBundle({
      projectDir,
      geminiHome,
      mcpConfigPath,
      pluginsRoot,
    });

    expect(manifest.skills).toEqual([
      {
        name: 'local-helper',
        source: 'vendored',
        scope: 'project',
      },
    ]);

    expect(
      await exists(join(projectDir, '.gemini', 'skills', 'local-helper', 'SKILL.md')),
    ).toBe(true);
  });

  it('syncProject in default strict mode stashes extra project skills and MCPs to ~/.lift/disabled/', async () => {
    const keptSkillDir = join(projectDir, '.gemini', 'skills', 'kept-skill');
    const extraSkillDir = join(projectDir, '.gemini', 'skills', 'extra-skill');
    await mkdir(keptSkillDir, { recursive: true });
    await mkdir(extraSkillDir, { recursive: true });
    await writeFile(join(keptSkillDir, 'SKILL.md'), '# Kept\n', 'utf8');
    await writeFile(join(extraSkillDir, 'SKILL.md'), '# Extra\n', 'utf8');

    await writeFile(
      mcpConfigPath,
      JSON.stringify(
        {
          mcpServers: {
            'extra-mcp': {
              command: 'node',
              args: ['extra.js'],
            },
          },
        },
        null,
        2,
      ),
      'utf8',
    );

    await writeBundle(projectDir, {
      version: 1,
      skills: [{ name: 'kept-skill', source: 'vendored', scope: 'project' }],
      plugins: [],
      mcps: [
        {
          name: 'kept-mcp',
          scope: 'project',
          transport: 'stdio',
          command: 'node',
          args: ['kept.js'],
        },
      ],
    });

    const report = await syncProject({
      projectDir,
      geminiHome,
      mcpConfigPath,
      liftHome,
      pluginsRoot,
      isTTY: false,
    });

    expect(report.ok).toBe(true);
    expect(report.stashedSkills).toEqual(['extra-skill']);
    expect(report.stashedMcps).toEqual(['extra-mcp']);
    expect(report.installedMcps).toEqual(['kept-mcp']);

    expect(await exists(extraSkillDir)).toBe(false);
    expect(
      await exists(join(liftHome, 'disabled', 'skills', 'extra-skill', 'SKILL.md')),
    ).toBe(true);
    expect(
      await exists(join(liftHome, 'disabled', 'mcps', 'extra-mcp.json')),
    ).toBe(true);
  });

  it('syncProject with additive: true leaves extra project skills and MCPs untouched', async () => {
    const extraSkillDir = join(projectDir, '.gemini', 'skills', 'extra-skill');
    await mkdir(extraSkillDir, { recursive: true });
    await writeFile(join(extraSkillDir, 'SKILL.md'), '# Extra\n', 'utf8');

    await writeFile(
      mcpConfigPath,
      JSON.stringify(
        {
          mcpServers: {
            'extra-mcp': {
              command: 'node',
              args: ['extra.js'],
            },
          },
        },
        null,
        2,
      ),
      'utf8',
    );

    await writeBundle(projectDir, {
      version: 1,
      skills: [],
      plugins: [],
      mcps: [],
    });

    const report = await syncProject({
      projectDir,
      geminiHome,
      mcpConfigPath,
      liftHome,
      pluginsRoot,
      additive: true,
      isTTY: false,
    });

    expect(report.ok).toBe(true);
    expect(report.stashedSkills).toEqual([]);
    expect(report.stashedMcps).toEqual([]);
    expect(await exists(extraSkillDir)).toBe(true);
  });

  it('syncProject in non-TTY fails (ok: false) if required plugin is missing', async () => {
    await writeBundle(projectDir, {
      version: 1,
      skills: [],
      plugins: [{ name: 'github', required: true }],
      mcps: [],
    });

    const report = await syncProject({
      projectDir,
      geminiHome,
      mcpConfigPath,
      liftHome,
      pluginsRoot,
      isTTY: false,
    });

    expect(report.ok).toBe(false);
    expect(report.missingPlugins).toEqual(['github']);
    expect(report.errors.length).toBeGreaterThan(0);
  });

  it('syncProject in non-TTY fails (ok: false) if envKey is missing, unless allowMissingEnv: true', async () => {
    await writeBundle(projectDir, {
      version: 1,
      skills: [],
      plugins: [],
      mcps: [
        {
          name: 'secret-mcp',
          scope: 'project',
          transport: 'stdio',
          command: 'node',
          args: ['server.js'],
          envKeys: ['MISSING_API_KEY'],
        },
      ],
    });

    const failReport = await syncProject({
      projectDir,
      geminiHome,
      mcpConfigPath,
      liftHome,
      pluginsRoot,
      isTTY: false,
      env: {},
    });

    expect(failReport.ok).toBe(false);
    expect(failReport.missingEnvKeys).toEqual([
      { mcp: 'secret-mcp', keys: ['MISSING_API_KEY'] },
    ]);

    const allowReport = await syncProject({
      projectDir,
      geminiHome,
      mcpConfigPath,
      liftHome,
      pluginsRoot,
      isTTY: false,
      allowMissingEnv: true,
      env: {},
    });

    expect(allowReport.ok).toBe(true);
    expect(allowReport.missingEnvKeys).toEqual([
      { mcp: 'secret-mcp', keys: ['MISSING_API_KEY'] },
    ]);
    expect(allowReport.installedMcps).toEqual(['secret-mcp']);
  });

  it('syncProject resolves envKeys from process.env, .env.local, and ~/.lift/secrets.local.json', async () => {
    await writeFile(
      join(projectDir, '.env.local'),
      'FROM_DOTENV="dotenv-value"\n',
      'utf8',
    );
    await writeLocalSecrets(liftHome, projectDir, {
      FROM_SECRETS: 'secrets-value',
    });

    await writeBundle(projectDir, {
      version: 1,
      skills: [],
      plugins: [],
      mcps: [
        {
          name: 'env-mcp',
          scope: 'project',
          transport: 'stdio',
          command: 'node',
          args: ['server.js'],
          envKeys: ['FROM_ENV', 'FROM_DOTENV', 'FROM_SECRETS'],
        },
      ],
    });

    const report = await syncProject({
      projectDir,
      geminiHome,
      mcpConfigPath,
      liftHome,
      pluginsRoot,
      isTTY: false,
      env: { FROM_ENV: 'process-value' },
    });

    expect(report.ok).toBe(true);
    expect(report.missingEnvKeys).toEqual([]);

    const rawConfig = JSON.parse(await readFile(mcpConfigPath, 'utf8')) as {
      mcpServers: Record<string, { env?: Record<string, string> }>;
    };
    expect(rawConfig.mcpServers['env-mcp']?.env).toEqual({
      FROM_ENV: 'process-value',
      FROM_DOTENV: 'dotenv-value',
      FROM_SECRETS: 'secrets-value',
    });
  });
});

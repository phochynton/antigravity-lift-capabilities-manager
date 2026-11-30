import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli, type CliContext } from '../../src/cli/index.js';
import type { BundleManifest } from '../../src/core/types.js';

describe('lift CLI', () => {
  let tmpRoot: string;
  let projectDir: string;
  let geminiHome: string;
  let mcpConfigPath: string;
  let liftHome: string;
  let pluginsRoot: string;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(join(tmpdir(), 'lift-cli-test-'));
    projectDir = join(tmpRoot, 'project');
    geminiHome = join(tmpRoot, 'gemini');
    mcpConfigPath = join(geminiHome, 'antigravity', 'mcp_config.json');
    liftHome = join(tmpRoot, 'lift-home');
    pluginsRoot = join(tmpRoot, 'plugins');

    await mkdir(projectDir, { recursive: true });
    await mkdir(join(geminiHome, 'antigravity'), { recursive: true });
    await mkdir(liftHome, { recursive: true });
    await mkdir(pluginsRoot, { recursive: true });
  });

  afterEach(async () => {
    await rm(tmpRoot, { recursive: true, force: true });
  });

  function makeContext(overrides: Partial<CliContext> = {}): {
    ctx: Partial<CliContext>;
    stdout: () => string;
    stderr: () => string;
  } {
    let out = '';
    let err = '';
    return {
      ctx: {
        cwd: projectDir,
        geminiHome,
        mcpConfigPath,
        liftHome,
        pluginsRoot,
        isTTY: false,
        env: {},
        writeOut: (chunk: string) => {
          out += chunk;
        },
        writeErr: (chunk: string) => {
          err += chunk;
        },
        ...overrides,
      },
      stdout: () => out,
      stderr: () => err,
    };
  }

  it('`lift init` creates .antigravity/bundle.json in a temp project dir', async () => {
    const skillDir = join(projectDir, '.gemini', 'skills', 'alpha-skill');
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), '# Alpha Skill\n', 'utf8');

    const ghPluginDir = join(pluginsRoot, 'github');
    await mkdir(ghPluginDir, { recursive: true });

    await writeFile(
      mcpConfigPath,
      JSON.stringify({
        mcpServers: {
          localdb: { command: 'node', args: ['db.js'] },
        },
      }),
      'utf8',
    );

    const io = makeContext();
    const code = await runCli(['node', 'lift', 'init'], io.ctx);

    expect(code).toBe(0);
    const bundleRaw = await readFile(
      join(projectDir, '.antigravity', 'bundle.json'),
      'utf8',
    );
    const bundle = JSON.parse(bundleRaw) as BundleManifest;
    expect(bundle.skills.map((s) => s.name)).toEqual(['alpha-skill']);
    expect(bundle.plugins.map((p) => p.name)).toEqual(['github']);
    expect(bundle.mcps.map((m) => m.name)).toEqual(['localdb']);
  });

  it('`lift sync` exits 0 when bundle is satisfied', async () => {
    const skillDir = join(projectDir, '.gemini', 'skills', 'alpha-skill');
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), '# Alpha Skill\n', 'utf8');
    await mkdir(join(pluginsRoot, 'github'), { recursive: true });

    const bundle: BundleManifest = {
      version: 1,
      skills: [{ name: 'alpha-skill', source: 'vendored', scope: 'project' }],
      plugins: [{ name: 'github', required: true }],
      mcps: [{ name: 'localdb', scope: 'project', transport: 'stdio', command: 'node' }],
    };
    await mkdir(join(projectDir, '.antigravity'), { recursive: true });
    await writeFile(
      join(projectDir, '.antigravity', 'bundle.json'),
      JSON.stringify(bundle, null, 2),
      'utf8',
    );

    const io = makeContext();
    const code = await runCli(['node', 'lift', 'sync'], io.ctx);

    expect(code).toBe(0);
    expect(io.stderr()).toBe('');
  });

  it('`lift sync` exits non-zero when required plugin or env is missing in non-TTY', async () => {
    const bundle: BundleManifest = {
      version: 1,
      skills: [],
      plugins: [{ name: 'missing-plugin', required: true }],
      mcps: [
        {
          name: 'secret-api',
          scope: 'project',
          transport: 'http',
          url: 'https://example.com/mcp',
          envKeys: ['API_TOKEN'],
        },
      ],
    };
    await mkdir(join(projectDir, '.antigravity'), { recursive: true });
    await writeFile(
      join(projectDir, '.antigravity', 'bundle.json'),
      JSON.stringify(bundle, null, 2),
      'utf8',
    );

    const io = makeContext({ isTTY: false, env: {} });
    const code = await runCli(['node', 'lift', 'sync'], io.ctx);

    expect(code).not.toBe(0);
    expect(io.stderr()).toContain('missing-plugin');
    expect(io.stderr()).toContain('API_TOKEN');
  });

  it('`lift status` outputs installed vs bundle diff cleanly', async () => {
    // Installed: extra-skill (project), github plugin, extra-mcp
    const extraSkillDir = join(projectDir, '.gemini', 'skills', 'extra-skill');
    await mkdir(extraSkillDir, { recursive: true });
    await writeFile(join(extraSkillDir, 'SKILL.md'), '# Extra\n', 'utf8');
    await mkdir(join(pluginsRoot, 'github'), { recursive: true });
    await writeFile(
      mcpConfigPath,
      JSON.stringify({ mcpServers: { 'extra-mcp': { command: 'echo' } } }),
      'utf8',
    );

    // Bundle expects: needed-skill, needed-plugin, needed-mcp
    const bundle: BundleManifest = {
      version: 1,
      skills: [{ name: 'needed-skill', source: 'vendored', scope: 'project' }],
      plugins: [{ name: 'needed-plugin', required: true }],
      mcps: [{ name: 'needed-mcp', scope: 'project', transport: 'stdio', command: 'cat' }],
    };
    await mkdir(join(projectDir, '.antigravity'), { recursive: true });
    await writeFile(
      join(projectDir, '.antigravity', 'bundle.json'),
      JSON.stringify(bundle, null, 2),
      'utf8',
    );

    const io = makeContext();
    const code = await runCli(['node', 'lift', 'status'], io.ctx);

    expect(code).toBe(0);
    const output = io.stdout();
    expect(output).toContain('needed-skill');
    expect(output).toContain('extra-skill');
    expect(output).toContain('needed-plugin');
    expect(output).toContain('needed-mcp');
    expect(output).toContain('extra-mcp');
  });

  it('`lift list` and `lift profile save|apply` work end-to-end', async () => {
    const bundle: BundleManifest = {
      version: 1,
      skills: [{ name: 'my-skill', source: 'vendored', scope: 'project' }],
      plugins: [],
      mcps: [],
    };
    await mkdir(join(projectDir, '.antigravity'), { recursive: true });
    await writeFile(
      join(projectDir, '.antigravity', 'bundle.json'),
      JSON.stringify(bundle, null, 2),
      'utf8',
    );

    const saveIo = makeContext();
    expect(await runCli(['node', 'lift', 'profile', 'save', 'work'], saveIo.ctx)).toBe(0);

    // Overwrite bundle with empty, then apply profile
    await writeFile(
      join(projectDir, '.antigravity', 'bundle.json'),
      JSON.stringify({ version: 1, skills: [], plugins: [], mcps: [] }),
      'utf8',
    );

    const applyIo = makeContext();
    expect(await runCli(['node', 'lift', 'profile', 'apply', 'work'], applyIo.ctx)).toBe(0);

    const restored = JSON.parse(
      await readFile(join(projectDir, '.antigravity', 'bundle.json'), 'utf8'),
    ) as BundleManifest;
    expect(restored.skills.map((s) => s.name)).toEqual(['my-skill']);

    const listIo = makeContext();
    expect(await runCli(['node', 'lift', 'list'], listIo.ctx)).toBe(0);
  });

  it('`lift` with no args in TTY invokes interactive TUI handler', async () => {
    let tuiCalled = false;
    const io = makeContext({
      isTTY: true,
      runTui: async () => {
        tuiCalled = true;
      },
    });
    const code = await runCli(['node', 'lift'], io.ctx);
    expect(code).toBe(0);
    expect(tuiCalled).toBe(true);
  });
});

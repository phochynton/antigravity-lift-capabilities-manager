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
    mcpConfigPath = join(geminiHome, 'config', 'mcp_config.json');
    liftHome = join(tmpRoot, 'lift-home');
    pluginsRoot = join(tmpRoot, 'plugins');

    await mkdir(projectDir, { recursive: true });
    await mkdir(join(geminiHome, 'config'), { recursive: true });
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
    const skillDir = join(projectDir, '.agents', 'skills', 'alpha-skill');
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
    expect(bundle.plugins).toEqual([]);
    expect(bundle.mcps.map((m) => m.name)).toEqual(['localdb']);
  });

  it('`lift sync` exits 0 when bundle is satisfied', async () => {
    const skillDir = join(projectDir, '.agents', 'skills', 'alpha-skill');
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

  it('`lift sync` exits non-zero when required plugin or env is missing in non-TTY, and supports --additive and --allow-missing-env', async () => {
    const extraSkillDir = join(projectDir, '.agents', 'skills', 'extra-skill');
    await mkdir(extraSkillDir, { recursive: true });
    await writeFile(join(extraSkillDir, 'SKILL.md'), '# Extra\n', 'utf8');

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

    // Now satisfy plugin, keep extra skill with --additive, and allow missing env with --allow-missing-env
    await mkdir(join(pluginsRoot, 'missing-plugin'), { recursive: true });
    await mkdir(extraSkillDir, { recursive: true });
    await writeFile(join(extraSkillDir, 'SKILL.md'), '# Extra\n', 'utf8');

    const additiveIo = makeContext({ isTTY: false, env: {} });
    const okCode = await runCli(
      ['node', 'lift', 'sync', '--additive', '--allow-missing-env'],
      additiveIo.ctx,
    );
    expect(okCode).toBe(0);
    const extraStillExists = await readFile(join(extraSkillDir, 'SKILL.md'), 'utf8');
    expect(extraStillExists).toContain('# Extra');
  });

  it('`lift status` outputs installed vs bundle diff cleanly and matches skill scopes', async () => {
    // Installed: extra-skill (project), github plugin, extra-mcp, and global-only skill with same name as declared project skill
    const extraSkillDir = join(projectDir, '.agents', 'skills', 'extra-skill');
    await mkdir(extraSkillDir, { recursive: true });
    await writeFile(join(extraSkillDir, 'SKILL.md'), '# Extra\n', 'utf8');

    const globalCollisionSkill = join(geminiHome, 'config', 'skills', 'needed-skill');
    await mkdir(globalCollisionSkill, { recursive: true });
    await writeFile(join(globalCollisionSkill, 'SKILL.md'), '# Global\n', 'utf8');

    await mkdir(join(pluginsRoot, 'github'), { recursive: true });
    await writeFile(
      mcpConfigPath,
      JSON.stringify({ mcpServers: { 'extra-mcp': { command: 'echo' } } }),
      'utf8',
    );

    // Bundle expects: needed-skill (project), needed-plugin, needed-mcp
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
    const code = await runCli(['node', 'lift', 'status', '--json'], io.ctx);

    expect(code).toBe(0);
    const diff = JSON.parse(io.stdout()) as {
      skills: { synced: string[]; missing: string[]; extra: string[] };
      plugins: { ok: string[]; missing: string[] };
      mcps: { synced: string[]; missing: string[]; extra: string[] };
    };
    expect(diff.skills.synced).toEqual([]);
    expect(diff.skills.missing).toEqual(['needed-skill']);
    expect(diff.skills.extra).toEqual(['extra-skill']);
    expect(diff.plugins.missing).toEqual(['needed-plugin']);
    expect(diff.mcps.missing).toEqual(['needed-mcp']);
    expect(diff.mcps.extra).toEqual(['extra-mcp']);
  });

  it('`lift add` and `lift remove` vendor local project skills, update bundle.json, and handle .agents/skills', async () => {
    const localSkillSrc = join(tmpRoot, 'external-skills', 'portable-skill');
    await mkdir(localSkillSrc, { recursive: true });
    await writeFile(join(localSkillSrc, 'SKILL.md'), '# Portable Skill\n', 'utf8');

    await mkdir(join(projectDir, '.antigravity'), { recursive: true });
    await writeFile(
      join(projectDir, '.antigravity', 'bundle.json'),
      JSON.stringify({ version: 1, skills: [], plugins: [], mcps: [] }),
      'utf8',
    );

    // Add local skill to project -> must vendor & record source: 'vendored'
    const addSkillIo = makeContext();
    const addCode = await runCli(
      ['node', 'lift', 'add', 'skill', localSkillSrc],
      addSkillIo.ctx,
    );
    expect(addCode).toBe(0);

    const bundleAfterAdd = JSON.parse(
      await readFile(join(projectDir, '.antigravity', 'bundle.json'), 'utf8'),
    ) as BundleManifest;
    expect(bundleAfterAdd.skills).toEqual([
      { name: 'portable-skill', source: 'vendored', scope: 'project' },
    ]);

    // Add MCP & plugin
    const addMcpIo = makeContext();
    expect(
      await runCli(
        ['node', 'lift', 'add', 'mcp', 'my-db', '--command', 'node', '--args', 'db.js'],
        addMcpIo.ctx,
      ),
    ).toBe(0);
    const addPluginIo = makeContext();
    expect(
      await runCli(['node', 'lift', 'add', 'plugin', 'github'], addPluginIo.ctx),
    ).toBe(0);

    // Add an .agents/skills skill and remove it via `lift remove skill`
    const agentSkillDir = join(projectDir, '.agents', 'skills', 'agent-only');
    await mkdir(agentSkillDir, { recursive: true });
    await writeFile(join(agentSkillDir, 'SKILL.md'), '# Agent Only\n', 'utf8');

    const removeAgentIo = makeContext();
    expect(
      await runCli(['node', 'lift', 'remove', 'skill', 'agent-only'], removeAgentIo.ctx),
    ).toBe(0);

    const removeMcpIo = makeContext();
    expect(await runCli(['node', 'lift', 'remove', 'mcp', 'my-db'], removeMcpIo.ctx)).toBe(0);

    const removePluginIo = makeContext();
    expect(
      await runCli(['node', 'lift', 'remove', 'plugin', 'github'], removePluginIo.ctx),
    ).toBe(0);

    const bundleAfterRemove = JSON.parse(
      await readFile(join(projectDir, '.antigravity', 'bundle.json'), 'utf8'),
    ) as BundleManifest;
    expect(bundleAfterRemove.mcps).toEqual([]);
    expect(bundleAfterRemove.plugins).toEqual([]);
  });

  it('`lift list` and `lift profile save|apply` work end-to-end', async () => {
    const bundle: BundleManifest = {
      version: 1,
      skills: [{ name: 'my-skill', source: 'vendored', scope: 'project' }],
      plugins: [],
      mcps: [],
    };
    await mkdir(join(projectDir, '.antigravity'), { recursive: true });
    await mkdir(join(projectDir, '.agents', 'skills', 'my-skill'), { recursive: true });
    await writeFile(
      join(projectDir, '.agents', 'skills', 'my-skill', 'SKILL.md'),
      '---\nname: my-skill\ndescription: My skill\n---\n',
      'utf8',
    );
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

  it('`lift budget` and `lift skills` execute cleanly', async () => {
    const skillDir = join(projectDir, '.agents', 'skills', 'alpha-skill');
    await mkdir(skillDir, { recursive: true });
    await writeFile(
      join(skillDir, 'SKILL.md'),
      '---\nname: alpha-skill\ndescription: Alpha test skill\n---\n# Alpha\n',
      'utf8',
    );
    await writeFile(
      mcpConfigPath,
      JSON.stringify({ mcpServers: { localdb: { command: 'node', args: ['db.js'] } } }),
      'utf8',
    );

    const budgetIo = makeContext();
    const budgetCode = await runCli(['node', 'lift', 'budget'], budgetIo.ctx);
    expect(budgetCode).toBe(0);
    expect(budgetIo.stdout()).toContain('Context Budget');
    expect(budgetIo.stdout()).toMatch(/tokens/i);

    const skillsIo = makeContext();
    const skillsCode = await runCli(['node', 'lift', 'skills'], skillsIo.ctx);
    expect(skillsCode).toBe(0);
    expect(skillsIo.stdout()).toContain('alpha-skill');
    expect(skillsIo.stdout()).toContain('auto');
  });

  it('`lift skill` and `lift mcp` without explicit --global or --project fail closed with zero disk mutations', async () => {
    const skillDir = join(projectDir, '.agents', 'skills', 'my-skill');
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), '# My Skill\n', 'utf8');

    const initialMcp = JSON.stringify({
      mcpServers: { 'my-mcp': { command: 'node', args: ['srv.js'] } },
    });
    await writeFile(mcpConfigPath, initialMcp, 'utf8');

    const skillIo = makeContext();
    const skillCode = await runCli(['node', 'lift', 'skill', 'my-skill', 'off'], skillIo.ctx);
    expect(skillCode).not.toBe(0);
    expect(skillIo.stderr()).toMatch(/--global|--project/);

    const mcpIo = makeContext();
    const mcpCode = await runCli(['node', 'lift', 'mcp', 'my-mcp', 'off'], mcpIo.ctx);
    expect(mcpCode).not.toBe(0);
    expect(mcpIo.stderr()).toMatch(/--global|--project/);

    // Verify zero disk mutations
    expect(await readFile(join(skillDir, 'SKILL.md'), 'utf8')).toContain('# My Skill');
    expect(await readFile(mcpConfigPath, 'utf8')).toBe(initialMcp);
  });

  it('`lift skill` and `lift mcp` mutate only the explicitly specified scope (--project / --global)', async () => {
    const skillDir = join(projectDir, '.agents', 'skills', 'my-skill');
    await mkdir(skillDir, { recursive: true });
    await writeFile(
      join(skillDir, 'SKILL.md'),
      '---\nname: my-skill\ndescription: My skill\n---\n# My Skill\n',
      'utf8',
    );
    await writeFile(
      mcpConfigPath,
      JSON.stringify({ mcpServers: { 'my-mcp': { command: 'node', args: ['srv.js'] } } }),
      'utf8',
    );

    const modeIo = makeContext();
    expect(
      await runCli(['node', 'lift', 'skill', 'my-skill', 'manual', '--project'], modeIo.ctx),
    ).toBe(0);
    const updatedMd = await readFile(join(skillDir, 'SKILL.md'), 'utf8');
    expect(updatedMd).toContain('disable-model-invocation: true');

    const mcpOffIo = makeContext();
    expect(
      await runCli(['node', 'lift', 'mcp', 'my-mcp', 'off', '--global'], mcpOffIo.ctx),
    ).toBe(0);
    const updatedMcp = JSON.parse(await readFile(mcpConfigPath, 'utf8')) as {
      mcpServers: Record<string, unknown>;
    };
    expect(updatedMcp.mcpServers['my-mcp']).toBeUndefined();
  });

  it('`lift sync --dry-run` previews changes accurately without modifying disk', async () => {
    const { addManagedMcpForProject } = await import('../../src/core/state.js');
    const initialMcp = JSON.stringify(
      {
        mcpServers: {
          'unrelated-global-mcp': { command: 'node', args: ['global.js'] },
          'managed-extra-mcp': { command: 'node', args: ['extra.js'] },
        },
      },
      null,
      2,
    );
    await writeFile(mcpConfigPath, initialMcp, 'utf8');
    await addManagedMcpForProject(liftHome, projectDir, 'managed-extra-mcp');

    const bundle: BundleManifest = {
      version: 1,
      skills: [],
      plugins: [],
      mcps: [{ name: 'preview-mcp', scope: 'project', transport: 'stdio', command: 'node' }],
    };
    await mkdir(join(projectDir, '.antigravity'), { recursive: true });
    await writeFile(
      join(projectDir, '.antigravity', 'bundle.json'),
      JSON.stringify(bundle, null, 2),
      'utf8',
    );

    const dryIo = makeContext();
    const code = await runCli(['node', 'lift', 'sync', '--dry-run'], dryIo.ctx);
    expect(code).toBe(0);
    expect(dryIo.stdout().toLowerCase()).toContain('dry-run');
    expect(dryIo.stdout()).toContain('preview-mcp');
    expect(dryIo.stdout()).toContain('managed-extra-mcp');
    // Unrelated Global MCP must NOT be listed as a stash candidate
    expect(dryIo.stdout()).not.toContain('unrelated-global-mcp');
    // Zero disk mutations
    expect(await readFile(mcpConfigPath, 'utf8')).toBe(initialMcp);
  });
});

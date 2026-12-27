import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dispatchApi } from '../../sidecars/panel/src/backend.js';
import { executeLiftCommand } from '../../sidecars/panel/src/marketplace-and-commands.js';
import { loadPolicyState } from '../../src/core/policy.js';
import type { BundleManifest } from '../../src/core/types.js';

describe('fail-closed /lift commands', () => {
  let tmpRoot: string;
  let projectDir: string;
  let geminiHome: string;
  let mcpConfigPath: string;
  let liftHome: string;
  let pluginsRoot: string;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(async () => {
    tmpRoot = await mkdtemp(join(tmpdir(), 'lift-commands-test-'));
    projectDir = join(tmpRoot, 'project');
    geminiHome = join(tmpRoot, 'gemini');
    mcpConfigPath = join(geminiHome, 'config', 'mcp_config.json');
    liftHome = join(tmpRoot, 'lift-home');
    pluginsRoot = join(geminiHome, 'config', 'plugins');

    await mkdir(join(projectDir, '.agents', 'skills', 'my-skill'), { recursive: true });
    await writeFile(
      join(projectDir, '.agents', 'skills', 'my-skill', 'SKILL.md'),
      '---\nname: my-skill\ndescription: Test skill for commands\n---\n# My Skill\n',
      'utf8',
    );
    await mkdir(join(geminiHome, 'config', 'skills', 'global-skill'), { recursive: true });
    await writeFile(
      join(geminiHome, 'config', 'skills', 'global-skill', 'SKILL.md'),
      '---\nname: global-skill\ndescription: Global test skill\n---\n# Global Skill\n',
      'utf8',
    );
    await mkdir(pluginsRoot, { recursive: true });
    await mkdir(liftHome, { recursive: true });
    await writeFile(
      mcpConfigPath,
      JSON.stringify(
        {
          mcpServers: {
            'my-mcp': { command: 'node', args: ['server.js'] },
          },
        },
        null,
        2,
      ),
      'utf8',
    );

    for (const key of ['GEMINI_HOME', 'LIFT_HOME', 'LIFT_MCP_CONFIG', 'LIFT_PLUGINS_ROOT']) {
      savedEnv[key] = process.env[key];
    }
    process.env.GEMINI_HOME = geminiHome;
    process.env.LIFT_HOME = liftHome;
    process.env.LIFT_MCP_CONFIG = mcpConfigPath;
    process.env.LIFT_PLUGINS_ROOT = pluginsRoot;
  });

  afterEach(async () => {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
    await rm(tmpRoot, { recursive: true, force: true });
  });

  it('`lift budget` and `lift skills` return concise markdown summaries via executeLiftCommand and /api/command/run', async () => {
    const budgetCmd = await executeLiftCommand({
      command: 'lift budget',
      project: projectDir,
      caller: { source: 'sidecar' },
      dispatch: (path, payload) => dispatchApi(path, payload ?? {}, undefined, { source: 'sidecar' }),
    });
    expect(budgetCmd.ok).toBe(true);
    expect(budgetCmd.refresh).toBe(false);
    expect(budgetCmd.output).toContain('Context Budget');
    expect(budgetCmd.output).toMatch(/tokens/i);

    const skillsCmd = await executeLiftCommand({
      command: 'lift skills',
      project: projectDir,
      caller: { source: 'sidecar' },
      dispatch: (path, payload) => dispatchApi(path, payload ?? {}, undefined, { source: 'sidecar' }),
    });
    expect(skillsCmd.ok).toBe(true);
    expect(skillsCmd.refresh).toBe(false);
    expect(skillsCmd.output).toContain('my-skill');
    expect(skillsCmd.output).toContain('auto');

    // Also verify via /api/command/run
    const apiBudget = await dispatchApi(
      '/api/command/run',
      { command: 'lift budget', project: projectDir },
      undefined,
      { source: 'sidecar' },
    );
    expect(apiBudget.status).toBe(200);
    expect((apiBudget.body as { ok: boolean; output: string }).ok).toBe(true);
    expect((apiBudget.body as { ok: boolean; output: string }).output).toContain('Context Budget');

    const apiSkills = await dispatchApi(
      '/api/command/run',
      { command: 'lift skills', project: projectDir },
      undefined,
      { source: 'sidecar' },
    );
    expect(apiSkills.status).toBe(200);
    expect((apiSkills.body as { ok: boolean; output: string }).ok).toBe(true);
    expect((apiSkills.body as { ok: boolean; output: string }).output).toContain('my-skill');
  });

  it('fails closed when caller is sidecar without trustedConversationId or serve, even with spoofed payload source', async () => {
    const policyPath = join(liftHome, 'policy-state.json');
    const mcpBefore = await readFile(mcpConfigPath, 'utf8');

    // Sidecar without trustedConversationId + spoofed source: 'cli' in payload
    const sidecarSkillRes = await dispatchApi(
      '/api/command/run',
      {
        command: 'lift skill my-skill off',
        project: projectDir,
        source: 'cli',
        conversationId: 'spoofed-conv-1234',
      },
      undefined,
      { source: 'sidecar' },
    );
    expect(sidecarSkillRes.status).toBe(200);
    expect((sidecarSkillRes.body as { ok: boolean; output: string }).ok).toBe(false);
    expect((sidecarSkillRes.body as { ok: boolean; output: string }).output).toMatch(/Refused/i);

    const sidecarMcpRes = await dispatchApi(
      '/api/command/run',
      {
        command: 'lift mcp my-mcp off',
        project: projectDir,
        source: 'cli',
        conversationId: 'spoofed-conv-1234',
      },
      undefined,
      { source: 'sidecar' },
    );
    expect(sidecarMcpRes.status).toBe(200);
    expect((sidecarMcpRes.body as { ok: boolean; output: string }).ok).toBe(false);
    expect((sidecarMcpRes.body as { ok: boolean; output: string }).output).toMatch(/Refused/i);

    // Serve caller + spoofed source: 'cli'
    const serveSkillRes = await dispatchApi(
      '/api/command/run',
      {
        command: 'lift skill my-skill off',
        project: projectDir,
        source: 'cli',
      },
      undefined,
      { source: 'serve' },
    );
    expect(serveSkillRes.status).toBe(200);
    expect((serveSkillRes.body as { ok: boolean; output: string }).ok).toBe(false);
    expect((serveSkillRes.body as { ok: boolean; output: string }).output).toMatch(/Refused/i);

    const serveMcpRes = await dispatchApi(
      '/api/command/run',
      {
        command: 'lift mcp my-mcp off',
        project: projectDir,
        source: 'cli',
      },
      undefined,
      { source: 'serve' },
    );
    expect(serveMcpRes.status).toBe(200);
    expect((serveMcpRes.body as { ok: boolean; output: string }).ok).toBe(false);
    expect((serveMcpRes.body as { ok: boolean; output: string }).output).toMatch(/Refused/i);

    // Sidecar with trustedConversationId still refuses explicit --global disk mutation flag
    const globalFlagRes = await dispatchApi(
      '/api/command/run',
      {
        command: 'lift skill my-skill off --global',
        project: projectDir,
      },
      undefined,
      { source: 'sidecar', trustedConversationId: 'conv-trusted-9999' },
    );
    expect(globalFlagRes.status).toBe(200);
    expect((globalFlagRes.body as { ok: boolean; output: string }).ok).toBe(false);
    expect((globalFlagRes.body as { ok: boolean; output: string }).output).toMatch(/Refused/i);

    // Legacy syntax bypass regression: `skill disable`, `skill mode`, `mcp disable`, `mcp remove`, `plugin disable`, `bundle sync` (no --apply)
    for (const legacyCmd of [
      'skill disable my-skill',
      'skill mode my-skill manual',
      'mcp disable my-mcp',
      'mcp remove my-mcp',
      'plugin disable some-plugin',
    ]) {
      const legacyRes = await dispatchApi(
        '/api/command/run',
        { command: legacyCmd, project: projectDir, source: 'cli' },
        undefined,
        { source: 'sidecar' },
      );
      expect(legacyRes.status).toBe(200);
      expect((legacyRes.body as { ok: boolean; output: string }).ok, `Expected ${legacyCmd} to fail closed`).toBe(false);
      expect((legacyRes.body as { ok: boolean; output: string }).output).toMatch(/Refused/i);
    }

    // Zero disk, global, or policy mutations
    expect(existsSync(join(projectDir, '.agents', 'skills', 'my-skill', 'SKILL.md'))).toBe(true);
    expect(await readFile(mcpConfigPath, 'utf8')).toBe(mcpBefore);
    expect(existsSync(policyPath)).toBe(false);
  });

  it('writes per-conversation override in policy-state.json only when caller has trustedConversationId', async () => {
    const convId = 'conv-trusted-1234';
    const policyPath = join(liftHome, 'policy-state.json');
    const mcpBefore = await readFile(mcpConfigPath, 'utf8');

    const skillRes = await dispatchApi(
      '/api/command/run',
      { command: 'lift skill my-skill off', project: projectDir },
      undefined,
      { source: 'sidecar', trustedConversationId: convId },
    );
    expect(skillRes.status).toBe(200);
    expect((skillRes.body as { ok: boolean }).ok).toBe(true);

    const mcpRes = await dispatchApi(
      '/api/command/run',
      { command: 'lift mcp my-mcp off', project: projectDir },
      undefined,
      { source: 'sidecar', trustedConversationId: convId },
    );
    expect(mcpRes.status).toBe(200);
    expect((mcpRes.body as { ok: boolean }).ok).toBe(true);

    // Policy state has per-conversation overrides
    const state = loadPolicyState(policyPath);
    expect(state.conversationOverrides[convId]?.skills['my-skill']).toBe('off');
    expect(state.conversationOverrides[convId]?.mcps['my-mcp']).toBe('off');

    // Zero disk / global config mutations
    expect(existsSync(join(projectDir, '.agents', 'skills', 'my-skill', 'SKILL.md'))).toBe(true);
    expect(await readFile(mcpConfigPath, 'utf8')).toBe(mcpBefore);
  });

  it('`lift sync` defaults to read-only dry-run preview without --apply, and executes additive sync with --apply --additive --project', async () => {
    // Prepare a bundle that declares a new MCP and omits an extra skill
    const extraSkillDir = join(projectDir, '.agents', 'skills', 'extra-skill');
    await mkdir(extraSkillDir, { recursive: true });
    await writeFile(join(extraSkillDir, 'SKILL.md'), '# Extra\n', 'utf8');

    const bundle: BundleManifest = {
      version: 1,
      skills: [{ name: 'my-skill', source: 'vendored', scope: 'project' }],
      plugins: [],
      mcps: [
        { name: 'synced-mcp', scope: 'project', transport: 'stdio', command: 'node', args: ['s.js'] },
      ],
    };
    await mkdir(join(projectDir, '.antigravity'), { recursive: true });
    await writeFile(
      join(projectDir, '.antigravity', 'bundle.json'),
      JSON.stringify(bundle, null, 2),
      'utf8',
    );

    const mcpBefore = await readFile(mcpConfigPath, 'utf8');

    // 1. Default `lift sync` without --apply -> read-only dry-run preview (zero disk writes)
    const dryRunRes = await executeLiftCommand({
      command: `lift sync --project "${projectDir}"`,
      project: projectDir,
      caller: { source: 'sidecar' },
      dispatch: (path, payload) => dispatchApi(path, payload ?? {}, undefined, { source: 'sidecar' }),
    });
    expect(dryRunRes.ok).toBe(true);
    expect(dryRunRes.refresh).toBe(false);
    expect(dryRunRes.output.toLowerCase()).toContain('dry-run');
    expect(dryRunRes.output).toContain('synced-mcp');
    // Verify zero disk writes
    expect(await readFile(mcpConfigPath, 'utf8')).toBe(mcpBefore);
    expect(existsSync(join(extraSkillDir, 'SKILL.md'))).toBe(true);

    // 1b. Legacy `bundle sync` without --apply -> also defaults to read-only dry-run preview (zero disk writes)
    const legacyBundleSyncRes = await executeLiftCommand({
      command: 'bundle sync',
      project: projectDir,
      caller: { source: 'sidecar' },
      dispatch: (path, payload) => dispatchApi(path, payload ?? {}, undefined, { source: 'sidecar' }),
    });
    expect(legacyBundleSyncRes.ok).toBe(true);
    expect(legacyBundleSyncRes.refresh).toBe(false);
    expect(legacyBundleSyncRes.output.toLowerCase()).toContain('dry-run');
    expect(await readFile(mcpConfigPath, 'utf8')).toBe(mcpBefore);

    // 2. `lift sync --apply --additive --project <dir>` -> executes additive sync
    const applyRes = await executeLiftCommand({
      command: `lift sync --apply --additive --project "${projectDir}"`,
      project: null,
      caller: { source: 'sidecar' },
      dispatch: (path, payload) => dispatchApi(path, payload ?? {}, undefined, { source: 'sidecar' }),
    });
    expect(applyRes.ok).toBe(true);
    expect(applyRes.refresh).toBe(true);

    // synced-mcp is installed, extra-skill is preserved because of --additive
    const mcpAfter = JSON.parse(await readFile(mcpConfigPath, 'utf8')) as {
      mcpServers: Record<string, unknown>;
    };
    expect(mcpAfter.mcpServers['synced-mcp']).toBeDefined();
    expect(existsSync(join(extraSkillDir, 'SKILL.md'))).toBe(true);
  });
});

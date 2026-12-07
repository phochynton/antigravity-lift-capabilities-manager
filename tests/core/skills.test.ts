import { describe, it, expect, afterEach } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  listSkills,
  listAllCallableSkills,
  parseSkillFrontmatter,
  setSkillInvocationMode,
  installSkillFromLocal,
  installSkillFromGitHub,
  vendorSkill,
  toggleSkill,
  moveSkill,
  type CommandRunner,
} from '../../src/core/skills.js';

describe('Skill Manager', () => {
  const createdDirs: string[] = [];

  function makeTempDir(prefix = 'lift-skills-'): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    createdDirs.push(dir);
    return dir;
  }

  function createSkillDir(baseDir: string, name: string, withSkillMd = true): string {
    const dir = join(baseDir, name);
    mkdirSync(dir, { recursive: true });
    if (withSkillMd) {
      writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\n---\n# ${name}\n`, 'utf8');
    }
    writeFileSync(join(dir, 'helper.txt'), `helper for ${name}`, 'utf8');
    return dir;
  }

  afterEach(() => {
    while (createdDirs.length > 0) {
      const dir = createdDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('listSkills scans <project>/.agents/skills, <geminiHome>/config/skills, and skills.json (excluding legacy paths)', async () => {
    const root = makeTempDir();
    const projectDir = join(root, 'project');
    const geminiHome = join(root, 'gemini-home');
    const externalSkillsRoot = join(root, 'external-skills');

    createSkillDir(join(projectDir, '.agents', 'skills'), 'proj-agents-skill', true);
    createSkillDir(join(geminiHome, 'config', 'skills'), 'global-skill', true);
    createSkillDir(join(geminiHome, 'config', 'skills'), 'incomplete-skill', false);
    createSkillDir(externalSkillsRoot, 'ext-skill', true);

    // Legacy paths must NOT be scanned
    createSkillDir(join(projectDir, '.gemini', 'skills'), 'legacy-proj-skill', true);
    createSkillDir(join(geminiHome, 'skills'), 'legacy-global-skill', true);

    writeFileSync(
      join(geminiHome, 'config', 'skills.json'),
      JSON.stringify({ entries: [{ path: externalSkillsRoot }] }),
      'utf8',
    );

    const skills = await listSkills({ projectDir, geminiHome });
    expect(skills).toHaveLength(5);

    const byName = new Map(skills.map((s) => [s.name, s]));
    expect(byName.get('proj-agents-skill')).toMatchObject({
      name: 'proj-agents-skill',
      scope: 'project',
      hasSkillMd: true,
      writable: true,
      path: join(projectDir, '.agents', 'skills', 'proj-agents-skill'),
    });
    expect(byName.get('global-skill')).toMatchObject({
      name: 'global-skill',
      scope: 'global',
      hasSkillMd: true,
      writable: true,
      path: join(geminiHome, 'config', 'skills', 'global-skill'),
    });
    expect(byName.get('incomplete-skill')).toMatchObject({
      name: 'incomplete-skill',
      scope: 'global',
      hasSkillMd: false,
    });
    expect(byName.get('ext-skill')).toMatchObject({
      name: 'ext-skill',
      scope: 'global',
      hasSkillMd: true,
      writable: false,
    });
    expect(byName.has('legacy-proj-skill')).toBe(false);
    expect(byName.get('legacy-global-skill')).toMatchObject({
      scope: 'global',
      origin: 'global',
      writable: true,
    });
  });

  it('listSkills returns empty array when skill directories do not exist', async () => {
    const root = makeTempDir();
    const skills = await listSkills({
      projectDir: join(root, 'missing-proj'),
      geminiHome: join(root, 'missing-home'),
    });
    expect(skills).toEqual([]);
  });

  it('vendorSkill copies a local skill into <project>/.agents/skills/<name> and rejects missing SKILL.md', async () => {
    const root = makeTempDir();
    const sourceRoot = join(root, 'sources');
    const projectDir = join(root, 'my-project');

    const validSource = createSkillDir(sourceRoot, 'my-skill', true);
    const vendored = await vendorSkill({ sourceDir: validSource, projectDir });

    expect(vendored).toMatchObject({
      name: 'my-skill',
      scope: 'project',
      hasSkillMd: true,
      path: join(projectDir, '.agents', 'skills', 'my-skill'),
    });
    expect(existsSync(join(vendored.path, 'SKILL.md'))).toBe(true);
    expect(readFileSync(join(vendored.path, 'helper.txt'), 'utf8')).toBe('helper for my-skill');

    const invalidSource = createSkillDir(sourceRoot, 'no-md-skill', false);
    await expect(
      vendorSkill({ sourceDir: invalidSource, projectDir }),
    ).rejects.toThrow(/SKILL\.md/);
  });

  it('installSkillFromLocal supports custom target name and rejects missing SKILL.md', async () => {
    const root = makeTempDir();
    const sourceRoot = join(root, 'sources');
    const targetRoot = join(root, 'target-skills');

    const validSource = createSkillDir(sourceRoot, 'orig-name', true);
    const installed = await installSkillFromLocal({
      sourceDir: validSource,
      targetRoot,
      name: 'custom-name',
    });

    expect(installed.name).toBe('custom-name');
    expect(installed.path).toBe(join(targetRoot, 'custom-name'));
    expect(existsSync(join(targetRoot, 'custom-name', 'SKILL.md'))).toBe(true);

    await expect(
      installSkillFromLocal({
        sourceDir: validSource,
        targetRoot,
        name: '../evil',
      }),
    ).rejects.toThrow();
  });

  it('toggleSkill(false) moves skill to .agents/disabled-skills and toggleSkill(true) restores it', async () => {
    const root = makeTempDir();
    const projectDir = join(root, 'my-proj');
    const activeRoot = join(projectDir, '.agents', 'skills');
    const liftHome = join(root, 'lift-home');

    createSkillDir(activeRoot, 'toggle-me', true);
    const activePath = join(activeRoot, 'toggle-me');

    await toggleSkill({
      name: 'toggle-me',
      activeRoot,
      liftHome,
      enable: false,
      scope: 'project',
      projectDir,
    });
    expect(existsSync(activePath)).toBe(false);
    expect(existsSync(join(projectDir, '.agents', 'disabled-skills', 'toggle-me', 'SKILL.md'))).toBe(true);

    await toggleSkill({
      name: 'toggle-me',
      activeRoot,
      liftHome,
      enable: true,
      scope: 'project',
      projectDir,
    });
    expect(existsSync(join(activePath, 'SKILL.md'))).toBe(true);
  });

  it('toggleSkill isolates project and global stashes and supports overwriteStash', async () => {
    const root = makeTempDir();
    const projA = join(root, 'proj-a');
    const projB = join(root, 'proj-b');
    const geminiHome = join(root, 'gemini');
    const globalRoot = join(geminiHome, 'config', 'skills');
    const liftHome = join(root, 'lift-home');

    createSkillDir(join(projA, '.agents', 'skills'), 'shared-name', true);
    createSkillDir(join(projB, '.agents', 'skills'), 'shared-name', true);
    createSkillDir(globalRoot, 'shared-name', true);

    writeFileSync(join(projA, '.agents', 'skills', 'shared-name', 'SKILL.md'), 'projA\n', 'utf8');
    writeFileSync(join(projB, '.agents', 'skills', 'shared-name', 'SKILL.md'), 'projB\n', 'utf8');
    writeFileSync(join(globalRoot, 'shared-name', 'SKILL.md'), 'global\n', 'utf8');

    await toggleSkill({
      name: 'shared-name',
      activeRoot: join(projA, '.agents', 'skills'),
      liftHome,
      enable: false,
      scope: 'project',
      projectDir: projA,
    });
    await toggleSkill({
      name: 'shared-name',
      activeRoot: join(projB, '.agents', 'skills'),
      liftHome,
      enable: false,
      scope: 'project',
      projectDir: projB,
    });
    await toggleSkill({
      name: 'shared-name',
      activeRoot: globalRoot,
      liftHome,
      enable: false,
      scope: 'global',
      geminiHome,
    });
    expect(existsSync(join(geminiHome, 'config', 'disabled-skills', 'shared-name', 'SKILL.md'))).toBe(true);

    await toggleSkill({
      name: 'shared-name',
      activeRoot: join(projA, '.agents', 'skills'),
      liftHome,
      enable: true,
      scope: 'project',
      projectDir: projA,
    });
    await toggleSkill({
      name: 'shared-name',
      activeRoot: join(projB, '.agents', 'skills'),
      liftHome,
      enable: true,
      scope: 'project',
      projectDir: projB,
    });
    await toggleSkill({
      name: 'shared-name',
      activeRoot: globalRoot,
      liftHome,
      enable: true,
      scope: 'global',
      geminiHome,
    });

    expect(readFileSync(join(projA, '.agents', 'skills', 'shared-name', 'SKILL.md'), 'utf8')).toBe('projA\n');
    expect(readFileSync(join(projB, '.agents', 'skills', 'shared-name', 'SKILL.md'), 'utf8')).toBe('projB\n');
    expect(readFileSync(join(globalRoot, 'shared-name', 'SKILL.md'), 'utf8')).toBe('global\n');

    // Re-stashing with overwriteStash: true cleanly rotates existing stash
    await toggleSkill({
      name: 'shared-name',
      activeRoot: join(projA, '.agents', 'skills'),
      liftHome,
      enable: false,
      scope: 'project',
      projectDir: projA,
    });
    createSkillDir(join(projA, '.agents', 'skills'), 'shared-name', true);
    writeFileSync(join(projA, '.agents', 'skills', 'shared-name', 'SKILL.md'), 'projA-v2\n', 'utf8');
    await toggleSkill({
      name: 'shared-name',
      activeRoot: join(projA, '.agents', 'skills'),
      liftHome,
      enable: false,
      scope: 'project',
      projectDir: projA,
      overwriteStash: true,
    });
    await toggleSkill({
      name: 'shared-name',
      activeRoot: join(projA, '.agents', 'skills'),
      liftHome,
      enable: true,
      scope: 'project',
      projectDir: projA,
    });
    expect(readFileSync(join(projA, '.agents', 'skills', 'shared-name', 'SKILL.md'), 'utf8')).toBe('projA-v2\n');
  });

  it('toggleSkill throws clear errors when skill is missing from active or stash', async () => {
    const root = makeTempDir();
    const activeRoot = join(root, 'active-skills');
    const liftHome = join(root, 'lift-home');

    await expect(
      toggleSkill({ name: 'missing', activeRoot, liftHome, enable: false }),
    ).rejects.toThrow(/missing/);

    await expect(
      toggleSkill({ name: 'missing', activeRoot, liftHome, enable: true }),
    ).rejects.toThrow(/missing/);
  });

  it('installSkillFromGitHub parses owner/repo and owner/repo/subpath and invokes runner', async () => {
    const root = makeTempDir();
    const targetRoot = join(root, 'installed-skills');
    const calls: Array<{ cmd: string; args: string[] }> = [];

    const runner: CommandRunner = async (cmd, args) => {
      calls.push({ cmd, args });
      // Find the clone destination directory (4th arg for `gh repo clone <repo> <dir>`, or last arg for `git clone`)
      const cloneDir = cmd === 'gh' ? args[3] : args[args.length - 1];
      mkdirSync(cloneDir, { recursive: true });
      if (args.includes('acme/repo-one')) {
        mkdirSync(join(cloneDir, '.git'), { recursive: true });
        writeFileSync(join(cloneDir, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
        writeFileSync(join(cloneDir, 'SKILL.md'), '# Repo One Skill\n', 'utf8');
      } else if (args.includes('acme/monorepo')) {
        const sub = join(cloneDir, 'skills', 'my-sub-skill');
        mkdirSync(sub, { recursive: true });
        writeFileSync(join(sub, 'SKILL.md'), '# Sub Skill\n', 'utf8');
      }
      return { code: 0, stdout: '', stderr: '' };
    };

    const one = await installSkillFromGitHub({
      source: 'acme/repo-one',
      targetRoot,
      runner,
    });
    expect(one.name).toBe('repo-one');
    expect(one.hasSkillMd).toBe(true);
    expect(existsSync(join(targetRoot, 'repo-one', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(targetRoot, 'repo-one', '.git'))).toBe(false);

    const sub = await installSkillFromGitHub({
      source: 'acme/monorepo/skills/my-sub-skill',
      targetRoot,
      ref: 'v1.2.3',
      runner,
    });
    expect(sub.name).toBe('my-sub-skill');
    expect(existsSync(join(targetRoot, 'my-sub-skill', 'SKILL.md'))).toBe(true);
    expect(calls[1].args).toContain('v1.2.3');
  });

  it('installSkillFromGitHub falls back to git when gh fails, cleans partial cloneDir, and rejects invalid sources or flags', async () => {
    const root = makeTempDir();
    const targetRoot = join(root, 'installed-skills');
    const calls: Array<{ cmd: string; args: string[]; dirExistedAtStart: boolean }> = [];

    const fallbackRunner: CommandRunner = async (cmd, args) => {
      const cloneDir = cmd === 'gh' ? args[3] : args[args.length - 1];
      const dirExistedAtStart = existsSync(cloneDir);
      calls.push({ cmd, args, dirExistedAtStart });
      if (cmd === 'gh') {
        mkdirSync(cloneDir, { recursive: true });
        writeFileSync(join(cloneDir, 'partial.tmp'), 'incomplete', 'utf8');
        return { code: 1, stdout: '', stderr: 'gh not authenticated' };
      }
      mkdirSync(cloneDir, { recursive: true });
      writeFileSync(join(cloneDir, 'SKILL.md'), '# Fallback Skill\n', 'utf8');
      return { code: 0, stdout: '', stderr: '' };
    };

    const res = await installSkillFromGitHub({
      source: 'acme/fallback-skill',
      targetRoot,
      runner: fallbackRunner,
    });
    expect(calls.map((c) => c.cmd)).toEqual(['gh', 'git']);
    expect(calls[1].dirExistedAtStart).toBe(false);
    expect(calls[1].args).toContain('--');
    expect(res.name).toBe('fallback-skill');
    expect(existsSync(join(targetRoot, 'fallback-skill', 'SKILL.md'))).toBe(true);

    await expect(
      installSkillFromGitHub({
        source: 'invalid-source',
        targetRoot,
        runner: fallbackRunner,
      }),
    ).rejects.toThrow(/Invalid GitHub/i);

    await expect(
      installSkillFromGitHub({
        source: '-evil/repo',
        targetRoot,
        runner: fallbackRunner,
      }),
    ).rejects.toThrow(/Invalid GitHub/i);

    await expect(
      installSkillFromGitHub({
        source: 'acme/-evil-repo',
        targetRoot,
        runner: fallbackRunner,
      }),
    ).rejects.toThrow(/Invalid GitHub/i);

    await expect(
      installSkillFromGitHub({
        source: 'acme/repo',
        ref: '--upload-pack=evil',
        targetRoot,
        runner: fallbackRunner,
      }),
    ).rejects.toThrow(/Invalid git ref/i);

    const noSkillMdRunner: CommandRunner = async (cmd, args) => {
      const cloneDir = cmd === 'gh' ? args[3] : args[args.length - 1];
      mkdirSync(cloneDir, { recursive: true });
      return { code: 0, stdout: '', stderr: '' };
    };

    await expect(
      installSkillFromGitHub({
        source: 'acme/empty-repo',
        targetRoot,
        runner: noSkillMdRunner,
      }),
    ).rejects.toThrow(/SKILL\.md/);
  });

  it('discovers Antigravity 2.0 paths and classifies skills into auto, manual, and builtin', async () => {
    const projectDir = makeTempDir('lift-proj2-');
    const geminiHome = makeTempDir('lift-gem2-');
    const builtinRoot = makeTempDir('lift-builtin-');
    const pluginsRoot = makeTempDir('lift-plugins-');

    // Project .agents/skills (auto)
    const autoDir = createSkillDir(join(projectDir, '.agents', 'skills'), 'auto-skill', false);
    writeFileSync(
      join(autoDir, 'SKILL.md'),
      '---\nname: auto-skill\ndescription: >-\n  Runs automatically\n---\n# Auto\n',
      'utf8',
    );

    // Global config/skills (manual via disable-model-invocation: true)
    const manualDir = createSkillDir(join(geminiHome, 'config', 'skills'), 'manual-skill', false);
    writeFileSync(
      join(manualDir, 'SKILL.md'),
      '---\nname: manual-skill\ndescription: User only\ndisable-model-invocation: true\n---\n# Manual\n',
      'utf8',
    );

    // Project workflow (.agents/workflows/deploy.md -> manual)
    mkdirSync(join(projectDir, '.agents', 'workflows'), { recursive: true });
    writeFileSync(
      join(projectDir, '.agents', 'workflows', 'deploy.md'),
      '---\ndescription: Deploy workflow\n---\nRun deploy\n',
      'utf8',
    );

    // Built-in skill & Plugin-bundled skill -> builtin
    createSkillDir(builtinRoot, 'env-setup', true);
    createSkillDir(join(pluginsRoot, 'github', 'skills'), 'gh-pr', true);

    const all = await listAllCallableSkills({
      projectDir,
      geminiHome,
      builtinSkillsRoot: builtinRoot,
      pluginsRoot,
    });

    const byName = new Map(all.map((s) => [s.name, s]));
    expect(byName.get('auto-skill')).toMatchObject({
      invocationMode: 'auto',
      origin: 'project',
      writable: true,
      description: 'Runs automatically',
    });
    expect(byName.get('manual-skill')).toMatchObject({
      invocationMode: 'manual',
      origin: 'global',
      writable: true,
    });
    expect(byName.get('deploy')).toMatchObject({
      invocationMode: 'manual',
      origin: 'workflow',
      writable: false,
    });
    expect(byName.get('env-setup')).toMatchObject({
      invocationMode: 'builtin',
      origin: 'builtin',
      writable: false,
    });
    expect(byName.get('gh-pr')).toMatchObject({
      invocationMode: 'builtin',
      origin: 'plugin',
      pluginName: 'github',
      writable: false,
    });
  });

  it('toggles skill invocation mode between auto and manual while preserving frontmatter and body', async () => {
    const root = makeTempDir('lift-toggle-mode-');
    const skillDir = createSkillDir(root, 'my-skill', false);
    const skillMd = join(skillDir, 'SKILL.md');
    writeFileSync(
      skillMd,
      '---\nname: my-skill\ndescription: Keep me\n---\n\n# Body stays\nLine 2\n',
      'utf8',
    );

    await setSkillInvocationMode({ skillPath: skillDir, mode: 'manual', writable: true });
    const afterManual = readFileSync(skillMd, 'utf8');
    expect(afterManual).toContain('disable-model-invocation: true');
    expect(afterManual).toContain('description: Keep me');
    expect(afterManual).toContain('# Body stays\nLine 2\n');
    expect(parseSkillFrontmatter(afterManual).disableModelInvocation).toBe(true);

    await setSkillInvocationMode({ skillPath: skillDir, mode: 'auto', writable: true });
    const afterAuto = readFileSync(skillMd, 'utf8');
    expect(afterAuto).not.toContain('disable-model-invocation');
    expect(afterAuto).toContain('description: Keep me');
    expect(afterAuto).toContain('# Body stays\nLine 2\n');
    expect(parseSkillFrontmatter(afterAuto).disableModelInvocation).toBe(false);

    await expect(
      setSkillInvocationMode({ skillPath: skillDir, mode: 'manual', writable: false }),
    ).rejects.toThrow(/read-only/i);
  });

  it('listAllCallableSkills with includeSystem: false excludes builtin/system skills and inherits scope/mode for user plugin skills', async () => {
    const root = makeTempDir('lift-filter-system-');
    const projectDir = join(root, 'proj');
    const geminiHome = join(root, 'gemini');
    const builtinRoot = join(root, 'opt', 'antigravity', 'builtin', 'skills');
    const sysPluginRoot = join(root, 'opt', 'antigravity', 'plugins');
    const userProjPluginRoot = join(projectDir, '.agents', 'plugins');

    createSkillDir(join(projectDir, '.agents', 'skills'), 'proj-skill', true);
    createSkillDir(builtinRoot, 'sys-builtin', true);
    createSkillDir(join(sysPluginRoot, 'github', 'skills'), 'sys-gh', true);

    const userPluginSkillDir = createSkillDir(
      join(userProjPluginRoot, 'my-plugin', 'skills'),
      'plugin-manual-skill',
      false,
    );
    writeFileSync(
      join(userPluginSkillDir, 'SKILL.md'),
      '---\nname: plugin-manual-skill\ndisable-model-invocation: true\n---\n',
      'utf8',
    );

    const filtered = await listAllCallableSkills({
      projectDir,
      geminiHome,
      builtinSkillsRoot: builtinRoot,
      pluginsRoots: [userProjPluginRoot, sysPluginRoot],
      systemPrefixes: [join(root, 'opt', 'antigravity')],
      includeSystem: false,
    });

    const names = filtered.map((s) => s.name);
    expect(names).toContain('proj-skill');
    expect(names).toContain('plugin-manual-skill');
    expect(names).not.toContain('sys-builtin');
    expect(names).not.toContain('sys-gh');

    const pSkill = filtered.find((s) => s.name === 'plugin-manual-skill')!;
    expect(pSkill.scope).toBe('project');
    expect(pSkill.invocationMode).toBe('manual');
    expect(pSkill.pluginName).toBe('my-plugin');
    expect(pSkill.writable).toBe(false);
  });

  it('moveSkill moves a skill between Global and Project roots and refuses collisions', async () => {
    const root = makeTempDir('lift-move-skill-');
    const globalRoot = join(root, 'gemini', 'skills');
    const projectRoot = join(root, 'proj', '.agents', 'skills');

    const srcDir = createSkillDir(globalRoot, 'portable-skill', true);
    const moved = await moveSkill({
      name: 'portable-skill',
      sourcePath: srcDir,
      targetRoot: projectRoot,
    });

    expect(moved.path).toBe(join(projectRoot, 'portable-skill'));
    expect(existsSync(srcDir)).toBe(false);
    expect(existsSync(join(moved.path, 'SKILL.md'))).toBe(true);

    // Collision check
    const dupSrc = createSkillDir(globalRoot, 'portable-skill', true);
    await expect(
      moveSkill({ name: 'portable-skill', sourcePath: dupSrc, targetRoot: projectRoot }),
    ).rejects.toThrow(/already exists/i);
  });
});



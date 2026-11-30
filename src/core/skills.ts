import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { ResourceScope, SkillEntry } from './types.js';

export interface InstalledSkill {
  name: string;
  path: string;
  scope: ResourceScope;
  hasSkillMd: boolean;
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (
  cmd: string,
  args: string[],
  opts?: { cwd?: string },
) => Promise<CommandResult>;

const SKILL_MD = 'SKILL.md';

function isEnoent(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as NodeJS.ErrnoException).code === 'ENOENT'
  );
}

function isExdev(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as NodeJS.ErrnoException).code === 'EXDEV'
  );
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await stat(targetPath);
    return true;
  } catch (err) {
    if (isEnoent(err)) {
      return false;
    }
    throw err;
  }
}

async function isDirectory(targetPath: string): Promise<boolean> {
  try {
    const info = await stat(targetPath);
    return info.isDirectory();
  } catch (err) {
    if (isEnoent(err)) {
      return false;
    }
    throw err;
  }
}

async function isFile(targetPath: string): Promise<boolean> {
  try {
    const info = await stat(targetPath);
    return info.isFile();
  } catch (err) {
    if (isEnoent(err)) {
      return false;
    }
    throw err;
  }
}

export function validateSkillName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed)) {
    throw new Error(
      `Invalid skill name "${name}": must start with alphanumeric and contain only letters, numbers, ".", "_", or "-"`,
    );
  }
  return trimmed;
}

export function getProjectStashKey(projectDir: string): string {
  const resolved = resolve(projectDir);
  return createHash('sha256').update(resolved).digest('hex').slice(0, 16);
}

export function getSkillStashRoot(
  liftHome: string,
  scope: ResourceScope,
  projectDir?: string,
): string {
  const base = join(liftHome, 'disabled', 'skills');
  if (scope === 'global') {
    return join(base, 'global');
  }
  if (!projectDir) {
    throw new Error('projectDir is required for project-scoped skill stash');
  }
  return join(base, 'projects', getProjectStashKey(projectDir));
}

export function getSkillStashPath(opts: {
  liftHome: string;
  name: string;
  scope: ResourceScope;
  projectDir?: string;
}): string {
  const safeName = validateSkillName(opts.name);
  return join(getSkillStashRoot(opts.liftHome, opts.scope, opts.projectDir), safeName);
}

async function assertValidSkillDir(sourceDir: string): Promise<void> {
  if (!(await isDirectory(sourceDir))) {
    throw new Error(`Skill source directory does not exist: ${sourceDir}`);
  }
  const skillMdPath = join(sourceDir, SKILL_MD);
  if (!(await isFile(skillMdPath))) {
    throw new Error(`Missing ${SKILL_MD} in skill directory: ${sourceDir}`);
  }
}

async function moveDir(src: string, dest: string): Promise<void> {
  await mkdir(dirname(dest), { recursive: true });
  try {
    await rename(src, dest);
  } catch (err) {
    if (!isExdev(err)) {
      throw err;
    }
    await cp(src, dest, { recursive: true, force: true });
    await rm(src, { recursive: true, force: true });
  }
}

export const defaultCommandRunner: CommandRunner = (cmd, args, opts) =>
  new Promise((resolvePromise) => {
    execFile(
      cmd,
      args,
      { cwd: opts?.cwd, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (!err) {
          resolvePromise({ code: 0, stdout: stdout ?? '', stderr: stderr ?? '' });
          return;
        }
        const execErr = err as NodeJS.ErrnoException & {
          code?: number | string;
          stdout?: string;
          stderr?: string;
        };
        const code = typeof execErr.code === 'number' ? execErr.code : 1;
        resolvePromise({
          code,
          stdout: execErr.stdout ?? '',
          stderr: execErr.stderr ?? execErr.message ?? '',
        });
      },
    );
  });

async function scanSkillsRoot(
  rootDir: string,
  scope: ResourceScope,
): Promise<InstalledSkill[]> {
  let entries;
  try {
    entries = await readdir(rootDir, { withFileTypes: true });
  } catch (err) {
    if (isEnoent(err)) {
      return [];
    }
    throw err;
  }

  const results: InstalledSkill[] = [];
  for (const entry of entries) {
    const fullPath = join(rootDir, entry.name);
    const dir = entry.isDirectory() || (entry.isSymbolicLink() && (await isDirectory(fullPath)));
    if (!dir) {
      continue;
    }
    const hasSkillMd = await isFile(join(fullPath, SKILL_MD));
    results.push({
      name: entry.name,
      path: fullPath,
      scope,
      hasSkillMd,
    });
  }
  return results;
}

export async function listSkills(opts: {
  projectDir?: string;
  geminiHome: string;
}): Promise<InstalledSkill[]> {
  const roots: Array<{ dir: string; scope: ResourceScope }> = [];
  if (opts.projectDir) {
    roots.push({ dir: join(opts.projectDir, '.gemini', 'skills'), scope: 'project' });
    roots.push({ dir: join(opts.projectDir, '.agent', 'skills'), scope: 'project' });
  }
  roots.push({ dir: join(opts.geminiHome, 'skills'), scope: 'global' });

  const seenPaths = new Set<string>();
  const allSkills: InstalledSkill[] = [];
  for (const root of roots) {
    const resolvedRoot = resolve(root.dir);
    if (seenPaths.has(resolvedRoot)) {
      continue;
    }
    seenPaths.add(resolvedRoot);
    const skills = await scanSkillsRoot(root.dir, root.scope);
    allSkills.push(...skills);
  }
  return allSkills;
}

export async function installSkillFromLocal(opts: {
  sourceDir: string;
  targetRoot: string;
  name?: string;
  scope?: ResourceScope;
}): Promise<InstalledSkill> {
  const sourceResolved = resolve(opts.sourceDir);
  await assertValidSkillDir(sourceResolved);

  const rawName = opts.name ?? basename(sourceResolved);
  const safeName = validateSkillName(rawName);
  const destDir = join(opts.targetRoot, safeName);

  await mkdir(opts.targetRoot, { recursive: true });
  if (resolve(destDir) !== sourceResolved) {
    await cp(sourceResolved, destDir, {
      recursive: true,
      force: true,
      filter: (src) => basename(src) !== '.git',
    });
  }

  return {
    name: safeName,
    path: destDir,
    scope: opts.scope ?? 'global',
    hasSkillMd: true,
  };
}

export async function vendorSkill(opts: {
  sourceDir: string;
  projectDir: string;
  name?: string;
}): Promise<InstalledSkill> {
  const targetRoot = join(opts.projectDir, '.gemini', 'skills');
  return installSkillFromLocal({
    sourceDir: opts.sourceDir,
    targetRoot,
    name: opts.name,
    scope: 'project',
  });
}

interface ParsedGitHubSource {
  owner: string;
  repo: string;
  subpath?: string;
  skillName: string;
}

const GITHUB_OWNER_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const GITHUB_REPO_REGEX = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

function validateGitRef(ref: string): string {
  const trimmed = ref.trim();
  if (
    !trimmed ||
    trimmed.startsWith('-') ||
    /[\s~^:?*[\]\\]/.test(trimmed) ||
    trimmed.includes('..') ||
    trimmed.startsWith('/') ||
    trimmed.endsWith('/') ||
    trimmed.endsWith('.lock')
  ) {
    throw new Error(`Invalid git ref "${ref}"`);
  }
  return trimmed;
}

function parseGitHubSource(source: string): ParsedGitHubSource {
  const cleaned = source
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  const parts = cleaned.split('/').filter((p) => p.length > 0);
  if (parts.length < 2) {
    throw new Error(
      `Invalid GitHub skill source "${source}": expected "owner/repo" or "owner/repo/subpath"`,
    );
  }

  const [owner, repo, ...subpathParts] = parts;
  if (
    !owner ||
    !repo ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..' ||
    !GITHUB_OWNER_REGEX.test(owner) ||
    !GITHUB_REPO_REGEX.test(repo)
  ) {
    throw new Error(`Invalid GitHub skill source "${source}"`);
  }

  for (const part of subpathParts) {
    if (part === '.' || part === '..') {
      throw new Error(`Invalid GitHub skill subpath in "${source}"`);
    }
  }

  const subpath = subpathParts.length > 0 ? subpathParts.join('/') : undefined;
  const rawSkillName = subpathParts.length > 0 ? subpathParts[subpathParts.length - 1] : repo;
  const skillName = validateSkillName(rawSkillName);

  return { owner, repo, subpath, skillName };
}

export async function installSkillFromGitHub(opts: {
  source: string;
  targetRoot: string;
  ref?: string;
  runner?: CommandRunner;
  scope?: ResourceScope;
}): Promise<InstalledSkill> {
  const parsed = parseGitHubSource(opts.source);
  const safeRef = opts.ref !== undefined ? validateGitRef(opts.ref) : undefined;
  const runner = opts.runner ?? defaultCommandRunner;
  const tmpBase = await mkdtemp(join(tmpdir(), 'lift-gh-skill-'));
  const cloneDir = join(tmpBase, 'repo');

  try {
    const ghArgs = [
      'repo',
      'clone',
      `${parsed.owner}/${parsed.repo}`,
      cloneDir,
      '--',
      '--depth',
      '1',
      ...(safeRef ? ['--branch', safeRef] : []),
    ];

    let cloned = false;
    try {
      const ghRes = await runner('gh', ghArgs);
      if (ghRes.code === 0) {
        cloned = true;
      }
    } catch {
      cloned = false;
    }

    if (!cloned) {
      await rm(cloneDir, { recursive: true, force: true });
      const repoUrl = `https://github.com/${parsed.owner}/${parsed.repo}.git`;
      const gitArgs = [
        'clone',
        '--depth',
        '1',
        ...(safeRef ? ['--branch', safeRef] : []),
        '--',
        repoUrl,
        cloneDir,
      ];
      const gitRes = await runner('git', gitArgs);
      if (gitRes.code !== 0) {
        throw new Error(
          `Failed to clone GitHub skill "${opts.source}": ${gitRes.stderr || `exit code ${gitRes.code}`}`,
        );
      }
    }

    const skillSourceDir = parsed.subpath ? join(cloneDir, parsed.subpath) : cloneDir;
    return await installSkillFromLocal({
      sourceDir: skillSourceDir,
      targetRoot: opts.targetRoot,
      name: parsed.skillName,
      scope: opts.scope,
    });
  } finally {
    await rm(tmpBase, { recursive: true, force: true });
  }
}

export async function toggleSkill(opts: {
  name: string;
  activeRoot: string;
  liftHome: string;
  enable: boolean;
  scope?: ResourceScope;
  projectDir?: string;
  overwriteStash?: boolean;
}): Promise<void> {
  const safeName = validateSkillName(opts.name);
  const activePath = join(opts.activeRoot, safeName);

  const inferredProjectDir =
    opts.projectDir ??
    (opts.scope === 'project'
      ? resolve(opts.activeRoot, '..', '..')
      : undefined);

  const scope: ResourceScope =
    opts.scope ??
    (inferredProjectDir ? 'project' : 'global');

  const stashRoot = getSkillStashRoot(opts.liftHome, scope, inferredProjectDir);
  const stashPath = join(stashRoot, safeName);
  const legacyStashPath = join(opts.liftHome, 'disabled', 'skills', safeName);

  if (!opts.enable) {
    if (!(await pathExists(activePath))) {
      throw new Error(`Skill "${safeName}" is not active in ${opts.activeRoot}`);
    }
    if (await pathExists(stashPath)) {
      if (!opts.overwriteStash) {
        throw new Error(`Disabled skill stash already exists for "${safeName}" at ${stashPath}`);
      }
      await rm(stashPath, { recursive: true, force: true });
    }
    await moveDir(activePath, stashPath);
    return;
  }

  let sourceStashPath = stashPath;
  if (!(await pathExists(sourceStashPath))) {
    if (await pathExists(legacyStashPath)) {
      sourceStashPath = legacyStashPath;
    } else {
      throw new Error(`Disabled skill "${safeName}" not found in ${stashRoot}`);
    }
  }
  if (await pathExists(activePath)) {
    throw new Error(`Skill "${safeName}" is already active in ${opts.activeRoot}`);
  }
  await moveDir(sourceStashPath, activePath);
}

export function toSkillEntry(
  skill: InstalledSkill,
  source: string,
  ref?: string,
): SkillEntry {
  return {
    name: skill.name,
    source,
    scope: skill.scope,
    ...(ref ? { ref } : {}),
  };
}

import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { assertSafeDirectoryTree, assertSafeWriteDestination } from './guard.js';
import type {
  ResourceScope,
  SkillEntry,
  SkillInvocationMode,
  SkillOrigin,
} from './types.js';

export const DEFAULT_BUILTIN_SKILLS_ROOT = '/opt/antigravity/builtin/skills';

export interface InstalledSkill {
  name: string;
  path: string;
  scope: ResourceScope;
  hasSkillMd: boolean;
  origin?: SkillOrigin;
  invocationMode?: SkillInvocationMode;
  description?: string;
  writable?: boolean;
  pluginName?: string;
  disableModelInvocation?: boolean;
  userInvocable?: boolean;
}

export interface ParsedSkillFrontmatter {
  name?: string;
  description?: string;
  disableModelInvocation: boolean;
  userInvocable: boolean;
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
  _liftHome: string,
  scope: ResourceScope,
  projectDir?: string,
  geminiHome: string = process.env.GEMINI_HOME?.trim() || join(homedir(), '.gemini'),
): string {
  if (scope === 'global') {
    return join(geminiHome, 'config', 'disabled-skills');
  }
  if (!projectDir) {
    throw new Error('projectDir is required for project-scoped skill stash');
  }
  return join(resolve(projectDir), '.agents', 'disabled-skills');
}

export function getSkillStashPath(opts: {
  liftHome: string;
  name: string;
  scope: ResourceScope;
  projectDir?: string;
  geminiHome?: string;
}): string {
  const safeName = validateSkillName(opts.name);
  return join(
    getSkillStashRoot(opts.liftHome, opts.scope, opts.projectDir, opts.geminiHome),
    safeName,
  );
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

function stripYamlQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseSkillFrontmatter(markdown: string): ParsedSkillFrontmatter {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) {
    return { disableModelInvocation: false, userInvocable: true };
  }

  const lines = match[1].split('\n');
  let name: string | undefined;
  let description: string | undefined;
  let disableModelInvocation = false;
  let userInvocable = true;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kvMatch) {
      continue;
    }
    const key = kvMatch[1];
    const rawVal = kvMatch[2].trim();

    if (rawVal === '>' || rawVal === '>-' || rawVal === '|' || rawVal === '|-') {
      const blockLines: string[] = [];
      while (i + 1 < lines.length && /^[ \t]+/.test(lines[i + 1])) {
        i += 1;
        blockLines.push(lines[i].trim());
      }
      const joined = blockLines.join(' ').trim();
      if (key === 'description' && joined) {
        description = joined;
      } else if (key === 'name' && joined) {
        name = joined;
      }
      continue;
    }

    const val = stripYamlQuotes(rawVal);
    if (key === 'name' && val) {
      name = val;
    } else if (key === 'description' && val) {
      description = val;
    } else if (key === 'disable-model-invocation') {
      disableModelInvocation = val.toLowerCase() === 'true';
    } else if (key === 'user-invocable') {
      userInvocable = val.toLowerCase() !== 'false';
    }
  }

  return {
    name,
    description,
    disableModelInvocation,
    userInvocable,
  };
}

export async function setSkillInvocationMode(opts: {
  skillPath: string;
  mode: 'auto' | 'manual';
  writable?: boolean;
}): Promise<void> {
  if (opts.writable === false) {
    throw new Error('Cannot change invocation mode for read-only built-in or plugin skill');
  }
  const resolved = resolve(opts.skillPath);
  if (
    resolved.startsWith('/opt/antigravity/builtin/') ||
    resolved.startsWith('/opt/antigravity/plugins/')
  ) {
    throw new Error('Cannot change invocation mode for read-only built-in or plugin skill');
  }

  const targetFile = resolved.endsWith('.md') ? resolved : join(resolved, SKILL_MD);
  let raw: string;
  try {
    raw = await readFile(targetFile, 'utf8');
  } catch (err) {
    if (isEnoent(err)) {
      throw new Error(`SKILL.md not found at ${targetFile}`);
    }
    throw err;
  }

  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const normalized = raw.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---(\n[\s\S]*)?$/);

  let updated: string;
  if (!match) {
    if (opts.mode === 'manual') {
      updated = `---\ndisable-model-invocation: true\n---\n${normalized}`;
    } else {
      updated = normalized;
    }
  } else {
    const fmLines = match[1].split('\n').filter((line) => !/^disable-model-invocation\s*:/.test(line));
    if (opts.mode === 'manual') {
      fmLines.push('disable-model-invocation: true');
    }
    const body = match[2] ?? '\n';
    updated = `---\n${fmLines.join('\n')}\n---${body}`;
  }

  const finalContent = eol === '\r\n' ? updated.replace(/\n/g, '\r\n') : updated;
  const dir = dirname(targetFile);
  const tmpPath = join(dir, `.tmp-skill-${process.pid}-${Date.now()}`);
  try {
    await writeFile(tmpPath, finalContent, 'utf8');
    await rename(tmpPath, targetFile);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

export async function scanSkillsRoot(
  rootDir: string,
  scope: ResourceScope,
  meta: {
    origin: SkillOrigin;
    writable: boolean;
    pluginName?: string;
    parsePluginInvocationMode?: boolean;
  } = {
    origin: scope,
    writable: true,
  },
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
    if (entry.name.startsWith('.')) {
      continue;
    }
    const fullPath = join(rootDir, entry.name);
    const dir = entry.isDirectory() || (entry.isSymbolicLink() && (await isDirectory(fullPath)));
    if (!dir) {
      continue;
    }
    const skillMdPath = join(fullPath, SKILL_MD);
    const hasSkillMd = await isFile(skillMdPath);
    let parsed: ParsedSkillFrontmatter = {
      disableModelInvocation: false,
      userInvocable: true,
    };
    if (hasSkillMd) {
      try {
        const content = await readFile(skillMdPath, 'utf8');
        parsed = parseSkillFrontmatter(content);
      } catch {
        // Ignore unreadable SKILL.md
      }
    }

    const invocationMode: SkillInvocationMode =
      meta.origin === 'builtin' || (meta.origin === 'plugin' && !meta.parsePluginInvocationMode)
        ? 'builtin'
        : parsed.disableModelInvocation
          ? 'manual'
          : 'auto';

    results.push({
      name: entry.name,
      path: fullPath,
      scope,
      hasSkillMd,
      origin: meta.origin,
      invocationMode,
      description: parsed.description,
      writable: meta.writable,
      ...(meta.pluginName ? { pluginName: meta.pluginName } : {}),
      disableModelInvocation: parsed.disableModelInvocation,
      userInvocable: parsed.userInvocable,
    });
  }
  return results;
}

async function scanWorkflowsRoot(
  rootDir: string,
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
    if (!entry.name.endsWith('.md') || entry.name.startsWith('.')) {
      continue;
    }
    const fullPath = join(rootDir, entry.name);
    if (!(await isFile(fullPath))) {
      continue;
    }
    let parsed: ParsedSkillFrontmatter = {
      disableModelInvocation: true,
      userInvocable: true,
    };
    try {
      const content = await readFile(fullPath, 'utf8');
      parsed = parseSkillFrontmatter(content);
    } catch {
      // Ignore unreadable workflow
    }
    results.push({
      name: entry.name.slice(0, -'.md'.length),
      path: fullPath,
      scope: 'project',
      hasSkillMd: true,
      origin: 'workflow',
      invocationMode: 'manual',
      description: parsed.description,
      writable: false,
      disableModelInvocation: true,
      userInvocable: true,
    });
  }
  return results;
}

async function readSkillsJsonEntries(manifestPath: string): Promise<string[]> {
  try {
    const raw = await readFile(manifestPath, 'utf8');
    const parsed = JSON.parse(raw) as { entries?: Array<{ path?: unknown }> };
    if (!Array.isArray(parsed?.entries)) return [];
    const baseDir = dirname(manifestPath);
    const out: string[] = [];
    for (const entry of parsed.entries) {
      if (typeof entry?.path !== 'string') continue;
      const trimmed = entry.path.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
        out.push(join(homedir(), trimmed.slice(2)));
      } else if (isAbsolute(trimmed)) {
        out.push(trimmed);
      } else {
        out.push(resolve(baseDir, trimmed));
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function listSkills(opts: {
  projectDir?: string;
  geminiHome: string;
  agentsHome?: string;
  includeGlobal?: boolean;
}): Promise<InstalledSkill[]> {
  const roots: Array<{ dir: string; scope: ResourceScope; origin: SkillOrigin; writable: boolean }> = [];
  if (opts.projectDir) {
    roots.push({
      dir: join(opts.projectDir, '.agents', 'skills'),
      scope: 'project',
      origin: 'project',
      writable: true,
    });
    const projectDeclared = await readSkillsJsonEntries(join(opts.projectDir, '.agents', 'skills.json'));
    for (const dir of projectDeclared) {
      roots.push({ dir, scope: 'project', origin: 'project', writable: false });
    }
  }
  if (opts.includeGlobal !== false) {
    roots.push({
      dir: join(opts.geminiHome, 'config', 'skills'),
      scope: 'global',
      origin: 'global',
      writable: true,
    });
    roots.push({
      dir: join(opts.geminiHome, 'skills'),
      scope: 'global',
      origin: 'global',
      writable: true,
    });
    const globalDeclared = await readSkillsJsonEntries(join(opts.geminiHome, 'config', 'skills.json'));
    for (const dir of globalDeclared) {
      roots.push({ dir, scope: 'global', origin: 'global', writable: false });
    }
  }

  const seenPaths = new Set<string>();
  const seenScopeNames = new Set<string>();
  const allSkills: InstalledSkill[] = [];
  for (const root of roots) {
    const resolvedRoot = resolve(root.dir);
    if (seenPaths.has(resolvedRoot)) {
      continue;
    }
    seenPaths.add(resolvedRoot);
    const skills = await scanSkillsRoot(root.dir, root.scope, {
      origin: root.origin,
      writable: root.writable,
    });
    for (const s of skills) {
      const key = `${s.scope}:${s.name}`;
      if (!seenScopeNames.has(key)) {
        seenScopeNames.add(key);
        allSkills.push(s);
      }
    }
  }
  return allSkills;
}

export async function listSystemBuiltinSkills(
  builtinSkillsRoot: string = DEFAULT_BUILTIN_SKILLS_ROOT,
): Promise<InstalledSkill[]> {
  return scanSkillsRoot(builtinSkillsRoot, 'global', {
    origin: 'builtin',
    writable: false,
  });
}

function isUnderAnyPrefix(targetPath: string, prefixes: string[]): boolean {
  const resolvedTarget =
    process.platform === 'win32' ? resolve(targetPath).toLowerCase() : resolve(targetPath);
  return prefixes.some((prefix) => {
    const resolvedPrefix =
      process.platform === 'win32' ? resolve(prefix).toLowerCase() : resolve(prefix);
    return (
      resolvedTarget === resolvedPrefix ||
      resolvedTarget.startsWith(`${resolvedPrefix}/`) ||
      resolvedTarget.startsWith(`${resolvedPrefix}\\`)
    );
  });
}

export async function listAllCallableSkills(opts: {
  projectDir?: string;
  geminiHome: string;
  agentsHome?: string;
  builtinSkillsRoot?: string;
  pluginsRoot?: string;
  pluginsRoots?: string[];
  scopedPluginRoots?: Array<{ path: string; scope: ResourceScope }>;
  includeGlobal?: boolean;
  includeSystem?: boolean;
  systemPrefixes?: string[];
}): Promise<InstalledSkill[]> {
  const includeSystem = opts.includeSystem !== false;
  const includeGlobal = opts.includeGlobal !== false;
  const systemPrefixes = opts.systemPrefixes ?? ['/opt/antigravity'];

  const baseSkills = await listSkills({
    projectDir: opts.projectDir,
    geminiHome: opts.geminiHome,
    agentsHome: opts.agentsHome,
    includeGlobal,
  });

  const all: InstalledSkill[] = [...baseSkills];
  const seenPaths = new Set<string>(baseSkills.map((s) => resolve(s.path)));

  if (opts.projectDir) {
    const workflowDirs = [
      join(opts.projectDir, '.agents', 'workflows'),
      join(opts.projectDir, '.agent', 'workflows'),
    ];
    for (const wfDir of workflowDirs) {
      const workflows = await scanWorkflowsRoot(wfDir);
      for (const wf of workflows) {
        const key = resolve(wf.path);
        if (!seenPaths.has(key)) {
          seenPaths.add(key);
          all.push(wf);
        }
      }
    }
  }

  if (includeSystem) {
    const builtinRoot = opts.builtinSkillsRoot ?? DEFAULT_BUILTIN_SKILLS_ROOT;
    const builtinSkills = await scanSkillsRoot(builtinRoot, 'global', {
      origin: 'builtin',
      writable: false,
    });
    for (const bs of builtinSkills) {
      const key = resolve(bs.path);
      if (!seenPaths.has(key)) {
        seenPaths.add(key);
        all.push(bs);
      }
    }
  }

  const resolvedProject = opts.projectDir ? resolve(opts.projectDir) : undefined;
  const scopedRoots: Array<{ path: string; scope: ResourceScope }> = opts.scopedPluginRoots
    ? opts.scopedPluginRoots
    : (opts.pluginsRoots ?? (opts.pluginsRoot ? [opts.pluginsRoot] : [])).map((pRoot) => ({
        path: pRoot,
        scope:
          resolvedProject && isUnderAnyPrefix(pRoot, [resolvedProject]) ? 'project' : 'global',
      }));

  for (const { path: pRoot, scope: pluginScope } of scopedRoots) {
    if (!includeSystem && isUnderAnyPrefix(pRoot, systemPrefixes)) {
      continue;
    }

    let pluginEntries: string[] = [];
    try {
      pluginEntries = await readdir(pRoot);
    } catch {
      pluginEntries = [];
    }
    for (const pluginName of pluginEntries.sort()) {
      if (pluginName.startsWith('.')) continue;
      const pluginSkillsDir = join(pRoot, pluginName, 'skills');
      const pluginSkills = await scanSkillsRoot(pluginSkillsDir, pluginScope, {
        origin: 'plugin',
        writable: false,
        pluginName,
        parsePluginInvocationMode: !includeSystem,
      });
      for (const ps of pluginSkills) {
        const key = resolve(ps.path);
        if (!seenPaths.has(key)) {
          seenPaths.add(key);
          all.push(ps);
        }
      }
    }
  }

  return all;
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

  assertSafeWriteDestination(destDir, [opts.targetRoot]);

  const tmpBase = await mkdtemp(join(tmpdir(), 'lift-skill-stage-'));
  const stageDir = join(tmpBase, safeName);
  try {
    await cp(sourceResolved, stageDir, {
      recursive: true,
      force: true,
      verbatimSymlinks: true,
      filter: (src) => basename(src) !== '.git',
    });
    assertSafeDirectoryTree(stageDir, destDir, [opts.targetRoot]);

    await mkdir(opts.targetRoot, { recursive: true });
    if (resolve(destDir) !== sourceResolved) {
      assertSafeWriteDestination(destDir, [opts.targetRoot]);
      await cp(stageDir, destDir, {
        recursive: true,
        force: true,
      });
    }
  } finally {
    await rm(tmpBase, { recursive: true, force: true }).catch(() => {});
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
  const targetRoot = join(opts.projectDir, '.agents', 'skills');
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

    await rm(join(cloneDir, '.git'), { recursive: true, force: true });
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
  geminiHome?: string;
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

  const stashRoot = getSkillStashRoot(opts.liftHome, scope, inferredProjectDir, opts.geminiHome);
  const stashPath = join(stashRoot, safeName);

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

  if (!(await pathExists(stashPath))) {
    throw new Error(`Disabled skill "${safeName}" not found in ${stashRoot}`);
  }
  if (await pathExists(activePath)) {
    throw new Error(`Skill "${safeName}" is already active in ${opts.activeRoot}`);
  }
  await moveDir(stashPath, activePath);
}

export async function moveSkill(opts: {
  name: string;
  sourcePath: string;
  targetRoot: string;
}): Promise<{ path: string }> {
  const safeName = validateSkillName(opts.name);
  const resolvedSource = resolve(opts.sourcePath);
  if (
    resolvedSource.startsWith('/opt/antigravity/builtin/') ||
    resolvedSource.startsWith('/opt/antigravity/plugins/')
  ) {
    throw new Error('Cannot move read-only system or plugin skill');
  }
  if (!(await isDirectory(resolvedSource))) {
    throw new Error(`Skill "${safeName}" not found at ${resolvedSource}`);
  }
  const destPath = join(resolve(opts.targetRoot), safeName);
  if (destPath === resolvedSource) {
    return { path: destPath };
  }
  if (await pathExists(destPath)) {
    throw new Error(`Skill "${safeName}" already exists at ${destPath}`);
  }
  await moveDir(resolvedSource, destPath);
  return { path: destPath };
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

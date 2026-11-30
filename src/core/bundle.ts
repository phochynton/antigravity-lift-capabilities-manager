import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import {
  readMcpConfig,
  toggleMcpServer,
  upsertMcpServer,
  validateServerName,
  type RawMcpServer,
} from './mcp.js';
import {
  DEFAULT_PLUGINS_ROOT,
  scanPlugins,
  verifyRequiredPlugins,
} from './plugins.js';
import {
  getSkillStashPath,
  installSkillFromGitHub,
  installSkillFromLocal,
  listSkills,
  toggleSkill,
  validateSkillName,
  vendorSkill,
  type CommandRunner,
} from './skills.js';
import {
  getLiftHome,
  getManagedMcpsForProject,
  readLocalSecrets,
  setManagedMcpsForProject,
  writeLocalSecrets,
} from './state.js';
import type {
  BundleManifest,
  McpEntry,
  McpTransport,
  PluginEntry,
  SkillEntry,
  SyncReport,
} from './types.js';

const BUNDLE_DIR = '.antigravity';
const BUNDLE_FILE = 'bundle.json';

export interface SyncOptions {
  projectDir: string;
  geminiHome: string;
  mcpConfigPath: string;
  liftHome?: string;
  pluginsRoot?: string;
  additive?: boolean;
  allowMissingEnv?: boolean;
  isTTY?: boolean;
  promptEnv?: (
    mcpName: string,
    missingKeys: string[],
  ) => Promise<Record<string, string>>;
  commandRunner?: CommandRunner;
  env?: Record<string, string | undefined>;
}

function isEnoent(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as NodeJS.ErrnoException).code === 'ENOENT'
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

export function expandTilde(inputPath: string): string {
  if (inputPath === '~') {
    return homedir();
  }
  if (inputPath.startsWith('~/')) {
    return join(homedir(), inputPath.slice(2));
  }
  return inputPath;
}

export function resolvePathWithTilde(baseDir: string, inputPath: string): string {
  const expanded = expandTilde(inputPath);
  return isAbsolute(expanded) ? resolve(expanded) : resolve(baseDir, expanded);
}

function isPathInsideOrEqual(targetPath: string, parentDir: string): boolean {
  const resolvedTarget = resolve(targetPath);
  const resolvedParent = resolve(parentDir);
  return (
    resolvedTarget === resolvedParent ||
    resolvedTarget.startsWith(resolvedParent + sep)
  );
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tmpPath = join(
    dir,
    `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const content = `${JSON.stringify(data, null, 2)}\n`;
  try {
    await writeFile(tmpPath, content, 'utf8');
    await rename(tmpPath, filePath);
  } catch (err) {
    await unlink(tmpPath).catch(() => {});
    throw err;
  }
}

export function getBundlePath(projectDir: string): string {
  return join(projectDir, BUNDLE_DIR, BUNDLE_FILE);
}

function validateBundleManifest(manifest: BundleManifest): BundleManifest {
  for (const skill of manifest.skills) {
    if (!skill || typeof skill.name !== 'string') {
      throw new Error('Invalid bundle manifest: skill entry is missing name');
    }
    validateSkillName(skill.name);
  }
  for (const mcp of manifest.mcps) {
    if (!mcp || typeof mcp.name !== 'string') {
      throw new Error('Invalid bundle manifest: MCP entry is missing name');
    }
    validateServerName(mcp.name);
  }
  return manifest;
}

export async function readBundle(projectDir: string): Promise<BundleManifest> {
  const filePath = getBundlePath(projectDir);
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (err) {
    if (isEnoent(err)) {
      throw new Error(`Bundle manifest not found at ${filePath}`);
    }
    throw err;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Malformed JSON in bundle manifest ${filePath}: ${message}`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Invalid bundle manifest in ${filePath}: expected JSON object`);
  }

  const obj = parsed as Partial<BundleManifest>;
  return validateBundleManifest({
    ...(typeof obj.version === 'number' ? { version: obj.version } : {}),
    ...(typeof obj.name === 'string' ? { name: obj.name } : {}),
    skills: Array.isArray(obj.skills) ? obj.skills : [],
    plugins: Array.isArray(obj.plugins) ? obj.plugins : [],
    mcps: Array.isArray(obj.mcps) ? obj.mcps : [],
  });
}

export async function writeBundle(
  projectDir: string,
  manifest: BundleManifest,
): Promise<void> {
  const filePath = getBundlePath(projectDir);
  const normalized: BundleManifest = validateBundleManifest({
    version: manifest.version ?? 1,
    ...(manifest.name ? { name: manifest.name } : {}),
    skills: manifest.skills ?? [],
    plugins: manifest.plugins ?? [],
    mcps: manifest.mcps ?? [],
  });
  await atomicWriteJson(filePath, normalized);
}

function inferTransport(raw: RawMcpServer): McpTransport {
  if (raw.command !== undefined) {
    return 'stdio';
  }
  const declared = raw.type ?? raw.transport;
  if (
    declared === 'sse' ||
    declared === 'http' ||
    declared === 'streamable-http' ||
    declared === 'stdio'
  ) {
    return declared;
  }
  const url = raw.url ?? raw.serverUrl;
  if (url) {
    return url.endsWith('/sse') ? 'sse' : 'http';
  }
  return 'stdio';
}

function rawServerToMcpEntry(name: string, raw: RawMcpServer): McpEntry {
  const url = raw.url ?? raw.serverUrl;
  const envKeys =
    raw.env && typeof raw.env === 'object'
      ? Object.keys(raw.env).sort()
      : [];

  return {
    name,
    scope: 'project',
    transport: inferTransport(raw),
    ...(raw.command !== undefined ? { command: raw.command } : {}),
    ...(Array.isArray(raw.args) ? { args: [...raw.args] } : {}),
    ...(url !== undefined ? { url } : {}),
    ...(envKeys.length > 0 ? { envKeys } : {}),
  };
}

export async function exportProjectToBundle(opts: {
  projectDir: string;
  geminiHome: string;
  mcpConfigPath: string;
  pluginsRoot?: string;
  name?: string;
}): Promise<BundleManifest> {
  let existingBundle: BundleManifest | null = null;
  if (await pathExists(getBundlePath(opts.projectDir))) {
    try {
      existingBundle = await readBundle(opts.projectDir);
    } catch {
      existingBundle = null;
    }
  }

  const existingProjectSkills = new Map<string, SkillEntry>();
  for (const existingSkill of existingBundle?.skills ?? []) {
    if (existingSkill.scope === 'project') {
      existingProjectSkills.set(existingSkill.name, existingSkill);
    }
  }

  const installedSkills = await listSkills({
    projectDir: opts.projectDir,
    geminiHome: opts.geminiHome,
  });

  const vendoredRoot = resolve(join(opts.projectDir, '.gemini', 'skills'));
  const skillMap = new Map<string, SkillEntry>();

  for (const skill of installedSkills) {
    if (skill.scope !== 'project' || !skill.hasSkillMd) {
      continue;
    }

    const existingEntry = existingProjectSkills.get(skill.name);
    const skillParent = resolve(dirname(skill.path));
    if (skillParent !== vendoredRoot) {
      await vendorSkill({
        sourceDir: skill.path,
        projectDir: opts.projectDir,
        name: skill.name,
      });
    }

    if (!skillMap.has(skill.name)) {
      if (existingEntry) {
        skillMap.set(skill.name, {
          name: skill.name,
          source: existingEntry.source,
          scope: 'project',
          ...(existingEntry.ref ? { ref: existingEntry.ref } : {}),
        });
      } else {
        skillMap.set(skill.name, {
          name: skill.name,
          source: 'vendored',
          scope: 'project',
        });
      }
    }
  }

  for (const existingSkill of existingBundle?.skills ?? []) {
    if (existingSkill.scope === 'global' && !skillMap.has(existingSkill.name)) {
      skillMap.set(existingSkill.name, existingSkill);
    }
  }

  const plugins: PluginEntry[] = existingBundle?.plugins ?? [];

  const rawServers = await readMcpConfig(opts.mcpConfigPath);
  const mcps: McpEntry[] = Object.entries(rawServers)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, server]) => rawServerToMcpEntry(name, server));

  const manifest: BundleManifest = {
    version: 1,
    ...(opts.name ? { name: opts.name } : existingBundle?.name ? { name: existingBundle.name } : {}),
    skills: Array.from(skillMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
    plugins,
    mcps,
  };

  await writeBundle(opts.projectDir, manifest);
  return manifest;
}

async function readDotEnvLocal(
  projectDir: string,
): Promise<Record<string, string>> {
  const envPath = join(projectDir, '.env.local');
  let raw: string;
  try {
    raw = await readFile(envPath, 'utf8');
  } catch (err) {
    if (isEnoent(err)) {
      return {};
    }
    throw err;
  }

  const result: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const withoutExport = trimmed.startsWith('export ')
      ? trimmed.slice('export '.length).trim()
      : trimmed;
    const eqIndex = withoutExport.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = withoutExport.slice(0, eqIndex).trim();
    let value = withoutExport.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

function isLocalPathSource(source: string): boolean {
  return (
    source.startsWith('/') ||
    source.startsWith('./') ||
    source.startsWith('../') ||
    source.startsWith('~/')
  );
}

export async function syncProject(opts: SyncOptions): Promise<SyncReport> {
  const liftHome = getLiftHome(opts.liftHome);
  const additive = opts.additive ?? false;
  const allowMissingEnv = opts.allowMissingEnv ?? false;
  const isTTY =
    opts.isTTY ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const processEnv = opts.env ?? process.env;

  const report: SyncReport = {
    ok: true,
    installedSkills: [],
    stashedSkills: [],
    installedMcps: [],
    stashedMcps: [],
    missingPlugins: [],
    missingEnvKeys: [],
    conflicts: [],
    errors: [],
  };

  const bundle = await readBundle(opts.projectDir);

  // 1. Verify required plugins
  const installedPlugins = await scanPlugins(
    opts.pluginsRoot ?? DEFAULT_PLUGINS_ROOT,
  );
  const pluginCheck = verifyRequiredPlugins(bundle.plugins, installedPlugins);
  if (!pluginCheck.ok) {
    report.missingPlugins.push(...pluginCheck.missing);
    report.ok = false;
    report.errors.push(
      `Missing required plugins: ${pluginCheck.missing.join(', ')}. Connect or install them before syncing.`,
    );
  }

  // 2. Sync skills
  const currentSkills = await listSkills({
    projectDir: opts.projectDir,
    geminiHome: opts.geminiHome,
  });
  const currentSkillSet = new Set(
    currentSkills.map((s) => `${s.scope}:${s.name}`),
  );

  for (const skill of bundle.skills) {
    const safeSkillName = validateSkillName(skill.name);
    const targetRoot =
      skill.scope === 'project'
        ? join(opts.projectDir, '.gemini', 'skills')
        : join(opts.geminiHome, 'skills');
    const targetDir = join(targetRoot, safeSkillName);
    const stashDir = getSkillStashPath({
      liftHome,
      name: safeSkillName,
      scope: skill.scope,
      projectDir: opts.projectDir,
    });
    const legacyStashDir = join(liftHome, 'disabled', 'skills', safeSkillName);

    try {
      if (await pathExists(join(targetDir, 'SKILL.md'))) {
        continue;
      }

      if ((await pathExists(stashDir)) || (await pathExists(legacyStashDir))) {
        await toggleSkill({
          name: safeSkillName,
          activeRoot: targetRoot,
          liftHome,
          enable: true,
          scope: skill.scope,
          projectDir: opts.projectDir,
        });
        report.installedSkills.push(safeSkillName);
        continue;
      }

      if (skill.source === 'vendored') {
        const agentFallback = join(
          opts.projectDir,
          '.agent',
          'skills',
          safeSkillName,
        );
        if (await pathExists(join(agentFallback, 'SKILL.md'))) {
          await vendorSkill({
            sourceDir: agentFallback,
            projectDir: opts.projectDir,
            name: safeSkillName,
          });
          report.installedSkills.push(safeSkillName);
        } else {
          report.ok = false;
          report.errors.push(
            `Vendored skill "${safeSkillName}" not found at ${targetDir}`,
          );
        }
        continue;
      }

      if (isLocalPathSource(skill.source)) {
        await installSkillFromLocal({
          sourceDir: resolvePathWithTilde(opts.projectDir, skill.source),
          targetRoot,
          name: safeSkillName,
          scope: skill.scope,
        });
        report.installedSkills.push(safeSkillName);
        continue;
      }

      if (!currentSkillSet.has(`${skill.scope}:${safeSkillName}`)) {
        await installSkillFromGitHub({
          source: skill.source,
          targetRoot,
          ref: skill.ref,
          runner: opts.commandRunner,
          scope: skill.scope,
        });
        report.installedSkills.push(safeSkillName);
      }
    } catch (err) {
      report.ok = false;
      report.errors.push(
        `Failed to sync skill "${safeSkillName}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (!additive) {
    const declaredProjectSkills = new Set(
      bundle.skills
        .filter((s) => s.scope === 'project')
        .map((s) => s.name),
    );
    const refreshedSkills = await listSkills({
      projectDir: opts.projectDir,
      geminiHome: opts.geminiHome,
    });
    for (const skill of refreshedSkills) {
      if (skill.scope !== 'project' || declaredProjectSkills.has(skill.name)) {
        continue;
      }
      try {
        await toggleSkill({
          name: skill.name,
          activeRoot: dirname(skill.path),
          liftHome,
          enable: false,
          scope: 'project',
          projectDir: opts.projectDir,
          overwriteStash: true,
        });
        report.stashedSkills.push(skill.name);
      } catch (err) {
        report.ok = false;
        report.errors.push(
          `Failed to stash extra skill "${skill.name}": ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  // 3. Resolve env and sync MCPs
  const dotEnvLocal = await readDotEnvLocal(opts.projectDir);
  const allSecrets = await readLocalSecrets(liftHome);
  const projectKey = resolve(opts.projectDir);
  const projectSecrets =
    allSecrets[projectKey] ?? allSecrets[opts.projectDir] ?? {};

  const isProjectLocalMcpConfig = isPathInsideOrEqual(
    opts.mcpConfigPath,
    opts.projectDir,
  );
  const previouslyManagedMcps = await getManagedMcpsForProject(
    liftHome,
    opts.projectDir,
  );
  const managedMcpSet = new Set<string>(previouslyManagedMcps);

  for (const mcp of bundle.mcps) {
    const safeMcpName = validateServerName(mcp.name);
    const requiredKeys = mcp.envKeys ?? [];
    const resolvedEnv: Record<string, string> = {};
    let missing: string[] = [];

    for (const key of requiredKeys) {
      const fromProcess = processEnv[key];
      const fromDotEnv = dotEnvLocal[key];
      const fromSecrets = projectSecrets[key];
      const val =
        fromProcess !== undefined
          ? fromProcess
          : fromDotEnv !== undefined
            ? fromDotEnv
            : fromSecrets;
      if (val !== undefined) {
        resolvedEnv[key] = val;
      } else {
        missing.push(key);
      }
    }

    if (missing.length > 0 && isTTY && opts.promptEnv) {
      const prompted = await opts.promptEnv(safeMcpName, missing);
      const newlyResolved: Record<string, string> = {};
      for (const key of missing) {
        if (key in prompted && prompted[key] !== undefined) {
          resolvedEnv[key] = prompted[key];
          newlyResolved[key] = prompted[key];
        }
      }
      if (Object.keys(newlyResolved).length > 0) {
        await writeLocalSecrets(liftHome, projectKey, newlyResolved);
      }
      missing = missing.filter((key) => !(key in resolvedEnv));
    }

    if (missing.length > 0) {
      report.missingEnvKeys.push({ mcp: safeMcpName, keys: missing });
      if (!allowMissingEnv) {
        report.ok = false;
        report.errors.push(
          `Missing environment variables for MCP "${safeMcpName}": ${missing.join(', ')}`,
        );
        continue;
      }
    }

    try {
      const res = await upsertMcpServer(
        opts.mcpConfigPath,
        { ...mcp, name: safeMcpName },
        Object.keys(resolvedEnv).length > 0 ? resolvedEnv : undefined,
      );
      if (res.conflict) {
        report.conflicts.push(safeMcpName);
        report.ok = false;
        report.errors.push(
          `Conflict for MCP "${safeMcpName}": existing configuration differs from bundle`,
        );
      } else {
        report.installedMcps.push(safeMcpName);
        managedMcpSet.add(safeMcpName);
      }
    } catch (err) {
      report.ok = false;
      report.errors.push(
        `Failed to sync MCP "${safeMcpName}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (!additive) {
    const declaredMcps = new Set(bundle.mcps.map((m) => m.name));
    const currentMcps = await readMcpConfig(opts.mcpConfigPath);
    for (const existingName of Object.keys(currentMcps)) {
      if (declaredMcps.has(existingName)) {
        continue;
      }
      if (!isProjectLocalMcpConfig && !managedMcpSet.has(existingName)) {
        continue;
      }
      try {
        await toggleMcpServer(
          opts.mcpConfigPath,
          liftHome,
          existingName,
          false,
        );
        report.stashedMcps.push(existingName);
        managedMcpSet.delete(existingName);
      } catch (err) {
        report.ok = false;
        report.errors.push(
          `Failed to stash extra MCP "${existingName}": ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  await setManagedMcpsForProject(
    liftHome,
    opts.projectDir,
    Array.from(managedMcpSet),
  );

  return report;
}

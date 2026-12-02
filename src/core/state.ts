import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { LiftProfile, LiftRegistry, SavedProjectMeta } from './types.js';

const REGISTRY_FILE = 'registry.json';
const PROFILES_DIR = 'profiles';
const SECRETS_FILE = 'secrets.local.json';

export function getLiftHome(override?: string): string {
  if (override && override.trim().length > 0) {
    return override;
  }
  const envHome = process.env.LIFT_HOME;
  if (envHome && envHome.trim().length > 0) {
    return envHome;
  }
  return join(homedir(), '.lift');
}

function isEnoent(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as NodeJS.ErrnoException).code === 'ENOENT'
  );
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (err) {
    if (isEnoent(err)) {
      return fallback;
    }
    throw err;
  }

  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Malformed JSON in ${filePath}: ${message}`);
  }
}

function isRetryableRenameError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null || !('code' in err)) return false;
  const code = (err as NodeJS.ErrnoException).code;
  return code === 'EPERM' || code === 'EBUSY';
}

export async function atomicWriteJson(
  filePath: string,
  data: unknown,
  mode?: number,
  renameFn: (oldPath: string, newPath: string) => Promise<void> = rename,
): Promise<void> {
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tmpPath = join(
    dir,
    `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const content = `${JSON.stringify(data, null, 2)}\n`;
  try {
    await writeFile(tmpPath, content, { encoding: 'utf8', mode });
    if (mode !== undefined) {
      await chmod(tmpPath, mode);
    }
    const maxRetries = 3;
    for (let attempt = 0; ; attempt++) {
      try {
        await renameFn(tmpPath, filePath);
        break;
      } catch (err) {
        if (attempt < maxRetries && isRetryableRenameError(err)) {
          await new Promise((r) => setTimeout(r, 50));
          continue;
        }
        throw err;
      }
    }
  } catch (err) {
    await unlink(tmpPath).catch(() => {});
    throw err;
  }
}

function validateProfileName(name: string): string {
  const trimmed = name.trim();
  if (
    !trimmed ||
    trimmed.startsWith('.') ||
    trimmed.includes('..') ||
    !/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(trimmed)
  ) {
    throw new Error(
      `Invalid profile name "${name}": must start with alphanumeric/Unicode letter and contain only letters, numbers, ".", "_", or "-"`,
    );
  }
  return trimmed;
}

export async function readRegistry(liftHome: string): Promise<LiftRegistry> {
  const filePath = join(liftHome, REGISTRY_FILE);
  const data = await readJsonFile<Partial<LiftRegistry>>(filePath, { projects: [] });
  const registry: LiftRegistry = {
    projects: Array.isArray(data.projects) ? data.projects : [],
  };
  if (data.projectDetails && typeof data.projectDetails === 'object') {
    registry.projectDetails = data.projectDetails;
  }
  if (Array.isArray(data.dismissedProjects) && data.dismissedProjects.length > 0) {
    registry.dismissedProjects = data.dismissedProjects;
  }
  return registry;
}

export async function registerProject(
  liftHome: string,
  projectPath: string,
): Promise<LiftRegistry> {
  const normalized = resolve(projectPath);
  const registry = await readRegistry(liftHome);
  if (!registry.projects.includes(normalized)) {
    registry.projects.push(normalized);
  }
  if (registry.dismissedProjects) {
    const nextDismissed = registry.dismissedProjects.filter((p) => resolve(p) !== normalized);
    if (nextDismissed.length > 0) {
      registry.dismissedProjects = nextDismissed;
    } else {
      delete registry.dismissedProjects;
    }
  }
  await atomicWriteJson(join(liftHome, REGISTRY_FILE), registry);
  return registry;
}

export async function unregisterProject(
  liftHome: string,
  projectPath: string,
): Promise<LiftRegistry> {
  const normalized = resolve(projectPath);
  const registry = await readRegistry(liftHome);
  registry.projects = registry.projects.filter((p) => resolve(p) !== normalized);
  if (registry.projectDetails) {
    delete registry.projectDetails[normalized];
  }
  const dismissed = new Set((registry.dismissedProjects ?? []).map((p) => resolve(p)));
  dismissed.add(normalized);
  registry.dismissedProjects = Array.from(dismissed);
  await atomicWriteJson(join(liftHome, REGISTRY_FILE), registry);
  return registry;
}

export async function upsertProjectRegistry(
  liftHome: string,
  items: Array<Omit<SavedProjectMeta, 'updatedAt'>>,
): Promise<LiftRegistry> {
  if (items.length === 0) {
    return readRegistry(liftHome);
  }
  const registry = await readRegistry(liftHome);
  const details: Record<string, SavedProjectMeta> = { ...(registry.projectDetails ?? {}) };
  const now = new Date().toISOString();
  let changed = false;

  for (const item of items) {
    const normalized = resolve(item.path);
    if (!registry.projects.includes(normalized)) {
      registry.projects.push(normalized);
      changed = true;
    }
    const prev = details[normalized];
    const nextMeta: SavedProjectMeta = {
      path: normalized,
      name: item.name,
      ...(prev?.customName ? { customName: prev.customName } : {}),
      hasProjectConfig: item.hasProjectConfig,
      inheritsGlobal: item.inheritsGlobal,
      detectedDirs: item.detectedDirs,
      source: item.source,
      updatedAt: now,
    };
    if (
      !prev ||
      prev.name !== nextMeta.name ||
      prev.hasProjectConfig !== nextMeta.hasProjectConfig ||
      prev.inheritsGlobal !== nextMeta.inheritsGlobal ||
      prev.source !== nextMeta.source ||
      JSON.stringify(prev.detectedDirs) !== JSON.stringify(nextMeta.detectedDirs)
    ) {
      details[normalized] = nextMeta;
      changed = true;
    }
  }

  if (changed) {
    registry.projectDetails = details;
    await atomicWriteJson(join(liftHome, REGISTRY_FILE), registry);
  }
  return registry;
}

export async function renameProject(
  liftHome: string,
  projectPath: string,
  customName: string,
): Promise<LiftRegistry> {
  const normalized = resolve(projectPath);
  const trimmed = customName.trim();
  const registry = await readRegistry(liftHome);
  if (!registry.projects.includes(normalized)) {
    registry.projects.push(normalized);
  }
  const details: Record<string, SavedProjectMeta> = { ...(registry.projectDetails ?? {}) };
  const existing = details[normalized];
  const nextMeta: SavedProjectMeta = {
    path: normalized,
    name: trimmed || existing?.name || normalized,
    hasProjectConfig: existing?.hasProjectConfig ?? false,
    inheritsGlobal: existing?.inheritsGlobal ?? true,
    detectedDirs: existing?.detectedDirs ?? [],
    source: existing?.source ?? 'registered',
    updatedAt: new Date().toISOString(),
  };
  if (trimmed) {
    nextMeta.customName = trimmed;
  } else {
    delete nextMeta.customName;
  }
  details[normalized] = nextMeta;
  registry.projectDetails = details;
  await atomicWriteJson(join(liftHome, REGISTRY_FILE), registry);
  return registry;
}

export async function saveProfile(
  liftHome: string,
  profile: LiftProfile,
): Promise<void> {
  const safeName = validateProfileName(profile.name);
  const filePath = join(liftHome, PROFILES_DIR, `${safeName}.json`);
  await atomicWriteJson(filePath, { ...profile, name: safeName });
}

export async function loadProfile(
  liftHome: string,
  name: string,
): Promise<LiftProfile> {
  const safeName = validateProfileName(name);
  const filePath = join(liftHome, PROFILES_DIR, `${safeName}.json`);
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (err) {
    if (isEnoent(err)) {
      throw new Error(`Profile "${safeName}" not found at ${filePath}`);
    }
    throw err;
  }

  try {
    return JSON.parse(raw) as LiftProfile;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Malformed JSON in profile "${safeName}" (${filePath}): ${message}`);
  }
}

const MANAGED_MCPS_FILE = 'managed-mcps.json';

export async function readLocalSecrets(
  liftHome: string,
): Promise<Record<string, Record<string, string>>> {
  const filePath = join(liftHome, SECRETS_FILE);
  const data = await readJsonFile<Record<string, Record<string, string>>>(
    filePath,
    {},
  );
  return data && typeof data === 'object' ? data : {};
}

export async function writeLocalSecrets(
  liftHome: string,
  projectKey: string,
  env: Record<string, string>,
): Promise<void> {
  const filePath = join(liftHome, SECRETS_FILE);
  const current = await readLocalSecrets(liftHome);
  const existingForProject = current[projectKey] ?? {};
  const next: Record<string, Record<string, string>> = {
    ...current,
    [projectKey]: {
      ...existingForProject,
      ...env,
    },
  };
  await atomicWriteJson(filePath, next, 0o600);
}

export async function readManagedMcps(
  liftHome: string,
): Promise<Record<string, string[]>> {
  const filePath = join(liftHome, MANAGED_MCPS_FILE);
  const data = await readJsonFile<Record<string, unknown>>(filePath, {});
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return {};
  }
  const result: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      result[key] = value.filter((item): item is string => typeof item === 'string');
    }
  }
  return result;
}

export async function getManagedMcpsForProject(
  liftHome: string,
  projectDir: string,
): Promise<string[]> {
  const all = await readManagedMcps(liftHome);
  const key = resolve(projectDir);
  return all[key] ?? all[projectDir] ?? [];
}

export async function setManagedMcpsForProject(
  liftHome: string,
  projectDir: string,
  mcpNames: string[],
): Promise<void> {
  const filePath = join(liftHome, MANAGED_MCPS_FILE);
  const current = await readManagedMcps(liftHome);
  const key = resolve(projectDir);
  const unique = Array.from(new Set(mcpNames)).sort();
  const next: Record<string, string[]> = {
    ...current,
    [key]: unique,
  };
  await atomicWriteJson(filePath, next);
}

export async function addManagedMcpForProject(
  liftHome: string,
  projectDir: string,
  mcpName: string,
): Promise<void> {
  const existing = await getManagedMcpsForProject(liftHome, projectDir);
  await setManagedMcpsForProject(liftHome, projectDir, [...existing, mcpName]);
}

export async function removeManagedMcpForProject(
  liftHome: string,
  projectDir: string,
  mcpName: string,
): Promise<void> {
  const existing = await getManagedMcpsForProject(liftHome, projectDir);
  await setManagedMcpsForProject(
    liftHome,
    projectDir,
    existing.filter((name) => name !== mcpName),
  );
}

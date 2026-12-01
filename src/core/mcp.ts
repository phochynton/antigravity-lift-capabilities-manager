import {
  copyFile,
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { McpEntry } from './types.js';

export interface RawMcpServer {
  command?: string;
  args?: string[];
  url?: string;
  serverUrl?: string;
  type?: string;
  transport?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  disabled?: boolean;
  [key: string]: unknown;
}

interface ParsedMcpFile {
  exists: boolean;
  root: Record<string, unknown>;
  usesMcpServersWrapper: boolean;
  servers: Record<string, RawMcpServer>;
}

const DISABLED_MCPS_SUBDIR = join('disabled', 'mcps');

function isEnoent(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as NodeJS.ErrnoException).code === 'ENOENT'
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateServerName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed)) {
    throw new Error(
      `Invalid MCP server name "${name}": must start with alphanumeric and contain only letters, numbers, ".", "_", or "-"`,
    );
  }
  return trimmed;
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

async function createBackupIfExists(configPath: string): Promise<void> {
  try {
    await copyFile(configPath, `${configPath}.bak`);
  } catch (err) {
    if (!isEnoent(err)) {
      throw err;
    }
  }
}

async function readParsedMcpFile(configPath: string): Promise<ParsedMcpFile> {
  let raw: string;
  try {
    raw = await readFile(configPath, 'utf8');
  } catch (err) {
    if (isEnoent(err)) {
      return {
        exists: false,
        root: { mcpServers: {} },
        usesMcpServersWrapper: true,
        servers: {},
      };
    }
    throw err;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Malformed JSON in MCP config ${configPath}: ${message}`);
  }

  if (!isPlainObject(parsed)) {
    throw new Error(
      `Invalid MCP config in ${configPath}: expected top-level JSON object`,
    );
  }

  if ('mcpServers' in parsed) {
    if (!isPlainObject(parsed.mcpServers)) {
      throw new Error(
        `Invalid MCP config in ${configPath}: "mcpServers" must be an object`,
      );
    }
    return {
      exists: true,
      root: parsed,
      usesMcpServersWrapper: true,
      servers: { ...(parsed.mcpServers as Record<string, RawMcpServer>) },
    };
  }

  const values = Object.values(parsed);
  const looksLikeFlatServerMap =
    values.length > 0 &&
    values.every(
      (v) =>
        isPlainObject(v) &&
        ('command' in v || 'url' in v || 'serverUrl' in v),
    );

  if (looksLikeFlatServerMap) {
    return {
      exists: true,
      root: parsed,
      usesMcpServersWrapper: false,
      servers: { ...(parsed as Record<string, RawMcpServer>) },
    };
  }

  return {
    exists: true,
    root: parsed,
    usesMcpServersWrapper: true,
    servers: {},
  };
}

async function writeMcpFile(
  configPath: string,
  parsed: ParsedMcpFile,
  servers: Record<string, RawMcpServer>,
): Promise<void> {
  if (parsed.exists) {
    await createBackupIfExists(configPath);
  }

  const nextRoot = parsed.usesMcpServersWrapper
    ? { ...parsed.root, mcpServers: servers }
    : servers;

  await atomicWriteJson(configPath, nextRoot);
}

function hasCollision(existing: RawMcpServer, entry: McpEntry): boolean {
  const existingUrl = existing.url ?? existing.serverUrl;

  if (entry.command !== undefined) {
    if (existing.command !== entry.command) {
      return true;
    }
    if (
      entry.args !== undefined &&
      JSON.stringify(existing.args ?? []) !== JSON.stringify(entry.args)
    ) {
      return true;
    }
  } else if (existing.command !== undefined && entry.url !== undefined) {
    return true;
  }

  if (entry.url !== undefined) {
    if (existingUrl !== entry.url) {
      return true;
    }
  } else if (existingUrl !== undefined && entry.command !== undefined) {
    return true;
  }

  return false;
}

function buildRawServer(
  entry: McpEntry,
  envValues?: Record<string, string>,
  existing?: RawMcpServer,
): RawMcpServer {
  const server: RawMcpServer = existing ? { ...existing } : {};

  if (entry.command !== undefined) {
    server.command = entry.command;
    if (entry.args !== undefined) {
      server.args = [...entry.args];
    }
  }

  if (entry.url !== undefined) {
    server.url = entry.url;
    if (entry.transport !== 'stdio') {
      server.type = entry.transport;
    }
  }

  if (envValues) {
    const picked: Record<string, string> = {};
    if (entry.envKeys && entry.envKeys.length > 0) {
      for (const key of entry.envKeys) {
        if (key in envValues) {
          picked[key] = envValues[key];
        }
      }
    } else {
      Object.assign(picked, envValues);
    }

    const mergedEnv = { ...(existing?.env ?? {}), ...picked };
    if (Object.keys(mergedEnv).length > 0) {
      server.env = mergedEnv;
    }
  }

  return server;
}

export async function readMcpConfig(
  configPath: string,
): Promise<Record<string, RawMcpServer>> {
  const parsed = await readParsedMcpFile(configPath);
  return parsed.servers;
}

export async function upsertMcpServer(
  configPath: string,
  entry: McpEntry,
  envValues?: Record<string, string>,
): Promise<{ conflict?: boolean }> {
  const safeName = validateServerName(entry.name);
  const parsed = await readParsedMcpFile(configPath);
  const existing = parsed.servers[safeName];

  if (existing && hasCollision(existing, entry)) {
    return { conflict: true };
  }

  parsed.servers[safeName] = buildRawServer(entry, envValues, existing);
  await writeMcpFile(configPath, parsed, parsed.servers);
  return { conflict: false };
}

export async function toggleMcpServer(
  configPath: string,
  liftHome: string,
  name: string,
  enable: boolean,
): Promise<void> {
  const safeName = validateServerName(name);
  const stashPath = join(liftHome, DISABLED_MCPS_SUBDIR, `${safeName}.json`);

  if (!enable) {
    const parsed = await readParsedMcpFile(configPath);
    const activeServer = parsed.servers[name];

    if (!activeServer) {
      try {
        await readFile(stashPath, 'utf8');
        return;
      } catch (err) {
        if (isEnoent(err)) {
          throw new Error(`MCP server "${name}" not found in ${configPath}`);
        }
        throw err;
      }
    }

    await atomicWriteJson(stashPath, { name, configPath, server: activeServer });
    delete parsed.servers[name];
    await writeMcpFile(configPath, parsed, parsed.servers);
    return;
  }

  let stashRaw: string;
  try {
    stashRaw = await readFile(stashPath, 'utf8');
  } catch (err) {
    if (isEnoent(err)) {
      const parsed = await readParsedMcpFile(configPath);
      if (parsed.servers[name]) {
        return;
      }
      throw new Error(
        `Disabled MCP server "${name}" not found in ${stashPath}`,
      );
    }
    throw err;
  }

  let stashed: unknown;
  try {
    stashed = JSON.parse(stashRaw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Malformed JSON in stashed MCP ${stashPath}: ${message}`);
  }

  if (!isPlainObject(stashed)) {
    throw new Error(`Invalid stashed MCP entry in ${stashPath}`);
  }

  const serverToRestore = (
    isPlainObject(stashed.server) ? stashed.server : stashed
  ) as RawMcpServer;
  const targetConfigPath =
    typeof stashed.configPath === 'string' && stashed.configPath.trim().length > 0
      ? stashed.configPath
      : configPath;

  const parsed = await readParsedMcpFile(targetConfigPath);
  parsed.servers[name] = serverToRestore;
  await writeMcpFile(targetConfigPath, parsed, parsed.servers);
  await unlink(stashPath);
}

export async function removeMcpServer(
  configPath: string,
  liftHome: string,
  name: string,
): Promise<void> {
  const safeName = validateServerName(name);
  const stashPath = join(liftHome, DISABLED_MCPS_SUBDIR, `${safeName}.json`);

  let removed = false;

  try {
    const stashRaw = await readFile(stashPath, 'utf8');
    const stashed = JSON.parse(stashRaw) as { configPath?: string };
    if (typeof stashed?.configPath === 'string' && stashed.configPath.trim()) {
      configPath = stashed.configPath.trim();
    }
    await unlink(stashPath);
    removed = true;
  } catch (err) {
    if (!isEnoent(err)) {
      throw err;
    }
  }

  const parsed = await readParsedMcpFile(configPath);
  if (name in parsed.servers) {
    delete parsed.servers[name];
    await writeMcpFile(configPath, parsed, parsed.servers);
    removed = true;
  } else if (safeName !== name && safeName in parsed.servers) {
    delete parsed.servers[safeName];
    await writeMcpFile(configPath, parsed, parsed.servers);
    removed = true;
  }

  if (!removed) {
    throw new Error(`MCP server "${name}" not found`);
  }
}

export async function moveMcpServer(opts: {
  name: string;
  sourceConfigPath: string;
  targetConfigPath: string;
}): Promise<void> {
  const safeName = validateServerName(opts.name);
  if (opts.sourceConfigPath.startsWith('/opt/antigravity/')) {
    throw new Error('Cannot move read-only system plugin MCP server');
  }
  const sourceParsed = await readParsedMcpFile(opts.sourceConfigPath);
  const key = safeName in sourceParsed.servers ? safeName : opts.name;
  const entry = sourceParsed.servers[key];
  if (!entry) {
    throw new Error(`MCP server "${opts.name}" not found in ${opts.sourceConfigPath}`);
  }

  const targetParsed = await readParsedMcpFile(opts.targetConfigPath);
  if (key in targetParsed.servers || safeName in targetParsed.servers) {
    throw new Error(`MCP server "${opts.name}" already exists in ${opts.targetConfigPath}`);
  }

  targetParsed.servers[key] = entry;
  await writeMcpFile(opts.targetConfigPath, targetParsed, targetParsed.servers);

  delete sourceParsed.servers[key];
  await writeMcpFile(opts.sourceConfigPath, sourceParsed, sourceParsed.servers);
}

export function resolveMcpConfigPaths(
  geminiHome: string,
  projectDir?: string,
): string[] {
  const paths: string[] = [];
  if (projectDir) {
    paths.push(join(projectDir, '.agents', 'mcp_config.json'));
    paths.push(join(projectDir, '.mcp.json'));
  }
  paths.push(join(geminiHome, 'antigravity', 'mcp_config.json'));
  paths.push(join(geminiHome, 'antigravity-cli', 'mcp_config.json'));
  paths.push(join(geminiHome, 'config', 'mcp_config.json'));
  paths.push(join(geminiHome, 'mcp_config.json'));
  return paths;
}

export async function readMergedMcpConfig(
  paths: string[],
): Promise<Record<string, RawMcpServer>> {
  const merged: Record<string, RawMcpServer> = {};
  // Read in reverse priority so higher-priority paths (e.g. project) override global
  for (const configPath of [...paths].reverse()) {
    try {
      const entries = await readMcpConfig(configPath);
      Object.assign(merged, entries);
    } catch {
      // Skip malformed/unreadable optional config paths
    }
  }
  return merged;
}

export async function readMergedMcpConfigWithSource(
  paths: string[],
): Promise<Record<string, { server: RawMcpServer; configPath: string }>> {
  const merged: Record<string, { server: RawMcpServer; configPath: string }> = {};
  for (const configPath of [...paths].reverse()) {
    try {
      const entries = await readMcpConfig(configPath);
      for (const [name, server] of Object.entries(entries)) {
        merged[name] = { server, configPath };
      }
    } catch {
      // Skip malformed/unreadable optional config paths
    }
  }
  return merged;
}


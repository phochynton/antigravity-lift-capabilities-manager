// sidecars/panel/src/backend.ts
import { createHash } from "node:crypto";
import { existsSync as existsSync8 } from "node:fs";
import { mkdir as mkdir8, readdir as readdir5, readFile as readFile11, rename as rename7, rm as rm5, stat as stat7, writeFile as writeFile10 } from "node:fs/promises";
import { homedir as homedir9 } from "node:os";
import { dirname as dirname10, join as join15, resolve as resolve9 } from "node:path";
import { fileURLToPath, pathToFileURL as pathToFileURL2 } from "node:url";

// src/core/budget.ts
var DEFAULT_CONTEXT_WINDOW_TOKENS = 2e4;
var DEFAULT_MCP_BASELINE_TOKENS = 500;
var DEFAULT_MCP_LAZY_TOOL_TOKENS = 15;
var SKILL_PROMPT_OVERHEAD_TOKENS = 15;
var CJK_CHAR_REGEX = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g;
function estimateTokens(text) {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  const cjkMatches = trimmed.match(CJK_CHAR_REGEX);
  const cjkChars = cjkMatches ? cjkMatches.length : 0;
  const nonCjkChars = trimmed.length - cjkChars;
  return Math.ceil(nonCjkChars / 4 + cjkChars / 1.5);
}
function estimateSkillTokens(skill) {
  if (skill.enabled === false) {
    return 0;
  }
  const mode = skill.invocationMode ?? "auto";
  if (mode !== "auto") {
    return 0;
  }
  const text = `${skill.name} ${skill.description ?? ""}`.trim();
  return estimateTokens(text) + SKILL_PROMPT_OVERHEAD_TOKENS;
}
function estimateMcpTokens(mcp) {
  if (!mcp.enabled) {
    return 0;
  }
  if (Array.isArray(mcp.tools) && mcp.tools.length > 0) {
    const toolNames = mcp.tools.map((t) => t.name).join(" ");
    return estimateTokens(`${mcp.name ?? ""} ${toolNames}`) + 10;
  }
  if (typeof mcp.toolCount === "number" && mcp.toolCount > 0) {
    return 10 + mcp.toolCount * DEFAULT_MCP_LAZY_TOOL_TOKENS;
  }
  return DEFAULT_MCP_BASELINE_TOKENS;
}
function estimateMcpSpecTokens(mcp) {
  if (!mcp.enabled || !Array.isArray(mcp.tools) || mcp.tools.length === 0) {
    return void 0;
  }
  const header = estimateTokens(mcp.name ?? "") + 10;
  let total = 0;
  for (const tool of mcp.tools) {
    const schemaStr = tool.inputSchema !== void 0 ? JSON.stringify(tool.inputSchema) : "";
    total += estimateTokens(`${tool.name} ${tool.description ?? ""} ${schemaStr}`) + 10;
  }
  return header + total;
}
function roundPct(value) {
  return Math.round(value * 10) / 10;
}
function buildContextBudget(input) {
  const windowTokens = input.windowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS;
  const rawItems = [];
  for (const skill of input.skills) {
    const tokens = estimateSkillTokens(skill);
    if (tokens > 0) {
      rawItems.push({
        kind: "skill",
        name: skill.name,
        scope: skill.scope,
        tokens,
        estimated: false,
        ...skill.pluginName ? { pluginName: skill.pluginName } : {},
        ...typeof skill.expandedTokens === "number" ? { expandedTokens: skill.expandedTokens } : {}
      });
    }
  }
  for (const mcp of input.mcps) {
    const tokens = estimateMcpTokens(mcp);
    if (tokens > 0) {
      const hasKnownTools = Array.isArray(mcp.tools) && mcp.tools.length > 0;
      const specTokens = estimateMcpSpecTokens(mcp);
      rawItems.push({
        kind: "mcp",
        name: mcp.name ?? "mcp",
        scope: mcp.scope,
        tokens,
        estimated: !hasKnownTools,
        ...mcp.pluginName ? { pluginName: mcp.pluginName } : {},
        ...typeof specTokens === "number" ? { specTokens } : {}
      });
    }
  }
  const totalTokens = rawItems.reduce((sum, item) => sum + item.tokens, 0);
  const breakdown = rawItems.map((item) => ({
    ...item,
    percentOfTotal: totalTokens > 0 ? roundPct(item.tokens / totalTokens * 100) : 0,
    percentOfWindow: windowTokens > 0 ? roundPct(item.tokens / windowTokens * 100) : 0
  })).sort((a, b) => {
    if (b.tokens !== a.tokens) return b.tokens - a.tokens;
    return a.name.localeCompare(b.name);
  });
  return {
    totalTokens,
    windowTokens,
    windowPercent: windowTokens > 0 ? roundPct(totalTokens / windowTokens * 100) : 0,
    breakdown
  };
}

// src/core/bundle.ts
import { mkdir as mkdir5, readFile as readFile5, rename as rename5, stat as stat3, unlink as unlink3, writeFile as writeFile5 } from "node:fs/promises";
import { homedir as homedir3 } from "node:os";
import { dirname as dirname6, isAbsolute as isAbsolute2, join as join6, resolve as resolve5, sep as sep3 } from "node:path";

// src/core/mcp.ts
import {
  copyFile,
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile
} from "node:fs/promises";
import { dirname, join } from "node:path";
var DISABLED_MCPS_SUBDIR = join("disabled", "mcps");
function isEnoent(err) {
  return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function validateServerName(name) {
  const trimmed = name.trim();
  if (!trimmed || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed)) {
    throw new Error(
      `Invalid MCP server name "${name}": must start with alphanumeric and contain only letters, numbers, ".", "_", or "-"`
    );
  }
  return trimmed;
}
async function atomicWriteJson(filePath, data) {
  const dir = dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tmpPath = join(
    dir,
    `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const content = `${JSON.stringify(data, null, 2)}
`;
  try {
    await writeFile(tmpPath, content, "utf8");
    await rename(tmpPath, filePath);
  } catch (err) {
    await unlink(tmpPath).catch(() => {
    });
    throw err;
  }
}
async function createBackupIfExists(configPath) {
  try {
    await copyFile(configPath, `${configPath}.bak`);
  } catch (err) {
    if (!isEnoent(err)) {
      throw err;
    }
  }
}
async function readParsedMcpFile(configPath) {
  let raw;
  try {
    raw = await readFile(configPath, "utf8");
  } catch (err) {
    if (isEnoent(err)) {
      return {
        exists: false,
        root: { mcpServers: {} },
        usesMcpServersWrapper: true,
        servers: {}
      };
    }
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Malformed JSON in MCP config ${configPath}: ${message}`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error(
      `Invalid MCP config in ${configPath}: expected top-level JSON object`
    );
  }
  if ("mcpServers" in parsed) {
    if (!isPlainObject(parsed.mcpServers)) {
      throw new Error(
        `Invalid MCP config in ${configPath}: "mcpServers" must be an object`
      );
    }
    return {
      exists: true,
      root: parsed,
      usesMcpServersWrapper: true,
      servers: { ...parsed.mcpServers }
    };
  }
  const values = Object.values(parsed);
  const looksLikeFlatServerMap = values.length > 0 && values.every(
    (v) => isPlainObject(v) && ("command" in v || "url" in v || "serverUrl" in v)
  );
  if (looksLikeFlatServerMap) {
    return {
      exists: true,
      root: parsed,
      usesMcpServersWrapper: false,
      servers: { ...parsed }
    };
  }
  return {
    exists: true,
    root: parsed,
    usesMcpServersWrapper: true,
    servers: {}
  };
}
async function writeMcpFile(configPath, parsed, servers) {
  if (parsed.exists) {
    await createBackupIfExists(configPath);
  }
  const nextRoot = parsed.usesMcpServersWrapper ? { ...parsed.root, mcpServers: servers } : servers;
  await atomicWriteJson(configPath, nextRoot);
}
function hasCollision(existing, entry) {
  const existingUrl = existing.url ?? existing.serverUrl;
  if (entry.command !== void 0) {
    if (existing.command !== entry.command) {
      return true;
    }
    if (entry.args !== void 0 && JSON.stringify(existing.args ?? []) !== JSON.stringify(entry.args)) {
      return true;
    }
  } else if (existing.command !== void 0 && entry.url !== void 0) {
    return true;
  }
  if (entry.url !== void 0) {
    if (existingUrl !== entry.url) {
      return true;
    }
  } else if (existingUrl !== void 0 && entry.command !== void 0) {
    return true;
  }
  return false;
}
function buildRawServer(entry, envValues, existing) {
  const server = existing ? { ...existing } : {};
  if (entry.command !== void 0) {
    server.command = entry.command;
    if (entry.args !== void 0) {
      server.args = [...entry.args];
    }
  }
  if (entry.url !== void 0) {
    server.url = entry.url;
    if (entry.transport !== "stdio") {
      server.type = entry.transport;
    }
  }
  if (envValues) {
    const picked = {};
    if (entry.envKeys && entry.envKeys.length > 0) {
      for (const key of entry.envKeys) {
        if (key in envValues) {
          picked[key] = envValues[key];
        }
      }
    } else {
      Object.assign(picked, envValues);
    }
    const mergedEnv = { ...existing?.env ?? {}, ...picked };
    if (Object.keys(mergedEnv).length > 0) {
      server.env = mergedEnv;
    }
  }
  return server;
}
async function readMcpConfig(configPath) {
  const parsed = await readParsedMcpFile(configPath);
  return parsed.servers;
}
async function upsertMcpServer(configPath, entry, envValues, opts) {
  const safeName = validateServerName(entry.name);
  const parsed = await readParsedMcpFile(configPath);
  const existing = parsed.servers[safeName];
  if (existing && !opts?.overwrite && hasCollision(existing, entry)) {
    return { conflict: true };
  }
  parsed.servers[safeName] = buildRawServer(entry, envValues, existing);
  await writeMcpFile(configPath, parsed, parsed.servers);
  return { conflict: false };
}
async function toggleMcpServer(configPath, liftHome, name, enable) {
  const safeName = validateServerName(name);
  const stashPath = join(liftHome, DISABLED_MCPS_SUBDIR, `${safeName}.json`);
  if (!enable) {
    const parsed2 = await readParsedMcpFile(configPath);
    const activeServer = parsed2.servers[name];
    if (!activeServer) {
      try {
        await readFile(stashPath, "utf8");
        return;
      } catch (err) {
        if (isEnoent(err)) {
          throw new Error(`MCP server "${name}" not found in ${configPath}`);
        }
        throw err;
      }
    }
    await atomicWriteJson(stashPath, { name, configPath, server: activeServer });
    delete parsed2.servers[name];
    await writeMcpFile(configPath, parsed2, parsed2.servers);
    return;
  }
  let stashRaw;
  try {
    stashRaw = await readFile(stashPath, "utf8");
  } catch (err) {
    if (isEnoent(err)) {
      const parsed2 = await readParsedMcpFile(configPath);
      if (parsed2.servers[name]) {
        return;
      }
      throw new Error(
        `Disabled MCP server "${name}" not found in ${stashPath}`
      );
    }
    throw err;
  }
  let stashed;
  try {
    stashed = JSON.parse(stashRaw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Malformed JSON in stashed MCP ${stashPath}: ${message}`);
  }
  if (!isPlainObject(stashed)) {
    throw new Error(`Invalid stashed MCP entry in ${stashPath}`);
  }
  const serverToRestore = isPlainObject(stashed.server) ? stashed.server : stashed;
  const targetConfigPath = typeof stashed.configPath === "string" && stashed.configPath.trim().length > 0 ? stashed.configPath : configPath;
  const parsed = await readParsedMcpFile(targetConfigPath);
  parsed.servers[name] = serverToRestore;
  await writeMcpFile(targetConfigPath, parsed, parsed.servers);
  await unlink(stashPath);
}
async function removeMcpServer(configPath, liftHome, name) {
  const safeName = validateServerName(name);
  const stashPath = join(liftHome, DISABLED_MCPS_SUBDIR, `${safeName}.json`);
  let removed = false;
  try {
    const stashRaw = await readFile(stashPath, "utf8");
    const stashed = JSON.parse(stashRaw);
    if (typeof stashed?.configPath === "string" && stashed.configPath.trim()) {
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
async function moveMcpServer(opts) {
  const safeName = validateServerName(opts.name);
  if (opts.sourceConfigPath.startsWith("/opt/antigravity/")) {
    throw new Error("Cannot move read-only system plugin MCP server");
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
function resolveMcpConfigPaths(geminiHome, _projectDir, envMcpConfigPath) {
  const paths = [join(geminiHome, "config", "mcp_config.json")];
  if (envMcpConfigPath && envMcpConfigPath.trim()) {
    const trimmed = envMcpConfigPath.trim();
    if (!paths.includes(trimmed)) {
      paths.push(trimmed);
    }
  }
  return paths;
}
async function readMergedMcpConfigWithSource(paths) {
  const merged = {};
  for (const configPath of [...paths].reverse()) {
    try {
      const entries = await readMcpConfig(configPath);
      for (const [name, server] of Object.entries(entries)) {
        merged[name] = { server, configPath };
      }
    } catch {
    }
  }
  return merged;
}

// src/core/plugins.ts
import { execFile } from "node:child_process";
import { cp, mkdir as mkdir2, mkdtemp, readdir, readFile as readFile2, rename as rename2, rm, stat, writeFile as writeFile2 } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename as basename2, dirname as dirname3, join as join3, resolve as resolve2 } from "node:path";

// src/core/guard.ts
import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname as dirname2, join as join2, relative, resolve, sep } from "node:path";
var PluginHooksConfirmationError = class extends Error {
  code = "NEEDS_CONFIRM_HOOKS";
  hookFiles;
  constructor(hookFiles, message) {
    super(
      message ?? `Plugin contains hook files requiring explicit confirmation: ${hookFiles.join(", ")}`
    );
    this.name = "PluginHooksConfirmationError";
    this.hookFiles = hookFiles;
  }
};
function isPluginHooksConfirmationError(err) {
  return err instanceof PluginHooksConfirmationError || typeof err === "object" && err !== null && "code" in err && err.code === "NEEDS_CONFIRM_HOOKS" && "hookFiles" in err && Array.isArray(err.hookFiles);
}
var SENSITIVE_EXACT_SEGMENTS = /* @__PURE__ */ new Set([
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  ".git",
  ".npmrc",
  ".netrc",
  ".pypirc",
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
  "id_dsa",
  "authorized_keys"
]);
function isAlwaysSensitiveSegment(segment) {
  const lower = segment.toLowerCase();
  if (SENSITIVE_EXACT_SEGMENTS.has(lower)) {
    return true;
  }
  if (lower === ".env" || lower.startsWith(".env.")) {
    return true;
  }
  return false;
}
function isHookSegment(segment) {
  const lower = segment.toLowerCase();
  return lower === "hooks" || lower === "hooks.json";
}
function normalizeForCompare(p) {
  let normalized = resolve(p);
  if (normalized.length > 1 && (normalized.endsWith("/") || normalized.endsWith("\\"))) {
    if (!/^[A-Za-z]:[\\/]$/.test(normalized)) {
      normalized = normalized.slice(0, -1);
    }
  }
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}
function isPathInside(target, root) {
  const t = normalizeForCompare(target);
  const r = normalizeForCompare(root);
  if (t === r) return true;
  const prefix = r.endsWith(sep) ? r : `${r}${sep}`;
  return t.startsWith(prefix);
}
function isStrictlyInside(target, root) {
  const t = normalizeForCompare(target);
  const r = normalizeForCompare(root);
  if (t === r) return false;
  const prefix = r.endsWith(sep) ? r : `${r}${sep}`;
  return t.startsWith(prefix);
}
function isUnderOptAntigravity(p) {
  const forward = p.replace(/\\/g, "/").toLowerCase();
  return forward === "/opt/antigravity" || forward.startsWith("/opt/antigravity/") || /^[a-z]:\/opt\/antigravity(\/|$)/.test(forward);
}
function isEnoent2(err) {
  return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}
function canonicalizeNearestAncestor(inputPath) {
  const resolved = resolve(inputPath);
  const tail = [];
  let current = resolved;
  while (true) {
    try {
      lstatSync(current);
      let realCurrent;
      try {
        realCurrent = realpathSync(current);
      } catch (err) {
        if (isEnoent2(err)) {
          throw new Error(`Refusing broken symlink in path: ${current}`);
        }
        throw err;
      }
      return tail.length > 0 ? join2(realCurrent, ...tail.reverse()) : realCurrent;
    } catch (err) {
      if (!isEnoent2(err)) {
        throw err;
      }
      const parent = dirname2(current);
      if (parent === current) {
        return resolved;
      }
      tail.push(basename(current));
      current = parent;
    }
  }
}
function splitSegments(relPath) {
  return relPath.split(/[\\/]+/).filter((s) => s.length > 0 && s !== ".");
}
function assertSafeTargetPath(targetPath, allowedRoots, opts) {
  if (!allowedRoots || allowedRoots.length === 0) {
    throw new Error("allowedRoots must contain at least one root directory");
  }
  const resolvedTarget = resolve(targetPath);
  if (isUnderOptAntigravity(targetPath) || isUnderOptAntigravity(resolvedTarget)) {
    throw new Error(`Refusing write to read-only Antigravity path: ${targetPath}`);
  }
  const canonicalTarget = canonicalizeNearestAncestor(resolvedTarget);
  if (isUnderOptAntigravity(canonicalTarget)) {
    throw new Error(`Refusing write to read-only Antigravity path: ${targetPath}`);
  }
  const canonicalRoots = allowedRoots.map((r) => canonicalizeNearestAncestor(r));
  let matchedRoot = null;
  for (const root of canonicalRoots) {
    if (isPathInside(canonicalTarget, root)) {
      if (!matchedRoot || root.length > matchedRoot.length) {
        matchedRoot = root;
      }
    }
  }
  if (!matchedRoot) {
    throw new Error(`Target path escapes allowed roots: ${targetPath}`);
  }
  const relFromRoot = relative(matchedRoot, canonicalTarget);
  const segments = splitSegments(relFromRoot);
  let hasHook = false;
  for (const seg of segments) {
    if (isAlwaysSensitiveSegment(seg)) {
      throw new Error(`Refusing sensitive path segment "${seg}" in ${targetPath}`);
    }
    if (isHookSegment(seg)) {
      hasHook = true;
    }
  }
  if (hasHook) {
    const relPosix = segments.join("/");
    if (!opts?.allowPluginHooks) {
      throw new PluginHooksConfirmationError([relPosix]);
    }
    if (!opts.pluginTargetRoot) {
      throw new Error(
        `Plugin hooks require pluginTargetRoot to be specified: ${targetPath}`
      );
    }
    const canonicalPluginRoot = canonicalizeNearestAncestor(opts.pluginTargetRoot);
    if (isUnderOptAntigravity(canonicalPluginRoot)) {
      throw new Error(
        `Refusing plugin hooks under read-only Antigravity path: ${targetPath}`
      );
    }
    const forwardTarget = canonicalTarget.replace(/\\/g, "/").toLowerCase();
    if (/\/\.gemini\/config\/(hooks\.json|hooks(\/|$))/.test(forwardTarget)) {
      throw new Error(
        `Refusing plugin hooks directly inside host .gemini/config/: ${targetPath}`
      );
    }
    if (!isStrictlyInside(canonicalTarget, canonicalPluginRoot)) {
      throw new Error(
        `Plugin hooks are only permitted strictly inside pluginTargetRoot: ${targetPath}`
      );
    }
  }
  return canonicalTarget;
}
function assertSafeWriteDestination(targetPath, allowedRoots, opts) {
  const resolvedTarget = resolve(targetPath);
  try {
    const st = lstatSync(resolvedTarget);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing to write to symlink destination: ${targetPath}`);
    }
  } catch (err) {
    if (!isEnoent2(err)) {
      throw err;
    }
  }
  return assertSafeTargetPath(resolvedTarget, allowedRoots, opts);
}
function assertSafeDirectoryTree(srcDir, destRoot, allowedRoots, opts) {
  assertSafeWriteDestination(destRoot, allowedRoots, opts);
  const resolvedSrc = resolve(srcDir);
  let realSrcRoot;
  try {
    realSrcRoot = realpathSync(resolvedSrc);
  } catch {
    throw new Error(`Source directory does not exist: ${srcDir}`);
  }
  if (!statSync(realSrcRoot).isDirectory()) {
    throw new Error(`Source path is not a directory: ${srcDir}`);
  }
  const hookFilesSet = /* @__PURE__ */ new Set();
  const ancestors = /* @__PURE__ */ new Set([normalizeForCompare(realSrcRoot)]);
  const walk = (currentDir, inheritedHook = false) => {
    const entries = readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = join2(currentDir, entry.name);
      const relNative = relative(realSrcRoot, entryPath);
      const relPosix = relNative.split(sep).join("/");
      const segments = splitSegments(relNative);
      for (const seg of segments) {
        if (isAlwaysSensitiveSegment(seg)) {
          throw new Error(`Refusing sensitive path segment "${seg}" in ${relPosix}`);
        }
      }
      const lst = lstatSync(entryPath);
      let isDir2 = lst.isDirectory();
      let realEntryPath = entryPath;
      let realSegments = segments;
      let realRelPosix = relPosix;
      if (lst.isSymbolicLink()) {
        let realTarget;
        try {
          realTarget = realpathSync(entryPath);
        } catch {
          throw new Error(`Refusing broken symlink in source tree: ${relPosix}`);
        }
        if (!isPathInside(realTarget, realSrcRoot)) {
          throw new Error(`Refusing escaping symlink in source tree: ${relPosix}`);
        }
        realEntryPath = realTarget;
        const realRelNative = relative(realSrcRoot, realTarget);
        realRelPosix = realRelNative.split(sep).join("/");
        realSegments = splitSegments(realRelNative);
        for (const seg of realSegments) {
          if (isAlwaysSensitiveSegment(seg)) {
            throw new Error(`Refusing sensitive path segment "${seg}" in ${relPosix}`);
          }
        }
        const targetStat = statSync(realTarget);
        isDir2 = targetStat.isDirectory();
      }
      const entryHasHook = inheritedHook || segments.some((seg) => isHookSegment(seg)) || realSegments.some((seg) => isHookSegment(seg));
      if (isDir2) {
        const realDir = realpathSync(realEntryPath);
        const key = normalizeForCompare(realDir);
        if (!ancestors.has(key)) {
          ancestors.add(key);
          try {
            walk(entryPath, entryHasHook);
          } finally {
            ancestors.delete(key);
          }
        }
      } else {
        if (entryHasHook) {
          hookFilesSet.add(realRelPosix || relPosix);
        } else {
          assertSafeTargetPath(join2(destRoot, relNative), allowedRoots, opts);
        }
      }
    }
  };
  walk(realSrcRoot);
  const hookFiles = Array.from(hookFilesSet).sort();
  if (hookFiles.length > 0) {
    if (!opts?.allowPluginHooks) {
      throw new PluginHooksConfirmationError(hookFiles);
    }
    if (!opts.pluginTargetRoot) {
      throw new Error("Plugin hooks require pluginTargetRoot to be specified");
    }
    for (const hf of hookFiles) {
      assertSafeTargetPath(join2(destRoot, hf), allowedRoots, opts);
    }
  }
  return { hookFiles };
}

// src/core/plugins.ts
var DEFAULT_PLUGINS_ROOT = "/opt/antigravity/plugins";
function isEnoent3(err) {
  return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}
async function isDirectory(targetPath) {
  try {
    const info = await stat(targetPath);
    return info.isDirectory();
  } catch {
    return false;
  }
}
async function readPluginMetadata(pluginDir) {
  try {
    const raw = await readFile2(join3(pluginDir, "plugin.json"), "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return {
      displayName: typeof parsed.displayName === "string" ? parsed.displayName : void 0,
      version: typeof parsed.version === "string" ? parsed.version : void 0,
      description: typeof parsed.description === "string" ? parsed.description : void 0
    };
  } catch {
    return {};
  }
}
async function readBundledSkills(pluginDir) {
  const skillsDir = join3(pluginDir, "skills");
  let entries;
  try {
    entries = await readdir(skillsDir);
  } catch (err) {
    if (isEnoent3(err)) {
      return [];
    }
    throw err;
  }
  const skills = [];
  for (const entry of entries) {
    if (entry.startsWith(".")) {
      continue;
    }
    if (await isDirectory(join3(skillsDir, entry))) {
      skills.push(entry);
    }
  }
  return skills.sort();
}
async function scanPlugins(pluginsRoot = DEFAULT_PLUGINS_ROOT) {
  let entries;
  try {
    entries = await readdir(pluginsRoot);
  } catch (err) {
    if (isEnoent3(err)) {
      return [];
    }
    throw err;
  }
  const plugins = [];
  for (const entry of entries.sort()) {
    if (entry.startsWith(".")) {
      continue;
    }
    const pluginPath = join3(pluginsRoot, entry);
    if (!await isDirectory(pluginPath)) {
      continue;
    }
    const [meta, skills] = await Promise.all([
      readPluginMetadata(pluginPath),
      readBundledSkills(pluginPath)
    ]);
    plugins.push({
      name: entry,
      path: pluginPath,
      skills,
      ...meta
    });
  }
  return plugins;
}
async function readPluginsJsonEntries(manifestPath) {
  try {
    const raw = await readFile2(manifestPath, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.entries)) return [];
    return parsed.entries.map((e) => typeof e?.path === "string" ? e.path.trim() : "").filter(Boolean);
  } catch {
    return [];
  }
}
async function resolveScopedPluginRoots(opts) {
  const roots = [];
  if (opts.projectDir) {
    roots.push({ path: join3(opts.projectDir, ".agents", "plugins"), scope: "project" });
    const projectEntries = await readPluginsJsonEntries(
      join3(opts.projectDir, ".agents", "plugins.json")
    );
    for (const p of projectEntries) {
      roots.push({ path: p, scope: "project" });
    }
  }
  if (opts.includeGlobal !== false) {
    if (opts.envPluginsRoot?.trim()) {
      roots.push({ path: opts.envPluginsRoot.trim(), scope: "global" });
    }
    roots.push({ path: join3(opts.geminiHome, "config", "plugins"), scope: "global" });
    const globalEntries = await readPluginsJsonEntries(
      join3(opts.geminiHome, "config", "plugins.json")
    );
    for (const p of globalEntries) {
      roots.push({ path: p, scope: "global" });
    }
  }
  return roots;
}
async function resolvePluginRoots(opts) {
  const scoped = await resolveScopedPluginRoots(opts);
  const ordered = [];
  if (opts.envPluginsRoot?.trim()) {
    ordered.push(opts.envPluginsRoot.trim());
  }
  for (const r of scoped) {
    ordered.push(r.path);
  }
  return Array.from(new Set(ordered));
}
async function scanPluginsFromRoots(roots) {
  const seen = /* @__PURE__ */ new Set();
  const all = [];
  for (const root of roots) {
    const resolvedRoot = resolve2(root);
    const writable = !resolvedRoot.startsWith("/opt/antigravity/");
    const found = await scanPlugins(root);
    for (const plugin of found) {
      if (!seen.has(plugin.name)) {
        seen.add(plugin.name);
        all.push({ ...plugin, writable, enabled: true });
      }
    }
  }
  return all.sort((a, b) => a.name.localeCompare(b.name));
}
function validatePluginName(name) {
  const trimmed = name.trim();
  if (!trimmed || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed)) {
    throw new Error(`Invalid plugin name "${name}"`);
  }
  return trimmed;
}
function getErrorCode(err) {
  return typeof err === "object" && err !== null && "code" in err ? String(err.code ?? "") : "";
}
function isWindowsLockError(err) {
  const code = getErrorCode(err);
  return code === "EPERM" || code === "EBUSY" || code === "EACCES";
}
function isInsideDir(targetPath, parentDir) {
  const norm = (p2) => process.platform === "win32" ? resolve2(p2).toLowerCase() : resolve2(p2);
  const t = norm(targetPath);
  const p = norm(parentDir);
  return t === p || t.startsWith(`${p}/`) || t.startsWith(`${p}\\`);
}
async function sleepMs(ms) {
  await new Promise((r) => setTimeout(r, ms));
}
async function movePluginDir(src, dest) {
  await mkdir2(dirname3(dest), { recursive: true });
  if (await isDirectory(dest)) {
    await rm(dest, { recursive: true, force: true });
  }
  const retryDelays = [0, 80, 200];
  let lastErr;
  for (const delay of retryDelays) {
    if (delay > 0) await sleepMs(delay);
    try {
      await rename2(src, dest);
      return;
    } catch (err) {
      lastErr = err;
      const code2 = getErrorCode(err);
      if (code2 === "EXDEV") break;
      if (!isWindowsLockError(err)) throw err;
    }
  }
  const code = getErrorCode(lastErr);
  if (code !== "EXDEV" && !isWindowsLockError(lastErr)) {
    throw lastErr;
  }
  await cp(src, dest, { recursive: true, force: true });
  try {
    await rm(src, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch (rmErr) {
    await rm(dest, { recursive: true, force: true }).catch(() => {
    });
    throw rmErr;
  }
}
async function listDisabledPlugins(liftHome) {
  const stashRoot = join3(liftHome, "disabled", "plugins");
  let entries;
  try {
    entries = await readdir(stashRoot);
  } catch {
    return [];
  }
  const results = [];
  for (const entry of entries.sort()) {
    if (entry.startsWith(".")) continue;
    const pluginDir = join3(stashRoot, entry);
    if (!await isDirectory(pluginDir)) continue;
    const [meta, skills] = await Promise.all([
      readPluginMetadata(pluginDir),
      readBundledSkills(pluginDir)
    ]);
    let originalPath = pluginDir;
    try {
      const originMeta = JSON.parse(await readFile2(join3(stashRoot, `.${entry}.origin.json`), "utf8"));
      if (typeof originMeta.path === "string" && originMeta.path.trim()) {
        originalPath = originMeta.path;
      }
    } catch {
    }
    results.push({
      name: entry,
      path: originalPath,
      skills,
      ...meta,
      writable: true,
      enabled: false
    });
  }
  return results;
}
async function togglePlugin(opts) {
  const safeName = validatePluginName(opts.name);
  const resolvedPath = resolve2(opts.pluginPath);
  if (resolvedPath.startsWith("/opt/antigravity/")) {
    throw new Error("Cannot disable read-only system plugin");
  }
  const moveFn = opts.moveDirFn ?? movePluginDir;
  const stashRoot = join3(opts.liftHome, "disabled", "plugins");
  const stashPath = join3(stashRoot, safeName);
  const originFile = join3(stashRoot, `.${safeName}.origin.json`);
  if (!opts.enable) {
    if (!await isDirectory(resolvedPath)) {
      if (await isDirectory(stashPath)) return;
      throw new Error(`Plugin "${safeName}" not found at ${resolvedPath}`);
    }
    await mkdir2(stashRoot, { recursive: true });
    await writeFile2(originFile, `${JSON.stringify({ path: resolvedPath }, null, 2)}
`, "utf8");
    try {
      await moveFn(resolvedPath, stashPath);
    } catch (err) {
      await rm(originFile, { force: true }).catch(() => {
      });
      const globalPluginsDir = opts.geminiHome ? join3(opts.geminiHome, "config", "plugins") : void 0;
      if (isWindowsLockError(err) && opts.geminiHome && globalPluginsDir && isInsideDir(resolvedPath, globalPluginsDir)) {
        await setPluginEnabledInGlobalConfig(opts.geminiHome, safeName, false);
        return;
      }
      throw err;
    }
    return;
  }
  if (!await isDirectory(stashPath)) {
    if (await isDirectory(resolvedPath)) {
      if (opts.geminiHome) {
        await unblockPluginInGlobalConfig(opts.geminiHome, safeName);
      }
      return;
    }
    throw new Error(`Disabled plugin "${safeName}" not found in ${stashPath}`);
  }
  let restorePath = join3(opts.defaultTargetRoot, safeName);
  try {
    const originMeta = JSON.parse(await readFile2(originFile, "utf8"));
    if (typeof originMeta.path === "string" && originMeta.path.trim()) {
      restorePath = originMeta.path;
    }
  } catch {
  }
  await moveFn(stashPath, restorePath);
  await rm(originFile, { force: true }).catch(() => {
  });
  if (opts.geminiHome) {
    await unblockPluginInGlobalConfig(opts.geminiHome, safeName).catch(() => {
    });
  }
}
function runGitClone(url, dest) {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      "git",
      ["clone", "--filter=blob:none", "--single-branch", "--depth=1", url, dest],
      { encoding: "utf8" },
      (err, _stdout, stderr) => {
        if (!err) {
          resolvePromise();
          return;
        }
        rejectPromise(new Error(stderr?.trim() || err.message || `git clone failed for ${url}`));
      }
    );
  });
}
function parsePluginSource(source) {
  const trimmed = source.trim();
  if (!trimmed) {
    throw new Error("Plugin source cannot be empty");
  }
  if (/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(trimmed)) {
    const repo = trimmed.split("/")[1];
    return {
      kind: "github",
      url: `https://github.com/${trimmed}.git`,
      defaultName: repo.replace(/\.git$/, "")
    };
  }
  if (/^https?:\/\//i.test(trimmed) || /^git@/i.test(trimmed)) {
    const cleaned = trimmed.replace(/\/+$/, "").replace(/\.git$/, "");
    const parts = cleaned.split(/[/:]/);
    const defaultName = parts[parts.length - 1] || "plugin";
    return { kind: "github", url: trimmed, defaultName };
  }
  const resolved = resolve2(trimmed);
  return { kind: "local", path: resolved, defaultName: basename2(resolved) };
}
async function installPluginFromSource(opts) {
  const parsed = parsePluginSource(opts.source);
  const safeName = validatePluginName(opts.name ?? parsed.defaultName);
  const destDir = join3(opts.targetRoot, safeName);
  const guardOpts = {
    allowPluginHooks: Boolean(opts.allowPluginHooks),
    pluginTargetRoot: destDir
  };
  assertSafeWriteDestination(destDir, [opts.targetRoot], guardOpts);
  const tmpBase = await mkdtemp(join3(tmpdir(), "lift-plugin-stage-"));
  const stageDir = join3(tmpBase, safeName);
  try {
    if (parsed.kind === "github") {
      await runGitClone(parsed.url, stageDir);
      await rm(join3(stageDir, ".git"), { recursive: true, force: true });
    } else {
      if (!await isDirectory(parsed.path)) {
        throw new Error(`Plugin source directory not found: ${parsed.path}`);
      }
      await cp(parsed.path, stageDir, {
        recursive: true,
        force: true,
        verbatimSymlinks: true,
        filter: (src) => basename2(src) !== ".git" && basename2(src) !== "node_modules"
      });
    }
    assertSafeDirectoryTree(stageDir, destDir, [opts.targetRoot], guardOpts);
    await mkdir2(opts.targetRoot, { recursive: true });
    assertSafeWriteDestination(destDir, [opts.targetRoot], guardOpts);
    await rm(destDir, { recursive: true, force: true });
    await movePluginDir(stageDir, destDir);
  } finally {
    await rm(tmpBase, { recursive: true, force: true }).catch(() => {
    });
  }
  const [meta, skills] = await Promise.all([
    readPluginMetadata(destDir),
    readBundledSkills(destDir)
  ]);
  return {
    name: safeName,
    path: destDir,
    skills,
    ...meta,
    writable: !resolve2(destDir).startsWith("/opt/antigravity/"),
    enabled: true
  };
}
async function removePlugin(opts) {
  const safeName = validatePluginName(opts.name);
  const stashRoot = join3(opts.liftHome, "disabled", "plugins");
  const stashPath = join3(stashRoot, safeName);
  const originFile = join3(stashRoot, `.${safeName}.origin.json`);
  let removed = false;
  if (opts.pluginPath) {
    const resolvedPath = resolve2(opts.pluginPath);
    if (resolvedPath.startsWith("/opt/antigravity/")) {
      throw new Error("Cannot remove read-only system plugin");
    }
    if (await isDirectory(resolvedPath)) {
      await rm(resolvedPath, { recursive: true, force: true });
      removed = true;
    }
  }
  if (await isDirectory(stashPath)) {
    await rm(stashPath, { recursive: true, force: true });
    removed = true;
  }
  await rm(originFile, { force: true }).catch(() => {
  });
  if (!removed) {
    throw new Error(`Plugin "${safeName}" not found`);
  }
}
async function movePlugin(opts) {
  const safeName = validatePluginName(opts.name);
  const resolvedSource = resolve2(opts.sourcePath);
  if (resolvedSource.startsWith("/opt/antigravity/")) {
    throw new Error("Cannot move read-only system plugin");
  }
  if (!await isDirectory(resolvedSource)) {
    throw new Error(`Plugin "${safeName}" not found at ${resolvedSource}`);
  }
  const destPath = join3(resolve2(opts.targetRoot), safeName);
  if (destPath === resolvedSource) {
    return { path: destPath };
  }
  if (await isDirectory(destPath)) {
    throw new Error(`Plugin "${safeName}" already exists at ${destPath}`);
  }
  await movePluginDir(resolvedSource, destPath);
  return { path: destPath };
}
function verifyRequiredPlugins(required, installed) {
  const installedNames = new Set(installed.map((p) => p.name));
  const missing = required.filter((entry) => entry.required && !installedNames.has(entry.name)).map((entry) => entry.name);
  return {
    ok: missing.length === 0,
    missing
  };
}
async function readGlobalConfigDisabledPlugins(geminiHome) {
  const configPath = join3(geminiHome, "config", "config.json");
  const disabled = /* @__PURE__ */ new Set();
  try {
    const raw = await readFile2(configPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.plugins === "object" && parsed.plugins !== null) {
      for (const [name, entry] of Object.entries(parsed.plugins)) {
        if (entry && typeof entry === "object" && "enabled" in entry && entry.enabled === false) {
          disabled.add(name);
        }
      }
    }
  } catch {
  }
  return disabled;
}
async function writeJsonAtomic(filePath, content) {
  await mkdir2(dirname3(filePath), { recursive: true });
  const tmpPath = join3(
    dirname3(filePath),
    `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  try {
    await writeFile2(tmpPath, content, "utf8");
    await rename2(tmpPath, filePath);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {
    });
    if (isWindowsLockError(err)) {
      await writeFile2(filePath, content, "utf8");
      return;
    }
    throw err;
  }
}
async function setPluginEnabledInGlobalConfig(geminiHome, pluginName, enabled) {
  const safeName = validatePluginName(pluginName);
  const configPath = join3(geminiHome, "config", "config.json");
  let rawExisting = null;
  let parsed = {};
  try {
    rawExisting = await readFile2(configPath, "utf8");
    parsed = JSON.parse(rawExisting);
  } catch (err) {
    if (!isEnoent3(err)) {
      throw err;
    }
  }
  const pluginsObj = parsed.plugins && typeof parsed.plugins === "object" && !Array.isArray(parsed.plugins) ? parsed.plugins : {};
  const existingEntry = pluginsObj[safeName] && typeof pluginsObj[safeName] === "object" && !Array.isArray(pluginsObj[safeName]) ? pluginsObj[safeName] : {};
  if (existingEntry.enabled === enabled) {
    return { updated: false, configPath };
  }
  if (rawExisting !== null) {
    await writeFile2(`${configPath}.bak`, rawExisting, "utf8");
  }
  const nextConfig = {
    ...parsed,
    plugins: {
      ...pluginsObj,
      [safeName]: { ...existingEntry, enabled }
    }
  };
  await writeJsonAtomic(configPath, `${JSON.stringify(nextConfig, null, 2)}
`);
  return { updated: true, configPath };
}
async function unblockPluginInGlobalConfig(geminiHome, pluginName) {
  const safeName = validatePluginName(pluginName);
  const configPath = join3(geminiHome, "config", "config.json");
  let parsed;
  try {
    const raw = await readFile2(configPath, "utf8");
    parsed = JSON.parse(raw);
  } catch (err) {
    if (isEnoent3(err)) {
      return { unblocked: false, configPath };
    }
    throw err;
  }
  const pluginsObj = parsed.plugins;
  if (!pluginsObj || typeof pluginsObj !== "object" || Array.isArray(pluginsObj)) {
    return { unblocked: false, configPath };
  }
  const pluginsRecord = pluginsObj;
  const entry = pluginsRecord[safeName];
  if (!entry || typeof entry !== "object" || entry.enabled !== false) {
    return { unblocked: false, configPath };
  }
  const res = await setPluginEnabledInGlobalConfig(geminiHome, safeName, true);
  return { unblocked: res.updated, configPath: res.configPath };
}

// src/core/skills.ts
import { execFile as execFile2 } from "node:child_process";
import { cp as cp2, mkdir as mkdir3, mkdtemp as mkdtemp2, readdir as readdir2, readFile as readFile3, rename as rename3, rm as rm2, stat as stat2, writeFile as writeFile3 } from "node:fs/promises";
import { homedir, tmpdir as tmpdir2 } from "node:os";
import { basename as basename3, dirname as dirname4, isAbsolute, join as join4, resolve as resolve3 } from "node:path";
var DEFAULT_BUILTIN_SKILLS_ROOT = "/opt/antigravity/builtin/skills";
var SKILL_MD = "SKILL.md";
function isEnoent4(err) {
  return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}
function isExdev(err) {
  return typeof err === "object" && err !== null && "code" in err && err.code === "EXDEV";
}
async function pathExists(targetPath) {
  try {
    await stat2(targetPath);
    return true;
  } catch (err) {
    if (isEnoent4(err)) {
      return false;
    }
    throw err;
  }
}
async function isDirectory2(targetPath) {
  try {
    const info = await stat2(targetPath);
    return info.isDirectory();
  } catch (err) {
    if (isEnoent4(err)) {
      return false;
    }
    throw err;
  }
}
async function isFile(targetPath) {
  try {
    const info = await stat2(targetPath);
    return info.isFile();
  } catch (err) {
    if (isEnoent4(err)) {
      return false;
    }
    throw err;
  }
}
function validateSkillName(name) {
  const trimmed = name.trim();
  if (!trimmed || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed)) {
    throw new Error(
      `Invalid skill name "${name}": must start with alphanumeric and contain only letters, numbers, ".", "_", or "-"`
    );
  }
  return trimmed;
}
function getSkillStashRoot(_liftHome, scope, projectDir, geminiHome = process.env.GEMINI_HOME?.trim() || join4(homedir(), ".gemini")) {
  if (scope === "global") {
    return join4(geminiHome, "config", "disabled-skills");
  }
  if (!projectDir) {
    throw new Error("projectDir is required for project-scoped skill stash");
  }
  return join4(resolve3(projectDir), ".agents", "disabled-skills");
}
function getSkillStashPath(opts) {
  const safeName = validateSkillName(opts.name);
  return join4(
    getSkillStashRoot(opts.liftHome, opts.scope, opts.projectDir, opts.geminiHome),
    safeName
  );
}
async function assertValidSkillDir(sourceDir) {
  if (!await isDirectory2(sourceDir)) {
    throw new Error(`Skill source directory does not exist: ${sourceDir}`);
  }
  const skillMdPath = join4(sourceDir, SKILL_MD);
  if (!await isFile(skillMdPath)) {
    throw new Error(`Missing ${SKILL_MD} in skill directory: ${sourceDir}`);
  }
}
async function moveDir(src, dest) {
  await mkdir3(dirname4(dest), { recursive: true });
  try {
    await rename3(src, dest);
  } catch (err) {
    if (!isExdev(err)) {
      throw err;
    }
    await cp2(src, dest, { recursive: true, force: true });
    await rm2(src, { recursive: true, force: true });
  }
}
var defaultCommandRunner = (cmd, args, opts) => new Promise((resolvePromise) => {
  execFile2(
    cmd,
    args,
    { cwd: opts?.cwd, encoding: "utf8" },
    (err, stdout, stderr) => {
      if (!err) {
        resolvePromise({ code: 0, stdout: stdout ?? "", stderr: stderr ?? "" });
        return;
      }
      const execErr = err;
      const code = typeof execErr.code === "number" ? execErr.code : 1;
      resolvePromise({
        code,
        stdout: execErr.stdout ?? "",
        stderr: execErr.stderr ?? execErr.message ?? ""
      });
    }
  );
});
function stripYamlQuotes(value) {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2 || trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}
function parseSkillFrontmatter(markdown) {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) {
    return { disableModelInvocation: false, userInvocable: true };
  }
  const lines = match[1].split("\n");
  let name;
  let description;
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
    if (rawVal === ">" || rawVal === ">-" || rawVal === "|" || rawVal === "|-") {
      const blockLines = [];
      while (i + 1 < lines.length && /^[ \t]+/.test(lines[i + 1])) {
        i += 1;
        blockLines.push(lines[i].trim());
      }
      const joined = blockLines.join(" ").trim();
      if (key === "description" && joined) {
        description = joined;
      } else if (key === "name" && joined) {
        name = joined;
      }
      continue;
    }
    const val = stripYamlQuotes(rawVal);
    if (key === "name" && val) {
      name = val;
    } else if (key === "description" && val) {
      description = val;
    } else if (key === "disable-model-invocation") {
      disableModelInvocation = val.toLowerCase() === "true";
    } else if (key === "user-invocable") {
      userInvocable = val.toLowerCase() !== "false";
    }
  }
  return {
    name,
    description,
    disableModelInvocation,
    userInvocable
  };
}
async function setSkillInvocationMode(opts) {
  if (opts.writable === false) {
    throw new Error("Cannot change invocation mode for read-only built-in or plugin skill");
  }
  const resolved = resolve3(opts.skillPath);
  if (resolved.startsWith("/opt/antigravity/builtin/") || resolved.startsWith("/opt/antigravity/plugins/")) {
    throw new Error("Cannot change invocation mode for read-only built-in or plugin skill");
  }
  const targetFile = resolved.endsWith(".md") ? resolved : join4(resolved, SKILL_MD);
  let raw;
  try {
    raw = await readFile3(targetFile, "utf8");
  } catch (err) {
    if (isEnoent4(err)) {
      throw new Error(`SKILL.md not found at ${targetFile}`);
    }
    throw err;
  }
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---(\n[\s\S]*)?$/);
  let updated;
  if (!match) {
    if (opts.mode === "manual") {
      updated = `---
disable-model-invocation: true
---
${normalized}`;
    } else {
      updated = normalized;
    }
  } else {
    const fmLines = match[1].split("\n").filter((line) => !/^disable-model-invocation\s*:/.test(line));
    if (opts.mode === "manual") {
      fmLines.push("disable-model-invocation: true");
    }
    const body = match[2] ?? "\n";
    updated = `---
${fmLines.join("\n")}
---${body}`;
  }
  const finalContent = eol === "\r\n" ? updated.replace(/\n/g, "\r\n") : updated;
  const dir = dirname4(targetFile);
  const tmpPath = join4(dir, `.tmp-skill-${process.pid}-${Date.now()}`);
  try {
    await writeFile3(tmpPath, finalContent, "utf8");
    await rename3(tmpPath, targetFile);
  } catch (err) {
    await rm2(tmpPath, { force: true }).catch(() => {
    });
    throw err;
  }
}
async function scanSkillsRoot(rootDir, scope, meta = {
  origin: scope,
  writable: true
}) {
  let entries;
  try {
    entries = await readdir2(rootDir, { withFileTypes: true });
  } catch (err) {
    if (isEnoent4(err)) {
      return [];
    }
    throw err;
  }
  const results = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) {
      continue;
    }
    const fullPath = join4(rootDir, entry.name);
    const dir = entry.isDirectory() || entry.isSymbolicLink() && await isDirectory2(fullPath);
    if (!dir) {
      continue;
    }
    const skillMdPath = join4(fullPath, SKILL_MD);
    const hasSkillMd = await isFile(skillMdPath);
    let parsed = {
      disableModelInvocation: false,
      userInvocable: true
    };
    if (hasSkillMd) {
      try {
        const content = await readFile3(skillMdPath, "utf8");
        parsed = parseSkillFrontmatter(content);
      } catch {
      }
    }
    const invocationMode = meta.origin === "builtin" || meta.origin === "plugin" && !meta.parsePluginInvocationMode ? "builtin" : parsed.disableModelInvocation ? "manual" : "auto";
    results.push({
      name: entry.name,
      path: fullPath,
      scope,
      hasSkillMd,
      origin: meta.origin,
      invocationMode,
      description: parsed.description,
      writable: meta.writable,
      ...meta.pluginName ? { pluginName: meta.pluginName } : {},
      disableModelInvocation: parsed.disableModelInvocation,
      userInvocable: parsed.userInvocable
    });
  }
  return results;
}
async function scanWorkflowsRoot(rootDir) {
  let entries;
  try {
    entries = await readdir2(rootDir, { withFileTypes: true });
  } catch (err) {
    if (isEnoent4(err)) {
      return [];
    }
    throw err;
  }
  const results = [];
  for (const entry of entries) {
    if (!entry.name.endsWith(".md") || entry.name.startsWith(".")) {
      continue;
    }
    const fullPath = join4(rootDir, entry.name);
    if (!await isFile(fullPath)) {
      continue;
    }
    let parsed = {
      disableModelInvocation: true,
      userInvocable: true
    };
    try {
      const content = await readFile3(fullPath, "utf8");
      parsed = parseSkillFrontmatter(content);
    } catch {
    }
    results.push({
      name: entry.name.slice(0, -".md".length),
      path: fullPath,
      scope: "project",
      hasSkillMd: true,
      origin: "workflow",
      invocationMode: "manual",
      description: parsed.description,
      writable: false,
      disableModelInvocation: true,
      userInvocable: true
    });
  }
  return results;
}
async function readSkillsJsonEntries(manifestPath) {
  try {
    const raw = await readFile3(manifestPath, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.entries)) return [];
    const baseDir = dirname4(manifestPath);
    const out = [];
    for (const entry of parsed.entries) {
      if (typeof entry?.path !== "string") continue;
      const trimmed = entry.path.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
        out.push(join4(homedir(), trimmed.slice(2)));
      } else if (isAbsolute(trimmed)) {
        out.push(trimmed);
      } else {
        out.push(resolve3(baseDir, trimmed));
      }
    }
    return out;
  } catch {
    return [];
  }
}
async function listSkills(opts) {
  const roots = [];
  if (opts.projectDir) {
    roots.push({
      dir: join4(opts.projectDir, ".agents", "skills"),
      scope: "project",
      origin: "project",
      writable: true
    });
    const projectDeclared = await readSkillsJsonEntries(join4(opts.projectDir, ".agents", "skills.json"));
    for (const dir of projectDeclared) {
      roots.push({ dir, scope: "project", origin: "project", writable: false });
    }
  }
  if (opts.includeGlobal !== false) {
    roots.push({
      dir: join4(opts.geminiHome, "config", "skills"),
      scope: "global",
      origin: "global",
      writable: true
    });
    roots.push({
      dir: join4(opts.geminiHome, "skills"),
      scope: "global",
      origin: "global",
      writable: true
    });
    const globalDeclared = await readSkillsJsonEntries(join4(opts.geminiHome, "config", "skills.json"));
    for (const dir of globalDeclared) {
      roots.push({ dir, scope: "global", origin: "global", writable: false });
    }
  }
  const seenPaths = /* @__PURE__ */ new Set();
  const seenScopeNames = /* @__PURE__ */ new Set();
  const allSkills = [];
  for (const root of roots) {
    const resolvedRoot = resolve3(root.dir);
    if (seenPaths.has(resolvedRoot)) {
      continue;
    }
    seenPaths.add(resolvedRoot);
    const skills = await scanSkillsRoot(root.dir, root.scope, {
      origin: root.origin,
      writable: root.writable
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
async function listSystemBuiltinSkills(builtinSkillsRoot = DEFAULT_BUILTIN_SKILLS_ROOT) {
  return scanSkillsRoot(builtinSkillsRoot, "global", {
    origin: "builtin",
    writable: false
  });
}
function isUnderAnyPrefix(targetPath, prefixes) {
  const resolvedTarget = process.platform === "win32" ? resolve3(targetPath).toLowerCase() : resolve3(targetPath);
  return prefixes.some((prefix) => {
    const resolvedPrefix = process.platform === "win32" ? resolve3(prefix).toLowerCase() : resolve3(prefix);
    return resolvedTarget === resolvedPrefix || resolvedTarget.startsWith(`${resolvedPrefix}/`) || resolvedTarget.startsWith(`${resolvedPrefix}\\`);
  });
}
async function listAllCallableSkills(opts) {
  const includeSystem = opts.includeSystem !== false;
  const includeGlobal = opts.includeGlobal !== false;
  const systemPrefixes = opts.systemPrefixes ?? ["/opt/antigravity"];
  const baseSkills = await listSkills({
    projectDir: opts.projectDir,
    geminiHome: opts.geminiHome,
    agentsHome: opts.agentsHome,
    includeGlobal
  });
  const all = [...baseSkills];
  const seenPaths = new Set(baseSkills.map((s) => resolve3(s.path)));
  if (opts.projectDir) {
    const workflowDirs = [
      join4(opts.projectDir, ".agents", "workflows"),
      join4(opts.projectDir, ".agent", "workflows")
    ];
    for (const wfDir of workflowDirs) {
      const workflows = await scanWorkflowsRoot(wfDir);
      for (const wf of workflows) {
        const key = resolve3(wf.path);
        if (!seenPaths.has(key)) {
          seenPaths.add(key);
          all.push(wf);
        }
      }
    }
  }
  if (includeSystem) {
    const builtinRoot = opts.builtinSkillsRoot ?? DEFAULT_BUILTIN_SKILLS_ROOT;
    const builtinSkills = await scanSkillsRoot(builtinRoot, "global", {
      origin: "builtin",
      writable: false
    });
    for (const bs of builtinSkills) {
      const key = resolve3(bs.path);
      if (!seenPaths.has(key)) {
        seenPaths.add(key);
        all.push(bs);
      }
    }
  }
  const resolvedProject = opts.projectDir ? resolve3(opts.projectDir) : void 0;
  const scopedRoots = opts.scopedPluginRoots ? opts.scopedPluginRoots : (opts.pluginsRoots ?? (opts.pluginsRoot ? [opts.pluginsRoot] : [])).map((pRoot) => ({
    path: pRoot,
    scope: resolvedProject && isUnderAnyPrefix(pRoot, [resolvedProject]) ? "project" : "global"
  }));
  for (const { path: pRoot, scope: pluginScope } of scopedRoots) {
    if (!includeSystem && isUnderAnyPrefix(pRoot, systemPrefixes)) {
      continue;
    }
    let pluginEntries = [];
    try {
      pluginEntries = await readdir2(pRoot);
    } catch {
      pluginEntries = [];
    }
    for (const pluginName of pluginEntries.sort()) {
      if (pluginName.startsWith(".")) continue;
      const pluginSkillsDir = join4(pRoot, pluginName, "skills");
      const pluginSkills = await scanSkillsRoot(pluginSkillsDir, pluginScope, {
        origin: "plugin",
        writable: false,
        pluginName,
        parsePluginInvocationMode: !includeSystem
      });
      for (const ps of pluginSkills) {
        const key = resolve3(ps.path);
        if (!seenPaths.has(key)) {
          seenPaths.add(key);
          all.push(ps);
        }
      }
    }
  }
  return all;
}
async function installSkillFromLocal(opts) {
  const sourceResolved = resolve3(opts.sourceDir);
  await assertValidSkillDir(sourceResolved);
  const rawName = opts.name ?? basename3(sourceResolved);
  const safeName = validateSkillName(rawName);
  const destDir = join4(opts.targetRoot, safeName);
  assertSafeWriteDestination(destDir, [opts.targetRoot]);
  const tmpBase = await mkdtemp2(join4(tmpdir2(), "lift-skill-stage-"));
  const stageDir = join4(tmpBase, safeName);
  try {
    await cp2(sourceResolved, stageDir, {
      recursive: true,
      force: true,
      verbatimSymlinks: true,
      filter: (src) => basename3(src) !== ".git"
    });
    assertSafeDirectoryTree(stageDir, destDir, [opts.targetRoot]);
    await mkdir3(opts.targetRoot, { recursive: true });
    if (resolve3(destDir) !== sourceResolved) {
      assertSafeWriteDestination(destDir, [opts.targetRoot]);
      await cp2(stageDir, destDir, {
        recursive: true,
        force: true
      });
    }
  } finally {
    await rm2(tmpBase, { recursive: true, force: true }).catch(() => {
    });
  }
  return {
    name: safeName,
    path: destDir,
    scope: opts.scope ?? "global",
    hasSkillMd: true
  };
}
async function vendorSkill(opts) {
  const targetRoot = join4(opts.projectDir, ".agents", "skills");
  return installSkillFromLocal({
    sourceDir: opts.sourceDir,
    targetRoot,
    name: opts.name,
    scope: "project"
  });
}
var GITHUB_OWNER_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
var GITHUB_REPO_REGEX = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
function validateGitRef(ref) {
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith("-") || /[\s~^:?*[\]\\]/.test(trimmed) || trimmed.includes("..") || trimmed.startsWith("/") || trimmed.endsWith("/") || trimmed.endsWith(".lock")) {
    throw new Error(`Invalid git ref "${ref}"`);
  }
  return trimmed;
}
function parseGitHubSource(source) {
  const cleaned = source.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
  const parts = cleaned.split("/").filter((p) => p.length > 0);
  if (parts.length < 2) {
    throw new Error(
      `Invalid GitHub skill source "${source}": expected "owner/repo" or "owner/repo/subpath"`
    );
  }
  const [owner, repo, ...subpathParts] = parts;
  if (!owner || !repo || owner === "." || owner === ".." || repo === "." || repo === ".." || !GITHUB_OWNER_REGEX.test(owner) || !GITHUB_REPO_REGEX.test(repo)) {
    throw new Error(`Invalid GitHub skill source "${source}"`);
  }
  for (const part of subpathParts) {
    if (part === "." || part === "..") {
      throw new Error(`Invalid GitHub skill subpath in "${source}"`);
    }
  }
  const subpath = subpathParts.length > 0 ? subpathParts.join("/") : void 0;
  const rawSkillName = subpathParts.length > 0 ? subpathParts[subpathParts.length - 1] : repo;
  const skillName = validateSkillName(rawSkillName);
  return { owner, repo, subpath, skillName };
}
async function installSkillFromGitHub(opts) {
  const parsed = parseGitHubSource(opts.source);
  const safeRef = opts.ref !== void 0 ? validateGitRef(opts.ref) : void 0;
  const runner = opts.runner ?? defaultCommandRunner;
  const tmpBase = await mkdtemp2(join4(tmpdir2(), "lift-gh-skill-"));
  const cloneDir = join4(tmpBase, "repo");
  try {
    const ghArgs = [
      "repo",
      "clone",
      `${parsed.owner}/${parsed.repo}`,
      cloneDir,
      "--",
      "--depth",
      "1",
      ...safeRef ? ["--branch", safeRef] : []
    ];
    let cloned = false;
    try {
      const ghRes = await runner("gh", ghArgs);
      if (ghRes.code === 0) {
        cloned = true;
      }
    } catch {
      cloned = false;
    }
    if (!cloned) {
      await rm2(cloneDir, { recursive: true, force: true });
      const repoUrl = `https://github.com/${parsed.owner}/${parsed.repo}.git`;
      const gitArgs = [
        "clone",
        "--depth",
        "1",
        ...safeRef ? ["--branch", safeRef] : [],
        "--",
        repoUrl,
        cloneDir
      ];
      const gitRes = await runner("git", gitArgs);
      if (gitRes.code !== 0) {
        throw new Error(
          `Failed to clone GitHub skill "${opts.source}": ${gitRes.stderr || `exit code ${gitRes.code}`}`
        );
      }
    }
    await rm2(join4(cloneDir, ".git"), { recursive: true, force: true });
    const skillSourceDir = parsed.subpath ? join4(cloneDir, parsed.subpath) : cloneDir;
    return await installSkillFromLocal({
      sourceDir: skillSourceDir,
      targetRoot: opts.targetRoot,
      name: parsed.skillName,
      scope: opts.scope
    });
  } finally {
    await rm2(tmpBase, { recursive: true, force: true });
  }
}
async function toggleSkill(opts) {
  const safeName = validateSkillName(opts.name);
  const activePath = join4(opts.activeRoot, safeName);
  const inferredProjectDir = opts.projectDir ?? (opts.scope === "project" ? resolve3(opts.activeRoot, "..", "..") : void 0);
  const scope = opts.scope ?? (inferredProjectDir ? "project" : "global");
  const stashRoot = getSkillStashRoot(opts.liftHome, scope, inferredProjectDir, opts.geminiHome);
  const stashPath = join4(stashRoot, safeName);
  if (!opts.enable) {
    if (!await pathExists(activePath)) {
      throw new Error(`Skill "${safeName}" is not active in ${opts.activeRoot}`);
    }
    if (await pathExists(stashPath)) {
      if (!opts.overwriteStash) {
        throw new Error(`Disabled skill stash already exists for "${safeName}" at ${stashPath}`);
      }
      await rm2(stashPath, { recursive: true, force: true });
    }
    await moveDir(activePath, stashPath);
    return;
  }
  if (!await pathExists(stashPath)) {
    throw new Error(`Disabled skill "${safeName}" not found in ${stashRoot}`);
  }
  if (await pathExists(activePath)) {
    throw new Error(`Skill "${safeName}" is already active in ${opts.activeRoot}`);
  }
  await moveDir(stashPath, activePath);
}
async function moveSkill(opts) {
  const safeName = validateSkillName(opts.name);
  const resolvedSource = resolve3(opts.sourcePath);
  if (resolvedSource.startsWith("/opt/antigravity/builtin/") || resolvedSource.startsWith("/opt/antigravity/plugins/")) {
    throw new Error("Cannot move read-only system or plugin skill");
  }
  if (!await isDirectory2(resolvedSource)) {
    throw new Error(`Skill "${safeName}" not found at ${resolvedSource}`);
  }
  const destPath = join4(resolve3(opts.targetRoot), safeName);
  if (destPath === resolvedSource) {
    return { path: destPath };
  }
  if (await pathExists(destPath)) {
    throw new Error(`Skill "${safeName}" already exists at ${destPath}`);
  }
  await moveDir(resolvedSource, destPath);
  return { path: destPath };
}

// src/core/state.ts
import { chmod, mkdir as mkdir4, readFile as readFile4, rename as rename4, rm as rm3, unlink as unlink2, writeFile as writeFile4 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { dirname as dirname5, join as join5, resolve as resolve4, sep as sep2 } from "node:path";
var REGISTRY_FILE = "registry.json";
var PROFILES_DIR = "profiles";
var SECRETS_FILE = "secrets.local.json";
function getLiftHome(override) {
  if (override && override.trim().length > 0) {
    return override;
  }
  const envHome = process.env.LIFT_HOME;
  if (envHome && envHome.trim().length > 0) {
    return envHome;
  }
  return join5(homedir2(), ".lift");
}
function isEnoent5(err) {
  return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}
async function readJsonFile(filePath, fallback) {
  let raw;
  try {
    raw = await readFile4(filePath, "utf8");
  } catch (err) {
    if (isEnoent5(err)) {
      return fallback;
    }
    throw err;
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Malformed JSON in ${filePath}: ${message}`);
  }
}
function isRetryableRenameError(err) {
  if (typeof err !== "object" || err === null || !("code" in err)) return false;
  const code = err.code;
  return code === "EPERM" || code === "EBUSY";
}
async function atomicWriteJson2(filePath, data, mode, renameFn = rename4) {
  const dir = dirname5(filePath);
  await mkdir4(dir, { recursive: true });
  const tmpPath = join5(
    dir,
    `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const content = `${JSON.stringify(data, null, 2)}
`;
  try {
    await writeFile4(tmpPath, content, { encoding: "utf8", mode });
    if (mode !== void 0) {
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
    await unlink2(tmpPath).catch(() => {
    });
    throw err;
  }
}
function validateProfileName(name) {
  const trimmed = name.trim();
  if (!trimmed || trimmed.startsWith(".") || trimmed.includes("..") || !/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(trimmed)) {
    throw new Error(
      `Invalid profile name "${name}": must start with alphanumeric/Unicode letter and contain only letters, numbers, ".", "_", or "-"`
    );
  }
  return trimmed;
}
async function readRegistry(liftHome) {
  const filePath = join5(liftHome, REGISTRY_FILE);
  const data = await readJsonFile(filePath, { projects: [] });
  const registry = {
    projects: Array.isArray(data.projects) ? data.projects : []
  };
  if (data.projectDetails && typeof data.projectDetails === "object") {
    registry.projectDetails = data.projectDetails;
  }
  if (Array.isArray(data.dismissedProjects) && data.dismissedProjects.length > 0) {
    registry.dismissedProjects = data.dismissedProjects;
  }
  return registry;
}
async function registerProject(liftHome, projectPath) {
  const normalized = resolve4(projectPath);
  const registry = await readRegistry(liftHome);
  if (!registry.projects.includes(normalized)) {
    registry.projects.push(normalized);
  }
  if (registry.dismissedProjects) {
    const nextDismissed = registry.dismissedProjects.filter((p) => resolve4(p) !== normalized);
    if (nextDismissed.length > 0) {
      registry.dismissedProjects = nextDismissed;
    } else {
      delete registry.dismissedProjects;
    }
  }
  await atomicWriteJson2(join5(liftHome, REGISTRY_FILE), registry);
  return registry;
}
async function unregisterProject(liftHome, projectPath) {
  const normalized = resolve4(projectPath);
  const registry = await readRegistry(liftHome);
  registry.projects = registry.projects.filter((p) => resolve4(p) !== normalized);
  if (registry.projectDetails) {
    delete registry.projectDetails[normalized];
  }
  const dismissed = new Set((registry.dismissedProjects ?? []).map((p) => resolve4(p)));
  dismissed.add(normalized);
  registry.dismissedProjects = Array.from(dismissed);
  await atomicWriteJson2(join5(liftHome, REGISTRY_FILE), registry);
  return registry;
}
async function saveProfile(liftHome, profile) {
  const safeName = validateProfileName(profile.name);
  const filePath = join5(liftHome, PROFILES_DIR, `${safeName}.json`);
  const trimmedDesc = profile.description?.trim();
  const payload = {
    ...profile,
    name: safeName,
    ...trimmedDesc ? { description: trimmedDesc } : {}
  };
  if (!trimmedDesc) {
    delete payload.description;
  }
  await atomicWriteJson2(filePath, payload);
}
async function deleteProfile(liftHome, name) {
  const safeName = validateProfileName(name);
  const profilesDir = resolve4(liftHome, PROFILES_DIR);
  const filePath = resolve4(profilesDir, `${safeName}.json`);
  const snapshotRoot = resolve4(profilesDir, safeName);
  if (!filePath.startsWith(`${profilesDir}${sep2}`) || !snapshotRoot.startsWith(`${profilesDir}${sep2}`)) {
    throw new Error(`Invalid profile path for "${safeName}"`);
  }
  await rm3(snapshotRoot, { recursive: true, force: true }).catch(() => {
  });
  try {
    await unlink2(filePath);
    return { deleted: true };
  } catch (err) {
    if (isEnoent5(err)) {
      return { deleted: false };
    }
    throw err;
  }
}
async function loadProfile(liftHome, name) {
  const safeName = validateProfileName(name);
  const filePath = join5(liftHome, PROFILES_DIR, `${safeName}.json`);
  let raw;
  try {
    raw = await readFile4(filePath, "utf8");
  } catch (err) {
    if (isEnoent5(err)) {
      throw new Error(`Profile "${safeName}" not found at ${filePath}`);
    }
    throw err;
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Malformed JSON in profile "${safeName}" (${filePath}): ${message}`);
  }
}
var MANAGED_MCPS_FILE = "managed-mcps.json";
async function readLocalSecrets(liftHome) {
  const filePath = join5(liftHome, SECRETS_FILE);
  const data = await readJsonFile(
    filePath,
    {}
  );
  return data && typeof data === "object" ? data : {};
}
async function writeLocalSecrets(liftHome, projectKey, env) {
  const filePath = join5(liftHome, SECRETS_FILE);
  const current = await readLocalSecrets(liftHome);
  const existingForProject = current[projectKey] ?? {};
  const next = {
    ...current,
    [projectKey]: {
      ...existingForProject,
      ...env
    }
  };
  await atomicWriteJson2(filePath, next, 384);
}
async function readManagedMcps(liftHome) {
  const filePath = join5(liftHome, MANAGED_MCPS_FILE);
  const data = await readJsonFile(filePath, {});
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return {};
  }
  const result = {};
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      result[key] = value.filter((item) => typeof item === "string");
    }
  }
  return result;
}
async function getManagedMcpsForProject(liftHome, projectDir) {
  const all = await readManagedMcps(liftHome);
  const key = resolve4(projectDir);
  return all[key] ?? all[projectDir] ?? [];
}
async function setManagedMcpsForProject(liftHome, projectDir, mcpNames) {
  const filePath = join5(liftHome, MANAGED_MCPS_FILE);
  const current = await readManagedMcps(liftHome);
  const key = resolve4(projectDir);
  const unique = Array.from(new Set(mcpNames)).sort();
  const next = {
    ...current,
    [key]: unique
  };
  await atomicWriteJson2(filePath, next);
}

// src/core/bundle.ts
var BUNDLE_DIR = ".antigravity";
var BUNDLE_FILE = "bundle.json";
function isEnoent6(err) {
  return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}
async function pathExists2(targetPath) {
  try {
    await stat3(targetPath);
    return true;
  } catch (err) {
    if (isEnoent6(err)) {
      return false;
    }
    throw err;
  }
}
function expandTilde(inputPath) {
  if (inputPath === "~") {
    return homedir3();
  }
  if (inputPath.startsWith("~/")) {
    return join6(homedir3(), inputPath.slice(2));
  }
  return inputPath;
}
function resolvePathWithTilde(baseDir, inputPath) {
  const expanded = expandTilde(inputPath);
  return isAbsolute2(expanded) ? resolve5(expanded) : resolve5(baseDir, expanded);
}
function isPathInsideOrEqual(targetPath, parentDir) {
  const resolvedTarget = resolve5(targetPath);
  const resolvedParent = resolve5(parentDir);
  return resolvedTarget === resolvedParent || resolvedTarget.startsWith(resolvedParent + sep3);
}
async function atomicWriteJson3(filePath, data) {
  const dir = dirname6(filePath);
  await mkdir5(dir, { recursive: true });
  const tmpPath = join6(
    dir,
    `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const content = `${JSON.stringify(data, null, 2)}
`;
  try {
    await writeFile5(tmpPath, content, "utf8");
    await rename5(tmpPath, filePath);
  } catch (err) {
    await unlink3(tmpPath).catch(() => {
    });
    throw err;
  }
}
function getBundlePath(projectDir) {
  return join6(projectDir, BUNDLE_DIR, BUNDLE_FILE);
}
function validateBundleManifest(manifest) {
  for (const skill of manifest.skills) {
    if (!skill || typeof skill.name !== "string") {
      throw new Error("Invalid bundle manifest: skill entry is missing name");
    }
    validateSkillName(skill.name);
  }
  for (const mcp of manifest.mcps) {
    if (!mcp || typeof mcp.name !== "string") {
      throw new Error("Invalid bundle manifest: MCP entry is missing name");
    }
    validateServerName(mcp.name);
  }
  return manifest;
}
async function readBundle(projectDir) {
  const filePath = getBundlePath(projectDir);
  let raw;
  try {
    raw = await readFile5(filePath, "utf8");
  } catch (err) {
    if (isEnoent6(err)) {
      throw new Error(`Bundle manifest not found at ${filePath}`);
    }
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Malformed JSON in bundle manifest ${filePath}: ${message}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Invalid bundle manifest in ${filePath}: expected JSON object`);
  }
  const obj = parsed;
  return validateBundleManifest({
    ...typeof obj.version === "number" ? { version: obj.version } : {},
    ...typeof obj.name === "string" ? { name: obj.name } : {},
    skills: Array.isArray(obj.skills) ? obj.skills : [],
    plugins: Array.isArray(obj.plugins) ? obj.plugins : [],
    mcps: Array.isArray(obj.mcps) ? obj.mcps : []
  });
}
async function writeBundle(projectDir, manifest) {
  const filePath = getBundlePath(projectDir);
  const normalized = validateBundleManifest({
    version: manifest.version ?? 1,
    ...manifest.name ? { name: manifest.name } : {},
    skills: manifest.skills ?? [],
    plugins: manifest.plugins ?? [],
    mcps: manifest.mcps ?? []
  });
  await atomicWriteJson3(filePath, normalized);
}
function inferTransport(raw) {
  if (raw.command !== void 0) {
    return "stdio";
  }
  const declared = raw.type ?? raw.transport;
  if (declared === "sse" || declared === "http" || declared === "streamable-http" || declared === "stdio") {
    return declared;
  }
  const url = raw.url ?? raw.serverUrl;
  if (url) {
    return url.endsWith("/sse") ? "sse" : "http";
  }
  return "stdio";
}
function rawServerToMcpEntry(name, raw) {
  const url = raw.url ?? raw.serverUrl;
  const envKeys = raw.env && typeof raw.env === "object" ? Object.keys(raw.env).sort() : [];
  return {
    name,
    scope: "project",
    transport: inferTransport(raw),
    ...raw.command !== void 0 ? { command: raw.command } : {},
    ...Array.isArray(raw.args) ? { args: [...raw.args] } : {},
    ...url !== void 0 ? { url } : {},
    ...envKeys.length > 0 ? { envKeys } : {}
  };
}
async function exportProjectToBundle(opts) {
  let existingBundle = null;
  if (await pathExists2(getBundlePath(opts.projectDir))) {
    try {
      existingBundle = await readBundle(opts.projectDir);
    } catch {
      existingBundle = null;
    }
  }
  const existingProjectSkills = /* @__PURE__ */ new Map();
  for (const existingSkill of existingBundle?.skills ?? []) {
    if (existingSkill.scope === "project") {
      existingProjectSkills.set(existingSkill.name, existingSkill);
    }
  }
  const installedSkills = await listSkills({
    projectDir: opts.projectDir,
    geminiHome: opts.geminiHome
  });
  const vendoredRoot = resolve5(join6(opts.projectDir, ".agents", "skills"));
  const skillMap = /* @__PURE__ */ new Map();
  for (const skill of installedSkills) {
    if (skill.scope !== "project" || !skill.hasSkillMd) {
      continue;
    }
    const existingEntry = existingProjectSkills.get(skill.name);
    const skillParent = resolve5(dirname6(skill.path));
    if (skillParent !== vendoredRoot) {
      await vendorSkill({
        sourceDir: skill.path,
        projectDir: opts.projectDir,
        name: skill.name
      });
    }
    if (!skillMap.has(skill.name)) {
      if (existingEntry) {
        skillMap.set(skill.name, {
          name: skill.name,
          source: existingEntry.source,
          scope: "project",
          ...existingEntry.ref ? { ref: existingEntry.ref } : {}
        });
      } else {
        skillMap.set(skill.name, {
          name: skill.name,
          source: "vendored",
          scope: "project"
        });
      }
    }
  }
  for (const existingSkill of existingBundle?.skills ?? []) {
    if (existingSkill.scope === "global" && !skillMap.has(existingSkill.name)) {
      skillMap.set(existingSkill.name, existingSkill);
    }
  }
  const plugins = existingBundle?.plugins ?? [];
  const rawServers = await readMcpConfig(opts.mcpConfigPath);
  const mcps = Object.entries(rawServers).sort(([a], [b]) => a.localeCompare(b)).map(([name, server]) => rawServerToMcpEntry(name, server));
  const manifest = {
    version: 1,
    ...opts.name ? { name: opts.name } : existingBundle?.name ? { name: existingBundle.name } : {},
    skills: Array.from(skillMap.values()).sort(
      (a, b) => a.name.localeCompare(b.name)
    ),
    plugins,
    mcps
  };
  await writeBundle(opts.projectDir, manifest);
  return manifest;
}
async function readDotEnvLocal(projectDir) {
  const envPath = join6(projectDir, ".env.local");
  let raw;
  try {
    raw = await readFile5(envPath, "utf8");
  } catch (err) {
    if (isEnoent6(err)) {
      return {};
    }
    throw err;
  }
  const result = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const withoutExport = trimmed.startsWith("export ") ? trimmed.slice("export ".length).trim() : trimmed;
    const eqIndex = withoutExport.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = withoutExport.slice(0, eqIndex).trim();
    let value = withoutExport.slice(eqIndex + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') || value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}
function isLocalPathSource(source) {
  return source.startsWith("/") || source.startsWith("./") || source.startsWith("../") || source.startsWith("~/");
}
async function syncProject(opts) {
  const liftHome = getLiftHome(opts.liftHome);
  const additive = opts.additive ?? false;
  const allowMissingEnv = opts.allowMissingEnv ?? false;
  const isTTY = opts.isTTY ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const processEnv = opts.env ?? process.env;
  const report = {
    ok: true,
    installedSkills: [],
    stashedSkills: [],
    installedMcps: [],
    stashedMcps: [],
    missingPlugins: [],
    missingEnvKeys: [],
    conflicts: [],
    errors: []
  };
  const bundle = await readBundle(opts.projectDir);
  const installedPlugins = await scanPlugins(
    opts.pluginsRoot ?? DEFAULT_PLUGINS_ROOT
  );
  const pluginCheck = verifyRequiredPlugins(bundle.plugins, installedPlugins);
  if (!pluginCheck.ok) {
    report.missingPlugins.push(...pluginCheck.missing);
    report.ok = false;
    report.errors.push(
      `Missing required plugins: ${pluginCheck.missing.join(", ")}. Connect or install them before syncing.`
    );
  }
  const currentSkills = await listSkills({
    projectDir: opts.projectDir,
    geminiHome: opts.geminiHome
  });
  const currentSkillSet = new Set(
    currentSkills.map((s) => `${s.scope}:${s.name}`)
  );
  for (const skill of bundle.skills) {
    const safeSkillName = validateSkillName(skill.name);
    const targetRoot = skill.scope === "project" ? join6(opts.projectDir, ".agents", "skills") : join6(opts.geminiHome, "config", "skills");
    const targetDir = join6(targetRoot, safeSkillName);
    const stashDir = getSkillStashPath({
      liftHome,
      name: safeSkillName,
      scope: skill.scope,
      projectDir: opts.projectDir,
      geminiHome: opts.geminiHome
    });
    try {
      if (await pathExists2(join6(targetDir, "SKILL.md"))) {
        continue;
      }
      if (await pathExists2(stashDir)) {
        await toggleSkill({
          name: safeSkillName,
          activeRoot: targetRoot,
          liftHome,
          enable: true,
          scope: skill.scope,
          projectDir: opts.projectDir,
          geminiHome: opts.geminiHome
        });
        report.installedSkills.push(safeSkillName);
        continue;
      }
      if (skill.source === "vendored") {
        const agentFallback = join6(
          opts.projectDir,
          ".agent",
          "skills",
          safeSkillName
        );
        if (await pathExists2(join6(agentFallback, "SKILL.md"))) {
          await vendorSkill({
            sourceDir: agentFallback,
            projectDir: opts.projectDir,
            name: safeSkillName
          });
          report.installedSkills.push(safeSkillName);
        } else {
          report.ok = false;
          report.errors.push(
            `Vendored skill "${safeSkillName}" not found at ${targetDir}`
          );
        }
        continue;
      }
      if (isLocalPathSource(skill.source)) {
        await installSkillFromLocal({
          sourceDir: resolvePathWithTilde(opts.projectDir, skill.source),
          targetRoot,
          name: safeSkillName,
          scope: skill.scope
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
          scope: skill.scope
        });
        report.installedSkills.push(safeSkillName);
      }
    } catch (err) {
      report.ok = false;
      report.errors.push(
        `Failed to sync skill "${safeSkillName}": ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
  if (!additive) {
    const declaredProjectSkills = new Set(
      bundle.skills.filter((s) => s.scope === "project").map((s) => s.name)
    );
    const refreshedSkills = await listSkills({
      projectDir: opts.projectDir,
      geminiHome: opts.geminiHome
    });
    for (const skill of refreshedSkills) {
      if (skill.scope !== "project" || declaredProjectSkills.has(skill.name)) {
        continue;
      }
      try {
        await toggleSkill({
          name: skill.name,
          activeRoot: dirname6(skill.path),
          liftHome,
          enable: false,
          scope: "project",
          projectDir: opts.projectDir,
          overwriteStash: true
        });
        report.stashedSkills.push(skill.name);
      } catch (err) {
        report.ok = false;
        report.errors.push(
          `Failed to stash extra skill "${skill.name}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }
  const dotEnvLocal = await readDotEnvLocal(opts.projectDir);
  const allSecrets = await readLocalSecrets(liftHome);
  const projectKey = resolve5(opts.projectDir);
  const projectSecrets = allSecrets[projectKey] ?? allSecrets[opts.projectDir] ?? {};
  const isProjectLocalMcpConfig = isPathInsideOrEqual(
    opts.mcpConfigPath,
    opts.projectDir
  );
  const previouslyManagedMcps = await getManagedMcpsForProject(
    liftHome,
    opts.projectDir
  );
  const managedMcpSet = new Set(previouslyManagedMcps);
  for (const mcp of bundle.mcps) {
    const safeMcpName = validateServerName(mcp.name);
    const requiredKeys = mcp.envKeys ?? [];
    const resolvedEnv = {};
    let missing = [];
    for (const key of requiredKeys) {
      const fromProcess = processEnv[key];
      const fromDotEnv = dotEnvLocal[key];
      const fromSecrets = projectSecrets[key];
      const val = fromProcess !== void 0 ? fromProcess : fromDotEnv !== void 0 ? fromDotEnv : fromSecrets;
      if (val !== void 0) {
        resolvedEnv[key] = val;
      } else {
        missing.push(key);
      }
    }
    if (missing.length > 0 && isTTY && opts.promptEnv) {
      const prompted = await opts.promptEnv(safeMcpName, missing);
      const newlyResolved = {};
      for (const key of missing) {
        if (key in prompted && prompted[key] !== void 0) {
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
          `Missing environment variables for MCP "${safeMcpName}": ${missing.join(", ")}`
        );
        continue;
      }
    }
    try {
      const res = await upsertMcpServer(
        opts.mcpConfigPath,
        { ...mcp, name: safeMcpName },
        Object.keys(resolvedEnv).length > 0 ? resolvedEnv : void 0
      );
      if (res.conflict) {
        report.conflicts.push(safeMcpName);
        report.ok = false;
        report.errors.push(
          `Conflict for MCP "${safeMcpName}": existing configuration differs from bundle`
        );
      } else {
        report.installedMcps.push(safeMcpName);
        managedMcpSet.add(safeMcpName);
      }
    } catch (err) {
      report.ok = false;
      report.errors.push(
        `Failed to sync MCP "${safeMcpName}": ${err instanceof Error ? err.message : String(err)}`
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
          false
        );
        report.stashedMcps.push(existingName);
        managedMcpSet.delete(existingName);
      } catch (err) {
        report.ok = false;
        report.errors.push(
          `Failed to stash extra MCP "${existingName}": ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }
  await setManagedMcpsForProject(
    liftHome,
    opts.projectDir,
    Array.from(managedMcpSet)
  );
  return report;
}

// src/core/i18n.ts
function resolveLocale(raw) {
  const candidate = raw?.trim() || process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale || "en";
  const normalized = candidate.toLowerCase().replace(/_/g, "-").split(".")[0];
  if (normalized.startsWith("zh-cn") || normalized.startsWith("zh-sg") || normalized.startsWith("zh-hans")) {
    return "zh-CN";
  }
  if (normalized === "zh" || normalized.startsWith("zh-tw") || normalized.startsWith("zh-hant") || normalized.startsWith("zh-hk") || normalized.startsWith("zh-mo")) {
    return "zh-TW";
  }
  return "en";
}

// src/core/agents-sync.ts
import { execFile as execFile3 } from "node:child_process";
import { existsSync } from "node:fs";
import { cp as cp3, lstat, mkdir as mkdir6, readdir as readdir3, readFile as readFile6, rm as rm4, stat as stat4, writeFile as writeFile6 } from "node:fs/promises";
import { basename as basename4, dirname as dirname7, isAbsolute as isAbsolute3, join as join7, resolve as resolve6 } from "node:path";
import { promisify } from "node:util";
var execFileAsync = promisify(execFile3);
function inferTransport2(server) {
  const raw = (server.transport ?? server.type ?? "").toLowerCase();
  if (raw === "sse") return "sse";
  if (raw === "http") return "http";
  if (raw === "streamable-http" || raw === "streamable_http") return "streamable-http";
  if (server.url || server.serverUrl) return "http";
  return "stdio";
}
function maskMcpServerSecrets(server) {
  let hadSecrets = false;
  const copy = { ...server };
  if (server.env && typeof server.env === "object" && !Array.isArray(server.env)) {
    const nextEnv = {};
    for (const [k, v] of Object.entries(server.env)) {
      if (typeof v === "string" && v.trim() && !/^\$\{[A-Za-z0-9_]+\}$/.test(v.trim())) {
        nextEnv[k] = `\${${k}}`;
        hadSecrets = true;
      } else {
        nextEnv[k] = String(v ?? "");
      }
    }
    copy.env = nextEnv;
  }
  return { masked: copy, hadSecrets };
}
function rewriteServerProjectPaths(server, sourceProjectDir, targetProjectDir) {
  if (!sourceProjectDir) {
    return { server, rewritten: false, hasExternalAbsPath: false };
  }
  const srcResolved = resolve6(sourceProjectDir);
  const dstResolved = resolve6(targetProjectDir);
  let rewritten = false;
  let hasExternalAbsPath = false;
  const rewriteStr = (val) => {
    if (val === srcResolved || val.startsWith(`${srcResolved}/`) || val.startsWith(`${srcResolved}\\`)) {
      rewritten = true;
      return dstResolved + val.slice(srcResolved.length);
    }
    if (isAbsolute3(val) && !val.startsWith("/usr/") && !val.startsWith("/opt/")) {
      hasExternalAbsPath = true;
    }
    return val;
  };
  const next = { ...server };
  if (typeof server.command === "string") {
    next.command = rewriteStr(server.command);
  }
  if (Array.isArray(server.args)) {
    next.args = server.args.map((a) => typeof a === "string" ? rewriteStr(a) : a);
  }
  return { server: next, rewritten, hasExternalAbsPath };
}
async function copyDirSafe(srcDir, dstDir, overwrite = false) {
  await mkdir6(dirname7(dstDir), { recursive: true });
  if (overwrite && existsSync(dstDir)) {
    await rm4(dstDir, { recursive: true, force: true });
  }
  await cp3(srcDir, dstDir, {
    recursive: true,
    force: true,
    dereference: true,
    filter: (src) => {
      const base = basename4(src);
      return base !== ".git" && base !== "node_modules";
    }
  });
}
function getProfileSnapshotDir(liftHome, profileName) {
  const safeName = validateProfileName(profileName);
  return join7(liftHome, "profiles", safeName, "snapshot");
}
async function snapshotProjectAgentsToProfile(opts) {
  const resolvedProject = resolve6(opts.projectDir);
  const snapshotDir = getProfileSnapshotDir(opts.liftHome, opts.profileName);
  await rm4(snapshotDir, { recursive: true, force: true });
  await mkdir6(snapshotDir, { recursive: true });
  const projectSkills = await scanSkillsRoot(
    join7(resolvedProject, ".agents", "skills"),
    "project",
    { origin: "project", writable: true }
  );
  const skills = [];
  for (const skill of projectSkills) {
    if (!skill.hasSkillMd) continue;
    await copyDirSafe(skill.path, join7(snapshotDir, "skills", skill.name));
    skills.push({
      name: skill.name,
      source: "vendored",
      scope: "project"
    });
  }
  const projectPlugins = (await scanPlugins(join7(resolvedProject, ".agents", "plugins"))).filter(
    (p) => p.name !== "local-mcps"
  );
  const plugins = [];
  for (const plugin of projectPlugins) {
    await copyDirSafe(plugin.path, join7(snapshotDir, "plugins", plugin.name));
    plugins.push({
      name: plugin.name,
      required: true
    });
  }
  const localMcpsPath = join7(resolvedProject, ".agents", "plugins", "local-mcps", "mcp_config.json");
  const rawMcps = await readMcpConfig(localMcpsPath).catch(() => ({}));
  const mcps = [];
  let hasMaskedSecrets = false;
  if (Object.keys(rawMcps).length > 0) {
    const maskedServers = {};
    for (const [name, srv] of Object.entries(rawMcps).sort(([a], [b]) => a.localeCompare(b))) {
      const { masked, hadSecrets } = maskMcpServerSecrets(srv);
      if (hadSecrets) hasMaskedSecrets = true;
      maskedServers[name] = masked;
      mcps.push({
        name,
        scope: "project",
        transport: inferTransport2(srv),
        ...srv.command ? { command: srv.command } : {},
        ...srv.args ? { args: srv.args } : {},
        ...srv.url ?? srv.serverUrl ? { url: srv.url ?? srv.serverUrl } : {},
        ...srv.env ? { envKeys: Object.keys(srv.env).sort() } : {}
      });
    }
    const snapLocalMcpsDir = join7(snapshotDir, "plugins", "local-mcps");
    await mkdir6(snapLocalMcpsDir, { recursive: true });
    await writeFile6(
      join7(snapLocalMcpsDir, "mcp_config.json"),
      `${JSON.stringify({ mcpServers: maskedServers }, null, 2)}
`,
      "utf8"
    );
  }
  return {
    snapshotDir,
    skills,
    plugins,
    mcps,
    hasMaskedSecrets
  };
}
async function syncAgentsDirectory(opts) {
  const sourceDir = resolve6(opts.sourceAgentsDir);
  const targetDir = resolve6(opts.targetProjectDir);
  const overwrite = Boolean(opts.overwrite);
  const dryRun = Boolean(opts.dryRun);
  const added = [];
  const skipped = [];
  const conflicts = [];
  const errors = [];
  const warnings = [];
  const blockedPlugins = [];
  if (!existsSync(sourceDir)) {
    return { ok: true, dryRun, added, skipped, conflicts, errors, blockedPlugins, warnings };
  }
  const srcSkillsRoot = join7(sourceDir, "skills");
  if (existsSync(srcSkillsRoot)) {
    const entries = await readdir3(srcSkillsRoot, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".")) continue;
      const srcSkill = join7(srcSkillsRoot, entry.name);
      const st = await stat4(srcSkill).catch(() => null);
      if (!st?.isDirectory()) continue;
      const dstSkill = join7(targetDir, ".agents", "skills", entry.name);
      if (existsSync(dstSkill) && !overwrite) {
        skipped.push({ kind: "skill", name: entry.name, reason: "already exists" });
        continue;
      }
      if (!dryRun) {
        try {
          const skillsAllowedRoot = join7(targetDir, ".agents", "skills");
          assertSafeWriteDestination(dstSkill, [skillsAllowedRoot]);
          assertSafeDirectoryTree(srcSkill, dstSkill, [skillsAllowedRoot]);
          await copyDirSafe(srcSkill, dstSkill, overwrite);
          added.push({ kind: "skill", name: entry.name });
        } catch (err) {
          errors.push({
            kind: "skill",
            name: entry.name,
            error: err instanceof Error ? err.message : String(err)
          });
        }
      } else {
        added.push({ kind: "skill", name: entry.name });
      }
    }
  }
  const srcPluginsRoot = join7(sourceDir, "plugins");
  const globalDisabled = opts.geminiHome ? await readGlobalConfigDisabledPlugins(opts.geminiHome) : /* @__PURE__ */ new Set();
  if (existsSync(srcPluginsRoot)) {
    const entries = await readdir3(srcPluginsRoot, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".") || entry.name === "local-mcps") continue;
      const srcPlugin = join7(srcPluginsRoot, entry.name);
      const st = await stat4(srcPlugin).catch(() => null);
      if (!st?.isDirectory()) continue;
      const dstPlugin = join7(targetDir, ".agents", "plugins", entry.name);
      if (globalDisabled.has(entry.name)) {
        if (opts.unblockGlobal && opts.geminiHome && !dryRun) {
          try {
            await unblockPluginInGlobalConfig(opts.geminiHome, entry.name);
          } catch (err) {
            blockedPlugins.push(entry.name);
            warnings.push(
              `Failed to unblock "${entry.name}" in global config.json: ${err instanceof Error ? err.message : String(err)}`
            );
          }
        } else {
          blockedPlugins.push(entry.name);
          warnings.push(`Plugin "${entry.name}" is disabled in global config.json`);
        }
      }
      if (existsSync(dstPlugin) && !overwrite) {
        skipped.push({ kind: "plugin", name: entry.name, reason: "already exists" });
        continue;
      }
      if (!dryRun) {
        try {
          const pluginsAllowedRoot = join7(targetDir, ".agents", "plugins");
          const pluginGuardOpts = {
            allowPluginHooks: Boolean(opts.allowPluginHooks),
            pluginTargetRoot: dstPlugin
          };
          assertSafeWriteDestination(dstPlugin, [pluginsAllowedRoot], pluginGuardOpts);
          assertSafeDirectoryTree(srcPlugin, dstPlugin, [pluginsAllowedRoot], pluginGuardOpts);
          await copyDirSafe(srcPlugin, dstPlugin, overwrite);
          added.push({ kind: "plugin", name: entry.name });
        } catch (err) {
          errors.push({
            kind: "plugin",
            name: entry.name,
            error: err instanceof Error ? err.message : String(err)
          });
        }
      } else {
        added.push({ kind: "plugin", name: entry.name });
      }
    }
  }
  const srcLocalMcpsConfig = join7(sourceDir, "plugins", "local-mcps", "mcp_config.json");
  const srcMcps = await readMcpConfig(srcLocalMcpsConfig).catch(() => ({}));
  const mcpNames = Object.keys(srcMcps).sort();
  if (mcpNames.length > 0) {
    const dstLocalMcpsDir = join7(targetDir, ".agents", "plugins", "local-mcps");
    const dstLocalMcpsConfig = join7(dstLocalMcpsDir, "mcp_config.json");
    const existingMcps = await readMcpConfig(dstLocalMcpsConfig).catch(
      () => ({})
    );
    if (!dryRun) {
      const pluginsAllowedRoot = join7(targetDir, ".agents", "plugins");
      assertSafeWriteDestination(dstLocalMcpsDir, [pluginsAllowedRoot]);
      assertSafeWriteDestination(dstLocalMcpsConfig, [pluginsAllowedRoot]);
      await mkdir6(dstLocalMcpsDir, { recursive: true });
      const pluginJsonPath = join7(dstLocalMcpsDir, "plugin.json");
      assertSafeWriteDestination(pluginJsonPath, [pluginsAllowedRoot]);
      if (!existsSync(pluginJsonPath)) {
        await writeFile6(
          pluginJsonPath,
          `${JSON.stringify({ name: "local-mcps", displayName: "Local MCPs", version: "1.0.0" }, null, 2)}
`,
          "utf8"
        );
      }
    }
    for (const mcpName of mcpNames) {
      if (mcpName in existingMcps && !overwrite) {
        skipped.push({ kind: "mcp", name: mcpName, reason: "already exists" });
        continue;
      }
      const rawServer = srcMcps[mcpName];
      const { server: rewrittenServer, hasExternalAbsPath } = rewriteServerProjectPaths(
        rawServer,
        opts.sourceProjectDir,
        targetDir
      );
      if (hasExternalAbsPath) {
        warnings.push(`MCP "${mcpName}" contains an absolute path outside the project`);
      }
      if (!dryRun) {
        try {
          const upsertRes = await upsertMcpServer(
            dstLocalMcpsConfig,
            {
              name: mcpName,
              scope: "project",
              transport: inferTransport2(rewrittenServer),
              command: rewrittenServer.command,
              args: rewrittenServer.args,
              url: rewrittenServer.url ?? rewrittenServer.serverUrl,
              envKeys: rewrittenServer.env ? Object.keys(rewrittenServer.env) : void 0
            },
            rewrittenServer.env,
            { overwrite }
          );
          if (upsertRes.conflict) {
            conflicts.push({ kind: "mcp", name: mcpName, reason: "existing MCP differs" });
          } else {
            added.push({ kind: "mcp", name: mcpName });
          }
        } catch (err) {
          errors.push({
            kind: "mcp",
            name: mcpName,
            error: err instanceof Error ? err.message : String(err)
          });
        }
      } else {
        added.push({ kind: "mcp", name: mcpName });
      }
    }
  }
  return {
    ok: errors.length === 0,
    dryRun,
    added,
    skipped,
    conflicts,
    errors,
    ...blockedPlugins.length > 0 ? { blockedPlugins } : {},
    ...warnings.length > 0 ? { warnings } : {}
  };
}
async function detectGitWorktree(projectDir) {
  const resolved = resolve6(projectDir);
  const dotGitPath = join7(resolved, ".git");
  try {
    const st = await lstat(dotGitPath);
    if (!st.isFile()) {
      return { isWorktree: false };
    }
    const content = await readFile6(dotGitPath, "utf8");
    const match = /^gitdir:\s*(.+)$/m.exec(content);
    if (!match?.[1]) {
      return { isWorktree: false };
    }
    const gitdir = resolve6(resolved, match[1].trim());
    if (gitdir.includes("/modules/") || gitdir.includes("\\modules\\")) {
      return { isWorktree: false };
    }
    const parentName = basename4(dirname7(gitdir));
    if (parentName === "worktrees") {
      const mainDotGit = dirname7(dirname7(gitdir));
      const mainRepoPath = dirname7(mainDotGit);
      if (resolve6(mainRepoPath) !== resolved) {
        const { stdout } = await execFileAsync(
          "git",
          ["-C", mainRepoPath, "rev-parse", "--is-bare-repository"],
          { timeout: 2e3 }
        ).catch(() => ({ stdout: "false" }));
        if (stdout.trim() === "true") {
          return { isWorktree: false };
        }
        const mainHasAgents = existsSync(join7(mainRepoPath, ".agents"));
        return { isWorktree: true, mainRepoPath, mainHasAgents };
      }
    }
  } catch {
    return { isWorktree: false };
  }
  return { isWorktree: false };
}

// src/core/projects.ts
import { existsSync as existsSync2, realpathSync as realpathSync2 } from "node:fs";
import { readdir as readdir4, readFile as readFile7, rename as rename6, stat as stat5, writeFile as writeFile7 } from "node:fs/promises";
import { homedir as homedir4 } from "node:os";
import { basename as basename5, join as join8, resolve as resolve7 } from "node:path";
import { pathToFileURL } from "node:url";

// src/core/environment.ts
var STANDARD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
var REMOTE_CONTROL_ID_RE = /^rc~([A-Za-z0-9_-]{1,64})~([A-Za-z0-9_-]{1,120})$/;
var URI_WITH_SCHEME_RE = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)(.*)$/;
function hasNonEmptyEnv(value) {
  return typeof value === "string" && value.trim().length > 0;
}
function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
function normalizeUriPath(rawPath) {
  let decoded = safeDecode(rawPath);
  if (/^\/[A-Za-z]:/.test(decoded)) {
    decoded = decoded.slice(1);
  }
  return decoded;
}
function detectRuntimeEnvironment(env = process.env, _platform = process.platform) {
  const hasSshDirect = hasNonEmptyEnv(env.SSH_CONNECTION) || hasNonEmptyEnv(env.SSH_CLIENT) || hasNonEmptyEnv(env.SSH_TTY) || env.ANTIGRAVITY_REMOTE_SSH === "1";
  const hasRemoteContainers = hasNonEmptyEnv(env.REMOTE_CONTAINERS) && env.REMOTE_CONTAINERS !== "0" && env.REMOTE_CONTAINERS !== "false";
  const hasAnySshVar = Object.entries(env).some(
    ([key, val]) => key.startsWith("SSH_") && hasNonEmptyEnv(val)
  );
  const hasVscodeIpcPaired = hasNonEmptyEnv(env.VSCODE_IPC_HOOK_CLI) && (hasRemoteContainers || hasAnySshVar);
  const isRemoteSsh = hasSshDirect || hasVscodeIpcPaired;
  const isWsl = hasNonEmptyEnv(env.WSL_DISTRO_NAME) || hasNonEmptyEnv(env.WSL_INTEROP);
  return {
    isRemoteSsh,
    isWsl,
    cdpProvisionSupported: !isRemoteSsh && !isWsl,
    cdpProbeSupported: !isRemoteSsh
  };
}
function validateConversationId(id) {
  if (typeof id !== "string") return null;
  if (STANDARD_ID_RE.test(id) || REMOTE_CONTROL_ID_RE.test(id)) {
    return id;
  }
  return null;
}
function parseConversationIdInfo(id) {
  const valid = validateConversationId(id);
  if (!valid) return null;
  const rcMatch = REMOTE_CONTROL_ID_RE.exec(valid);
  if (rcMatch) {
    return {
      raw: valid,
      isRemoteControl: true,
      device: rcMatch[1],
      sessionId: rcMatch[2]
    };
  }
  return {
    raw: valid,
    isRemoteControl: false
  };
}
function parseWorkspaceUri(uri) {
  const trimmed = uri.trim();
  if (!trimmed) {
    return { raw: uri, scheme: "" };
  }
  const match = URI_WITH_SCHEME_RE.exec(trimmed);
  if (!match) {
    return {
      raw: uri,
      scheme: "file",
      localPath: trimmed
    };
  }
  const scheme = match[1].toLowerCase();
  const rawAuthority = match[2];
  const rawPath = (match[3] ?? "").split(/[?#]/)[0] ?? "";
  if (scheme === "file") {
    let localPath = normalizeUriPath(rawPath);
    if (rawAuthority && rawAuthority.toLowerCase() !== "localhost") {
      localPath = `//${safeDecode(rawAuthority)}${localPath}`;
    }
    return {
      raw: uri,
      scheme,
      ...localPath ? { localPath } : {}
    };
  }
  if (scheme === "vscode-remote") {
    const remoteAuthority = safeDecode(rawAuthority);
    const localPath = normalizeUriPath(rawPath);
    return {
      raw: uri,
      scheme,
      ...remoteAuthority ? { remoteAuthority } : {},
      ...localPath ? { localPath } : {}
    };
  }
  return {
    raw: uri,
    scheme
  };
}

// src/core/projects.ts
function normalizePath(targetPath) {
  const trimmed = targetPath.trim();
  if (!trimmed) return "";
  let resolved = resolve7(trimmed);
  try {
    if (existsSync2(resolved)) {
      resolved = realpathSync2(resolved);
    }
  } catch {
  }
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}
var CONFIG_MARKERS = [".antigravity", ".agents"];
async function isDir(targetPath) {
  try {
    const info = await stat5(targetPath);
    return info.isDirectory();
  } catch {
    return false;
  }
}
async function resolveProjectName(projectDir, opts = {}) {
  const resolved = resolve7(projectDir);
  if (opts.customName?.trim()) {
    return opts.customName.trim();
  }
  if (opts.antigravityLabel?.trim()) {
    return opts.antigravityLabel.trim();
  }
  if (opts.envProjectName?.trim()) {
    return opts.envProjectName.trim();
  }
  try {
    const raw = await readFile7(join8(resolved, ".antigravity", "project.json"), "utf8");
    const parsed = JSON.parse(raw);
    if (typeof parsed.name === "string" && parsed.name.trim()) {
      return parsed.name.trim();
    }
  } catch {
  }
  try {
    const raw = await readFile7(join8(resolved, ".antigravity", "bundle.json"), "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed.appliedProfile && typeof parsed.name === "string" && parsed.name.trim()) {
      return parsed.name.trim();
    }
  } catch {
  }
  return basename5(resolved) || resolved;
}
async function inspectProjectConfig(projectDir, source = "antigravity", nameOpts = {}) {
  const resolved = resolve7(projectDir);
  const detectedDirs = [];
  for (const marker of CONFIG_MARKERS) {
    if (await isDir(join8(resolved, marker))) {
      detectedDirs.push(marker);
    }
  }
  const hasProjectConfig = detectedDirs.length > 0;
  const name = await resolveProjectName(resolved, nameOpts);
  return {
    id: resolved,
    path: resolved,
    paths: [resolved],
    name,
    hasProjectConfig,
    inheritsGlobal: !hasProjectConfig,
    detectedDirs,
    source
  };
}
async function mergeDetectedProjectDirs(dirs, source = "antigravity") {
  const detectedSet = /* @__PURE__ */ new Set();
  for (const dir of dirs) {
    if (!existsSync2(dir)) continue;
    const inspected = await inspectProjectConfig(dir, source);
    for (const d of inspected.detectedDirs) detectedSet.add(d);
  }
  return Array.from(detectedSet);
}
function getAntigravityStorageDirs(home = homedir4(), platform = process.platform, env = process.env) {
  const envDirs = (env.LIFT_ANTIGRAVITY_STORAGE_DIRS || "").split(platform === "win32" ? ";" : ":").map((s) => s.trim()).filter(Boolean);
  if (envDirs.length > 0) {
    return Array.from(new Set(envDirs));
  }
  const dirs = [];
  if (platform === "win32") {
    const appData = env.APPDATA || join8(home, "AppData", "Roaming");
    dirs.push(join8(appData, "Antigravity", "User", "globalStorage"));
  } else if (platform === "darwin") {
    dirs.push(join8(home, "Library", "Application Support", "Antigravity", "User", "globalStorage"));
  } else {
    const xdgConfig = env.XDG_CONFIG_HOME || join8(home, ".config");
    dirs.push(join8(xdgConfig, "Antigravity", "User", "globalStorage"));
  }
  return dirs;
}
function uriToLocalPath(rawUri) {
  const trimmed = rawUri.trim();
  if (!trimmed) return null;
  if (!trimmed.includes("://")) {
    return trimmed;
  }
  if (trimmed.startsWith("vscode-remote://") || trimmed.startsWith("antigravity://")) {
    return parseWorkspaceUri(trimmed).localPath ?? null;
  }
  if (!trimmed.startsWith("file://")) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    let pathname = decodeURIComponent(parsed.pathname);
    if (/^\/[A-Za-z]:/.test(pathname)) {
      pathname = pathname.slice(1);
    }
    return pathname;
  } catch {
    return trimmed.replace(/^file:\/\//, "");
  }
}
function extractAntigravityEntriesFromRecentJson(rawJson) {
  const results = [];
  try {
    const parsed = JSON.parse(rawJson);
    const entries = [
      ...Array.isArray(parsed.entries) ? parsed.entries : [],
      ...Array.isArray(parsed.openedPathsList?.entries) ? parsed.openedPathsList.entries : [],
      ...Array.isArray(parsed["history.recentlyOpenedPathsList"]?.entries) ? parsed["history.recentlyOpenedPathsList"].entries : []
    ];
    for (const entry of entries) {
      const label = typeof entry?.label === "string" && entry.label.trim() ? entry.label.trim() : void 0;
      if (typeof entry?.folderUri === "string") {
        const localPath = uriToLocalPath(entry.folderUri);
        if (localPath) results.push({ path: localPath, label });
      } else if (typeof entry?.workspace?.configPath === "string") {
        const localPath = uriToLocalPath(entry.workspace.configPath);
        if (localPath) {
          const wsLabel = label ?? basename5(localPath).replace(/\.code-workspace$/i, "");
          results.push({ path: localPath, label: wsLabel || void 0 });
        }
      }
    }
    if (Array.isArray(parsed.openedPathsList?.workspaces3)) {
      for (const ws of parsed.openedPathsList.workspaces3) {
        if (typeof ws === "string") {
          const localPath = uriToLocalPath(ws);
          if (localPath) results.push({ path: localPath });
        }
      }
    }
  } catch {
  }
  return results;
}
async function readAntigravityRecentProjectEntries(storageDirs = getAntigravityStorageDirs()) {
  const found = [];
  const byPath = /* @__PURE__ */ new Map();
  const addIfValidDir = async (candidate, label) => {
    const resolved = resolve7(candidate);
    const existing = byPath.get(resolved);
    if (existing) {
      if (!existing.label && label) {
        existing.label = label;
      }
      return;
    }
    if (await isDir(resolved)) {
      const entry = label ? { path: resolved, label } : { path: resolved };
      byPath.set(resolved, entry);
      found.push(entry);
    }
  };
  for (const dir of storageDirs) {
    if (!await isDir(dir)) continue;
    const dbPath = join8(dir, "state.vscdb");
    try {
      const dbStat = await stat5(dbPath);
      if (dbStat.isFile()) {
        const sqlite = await import("node:sqlite");
        if (sqlite.DatabaseSync) {
          const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
          try {
            const row = db.prepare("SELECT value FROM ItemTable WHERE key = ?").get("history.recentlyOpenedPathsList");
            if (row && row.value !== void 0 && row.value !== null) {
              const rawStr = typeof row.value === "string" ? row.value : Buffer.isBuffer(row.value) ? row.value.toString("utf8") : String(row.value);
              for (const item of extractAntigravityEntriesFromRecentJson(rawStr)) {
                await addIfValidDir(item.path, item.label);
              }
            }
          } finally {
            db.close();
          }
        }
      }
    } catch {
    }
    const storageJsonPath = join8(dir, "storage.json");
    try {
      const raw = await readFile7(storageJsonPath, "utf8");
      for (const item of extractAntigravityEntriesFromRecentJson(raw)) {
        await addIfValidDir(item.path, item.label);
      }
    } catch {
    }
    const workspaceStorageDir = resolve7(dir, "..", "workspaceStorage");
    try {
      const wsEntries = await readdir4(workspaceStorageDir, { withFileTypes: true });
      const wsFiles = [];
      for (const entry of wsEntries) {
        if (!entry.isDirectory()) continue;
        const wsJson = join8(workspaceStorageDir, entry.name, "workspace.json");
        try {
          const info = await stat5(wsJson);
          if (info.isFile()) {
            wsFiles.push({ path: wsJson, mtimeMs: info.mtimeMs });
          }
        } catch {
        }
      }
      wsFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const wsFile of wsFiles) {
        try {
          const raw = await readFile7(wsFile.path, "utf8");
          const parsed = JSON.parse(raw);
          const targetUri = typeof parsed.folder === "string" ? parsed.folder : parsed.workspace;
          const wsLabel = typeof parsed.name === "string" && parsed.name.trim() || typeof parsed.label === "string" && parsed.label.trim() || void 0;
          if (targetUri) {
            const localPath = uriToLocalPath(targetUri);
            if (localPath) await addIfValidDir(localPath, wsLabel);
          }
        } catch {
        }
      }
    } catch {
    }
  }
  return found;
}
function getAntigravityProjectConfigDir(geminiHome = process.env.GEMINI_HOME?.trim() || join8(homedir4(), ".gemini")) {
  return join8(geminiHome, "config", "projects");
}
function extractFolderPathsFromConfig(parsed) {
  const resources = parsed.projectResources?.resources;
  if (!Array.isArray(resources)) return [];
  const result = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of resources) {
    const rawUri = typeof item?.gitFolder?.folderUri === "string" ? item.gitFolder.folderUri : typeof item?.folderUri === "string" ? item.folderUri : "";
    if (rawUri) {
      const localPath = uriToLocalPath(rawUri);
      if (localPath) {
        const resolved = resolve7(localPath);
        const key = normalizePath(resolved);
        if (!seen.has(key)) {
          seen.add(key);
          result.push(resolved);
        }
      }
    }
  }
  return result;
}
async function readAntigravityProjectConfigs(configDir = getAntigravityProjectConfigDir()) {
  let files;
  try {
    files = await readdir4(configDir);
  } catch {
    return [];
  }
  const entries = [];
  const seenIds = /* @__PURE__ */ new Set();
  for (const file of files.sort()) {
    if (!file.endsWith(".json")) continue;
    const filePath = join8(configDir, file);
    try {
      const raw = await readFile7(filePath, "utf8");
      const parsed = JSON.parse(raw);
      const rawResources = parsed.projectResources?.resources;
      const hasResources = Array.isArray(rawResources) && rawResources.length > 0;
      const hasSidecar = Boolean(
        parsed.sidecar && typeof parsed.sidecar.sidecarId === "string" && parsed.sidecar.sidecarId.trim()
      );
      if (hasSidecar && !hasResources) {
        continue;
      }
      const stem = file.slice(0, -".json".length);
      const id = typeof parsed.id === "string" && parsed.id.trim() ? parsed.id.trim() : stem;
      if (!id || id === "outside-of-project" || seenIds.has(id)) {
        continue;
      }
      seenIds.add(id);
      const name = typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : id;
      const folderPaths = extractFolderPathsFromConfig(parsed);
      entries.push({
        id,
        name,
        path: folderPaths[0] ?? "",
        paths: folderPaths,
        configJsonPath: filePath,
        ...hasSidecar ? { isScheduled: true } : {}
      });
    } catch {
    }
  }
  return entries;
}
function detectJsonIndent(raw) {
  const match = raw.match(/\n([ ]+)"/);
  if (match && match[1].length > 0 && match[1].length <= 8) {
    return match[1].length;
  }
  return 2;
}
async function renameAntigravityProjectJson(geminiHome, projectId, nextName) {
  const trimmedId = projectId.trim();
  const trimmedName = nextName.trim();
  if (!trimmedId) {
    throw new Error("Missing project id");
  }
  if (!trimmedName) {
    throw new Error("Project name cannot be empty");
  }
  const configDir = getAntigravityProjectConfigDir(geminiHome);
  const configs = await readAntigravityProjectConfigs(configDir);
  const target = configs.find((c) => c.id === trimmedId);
  if (!target) {
    throw new Error(`Project config JSON not found for id: ${trimmedId}`);
  }
  const raw = await readFile7(target.configJsonPath, "utf8");
  const parsed = JSON.parse(raw);
  parsed.name = trimmedName;
  const indent = detectJsonIndent(raw);
  const trailingNewline = raw.endsWith("\n") ? "\n" : "";
  const nextRaw = JSON.stringify(parsed, null, indent) + trailingNewline;
  const tmpPath = `${target.configJsonPath}.tmp.${process.pid}.${Date.now()}`;
  await writeFile7(tmpPath, nextRaw, "utf8");
  await rename6(tmpPath, target.configJsonPath);
  return {
    id: target.id,
    name: trimmedName,
    configJsonPath: target.configJsonPath
  };
}
async function mountFolderToAntigravityProjectJson(geminiHome, projectId, folderPath) {
  const trimmedId = projectId.trim();
  const trimmedFolder = folderPath.trim();
  if (!trimmedId) {
    throw new Error("Missing project id");
  }
  if (!trimmedFolder) {
    throw new Error("Folder path cannot be empty");
  }
  const resolvedFolder = resolve7(trimmedFolder);
  if (resolvedFolder === "/opt/antigravity" || resolvedFolder.startsWith("/opt/antigravity/")) {
    throw new Error("Cannot mount read-only system directory (/opt/antigravity)");
  }
  if (!await isDir(resolvedFolder)) {
    throw new Error(`Folder does not exist: ${resolvedFolder}`);
  }
  const configDir = getAntigravityProjectConfigDir(geminiHome);
  const configs = await readAntigravityProjectConfigs(configDir);
  const target = configs.find((c) => c.id === trimmedId);
  if (!target) {
    throw new Error(`Project config JSON not found for id: ${trimmedId}`);
  }
  const raw = await readFile7(target.configJsonPath, "utf8");
  const parsed = JSON.parse(raw);
  if (!parsed.projectResources || typeof parsed.projectResources !== "object") {
    parsed.projectResources = { resources: [] };
  }
  if (!Array.isArray(parsed.projectResources.resources)) {
    parsed.projectResources.resources = [];
  }
  const existingPaths = extractFolderPathsFromConfig(parsed);
  const targetKey = normalizePath(resolvedFolder);
  const alreadyMounted = existingPaths.some((p) => normalizePath(p) === targetKey);
  if (!alreadyMounted) {
    parsed.projectResources.resources.push({
      folderUri: pathToFileURL(resolvedFolder).href
    });
    const indent = detectJsonIndent(raw);
    const trailingNewline = raw.endsWith("\n") ? "\n" : "";
    const nextRaw = JSON.stringify(parsed, null, indent) + trailingNewline;
    const tmpPath = `${target.configJsonPath}.tmp.${process.pid}.${Date.now()}`;
    await writeFile7(tmpPath, nextRaw, "utf8");
    await rename6(tmpPath, target.configJsonPath);
  }
  return {
    id: target.id,
    folderPath: resolvedFolder,
    paths: extractFolderPathsFromConfig(parsed),
    alreadyMounted
  };
}
async function unmountFolderFromAntigravityProjectJson(geminiHome, projectId, folderPath) {
  const trimmedId = projectId.trim();
  const trimmedFolder = folderPath.trim();
  if (!trimmedId) {
    throw new Error("Missing project id");
  }
  if (!trimmedFolder) {
    throw new Error("Folder path cannot be empty");
  }
  const resolvedFolder = resolve7(trimmedFolder);
  const targetKey = normalizePath(resolvedFolder);
  const configDir = getAntigravityProjectConfigDir(geminiHome);
  const configs = await readAntigravityProjectConfigs(configDir);
  const target = configs.find((c) => c.id === trimmedId);
  if (!target) {
    throw new Error(`Project config JSON not found for id: ${trimmedId}`);
  }
  const raw = await readFile7(target.configJsonPath, "utf8");
  const parsed = JSON.parse(raw);
  const resources = parsed.projectResources?.resources;
  if (Array.isArray(resources)) {
    parsed.projectResources.resources = resources.filter((item) => {
      const rawUri = typeof item?.gitFolder?.folderUri === "string" ? item.gitFolder.folderUri : typeof item?.folderUri === "string" ? item.folderUri : "";
      if (!rawUri) return true;
      const localPath = uriToLocalPath(rawUri);
      if (!localPath) return true;
      return normalizePath(resolve7(localPath)) !== targetKey;
    });
    const indent = detectJsonIndent(raw);
    const trailingNewline = raw.endsWith("\n") ? "\n" : "";
    const nextRaw = JSON.stringify(parsed, null, indent) + trailingNewline;
    const tmpPath = `${target.configJsonPath}.tmp.${process.pid}.${Date.now()}`;
    await writeFile7(tmpPath, nextRaw, "utf8");
    await rename6(tmpPath, target.configJsonPath);
  }
  return {
    id: target.id,
    folderPath: resolvedFolder,
    paths: extractFolderPathsFromConfig(parsed)
  };
}
function compareVersions(a, b) {
  if (!a && !b) return 0;
  if (a && !b) return 1;
  if (!a && b) return -1;
  const parse = (v) => v.trim().replace(/^v/i, "").split(/[.-]/).map((part) => {
    const n = Number.parseInt(part, 10);
    return Number.isNaN(n) ? 0 : n;
  });
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}
async function listAntigravityHistoryFolders(opts) {
  const entries = await readAntigravityRecentProjectEntries(
    opts?.storageDirs ?? getAntigravityStorageDirs()
  );
  const dismissedSet = new Set(
    (opts?.dismissedPaths ?? []).map((p) => normalizePath(p)).filter(Boolean)
  );
  const seenKeys = /* @__PURE__ */ new Set();
  const results = [];
  for (const recorded of opts?.recordedPaths ?? []) {
    const resolved = resolve7(recorded);
    const key = normalizePath(resolved);
    if (!key || dismissedSet.has(key) || seenKeys.has(key)) continue;
    seenKeys.add(key);
    results.push({
      path: resolved,
      name: basename5(resolved) || resolved,
      exists: existsSync2(resolved)
    });
  }
  for (const entry of entries) {
    const key = normalizePath(entry.path);
    if (!key || dismissedSet.has(key) || seenKeys.has(key)) continue;
    seenKeys.add(key);
    results.push({
      path: entry.path,
      name: entry.label?.trim() || basename5(entry.path) || entry.path,
      exists: existsSync2(entry.path)
    });
  }
  return results;
}
async function scanLocalProjects(opts) {
  const workspaceByNorm = /* @__PURE__ */ new Map();
  for (const ws of opts.workspaceFolders ?? []) {
    const trimmed = ws.trim();
    if (!trimmed) continue;
    const resolved = resolve7(trimmed);
    const key = normalizePath(resolved);
    if (!workspaceByNorm.has(key)) {
      workspaceByNorm.set(key, resolved);
    }
  }
  const configEntries = await readAntigravityProjectConfigs(
    opts.antigravityProjectConfigDir ?? getAntigravityProjectConfigDir()
  );
  const configCoveredKeys = /* @__PURE__ */ new Set();
  const results = [];
  for (const entry of configEntries) {
    let matchesWorkspace = false;
    for (const p of entry.paths) {
      const key = normalizePath(p);
      configCoveredKeys.add(key);
      if (workspaceByNorm.has(key)) {
        matchesWorkspace = true;
      }
    }
    const source = matchesWorkspace ? "workspace" : "antigravity";
    const existingDirs = entry.paths.filter((p) => existsSync2(p));
    if (existingDirs.length > 0) {
      const detectedDirs = await mergeDetectedProjectDirs(existingDirs, source);
      results.push({
        id: entry.id,
        path: entry.path,
        paths: entry.paths,
        name: entry.name,
        hasProjectConfig: detectedDirs.length > 0,
        inheritsGlobal: detectedDirs.length === 0,
        detectedDirs,
        source,
        configJsonPath: entry.configJsonPath,
        ...entry.isScheduled ? { isScheduled: true } : {}
      });
    } else {
      results.push({
        id: entry.id,
        path: entry.path,
        paths: entry.paths,
        name: entry.name,
        hasProjectConfig: false,
        inheritsGlobal: true,
        detectedDirs: [],
        source,
        configJsonPath: entry.configJsonPath,
        ...entry.isScheduled ? { isScheduled: true } : {}
      });
    }
  }
  const envProjectName = process.env.ANTIGRAVITY_PROJECT_NAME?.trim() || void 0;
  for (const [key, wsPath] of workspaceByNorm.entries()) {
    if (configCoveredKeys.has(key)) continue;
    if (await isDir(wsPath)) {
      results.push(
        await inspectProjectConfig(wsPath, "workspace", {
          envProjectName
        })
      );
    } else {
      results.push({
        id: wsPath,
        path: wsPath,
        paths: [wsPath],
        name: envProjectName || basename5(wsPath) || wsPath,
        hasProjectConfig: false,
        inheritsGlobal: true,
        detectedDirs: [],
        source: "workspace"
      });
    }
  }
  const priority = {
    workspace: 0,
    antigravity: 1,
    registered: 2
  };
  return results.sort((a, b) => {
    const pDiff = priority[a.source] - priority[b.source];
    if (pDiff !== 0) return pDiff;
    const nameDiff = a.name.localeCompare(b.name);
    if (nameDiff !== 0) return nameDiff;
    return a.id.localeCompare(b.id);
  });
}

// src/core/settings.ts
import { execFile as execFile4 } from "node:child_process";
import { existsSync as existsSync3, realpathSync as realpathSync3 } from "node:fs";
import { mkdir as mkdir7, readFile as readFile8, stat as stat6, unlink as unlink4, writeFile as writeFile8 } from "node:fs/promises";
import { dirname as dirname8, join as join9, resolve as resolve8 } from "node:path";
import { promisify as promisify2 } from "node:util";
var execFileAsync2 = promisify2(execFile4);
var UPDATE_LOCK_FILE = "lift-update.lock";
var UPDATE_MARKER_FILE = "lift-update-in-progress.json";
var INDEX_LOCK_STALE_WINDOW_MS = 6e4;
var DEFAULT_SETTINGS = {
  locale: "auto",
  autoUpdateWeekly: false,
  theme: "auto",
  fontSize: "auto",
  autoOpenOnNewChat: true,
  cdpEnabled: false,
  cdpPort: 9222
};
var ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1e3;
function isValidLocalePref(value) {
  return value === "auto" || value === "zh-TW" || value === "zh-CN" || value === "en";
}
function isValidThemePref(value) {
  return value === "auto" || value === "light" || value === "dark";
}
function isValidFontSizePref(value) {
  return value === "auto" || value === "sm" || value === "md" || value === "lg";
}
function sanitizeDismissedPaths(value) {
  if (!Array.isArray(value)) return void 0;
  const cleaned = Array.from(
    new Set(
      value.filter((item) => typeof item === "string" && item.trim().length > 0).map((item) => item.trim())
    )
  );
  return cleaned.length > 0 ? cleaned : void 0;
}
async function readLiftSettings(liftHome) {
  const settingsPath = join9(liftHome, "settings.json");
  try {
    const raw = await readFile8(settingsPath, "utf8");
    const parsed = JSON.parse(raw);
    const recordedHistoryPaths = sanitizeDismissedPaths(parsed.recordedHistoryPaths);
    const dismissedHistoryPaths = sanitizeDismissedPaths(parsed.dismissedHistoryPaths);
    return {
      locale: isValidLocalePref(parsed.locale) ? parsed.locale : "auto",
      autoUpdateWeekly: Boolean(parsed.autoUpdateWeekly),
      theme: isValidThemePref(parsed.theme) ? parsed.theme : "auto",
      fontSize: isValidFontSizePref(parsed.fontSize) ? parsed.fontSize : "auto",
      autoOpenOnNewChat: typeof parsed.autoOpenOnNewChat === "boolean" ? parsed.autoOpenOnNewChat : true,
      cdpEnabled: typeof parsed.cdpEnabled === "boolean" ? parsed.cdpEnabled : false,
      cdpPort: typeof parsed.cdpPort === "number" && parsed.cdpPort >= 1024 && parsed.cdpPort <= 65535 ? Math.floor(parsed.cdpPort) : 9222,
      ...recordedHistoryPaths ? { recordedHistoryPaths } : {},
      ...dismissedHistoryPaths ? { dismissedHistoryPaths } : {},
      lastUpdateCheckAt: typeof parsed.lastUpdateCheckAt === "string" ? parsed.lastUpdateCheckAt : void 0,
      lastUpdateStatus: parsed.lastUpdateStatus === "up-to-date" || parsed.lastUpdateStatus === "update-available" || parsed.lastUpdateStatus === "updated" || parsed.lastUpdateStatus === "error" ? parsed.lastUpdateStatus : void 0,
      lastUpdateMessage: typeof parsed.lastUpdateMessage === "string" ? parsed.lastUpdateMessage : void 0
    };
  } catch {
    try {
      const legacyRaw = await readFile8(join9(liftHome, "locale.json"), "utf8");
      const legacy = JSON.parse(legacyRaw);
      if (isValidLocalePref(legacy.locale)) {
        return { ...DEFAULT_SETTINGS, locale: legacy.locale };
      }
    } catch {
    }
    return { ...DEFAULT_SETTINGS };
  }
}
async function writeLiftSettings(liftHome, patch) {
  const current = await readLiftSettings(liftHome);
  const nextRecorded = patch.recordedHistoryPaths !== void 0 ? sanitizeDismissedPaths(patch.recordedHistoryPaths) : current.recordedHistoryPaths;
  const nextDismissed = patch.dismissedHistoryPaths !== void 0 ? sanitizeDismissedPaths(patch.dismissedHistoryPaths) : current.dismissedHistoryPaths;
  const next = {
    ...current,
    ...patch,
    locale: patch.locale !== void 0 && isValidLocalePref(patch.locale) ? patch.locale : current.locale,
    autoUpdateWeekly: patch.autoUpdateWeekly !== void 0 ? Boolean(patch.autoUpdateWeekly) : current.autoUpdateWeekly,
    theme: patch.theme !== void 0 && isValidThemePref(patch.theme) ? patch.theme : current.theme,
    fontSize: patch.fontSize !== void 0 && isValidFontSizePref(patch.fontSize) ? patch.fontSize : current.fontSize,
    autoOpenOnNewChat: patch.autoOpenOnNewChat !== void 0 ? Boolean(patch.autoOpenOnNewChat) : current.autoOpenOnNewChat ?? true,
    cdpEnabled: patch.cdpEnabled !== void 0 ? Boolean(patch.cdpEnabled) : current.cdpEnabled ?? false,
    cdpPort: typeof patch.cdpPort === "number" && patch.cdpPort >= 1024 && patch.cdpPort <= 65535 ? Math.floor(patch.cdpPort) : current.cdpPort ?? 9222
  };
  if (nextRecorded) {
    next.recordedHistoryPaths = nextRecorded;
  } else {
    delete next.recordedHistoryPaths;
  }
  if (nextDismissed) {
    next.dismissedHistoryPaths = nextDismissed;
  } else {
    delete next.dismissedHistoryPaths;
  }
  const settingsPath = join9(liftHome, "settings.json");
  await mkdir7(dirname8(settingsPath), { recursive: true });
  await writeFile8(settingsPath, `${JSON.stringify(next, null, 2)}
`, "utf8");
  return next;
}
async function recordHistoryFolders(liftHome, paths, opts) {
  const current = await readLiftSettings(liftHome);
  const norm = (p) => {
    let resolved = resolve8(p);
    try {
      if (existsSync3(resolved)) {
        resolved = realpathSync3(resolved);
      }
    } catch {
    }
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  const dismissedSet = new Set((current.dismissedHistoryPaths ?? []).map(norm));
  const recorded = [...current.recordedHistoryPaths ?? []];
  const recordedSet = new Set(recorded.map(norm));
  let changed = false;
  let nextDismissed = current.dismissedHistoryPaths ? [...current.dismissedHistoryPaths] : [];
  for (const raw of paths) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const resolved = resolve8(trimmed);
    const key = norm(resolved);
    if (opts?.undismiss && dismissedSet.has(key)) {
      dismissedSet.delete(key);
      nextDismissed = nextDismissed.filter((p) => norm(p) !== key);
      changed = true;
    }
    if (dismissedSet.has(key)) continue;
    if (!recordedSet.has(key)) {
      recordedSet.add(key);
      recorded.push(resolved);
      changed = true;
    }
  }
  if (!changed) return current;
  return writeLiftSettings(liftHome, {
    recordedHistoryPaths: recorded,
    dismissedHistoryPaths: nextDismissed
  });
}
async function readHostAppearance(geminiHome) {
  const configPath = join9(geminiHome, "config", "config.json");
  try {
    const raw = await readFile8(configPath, "utf8");
    const parsed = JSON.parse(raw);
    const us = parsed.userSettings;
    let theme;
    if (typeof us?.themeMode === "string") {
      const upper = us.themeMode.toUpperCase();
      if (upper.includes("LIGHT")) theme = "light";
      else if (upper.includes("DARK")) theme = "dark";
    }
    let fontSize = "md";
    if (us?.fontSize === 12) fontSize = "sm";
    else if (us?.fontSize === 16) fontSize = "lg";
    else if (us?.fontSize === 14) fontSize = "md";
    return { ...theme ? { theme } : {}, fontSize };
  } catch {
    return { fontSize: "md" };
  }
}
function isWeeklyUpdateDue(settings, nowMs = Date.now()) {
  if (!settings.autoUpdateWeekly) return false;
  if (!settings.lastUpdateCheckAt) return true;
  const parsed = Date.parse(settings.lastUpdateCheckAt);
  if (Number.isNaN(parsed)) return true;
  return nowMs - parsed >= ONE_WEEK_MS;
}
async function readPluginVersion(repoDir) {
  try {
    const raw = await readFile8(join9(repoDir, "plugin.json"), "utf8");
    const parsed = JSON.parse(raw);
    if (typeof parsed.version === "string" && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
  }
  return "1.0.0";
}
async function runGitRaw(repoDir, args, timeoutMs = 2e4) {
  const { stdout } = await execFileAsync2("git", ["-C", repoDir, ...args], {
    timeout: timeoutMs,
    windowsHide: true
  });
  return stdout;
}
async function runGit(repoDir, args, timeoutMs = 2e4) {
  return (await runGitRaw(repoDir, args, timeoutMs)).trim();
}
async function tryRunGit(repoDir, args, timeoutMs = 2e4) {
  try {
    return await runGit(repoDir, args, timeoutMs);
  } catch {
    return null;
  }
}
function parseNulList(raw) {
  return raw.split("\0").filter((entry) => entry.length > 0);
}
function defaultIsPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = err?.code;
    return code === "EPERM";
  }
}
async function safeUnlink(filePath) {
  try {
    await unlink4(filePath);
  } catch (err) {
    if (err?.code !== "ENOENT") {
      throw err;
    }
  }
}
async function acquireUpdateLock(repoDir, isPidAlive) {
  const lockPath = join9(repoDir, ".git", UPDATE_LOCK_FILE);
  const payload = {
    pid: process.pid,
    startedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await writeFile8(lockPath, `${JSON.stringify(payload, null, 2)}
`, {
        encoding: "utf8",
        flag: "wx"
      });
      return {
        acquired: true,
        release: async () => {
          await safeUnlink(lockPath);
        }
      };
    } catch (err) {
      if (err?.code !== "EEXIST") {
        throw err;
      }
      let existingPid;
      try {
        const raw = await readFile8(lockPath, "utf8");
        const parsed = JSON.parse(raw);
        if (typeof parsed.pid === "number") {
          existingPid = parsed.pid;
        }
      } catch {
      }
      if (existingPid !== void 0 && isPidAlive(existingPid)) {
        return { acquired: false };
      }
      await safeUnlink(lockPath);
    }
  }
  return { acquired: false };
}
async function writeUpdateMarker(markerPath, marker) {
  await writeFile8(markerPath, `${JSON.stringify(marker, null, 2)}
`, "utf8");
}
async function gitBlobHash(repoDir, ref, relPath) {
  return tryRunGit(repoDir, ["rev-parse", "--verify", `${ref}:${relPath}`]);
}
async function worktreeBlobHash(repoDir, relPath) {
  return tryRunGit(repoDir, ["hash-object", `--path=${relPath}`, "--", relPath]);
}
async function allChangedFilesMatchTarget(repoDir, origHead, targetSha) {
  const diffRaw = await runGitRaw(repoDir, [
    "diff",
    "--no-renames",
    "--name-status",
    "-z",
    origHead,
    targetSha
  ]);
  const tokens = parseNulList(diffRaw);
  const pathsToCheck = /* @__PURE__ */ new Set();
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    pathsToCheck.add(tokens[i + 1]);
  }
  const unstaged = parseNulList(await runGitRaw(repoDir, ["diff", "--name-only", "-z", "HEAD"]));
  const staged = parseNulList(await runGitRaw(repoDir, ["diff", "--cached", "--name-only", "-z"]));
  for (const p of [...unstaged, ...staged]) {
    pathsToCheck.add(p);
  }
  for (const relPath of pathsToCheck) {
    const targetHash = await gitBlobHash(repoDir, targetSha, relPath);
    const fullPath = join9(repoDir, relPath);
    const onDisk = existsSync3(fullPath);
    if (targetHash === null) {
      if (onDisk) return false;
    } else {
      if (!onDisk) return false;
      const wtHash = await worktreeBlobHash(repoDir, relPath);
      if (wtHash !== targetHash) return false;
    }
  }
  return true;
}
async function recoverInterruptedPluginUpdateUnlocked(repoDir, isPidAlive) {
  const gitDir = join9(repoDir, ".git");
  const markerPath = join9(gitDir, UPDATE_MARKER_FILE);
  if (!existsSync3(markerPath)) {
    return { recovered: false, reason: "no-marker" };
  }
  let marker;
  try {
    const raw = await readFile8(markerPath, "utf8");
    const parsed = JSON.parse(raw);
    if (typeof parsed.origHead !== "string" || !parsed.origHead || typeof parsed.targetSha !== "string" || !parsed.targetSha || parsed.phase !== "staging" && parsed.phase !== "manifest" && parsed.phase !== "advancing") {
      return { recovered: false, reason: "error", error: "Invalid update marker format" };
    }
    marker = {
      pid: typeof parsed.pid === "number" ? parsed.pid : -1,
      origHead: parsed.origHead,
      targetSha: parsed.targetSha,
      phase: parsed.phase,
      addedPaths: Array.isArray(parsed.addedPaths) ? parsed.addedPaths.filter((p) => typeof p === "string" && p.length > 0) : [],
      startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : ""
    };
  } catch (err) {
    return {
      recovered: false,
      reason: "error",
      error: err instanceof Error ? err.message : String(err)
    };
  }
  if (marker.pid > 0 && marker.pid !== process.pid && isPidAlive(marker.pid)) {
    return { recovered: false, reason: "in-progress" };
  }
  const indexLockPath = join9(gitDir, "index.lock");
  if (existsSync3(indexLockPath)) {
    try {
      const st = await stat6(indexLockPath);
      const startedMs = Date.parse(marker.startedAt);
      if (!Number.isNaN(startedMs) && st.mtimeMs <= startedMs + INDEX_LOCK_STALE_WINDOW_MS) {
        await safeUnlink(indexLockPath);
      } else {
        return { recovered: false, reason: "index-locked" };
      }
    } catch {
      return { recovered: false, reason: "index-locked" };
    }
  }
  const currentHead = await runGit(repoDir, ["rev-parse", "HEAD"]);
  if (currentHead === marker.targetSha) {
    await safeUnlink(markerPath);
    return { recovered: true, reason: "already-applied", restoredCommit: marker.targetSha };
  }
  if (currentHead !== marker.origHead) {
    return { recovered: false, reason: "head-diverged" };
  }
  if (marker.phase === "advancing") {
    const matchesTarget = await allChangedFilesMatchTarget(
      repoDir,
      marker.origHead,
      marker.targetSha
    );
    if (matchesTarget) {
      await runGit(repoDir, ["reset", "--soft", marker.targetSha]);
      await safeUnlink(markerPath);
      return {
        recovered: true,
        reason: "completed-advancing",
        restoredCommit: marker.targetSha
      };
    }
  }
  const unstaged = parseNulList(await runGitRaw(repoDir, ["diff", "--name-only", "-z", "HEAD"]));
  const staged = parseNulList(await runGitRaw(repoDir, ["diff", "--cached", "--name-only", "-z"]));
  const dirtyPaths = /* @__PURE__ */ new Set([...unstaged, ...staged]);
  for (const relPath of dirtyPaths) {
    const origHash = await gitBlobHash(repoDir, marker.origHead, relPath);
    const targetHash = await gitBlobHash(repoDir, marker.targetSha, relPath);
    const fullPath = join9(repoDir, relPath);
    if (!existsSync3(fullPath)) {
      if (origHash !== null && targetHash !== null) {
        return { recovered: false, reason: "user-modified" };
      }
    } else {
      const wtHash = await worktreeBlobHash(repoDir, relPath);
      if (wtHash === null || wtHash !== origHash && wtHash !== targetHash) {
        return { recovered: false, reason: "user-modified" };
      }
    }
  }
  for (const relPath of marker.addedPaths) {
    const fullPath = join9(repoDir, relPath);
    if (!existsSync3(fullPath)) continue;
    const targetHash = await gitBlobHash(repoDir, marker.targetSha, relPath);
    const wtHash = await worktreeBlobHash(repoDir, relPath);
    if (targetHash !== null && wtHash === targetHash) {
      await safeUnlink(fullPath);
    }
  }
  await runGit(repoDir, ["reset", "--hard", marker.origHead]);
  await safeUnlink(markerPath);
  return { recovered: true, reason: "restored", restoredCommit: marker.origHead };
}
async function recoverInterruptedPluginUpdate(repoDir, opts) {
  const resolvedDir = resolve8(repoDir);
  if (!existsSync3(join9(resolvedDir, ".git"))) {
    return { recovered: false, reason: "no-marker" };
  }
  const isPidAlive = opts?.isPidAlive ?? defaultIsPidAlive;
  const lock = await acquireUpdateLock(resolvedDir, isPidAlive);
  if (!lock.acquired) {
    return { recovered: false, reason: "in-progress" };
  }
  try {
    return await recoverInterruptedPluginUpdateUnlocked(resolvedDir, isPidAlive);
  } catch (err) {
    return {
      recovered: false,
      reason: "error",
      error: err instanceof Error ? err.message : String(err)
    };
  } finally {
    await lock.release();
  }
}
async function checkPluginUpdate(opts) {
  const repoDir = resolve8(opts.repoDir);
  const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
  const version = await readPluginVersion(repoDir);
  const timeoutMs = opts.timeoutMs ?? 2e4;
  if (!existsSync3(join9(repoDir, ".git"))) {
    const msg = "Not a git installation; automatic update check is unavailable.";
    await writeLiftSettings(opts.liftHome, {
      lastUpdateCheckAt: checkedAt,
      lastUpdateStatus: "error",
      lastUpdateMessage: msg
    });
    return {
      ok: false,
      status: "error",
      commitsBehind: 0,
      version,
      checkedAt,
      message: msg
    };
  }
  try {
    const branch = await runGit(repoDir, ["rev-parse", "--abbrev-ref", "HEAD"], timeoutMs) || "main";
    if (branch === "HEAD") {
      const msg = "Repository is in detached HEAD state; switch to a branch to check updates.";
      await writeLiftSettings(opts.liftHome, {
        lastUpdateCheckAt: checkedAt,
        lastUpdateStatus: "error",
        lastUpdateMessage: msg
      });
      return {
        ok: false,
        status: "error",
        commitsBehind: 0,
        version,
        checkedAt,
        message: msg
      };
    }
    await runGit(repoDir, ["fetch", "origin", branch, "--quiet"], timeoutMs);
    const currentCommit = await runGit(repoDir, ["rev-parse", "--short", "HEAD"], timeoutMs);
    const remoteRef = `origin/${branch}`;
    const remoteCommit = await runGit(repoDir, ["rev-parse", "--short", remoteRef], timeoutMs);
    const behindRaw = await runGit(repoDir, ["rev-list", "--count", `HEAD..${remoteRef}`], timeoutMs);
    const commitsBehind = Number.parseInt(behindRaw, 10) || 0;
    const status = commitsBehind > 0 ? "update-available" : "up-to-date";
    const message = commitsBehind > 0 ? `${commitsBehind} new commit(s) available (${currentCommit} -> ${remoteCommit})` : `Already up to date (${currentCommit})`;
    await writeLiftSettings(opts.liftHome, {
      lastUpdateCheckAt: checkedAt,
      lastUpdateStatus: status,
      lastUpdateMessage: message
    });
    return {
      ok: true,
      status,
      currentCommit,
      remoteCommit,
      commitsBehind,
      version,
      checkedAt,
      message
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await writeLiftSettings(opts.liftHome, {
      lastUpdateCheckAt: checkedAt,
      lastUpdateStatus: "error",
      lastUpdateMessage: message
    });
    return {
      ok: false,
      status: "error",
      commitsBehind: 0,
      version,
      checkedAt,
      message
    };
  }
}
async function applyPluginUpdate(opts) {
  const repoDir = resolve8(opts.repoDir);
  const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
  const initialVersion = await readPluginVersion(repoDir);
  const fail = async (message, extra) => {
    await writeLiftSettings(opts.liftHome, {
      lastUpdateCheckAt: checkedAt,
      lastUpdateStatus: "error",
      lastUpdateMessage: message
    });
    return {
      ok: false,
      status: "error",
      currentCommit: extra?.currentCommit,
      remoteCommit: extra?.remoteCommit,
      commitsBehind: extra?.commitsBehind ?? 0,
      version: await readPluginVersion(repoDir),
      checkedAt,
      message
    };
  };
  if (!existsSync3(join9(repoDir, ".git"))) {
    return fail("Not a git installation; automatic update is unavailable.");
  }
  const lock = await acquireUpdateLock(repoDir, defaultIsPidAlive);
  if (!lock.acquired) {
    return fail("Another plugin update is already in progress.");
  }
  let currentCommit;
  let remoteCommit;
  let commitsBehind = 0;
  let rollbackState = null;
  try {
    const recovery = await recoverInterruptedPluginUpdateUnlocked(repoDir, defaultIsPidAlive);
    if (!recovery.recovered && recovery.reason !== "no-marker") {
      const detail = recovery.error ? `: ${recovery.error}` : "";
      return fail(
        `Cannot start update due to unrecovered interrupted update (${recovery.reason ?? "unknown"}${detail}).`
      );
    }
    const branch = await runGit(repoDir, ["rev-parse", "--abbrev-ref", "HEAD"]) || "main";
    if (branch === "HEAD") {
      return fail("Repository is in detached HEAD state; switch to a branch to update.");
    }
    const porcelain = await runGit(repoDir, ["status", "--porcelain"]);
    if (porcelain.length > 0) {
      return fail("Working tree has uncommitted changes; commit or stash them before updating.");
    }
    const origHead = await runGit(repoDir, ["rev-parse", "HEAD"]);
    currentCommit = await runGit(repoDir, ["rev-parse", "--short", origHead]);
    await runGit(repoDir, ["fetch", "origin", branch, "--quiet"]);
    const targetSha = await runGit(repoDir, ["rev-parse", `origin/${branch}`]);
    remoteCommit = await runGit(repoDir, ["rev-parse", "--short", targetSha]);
    if (origHead === targetSha) {
      const version2 = await readPluginVersion(repoDir);
      const message2 = `Already up to date (${currentCommit})`;
      await writeLiftSettings(opts.liftHome, {
        lastUpdateCheckAt: checkedAt,
        lastUpdateStatus: "up-to-date",
        lastUpdateMessage: message2
      });
      return {
        ok: true,
        status: "up-to-date",
        currentCommit,
        remoteCommit,
        commitsBehind: 0,
        version: version2,
        checkedAt,
        message: message2
      };
    }
    const isAncestor = await tryRunGit(repoDir, ["merge-base", "--is-ancestor", origHead, targetSha]) !== null;
    if (!isAncestor) {
      return fail(
        `Local branch "${branch}" has diverged from origin/${branch}; cannot fast-forward.`,
        { currentCommit, remoteCommit, commitsBehind: 0 }
      );
    }
    const behindRaw = await runGit(repoDir, ["rev-list", "--count", `${origHead}..${targetSha}`]);
    commitsBehind = Number.parseInt(behindRaw, 10) || 0;
    const addedPaths = parseNulList(
      await runGitRaw(repoDir, [
        "diff",
        "--no-renames",
        "--name-only",
        "--diff-filter=A",
        "-z",
        origHead,
        targetSha
      ])
    );
    const markerPath = join9(repoDir, ".git", UPDATE_MARKER_FILE);
    const marker = {
      pid: process.pid,
      origHead,
      targetSha,
      phase: "staging",
      addedPaths,
      startedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    await writeUpdateMarker(markerPath, marker);
    rollbackState = { origHead, targetSha, addedPaths, markerPath };
    await opts.onPhase?.("staging");
    await runGit(repoDir, ["checkout", "--no-overlay", targetSha, "--", ".", ":(exclude)plugin.json"]);
    marker.phase = "manifest";
    await writeUpdateMarker(markerPath, marker);
    await opts.onPhase?.("manifest");
    if (await gitBlobHash(repoDir, targetSha, "plugin.json") !== null) {
      await runGit(repoDir, ["checkout", targetSha, "--", "plugin.json"]);
    }
    marker.phase = "advancing";
    await writeUpdateMarker(markerPath, marker);
    await opts.onPhase?.("advancing");
    await runGit(repoDir, ["reset", "--soft", targetSha]);
    rollbackState = null;
    await safeUnlink(markerPath);
    const newCommit = await runGit(repoDir, ["rev-parse", "--short", "HEAD"]);
    const version = await readPluginVersion(repoDir);
    const message = `Updated to ${newCommit} (restart Antigravity or reload panel to apply)`;
    await writeLiftSettings(opts.liftHome, {
      lastUpdateCheckAt: checkedAt,
      lastUpdateStatus: "updated",
      lastUpdateMessage: message
    });
    return {
      ok: true,
      status: "updated",
      currentCommit: newCommit,
      remoteCommit,
      commitsBehind: 0,
      version,
      checkedAt,
      message
    };
  } catch (err) {
    if (rollbackState) {
      try {
        const headNow = await tryRunGit(repoDir, ["rev-parse", "HEAD"]);
        if (headNow === rollbackState.targetSha) {
          await safeUnlink(rollbackState.markerPath);
        } else {
          for (const relPath of rollbackState.addedPaths) {
            const fullPath = join9(repoDir, relPath);
            if (!existsSync3(fullPath)) continue;
            const targetHash = await gitBlobHash(repoDir, rollbackState.targetSha, relPath);
            const wtHash = await worktreeBlobHash(repoDir, relPath);
            if (targetHash !== null && wtHash === targetHash) {
              await safeUnlink(fullPath);
            }
          }
          await runGit(repoDir, ["reset", "--hard", rollbackState.origHead]);
          await safeUnlink(rollbackState.markerPath);
        }
      } catch {
      }
    }
    const message = err instanceof Error ? err.message : String(err);
    await writeLiftSettings(opts.liftHome, {
      lastUpdateCheckAt: checkedAt,
      lastUpdateStatus: "error",
      lastUpdateMessage: message
    });
    return {
      ok: false,
      status: "error",
      currentCommit,
      remoteCommit,
      commitsBehind,
      version: initialVersion,
      checkedAt,
      message
    };
  } finally {
    await lock.release();
  }
}

// src/core/ls-client.ts
var DEFAULT_TIMEOUT_MS = 1500;
var DEFAULT_TTL_MS = 1e4;
var GET_ALL_PLUGINS_PATH = "/exa.language_server_pb.LanguageServerService/GetAllPlugins";
var pluginsCache = /* @__PURE__ */ new Map();
function buildCacheKey(workspaceUris) {
  const sorted = workspaceUris && workspaceUris.length > 0 ? [...workspaceUris].sort() : [];
  return JSON.stringify(sorted);
}
function buildEndpointUrl(rawAddress) {
  const trimmed = rawAddress.trim().replace(/\/+$/, "");
  const base = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  return `${base}${GET_ALL_PLUGINS_PATH}`;
}
function parsePluginsPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }
  const record = payload;
  if (!Array.isArray(record.plugins)) {
    return null;
  }
  const parsed = [];
  for (const item of record.plugins) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const entry = item;
    if (typeof entry.name !== "string" || entry.name.trim().length === 0) {
      continue;
    }
    const summary = { name: entry.name };
    if (typeof entry.path === "string") {
      summary.path = entry.path;
    }
    if (typeof entry.enabled === "boolean") {
      summary.enabled = entry.enabled;
    }
    parsed.push(summary);
  }
  return parsed;
}
function cloneSummaries(plugins) {
  return plugins.map((plugin) => ({ ...plugin }));
}
async function fetchLsPlugins(workspaceUris, opts) {
  const env = opts?.env ?? process.env;
  const address = env.ANTIGRAVITY_LS_ADDRESS?.trim();
  const csrfToken = env.ANTIGRAVITY_CSRF_TOKEN?.trim();
  if (!address || !csrfToken) {
    return null;
  }
  const now = opts?.now ?? Date.now;
  const ttlMs = opts?.ttlMs ?? DEFAULT_TTL_MS;
  const cacheKey = buildCacheKey(workspaceUris);
  if (ttlMs > 0) {
    const cached = pluginsCache.get(cacheKey);
    if (cached && now() - cached.fetchedAt < ttlMs) {
      return cloneSummaries(cached.plugins);
    }
  }
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = opts?.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  try {
    const body = workspaceUris && workspaceUris.length > 0 ? JSON.stringify({ workspaceUris }) : JSON.stringify({});
    const res = await fetchImpl(buildEndpointUrl(address), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-codeium-csrf-token": csrfToken
      },
      body,
      signal: controller.signal
    });
    if (!res.ok) {
      return null;
    }
    const json = await res.json();
    const parsed = parsePluginsPayload(json);
    if (!parsed) {
      return null;
    }
    if (ttlMs > 0) {
      pluginsCache.set(cacheKey, { fetchedAt: now(), plugins: parsed });
    }
    return cloneSummaries(parsed);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// src/core/telemetry.ts
import { existsSync as existsSync4 } from "node:fs";
import { open } from "node:fs/promises";
import { join as join10 } from "node:path";
var DEFAULT_MAX_TRANSCRIPT_BYTES = 2 * 1024 * 1024;
var RC_HEAD_PROBE_BYTES = 16 * 1024;
var METADATA_ID_KEYS = [
  "conversationId",
  "rootConversationId",
  "remoteControlId",
  "conversation_id",
  "remote_control_id"
];
var METADATA_ID_KEYS_LOWER = new Set(METADATA_ID_KEYS.map((k) => k.toLowerCase()));
function asNonNegativeNumber(value) {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  return null;
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function recordMatchesExactRcId(obj, expectedRawId) {
  if (!isRecord(obj)) return false;
  for (const key of METADATA_ID_KEYS) {
    if (obj[key] === expectedRawId) {
      return true;
    }
  }
  for (const nestedKey of ["metadata", "meta"]) {
    const nested = obj[nestedKey];
    if (isRecord(nested)) {
      for (const key of METADATA_ID_KEYS) {
        if (nested[key] === expectedRawId) {
          return true;
        }
      }
    }
  }
  return false;
}
function extractTurnKey(record, fallbackIndex) {
  for (const key of ["stepId", "step_id", "turnId", "turn_id"]) {
    const val = record[key];
    if (typeof val === "string" && val.length > 0) return `${key}:${val}`;
    if (typeof val === "number" && Number.isFinite(val)) return `${key}:${val}`;
  }
  return `line:${fallbackIndex}`;
}
function extractUsageFromObject(raw) {
  const candidates = [];
  for (const nestedKey of ["usage", "usageMetadata", "tokenUsage", "usage_json", "token_usage"]) {
    const nested = raw[nestedKey];
    if (isRecord(nested)) {
      candidates.push(nested);
    } else if (typeof nested === "string" && nested.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(nested);
        if (isRecord(parsed)) {
          candidates.push(parsed);
        }
      } catch {
      }
    }
  }
  candidates.push(raw);
  for (const u of candidates) {
    const cached = asNonNegativeNumber(u.cachedInputTokens) ?? asNonNegativeNumber(u.cached_input_tokens) ?? asNonNegativeNumber(u.cacheReadInputTokens) ?? asNonNegativeNumber(u.cache_read_input_tokens) ?? asNonNegativeNumber(u.cachedTokens) ?? asNonNegativeNumber(u.cached_tokens);
    const inclusiveInput = asNonNegativeNumber(u.inputTokens) ?? asNonNegativeNumber(u.input_tokens) ?? asNonNegativeNumber(u.promptTokens) ?? asNonNegativeNumber(u.prompt_tokens);
    const uncached = asNonNegativeNumber(u.uncachedInputTokens) ?? asNonNegativeNumber(u.uncached_input_tokens);
    const output = asNonNegativeNumber(u.outputTokens) ?? asNonNegativeNumber(u.output_tokens) ?? asNonNegativeNumber(u.completionTokens) ?? asNonNegativeNumber(u.completion_tokens) ?? 0;
    let totalInput = null;
    if (inclusiveInput !== null) {
      totalInput = inclusiveInput;
    } else if (uncached !== null) {
      totalInput = uncached + (cached ?? 0);
    } else if (cached !== null) {
      totalInput = cached;
    }
    if (totalInput !== null) {
      return {
        totalInput,
        cached,
        output
      };
    }
  }
  return null;
}
function computeTelemetryFromUsageMap(conversationId, source, turns) {
  if (turns.size === 0) return null;
  let currentContextTokens = 0;
  let cumulativeTokens = 0;
  let cachedSum = 0;
  let cachedInputDenominator = 0;
  let hasCacheInfo = false;
  for (const turn of turns.values()) {
    currentContextTokens = turn.totalInput;
    cumulativeTokens += turn.totalInput + turn.output;
    if (turn.cached !== null) {
      hasCacheInfo = true;
      cachedSum += turn.cached;
      cachedInputDenominator += turn.totalInput;
    }
  }
  const cacheHitRate = hasCacheInfo && cachedInputDenominator > 0 && cachedSum >= 0 && cachedSum <= cachedInputDenominator ? cachedSum / cachedInputDenominator : null;
  return {
    conversationId,
    source,
    estimated: false,
    currentContextTokens,
    cumulativeTokens,
    cacheHitRate,
    turnCount: turns.size
  };
}
function extractTextForEstimation(record) {
  const parts = [];
  const collect = (val) => {
    if (typeof val === "string") {
      if (val.trim().length > 0) parts.push(val);
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) {
        collect(item);
      }
      return;
    }
    if (isRecord(val)) {
      for (const key of ["content", "text", "message", "prompt", "response", "parts"]) {
        if (key in val) {
          collect(val[key]);
        }
      }
    }
  };
  for (const key of ["content", "text", "message", "prompt", "response", "parts"]) {
    if (key in record) {
      collect(record[key]);
    }
  }
  return parts.join("\n");
}
async function readExactSlice(fh, offset, length) {
  const buf = Buffer.allocUnsafe(length);
  let totalRead = 0;
  while (totalRead < length) {
    const { bytesRead } = await fh.read(buf, totalRead, length - totalRead, offset + totalRead);
    if (bytesRead === 0) break;
    totalRead += bytesRead;
  }
  return totalRead === length ? buf : buf.subarray(0, totalRead);
}
async function readTranscriptCandidate(conversationId, filePath, maxBytes, requireRcMatch) {
  if (!existsSync4(filePath)) return null;
  let fh;
  try {
    fh = await open(filePath, "r");
    const st = await fh.stat();
    if (st.size === 0) return null;
    const limit = Math.max(1, maxBytes);
    const startOffset = st.size > limit ? st.size - limit : 0;
    const bytesToRead = st.size - startOffset;
    const tailBuf = await readExactSlice(fh, startOffset, bytesToRead);
    const tailText = tailBuf.toString("utf8");
    const lines = tailText.split(/\r?\n/);
    if (startOffset > 0 && lines.length > 0) {
      lines.shift();
    }
    const parsedRecords = [];
    let rcMatched = !requireRcMatch;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        if (isRecord(parsed)) {
          parsedRecords.push(parsed);
          if (!rcMatched && recordMatchesExactRcId(parsed, conversationId)) {
            rcMatched = true;
          }
        }
      } catch {
      }
    }
    if (!rcMatched && startOffset > 0) {
      const headLen = Math.min(RC_HEAD_PROBE_BYTES, st.size);
      const headBuf = await readExactSlice(fh, 0, headLen);
      const headLines = headBuf.toString("utf8").split(/\r?\n/);
      if (headLen < st.size && headLines.length > 0) {
        headLines.pop();
      }
      for (const line of headLines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed);
          if (recordMatchesExactRcId(parsed, conversationId)) {
            rcMatched = true;
            break;
          }
        } catch {
        }
      }
    }
    if (!rcMatched) {
      return null;
    }
    const usageByTurn = /* @__PURE__ */ new Map();
    const textByTurn = /* @__PURE__ */ new Map();
    for (let i = 0; i < parsedRecords.length; i++) {
      const rec = parsedRecords[i];
      const key = extractTurnKey(rec, i);
      const usage = extractUsageFromObject(rec);
      if (usage) {
        usageByTurn.delete(key);
        usageByTurn.set(key, usage);
      } else {
        const text = extractTextForEstimation(rec);
        if (text.length > 0) {
          textByTurn.delete(key);
          textByTurn.set(key, text);
        }
      }
    }
    if (usageByTurn.size > 0) {
      return computeTelemetryFromUsageMap(conversationId, "transcript", usageByTurn);
    }
    if (textByTurn.size > 0) {
      let totalEstimated = 0;
      for (const text of textByTurn.values()) {
        totalEstimated += estimateTokens(text);
      }
      if (totalEstimated > 0) {
        return {
          conversationId,
          source: "transcript",
          estimated: true,
          currentContextTokens: totalEstimated,
          cumulativeTokens: totalEstimated,
          cacheHitRate: null,
          turnCount: textByTurn.size
        };
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fh) {
      try {
        await fh.close();
      } catch {
      }
    }
  }
}
function escapeSqlIdent(ident) {
  return ident.replace(/"/g, '""');
}
async function readSqliteCandidate(conversationId, dbPath, requireRcMatch) {
  if (!existsSync4(dbPath)) return null;
  let sqliteMod;
  try {
    sqliteMod = await import("node:sqlite");
  } catch {
    return null;
  }
  if (typeof sqliteMod.DatabaseSync !== "function") {
    return null;
  }
  let db;
  try {
    db = new sqliteMod.DatabaseSync(dbPath, { readOnly: true });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((row) => row.name).filter((name) => typeof name === "string" && name.length > 0);
    if (tables.length === 0) return null;
    if (requireRcMatch) {
      let rcMatched = false;
      for (const table of tables) {
        const safeTable = escapeSqlIdent(table);
        const cols = db.prepare(`PRAGMA table_info("${safeTable}")`).all().map((c) => c.name).filter((name) => typeof name === "string");
        const idCols = cols.filter((c) => METADATA_ID_KEYS_LOWER.has(c.toLowerCase()));
        for (const col of idCols) {
          const safeCol = escapeSqlIdent(col);
          const rows = db.prepare(`SELECT 1 AS hit FROM "${safeTable}" WHERE "${safeCol}" = ? LIMIT 1`).all(conversationId);
          if (rows.length > 0) {
            rcMatched = true;
            break;
          }
        }
        if (rcMatched) break;
        const jsonCols = cols.filter(
          (c) => ["metadata", "meta", "data", "payload"].includes(c.toLowerCase())
        );
        for (const col of jsonCols) {
          const safeCol = escapeSqlIdent(col);
          const rows = db.prepare(`SELECT "${safeCol}" AS val FROM "${safeTable}" LIMIT 500`).all();
          for (const row of rows) {
            if (typeof row.val === "string" && row.val.includes(conversationId)) {
              try {
                const parsed = JSON.parse(row.val);
                if (recordMatchesExactRcId(parsed, conversationId)) {
                  rcMatched = true;
                  break;
                }
              } catch {
              }
            }
          }
          if (rcMatched) break;
        }
        if (rcMatched) break;
      }
      if (!rcMatched) {
        return null;
      }
    }
    const usageColHint = /* @__PURE__ */ new Set([
      "input_tokens",
      "inputtokens",
      "prompt_tokens",
      "prompttokens",
      "uncached_input_tokens",
      "uncachedinputtokens",
      "cached_input_tokens",
      "cachedinputtokens",
      "cache_read_input_tokens",
      "cachereadinputtokens",
      "cached_tokens",
      "cachedtokens",
      "output_tokens",
      "outputtokens",
      "completion_tokens",
      "completiontokens",
      "usage",
      "usage_json",
      "usagemetadata",
      "token_usage",
      "tokenusage"
    ]);
    for (const table of tables) {
      const safeTable = escapeSqlIdent(table);
      const cols = db.prepare(`PRAGMA table_info("${safeTable}")`).all().map((c) => c.name).filter((name) => typeof name === "string");
      const hasUsageCol = cols.some((c) => usageColHint.has(c.toLowerCase()));
      if (!hasUsageCol) continue;
      const rows = db.prepare(`SELECT * FROM "${safeTable}"`).all();
      const usageByTurn = /* @__PURE__ */ new Map();
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const usage = extractUsageFromObject(row);
        if (!usage) continue;
        const key = extractTurnKey(row, i);
        usageByTurn.delete(key);
        usageByTurn.set(key, usage);
      }
      if (usageByTurn.size > 0) {
        return computeTelemetryFromUsageMap(conversationId, "sqlite", usageByTurn);
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
      }
    }
  }
}
async function readConversationTelemetry(opts) {
  const validId = validateConversationId(opts.conversationId);
  const info = parseConversationIdInfo(validId);
  if (!info) {
    throw new Error(`Invalid conversationId: ${String(opts.conversationId)}`);
  }
  const maxTranscriptBytes = opts.maxTranscriptBytes ?? DEFAULT_MAX_TRANSCRIPT_BYTES;
  if (!opts.disableSqlite && opts.appDataDir) {
    const exactDbPath = join10(opts.appDataDir, "conversations", `${info.raw}.db`);
    const exactSqlite = await readSqliteCandidate(info.raw, exactDbPath, false);
    if (exactSqlite) return exactSqlite;
    if (info.isRemoteControl && info.sessionId) {
      const fallbackDbPath = join10(opts.appDataDir, "conversations", `${info.sessionId}.db`);
      const fallbackSqlite = await readSqliteCandidate(info.raw, fallbackDbPath, true);
      if (fallbackSqlite) return fallbackSqlite;
    }
  }
  const exactTranscriptPath = join10(
    opts.geminiHome,
    "antigravity",
    "brain",
    info.raw,
    ".system_generated",
    "logs",
    "transcript.jsonl"
  );
  const exactTranscript = await readTranscriptCandidate(
    info.raw,
    exactTranscriptPath,
    maxTranscriptBytes,
    false
  );
  if (exactTranscript) return exactTranscript;
  if (info.isRemoteControl && info.sessionId) {
    const fallbackTranscriptPath = join10(
      opts.geminiHome,
      "antigravity",
      "brain",
      info.sessionId,
      ".system_generated",
      "logs",
      "transcript.jsonl"
    );
    const fallbackTranscript = await readTranscriptCandidate(
      info.raw,
      fallbackTranscriptPath,
      maxTranscriptBytes,
      true
    );
    if (fallbackTranscript) return fallbackTranscript;
  }
  return {
    conversationId: info.raw,
    source: "unavailable",
    estimated: false,
    currentContextTokens: null,
    cumulativeTokens: null,
    cacheHitRate: null,
    turnCount: 0
  };
}

// sidecars/panel/src/marketplace-and-commands.ts
var CURATED_MARKETPLACE = [
  {
    id: "plugin:superpowers",
    kind: "plugin",
    name: "superpowers",
    title: "Superpowers",
    description: "Core agentic workflow skills: brainstorming, planning, TDD, systematic debugging, and code review.",
    source: "obra/superpowers",
    tags: ["workflow", "skills", "tdd", "debugging"]
  },
  {
    id: "plugin:agy-paint-studio",
    kind: "plugin",
    name: "agy-paint-studio",
    title: "Antigravity Paint Studio",
    description: "Multi-layer drawing, PSD editing, and Gemini image refinement UI extension in the auxiliary pane.",
    source: "danicat/agy-paint-studio",
    tags: ["ui-extension", "drawing", "psd", "gemini"]
  },
  {
    id: "plugin:agy-game-studio",
    kind: "plugin",
    name: "agy-game-studio",
    title: "Antigravity Game Studio",
    description: "Live 2D WebAssembly playtest & DVR timeline debugger UI extension for Go games.",
    source: "danicat/agy-game-studio",
    tags: ["ui-extension", "gamedev", "wasm"]
  },
  {
    id: "mcp:context7",
    kind: "mcp",
    name: "context7",
    title: "Context7 MCP",
    description: "Up-to-date library documentation and code examples directly in context.",
    source: "@upstash/context7-mcp",
    tags: ["mcp", "docs", "stdio"],
    mcpTransport: "stdio",
    mcpCommand: "npx",
    mcpArgs: ["-y", "@upstash/context7-mcp"]
  },
  {
    id: "mcp:filesystem",
    kind: "mcp",
    name: "filesystem",
    title: "Filesystem MCP",
    description: "Official MCP server for structured filesystem read/write operations.",
    source: "@modelcontextprotocol/server-filesystem",
    tags: ["mcp", "files", "stdio"],
    mcpTransport: "stdio",
    mcpCommand: "npx",
    mcpArgs: ["-y", "@modelcontextprotocol/server-filesystem", "."]
  },
  {
    id: "mcp:playwright",
    kind: "mcp",
    name: "playwright",
    title: "Playwright MCP",
    description: "Browser automation and end-to-end UI inspection MCP server.",
    source: "@playwright/mcp",
    tags: ["mcp", "browser", "testing"],
    mcpTransport: "stdio",
    mcpCommand: "npx",
    mcpArgs: ["-y", "@playwright/mcp@latest"]
  },
  {
    id: "mcp:sequential-thinking",
    kind: "mcp",
    name: "sequential-thinking",
    title: "Sequential Thinking MCP",
    description: "Dynamic structured problem-solving and multi-step reasoning MCP.",
    source: "@modelcontextprotocol/server-sequential-thinking",
    tags: ["mcp", "reasoning"],
    mcpTransport: "stdio",
    mcpCommand: "npx",
    mcpArgs: ["-y", "@modelcontextprotocol/server-sequential-thinking"]
  }
];
async function fetchJsonWithTimeout(url, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "antigravity-lift"
      },
      signal: controller.signal
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function searchMarketplace(opts) {
  const q = (opts.query ?? "").trim().toLowerCase();
  const category = opts.category ?? "all";
  let catalog = [...CURATED_MARKETPLACE];
  if (opts.registryUrl && /^https?:\/\//i.test(opts.registryUrl.trim())) {
    const custom = await fetchJsonWithTimeout(opts.registryUrl.trim());
    if (Array.isArray(custom)) {
      const valid = custom.filter(
        (item) => Boolean(item && typeof item === "object" && typeof item.name === "string" && typeof item.source === "string")
      );
      catalog = [...valid, ...catalog];
    }
  }
  const filteredCurated = catalog.filter((item) => {
    if (category !== "all" && item.kind !== category) return false;
    if (!q) return true;
    const hay = `${item.name} ${item.title} ${item.description} ${item.source} ${item.tags.join(" ")}`.toLowerCase();
    return hay.includes(q);
  });
  let githubItems = [];
  if (q.length >= 2) {
    const topicHint = category === "mcp" ? "mcp-server" : category === "skill" ? "agent-skills" : "antigravity";
    const searchUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(`${q} ${topicHint}`)}&sort=stars&per_page=8`;
    const gh = await fetchJsonWithTimeout(searchUrl);
    if (Array.isArray(gh?.items)) {
      const existingSources = new Set(filteredCurated.map((i) => i.source.toLowerCase()));
      githubItems = gh.items.filter((repo) => !existingSources.has(repo.full_name.toLowerCase())).map((repo) => ({
        id: `gh:${repo.full_name}`,
        kind: category === "skill" ? "skill" : "plugin",
        name: repo.name,
        title: repo.full_name,
        description: repo.description || "GitHub repository",
        source: repo.full_name,
        tags: ["github", ...repo.topics?.slice(0, 3) ?? []],
        stars: repo.stargazers_count
      }));
    }
  }
  return {
    items: [...filteredCurated, ...githubItems],
    githubCount: githubItems.length
  };
}
function tokenizeCommand(input) {
  const tokens = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}
async function executeLiftCommand(opts) {
  let tokens = tokenizeCommand(opts.command.trim());
  if (tokens.length === 0) {
    return { ok: false, output: 'Empty command. Type "help" for available commands.', refresh: false };
  }
  if (tokens[0].toLowerCase() === "lift" || tokens[0].toLowerCase() === "/lift") {
    tokens = tokens.slice(1);
    if (tokens.length === 0) {
      tokens = ["help"];
    }
  }
  const head = tokens[0].toLowerCase();
  const sub = tokens[1]?.toLowerCase() ?? "";
  const project = opts.project ?? "global";
  const caller = opts.caller;
  if (head === "help" || head === "?") {
    return {
      ok: true,
      refresh: false,
      output: [
        "Available Lift commands:",
        "  lift budget",
        "  lift skills",
        "  lift skill <name> <auto|manual|on|off> [--global|--project]",
        "  lift mcp <name> <on|off> [--global|--project]",
        "  lift sync [--apply] [--additive] [--project <path>]",
        "  status",
        "  list [skills|plugins|mcps]",
        "  skill enable <name> | skill disable <name> | skill mode <name> <auto|manual>",
        "  plugin install <owner/repo|url|path> [name]",
        "  plugin enable <name> | plugin disable <name> | plugin remove <name>",
        "  mcp add <name> <commandOrUrl> [args...]",
        "  mcp enable <name> | mcp disable <name> | mcp remove <name>",
        "  bundle export | bundle sync"
      ].join("\n")
    };
  }
  const getResources = async (targetProject = project) => {
    const res = await opts.dispatch("/api/resources", { project: targetProject });
    if (res.status >= 400) {
      throw new Error(res.body?.error ?? "Failed to load resources");
    }
    return res.body;
  };
  if (head === "budget") {
    const r = await getResources();
    const budget = r.budget;
    const overview = budget?.overview;
    const maxTokens = overview?.maxTokens ?? budget?.windowTokens ?? 2e4;
    const totalStandby = overview?.totalStandbyTokens ?? budget?.totalTokens ?? 0;
    const usagePct = overview?.usagePercent ?? budget?.windowPercent ?? 0;
    const lines = [
      `### Context Budget (${project})`,
      "",
      `**Static Standby:** ~${totalStandby} / ${maxTokens} tokens (${usagePct}%)`
    ];
    if (overview) {
      lines.push(
        "",
        "| Category | Items | Standby (tokens) |",
        "| --- | ---: | ---: |",
        `| Non-builtin Skills | ${overview.nonBuiltinSkills.count} | ~${overview.nonBuiltinSkills.standbyTokens} |`,
        `| Associated Skills | ${overview.associatedSkills.count} | ~${overview.associatedSkills.standbyTokens} |`,
        `| System Builtin Skills | ${overview.systemBuiltinSkills.count} | ~${overview.systemBuiltinSkills.standbyTokens} |`,
        `| Active MCPs | ${overview.activeMcps.count} | ~${overview.activeMcps.standbyTokens} |`,
        `| **Total** | **${overview.totalItems}** | **~${overview.totalStandbyTokens}** |`
      );
    }
    const trustedConv = caller?.trustedConversationId?.trim();
    if (trustedConv) {
      const telRes = await opts.dispatch("/api/telemetry/conversation", {
        conversationId: trustedConv
      });
      const tel = telRes.body;
      if (telRes.status < 400 && tel?.source && tel.source !== "unavailable") {
        const cacheStr = typeof tel.cacheHitRate === "number" ? `${Math.round(tel.cacheHitRate * 1e3) / 10}%` : "n/a";
        lines.push(
          "",
          `### Live Conversation Telemetry (\`${trustedConv}\`)`,
          `- **Source:** ${tel.source}${tel.estimated ? " (estimated)" : ""}`,
          `- **Current Context:** ${tel.currentContextTokens ?? "n/a"} tokens`,
          `- **Cumulative Tokens:** ${tel.cumulativeTokens ?? "n/a"} tokens`,
          `- **Cache Hit Rate:** ${cacheStr}`,
          `- **Turns:** ${tel.turnCount ?? 0}`
        );
      } else {
        lines.push("", `**Live Conversation Telemetry:** unavailable for \`${trustedConv}\`.`);
      }
    } else {
      lines.push("", "**Live Conversation Telemetry:** unavailable (no host-verified conversationId).");
    }
    return { ok: true, refresh: false, output: lines.join("\n") };
  }
  if (head === "skills") {
    const r = await getResources();
    const enabledCount = r.skills.filter((s) => s.enabled).length;
    const lines = [
      `### Skills (${enabledCount}/${r.skills.length} enabled \u2014 scope: ${project})`
    ];
    if (r.skills.length === 0) {
      lines.push("", "_No skills found._");
    } else {
      lines.push("", "| Skill | Status | Mode | Scope |", "| --- | --- | --- | --- |");
      for (const s of r.skills) {
        lines.push(
          `| \`${s.name}\` | ${s.enabled ? "ON" : "OFF"} | ${s.invocationMode} | ${s.scope} |`
        );
      }
    }
    return { ok: true, refresh: false, output: lines.join("\n") };
  }
  const runSync = async (syncArgs) => {
    let apply = false;
    let dryRun = false;
    let additive = false;
    let allowMissingEnv = true;
    let flagProject = null;
    for (let i = 0; i < syncArgs.length; i += 1) {
      const tok = syncArgs[i];
      if (tok === "--apply") {
        apply = true;
      } else if (tok === "--dry-run") {
        dryRun = true;
      } else if (tok === "--additive") {
        additive = true;
      } else if (tok === "--allow-missing-env") {
        allowMissingEnv = true;
      } else if (tok === "--strict-env") {
        allowMissingEnv = false;
      } else if ((tok === "--project" || tok === "-p") && syncArgs[i + 1]) {
        flagProject = syncArgs[i + 1];
        i += 1;
      }
    }
    const targetProject = flagProject && flagProject !== "global" ? flagProject : opts.project && opts.project !== "global" ? opts.project : null;
    if (!targetProject) {
      return {
        ok: false,
        refresh: false,
        output: "Refused: `lift sync` requires an explicit project (`--project <path>`). Never silently mutates Global."
      };
    }
    if (!apply || dryRun) {
      const r = await getResources(targetProject);
      const bundle = r.bundle;
      if (!bundle) {
        return {
          ok: false,
          refresh: false,
          output: `Dry-run failed: no .antigravity/bundle.json found in ${targetProject}`
        };
      }
      const activeSkills = new Set(r.skills.filter((s) => s.enabled).map((s) => `${s.scope}:${s.name}`));
      const declaredProjectSkills = new Set(
        bundle.skills.filter((s) => s.scope === "project").map((s) => s.name)
      );
      const skillsToInstall = bundle.skills.filter((s) => !activeSkills.has(`${s.scope}:${s.name}`)).map((s) => s.name);
      const skillsToStash = additive ? [] : r.skills.filter((s) => s.enabled && s.scope === "project" && !declaredProjectSkills.has(s.name)).map((s) => s.name);
      const installedPlugins = new Set(r.plugins.map((p) => p.name));
      const missingPlugins = bundle.plugins.filter((p) => p.required !== false && !installedPlugins.has(p.name)).map((p) => p.name);
      const activeMcps = new Set(r.mcps.filter((m) => m.enabled).map((m) => m.name));
      const declaredMcps = new Set(bundle.mcps.map((m) => m.name));
      const mcpsToInstall = bundle.mcps.filter((m) => !activeMcps.has(m.name)).map((m) => m.name);
      const mcpsToStash = additive ? [] : r.mcps.filter((m) => m.enabled && m.scope === "project" && !declaredMcps.has(m.name)).map((m) => m.name);
      const previewLines = [
        `### Sync Dry-Run Preview (${targetProject})`,
        `- **Mode:** ${additive ? "additive" : "strict"} (dry-run \u2014 zero files modified)`,
        `- **Skills to install (${skillsToInstall.length}):** ${skillsToInstall.join(", ") || "none"}`,
        `- **Skills to stash (${skillsToStash.length}):** ${skillsToStash.join(", ") || "none"}`,
        `- **Missing required plugins (${missingPlugins.length}):** ${missingPlugins.join(", ") || "none"}`,
        `- **MCPs to install (${mcpsToInstall.length}):** ${mcpsToInstall.join(", ") || "none"}`,
        `- **MCPs to stash (${mcpsToStash.length}):** ${mcpsToStash.join(", ") || "none"}`,
        "",
        "Re-run with `--apply` to execute sync."
      ];
      return { ok: true, refresh: false, output: previewLines.join("\n") };
    }
    const res = await opts.dispatch("/api/bundle/sync", {
      project: targetProject,
      additive,
      allowMissingEnv
    });
    if (res.status >= 400) {
      return {
        ok: false,
        refresh: false,
        output: res.body?.error ?? "Sync failed"
      };
    }
    const body = res.body;
    return {
      ok: body.ok !== false,
      refresh: true,
      output: JSON.stringify(body.report ?? body, null, 2)
    };
  };
  if (head === "sync") {
    return runSync(tokens.slice(1));
  }
  if (head === "status") {
    const r = await getResources();
    const enabledSkills = r.skills.filter((s) => s.enabled).length;
    const enabledPlugins = r.plugins.filter((p) => p.enabled !== false).length;
    const enabledMcps = r.mcps.filter((m) => m.enabled).length;
    return {
      ok: true,
      refresh: false,
      output: [
        `Scope: ${project}`,
        `Skills: ${enabledSkills}/${r.skills.length} enabled`,
        `Plugins: ${enabledPlugins}/${r.plugins.length} enabled`,
        `MCPs: ${enabledMcps}/${r.mcps.length} enabled`
      ].join("\n")
    };
  }
  if (head === "list") {
    const r = await getResources();
    if (!sub || sub === "skills") {
      const lines = r.skills.map(
        (s) => `${s.enabled ? "[ON ]" : "[OFF]"} ${s.name} (${s.scope}, ${s.invocationMode})`
      );
      return { ok: true, refresh: false, output: lines.join("\n") || "No skills found." };
    }
    if (sub === "plugins") {
      const lines = r.plugins.map(
        (p) => `${p.enabled !== false ? "[ON ]" : "[OFF]"} ${p.name} (${p.path})`
      );
      return { ok: true, refresh: false, output: lines.join("\n") || "No plugins found." };
    }
    if (sub === "mcps") {
      const lines = r.mcps.map(
        (m) => `${m.enabled ? "[ON ]" : "[OFF]"} ${m.name} (${m.transport})`
      );
      return { ok: true, refresh: false, output: lines.join("\n") || "No MCP servers found." };
    }
    return { ok: false, output: `Unknown list target "${sub}". Use skills, plugins, or mcps.`, refresh: false };
  }
  if (head === "skill") {
    const isLegacyAction = sub === "enable" || sub === "disable" || sub === "mode";
    const nextAction = tokens[2]?.toLowerCase() ?? "";
    const isShorthandAction = !isLegacyAction && (nextAction === "auto" || nextAction === "manual" || nextAction === "on" || nextAction === "off");
    if (isShorthandAction) {
      const skillName = tokens[1];
      const flags = tokens.slice(3);
      const hasGlobal = flags.includes("--global");
      const hasProject = flags.includes("--project");
      if (caller?.source === "cli") {
        if (hasGlobal && hasProject || !hasGlobal && !hasProject) {
          return {
            ok: false,
            refresh: false,
            output: "Refused: CLI `lift skill` requires an explicit scope flag (`--global` or `--project`). No changes were made."
          };
        }
        const targetScope = hasGlobal ? "global" : "project";
        const r2 = await getResources();
        const found2 = r2.skills.find((s) => s.name === skillName && s.scope === targetScope);
        if (!found2) {
          return {
            ok: false,
            refresh: false,
            output: `Skill "${skillName}" not found in ${targetScope} scope.`
          };
        }
        if (nextAction === "on" || nextAction === "off") {
          const res3 = await opts.dispatch("/api/skills/toggle", {
            name: found2.name,
            scope: found2.scope,
            project: targetScope === "project" ? opts.project : null,
            enable: nextAction === "on",
            path: found2.path
          });
          if (res3.status >= 400) {
            return { ok: false, output: res3.body?.error ?? "Failed", refresh: false };
          }
          return { ok: true, refresh: true, output: `Skill "${skillName}" (${targetScope}) turned ${nextAction}.` };
        }
        const res2 = await opts.dispatch("/api/skills/invocation-mode", {
          path: found2.path,
          mode: nextAction,
          writable: found2.writable
        });
        if (res2.status >= 400) {
          return { ok: false, output: res2.body?.error ?? "Failed", refresh: false };
        }
        return { ok: true, refresh: true, output: `Skill "${skillName}" (${targetScope}) mode set to ${nextAction}.` };
      }
      if (hasGlobal || hasProject) {
        return {
          ok: false,
          refresh: false,
          output: "Refused: disk scope flags (`--global` / `--project`) are not allowed from chat/panel `/lift` commands. Use per-conversation overrides or the `lift` CLI."
        };
      }
      const trustedConv = caller?.trustedConversationId?.trim();
      if (!trustedConv) {
        return {
          ok: false,
          refresh: false,
          output: `Refused: mutating skill "${skillName}" requires a host-verified conversationId (per-conversation override) or explicit CLI scope (--global / --project). No changes were made.`
        };
      }
      const policyValue = nextAction === "off" ? "off" : nextAction === "manual" ? "manual" : "auto";
      const res = await opts.dispatch("/api/switcher/toggle", {
        projectId: project,
        targetMode: "conversation",
        kind: "skill",
        id: skillName,
        value: policyValue
      });
      if (res.status >= 400) {
        return {
          ok: false,
          refresh: false,
          output: res.body?.error ?? "Per-conversation override failed"
        };
      }
      return {
        ok: true,
        refresh: true,
        output: `Per-conversation override applied: skill "${skillName}" -> ${policyValue} (conversation ${trustedConv}; disk/global config untouched).`
      };
    }
    const name = tokens[2];
    if (!name) {
      return {
        ok: false,
        output: "Usage: lift skill <name> <auto|manual|on|off> [--global|--project]",
        refresh: false
      };
    }
    if (caller?.source !== "cli") {
      const trustedConv = caller?.trustedConversationId?.trim();
      if (!trustedConv) {
        return {
          ok: false,
          refresh: false,
          output: `Refused: mutating skill "${name}" requires a host-verified conversationId (per-conversation override) or explicit CLI scope (--global / --project). No changes were made.`
        };
      }
      if (sub === "enable" || sub === "disable") {
        const value = sub === "enable" ? "auto" : "off";
        const res = await opts.dispatch("/api/switcher/toggle", {
          projectId: project,
          targetMode: "conversation",
          kind: "skill",
          id: name,
          value
        });
        if (res.status >= 400) {
          return { ok: false, output: res.body?.error ?? "Per-conversation override failed", refresh: false };
        }
        return {
          ok: true,
          refresh: true,
          output: `Per-conversation override applied: skill "${name}" -> ${value} (conversation ${trustedConv}; disk/global config untouched).`
        };
      }
      if (sub === "mode") {
        const mode = tokens[3] === "manual" ? "manual" : tokens[3] === "auto" ? "auto" : null;
        if (!mode) return { ok: false, output: "Usage: skill mode <name> <auto|manual>", refresh: false };
        const res = await opts.dispatch("/api/switcher/toggle", {
          projectId: project,
          targetMode: "conversation",
          kind: "skill",
          id: name,
          value: mode
        });
        if (res.status >= 400) {
          return { ok: false, output: res.body?.error ?? "Per-conversation override failed", refresh: false };
        }
        return {
          ok: true,
          refresh: true,
          output: `Per-conversation override applied: skill "${name}" -> ${mode} (conversation ${trustedConv}; disk/global config untouched).`
        };
      }
      return { ok: false, refresh: false, output: `Refused: unsupported skill action "${sub}".` };
    }
    const r = await getResources();
    const found = r.skills.find((s) => s.name === name);
    if (!found) return { ok: false, output: `Skill "${name}" not found.`, refresh: false };
    if (sub === "enable" || sub === "disable") {
      const res = await opts.dispatch("/api/skills/toggle", {
        name: found.name,
        scope: found.scope,
        project: opts.project,
        enable: sub === "enable",
        path: found.path
      });
      if (res.status >= 400) {
        return { ok: false, output: res.body?.error ?? "Failed", refresh: false };
      }
      return { ok: true, refresh: true, output: `Skill "${name}" ${sub}d.` };
    }
    if (sub === "mode") {
      const mode = tokens[3] === "manual" ? "manual" : tokens[3] === "auto" ? "auto" : null;
      if (!mode) return { ok: false, output: "Usage: skill mode <name> <auto|manual>", refresh: false };
      const res = await opts.dispatch("/api/skills/invocation-mode", {
        path: found.path,
        mode,
        writable: found.writable
      });
      if (res.status >= 400) {
        return { ok: false, output: res.body?.error ?? "Failed", refresh: false };
      }
      return { ok: true, refresh: true, output: `Skill "${name}" mode set to ${mode}.` };
    }
  }
  if (head === "plugin") {
    const arg = tokens[2];
    if (!arg) return { ok: false, output: "Usage: plugin <install|enable|disable|remove> <target>", refresh: false };
    if (caller?.source !== "cli") {
      if (sub === "enable" || sub === "disable") {
        const trustedConv = caller?.trustedConversationId?.trim();
        if (!trustedConv) {
          return {
            ok: false,
            refresh: false,
            output: `Refused: mutating plugin "${arg}" requires a host-verified conversationId (per-conversation override) or explicit CLI scope. No changes were made.`
          };
        }
        const value = sub === "enable" ? "on" : "off";
        const res = await opts.dispatch("/api/switcher/toggle", {
          projectId: project,
          targetMode: "conversation",
          kind: "plugin",
          id: arg,
          value
        });
        if (res.status >= 400) {
          return { ok: false, output: res.body?.error ?? "Per-conversation override failed", refresh: false };
        }
        return {
          ok: true,
          refresh: true,
          output: `Per-conversation override applied: plugin "${arg}" -> ${value} (conversation ${trustedConv}; disk/global config untouched).`
        };
      }
      return {
        ok: false,
        refresh: false,
        output: `Refused: plugin "${sub}" modifies disk config and is not allowed from chat/panel \`/lift\` commands. Use the \`lift\` CLI.`
      };
    }
    if (sub === "install") {
      const res = await opts.dispatch("/api/plugins/install", {
        source: arg,
        name: tokens[3],
        scope: opts.project ? "project" : "global",
        project: opts.project
      });
      if (res.status >= 400) {
        return { ok: false, output: res.body?.error ?? "Install failed", refresh: false };
      }
      return { ok: true, refresh: true, output: `Installed plugin from "${arg}".` };
    }
    const r = await getResources();
    const found = r.plugins.find((p) => p.name === arg);
    if (!found) return { ok: false, output: `Plugin "${arg}" not found.`, refresh: false };
    if (sub === "enable" || sub === "disable") {
      const res = await opts.dispatch("/api/plugins/toggle", {
        name: found.name,
        path: found.path,
        enable: sub === "enable"
      });
      if (res.status >= 400) {
        return { ok: false, output: res.body?.error ?? "Toggle failed", refresh: false };
      }
      return { ok: true, refresh: true, output: `Plugin "${arg}" ${sub}d.` };
    }
    if (sub === "remove" || sub === "delete" || sub === "rm") {
      const res = await opts.dispatch("/api/plugins/remove", {
        name: found.name,
        path: found.path
      });
      if (res.status >= 400) {
        return { ok: false, output: res.body?.error ?? "Remove failed", refresh: false };
      }
      return { ok: true, refresh: true, output: `Removed plugin "${arg}".` };
    }
  }
  if (head === "mcp") {
    const isLegacyAction = sub === "add" || sub === "enable" || sub === "disable" || sub === "remove" || sub === "delete" || sub === "rm";
    const nextAction = tokens[2]?.toLowerCase() ?? "";
    const isShorthandAction = !isLegacyAction && (nextAction === "on" || nextAction === "off");
    if (isShorthandAction) {
      const mcpName = tokens[1];
      const flags = tokens.slice(3);
      const hasGlobal = flags.includes("--global");
      const hasProject = flags.includes("--project");
      if (caller?.source === "cli") {
        if (hasGlobal && hasProject || !hasGlobal && !hasProject) {
          return {
            ok: false,
            refresh: false,
            output: "Refused: CLI `lift mcp` requires an explicit scope flag (`--global` or `--project`). No changes were made."
          };
        }
        const targetScope = hasGlobal ? "global" : "project";
        const r2 = await getResources();
        const found2 = r2.mcps.find((m) => m.name === mcpName && (m.scope ?? "global") === targetScope);
        if (!found2) {
          return {
            ok: false,
            refresh: false,
            output: `MCP "${mcpName}" not found in ${targetScope} scope.`
          };
        }
        const res2 = await opts.dispatch("/api/mcps/toggle", {
          name: found2.name,
          enable: nextAction === "on",
          configPath: found2.configPath
        });
        if (res2.status >= 400) {
          return { ok: false, output: res2.body?.error ?? "Toggle MCP failed", refresh: false };
        }
        return { ok: true, refresh: true, output: `MCP "${mcpName}" (${targetScope}) turned ${nextAction}.` };
      }
      if (hasGlobal || hasProject) {
        return {
          ok: false,
          refresh: false,
          output: "Refused: disk scope flags (`--global` / `--project`) are not allowed from chat/panel `/lift` commands. Use per-conversation overrides or the `lift` CLI."
        };
      }
      const trustedConv = caller?.trustedConversationId?.trim();
      if (!trustedConv) {
        return {
          ok: false,
          refresh: false,
          output: `Refused: mutating MCP "${mcpName}" requires a host-verified conversationId (per-conversation override) or explicit CLI scope (--global / --project). No changes were made.`
        };
      }
      const res = await opts.dispatch("/api/switcher/toggle", {
        projectId: project,
        targetMode: "conversation",
        kind: "mcp",
        id: mcpName,
        value: nextAction
      });
      if (res.status >= 400) {
        return {
          ok: false,
          refresh: false,
          output: res.body?.error ?? "Per-conversation override failed"
        };
      }
      return {
        ok: true,
        refresh: true,
        output: `Per-conversation override applied: MCP "${mcpName}" -> ${nextAction} (conversation ${trustedConv}; disk/global config untouched).`
      };
    }
    const name = tokens[2];
    if (!name) {
      return {
        ok: false,
        output: "Usage: lift mcp <name> <on|off> [--global|--project]",
        refresh: false
      };
    }
    if (caller?.source !== "cli") {
      if (sub === "enable" || sub === "disable") {
        const trustedConv = caller?.trustedConversationId?.trim();
        if (!trustedConv) {
          return {
            ok: false,
            refresh: false,
            output: `Refused: mutating MCP "${name}" requires a host-verified conversationId (per-conversation override) or explicit CLI scope (--global / --project). No changes were made.`
          };
        }
        const value = sub === "enable" ? "on" : "off";
        const res = await opts.dispatch("/api/switcher/toggle", {
          projectId: project,
          targetMode: "conversation",
          kind: "mcp",
          id: name,
          value
        });
        if (res.status >= 400) {
          return { ok: false, output: res.body?.error ?? "Per-conversation override failed", refresh: false };
        }
        return {
          ok: true,
          refresh: true,
          output: `Per-conversation override applied: MCP "${name}" -> ${value} (conversation ${trustedConv}; disk/global config untouched).`
        };
      }
      return {
        ok: false,
        refresh: false,
        output: `Refused: mcp "${sub}" modifies disk config and is not allowed from chat/panel \`/lift\` commands. Use the \`lift\` CLI.`
      };
    }
    if (sub === "add") {
      const target = tokens[3];
      if (!target) return { ok: false, output: "Usage: mcp add <name> <commandOrUrl> [args...]", refresh: false };
      const isUrl = /^https?:\/\//i.test(target);
      const res = await opts.dispatch("/api/mcps/add", {
        name,
        transport: isUrl ? target.endsWith("/sse") ? "sse" : "http" : "stdio",
        command: isUrl ? void 0 : target,
        args: isUrl ? void 0 : tokens.slice(4),
        url: isUrl ? target : void 0,
        scope: opts.project ? "project" : "global",
        project: opts.project
      });
      if (res.status >= 400) {
        return { ok: false, output: res.body?.error ?? "Add MCP failed", refresh: false };
      }
      return { ok: true, refresh: true, output: `Added MCP "${name}".` };
    }
    const r = await getResources();
    const found = r.mcps.find((m) => m.name === name);
    if (!found) return { ok: false, output: `MCP "${name}" not found.`, refresh: false };
    if (sub === "enable" || sub === "disable") {
      const res = await opts.dispatch("/api/mcps/toggle", {
        name: found.name,
        enable: sub === "enable",
        configPath: found.configPath
      });
      if (res.status >= 400) {
        return { ok: false, output: res.body?.error ?? "Toggle MCP failed", refresh: false };
      }
      return { ok: true, refresh: true, output: `MCP "${name}" ${sub}d.` };
    }
    if (sub === "remove" || sub === "delete" || sub === "rm") {
      const res = await opts.dispatch("/api/mcps/remove", {
        name: found.name,
        configPath: found.configPath
      });
      if (res.status >= 400) {
        return { ok: false, output: res.body?.error ?? "Remove MCP failed", refresh: false };
      }
      return { ok: true, refresh: true, output: `Removed MCP "${name}".` };
    }
  }
  if (head === "bundle") {
    if (sub === "sync") {
      return runSync(tokens.slice(2));
    }
    if (!opts.project || opts.project === "global") {
      return { ok: false, output: "Select a project first to run bundle commands.", refresh: false };
    }
    if (sub === "export") {
      const res = await opts.dispatch("/api/bundle/export", { project: opts.project });
      if (res.status >= 400) {
        return { ok: false, output: res.body?.error ?? "Export failed", refresh: false };
      }
      return { ok: true, refresh: true, output: `Exported .antigravity/bundle.json for ${opts.project}` };
    }
  }
  return { ok: false, output: `Unknown command "${opts.command}". Type "help" for usage.`, refresh: false };
}

// src/core/policy.ts
import {
  closeSync,
  copyFileSync,
  existsSync as existsSync5,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync as statSync2,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { basename as basename6, dirname as dirname9, extname, join as join11 } from "node:path";
import { homedir as homedir5 } from "node:os";
var DEFAULT_DRAFT_TTL_MS = 5 * 60 * 1e3;
var LOCK_STALE_MS = 1e4;
var LOCK_MAX_WAIT_MS = 3e3;
var LOCK_RETRY_MS = 15;
function getDefaultPolicyStatePath() {
  return join11(homedir5(), ".lift", "policy-state.json");
}
function createEmptyPolicyLayer() {
  return { skills: {}, plugins: {}, mcps: {} };
}
function createEmptyPolicyState() {
  return {
    version: 1,
    projectDefaults: {},
    draftOverrides: {},
    conversationOverrides: {}
  };
}
function cloneLayer(layer) {
  return {
    skills: { ...layer?.skills ?? {} },
    plugins: { ...layer?.plugins ?? {} },
    mcps: { ...layer?.mcps ?? {} }
  };
}
function normalizeStateFile(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw;
  if (obj.version !== 1) return null;
  const state = createEmptyPolicyState();
  if (obj.projectDefaults && typeof obj.projectDefaults === "object" && !Array.isArray(obj.projectDefaults)) {
    for (const [k, v] of Object.entries(obj.projectDefaults)) {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        state.projectDefaults[k] = cloneLayer(v);
      }
    }
  }
  if (obj.conversationOverrides && typeof obj.conversationOverrides === "object" && !Array.isArray(obj.conversationOverrides)) {
    for (const [k, v] of Object.entries(obj.conversationOverrides)) {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        state.conversationOverrides[k] = cloneLayer(v);
      }
    }
  }
  if (obj.draftOverrides && typeof obj.draftOverrides === "object" && !Array.isArray(obj.draftOverrides)) {
    for (const [k, v] of Object.entries(obj.draftOverrides)) {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const entry = v;
        const createdAt = typeof entry.createdAt === "string" ? entry.createdAt : (/* @__PURE__ */ new Date()).toISOString();
        const ttlMs = typeof entry.ttlMs === "number" && entry.ttlMs > 0 ? entry.ttlMs : DEFAULT_DRAFT_TTL_MS;
        state.draftOverrides[k] = {
          layer: cloneLayer(entry.layer),
          createdAt,
          ttlMs
        };
      }
    }
  }
  return state;
}
function backupCorruptFile(statePath) {
  try {
    if (!existsSync5(statePath)) return;
    const dir = dirname9(statePath);
    const ext = extname(statePath);
    const stem = basename6(statePath, ext);
    const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
    const backupPath = join11(dir, `${stem}.corrupt.${stamp}${ext || ".json"}`);
    copyFileSync(statePath, backupPath);
  } catch {
  }
}
function sleepSync(ms) {
  const sab = new SharedArrayBuffer(4);
  const view = new Int32Array(sab);
  Atomics.wait(view, 0, 0, ms);
}
function withPolicyLock(statePath, fn) {
  const dir = dirname9(statePath);
  mkdirSync(dir, { recursive: true });
  const lockPath = `${statePath}.lock`;
  const deadline = Date.now() + LOCK_MAX_WAIT_MS;
  let fd = null;
  while (fd === null) {
    try {
      fd = openSync(lockPath, "wx");
    } catch (err) {
      const code = err?.code;
      if (code !== "EEXIST") throw err;
      try {
        const st = statSync2(lockPath);
        if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
          unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for policy lock: ${lockPath}`);
      }
      sleepSync(LOCK_RETRY_MS);
    }
  }
  try {
    return fn();
  } finally {
    try {
      closeSync(fd);
    } catch {
    }
    try {
      unlinkSync(lockPath);
    } catch {
    }
  }
}
function writePolicyStateAtomic(state, statePath) {
  const dir = dirname9(statePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${statePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(state, null, 2) + "\n", "utf8");
  renameSync(tmpPath, statePath);
}
function loadPolicyState(statePath = getDefaultPolicyStatePath()) {
  if (!existsSync5(statePath)) {
    return createEmptyPolicyState();
  }
  try {
    const raw = readFileSync(statePath, "utf8");
    const parsed = JSON.parse(raw);
    const normalized = normalizeStateFile(parsed);
    if (normalized) return normalized;
    backupCorruptFile(statePath);
    return createEmptyPolicyState();
  } catch {
    backupCorruptFile(statePath);
    return createEmptyPolicyState();
  }
}
function updatePolicyState(mutator, statePath = getDefaultPolicyStatePath()) {
  return withPolicyLock(statePath, () => {
    const current = loadPolicyState(statePath);
    const { state: next, result } = mutator(current);
    writePolicyStateAtomic(next, statePath);
    return result;
  });
}
function resolveLayerAgainstInventory(baseLayer, overrideLayer, inventory) {
  const skills = {};
  for (const item of inventory.skills) {
    skills[item.id] = overrideLayer?.skills[item.id] ?? baseLayer?.skills[item.id] ?? item.defaultState;
  }
  const plugins = {};
  for (const item of inventory.plugins) {
    plugins[item.id] = overrideLayer?.plugins[item.id] ?? baseLayer?.plugins[item.id] ?? item.defaultState;
  }
  const mcps = {};
  for (const item of inventory.mcps) {
    mcps[item.id] = overrideLayer?.mcps[item.id] ?? baseLayer?.mcps[item.id] ?? item.defaultState;
  }
  return { skills, plugins, mcps };
}
function resolveEffectivePolicy(state, projectId, conversationId, inventory) {
  const projectDefault = state.projectDefaults[projectId];
  const override = conversationId === null ? state.draftOverrides[projectId]?.layer : state.conversationOverrides[conversationId];
  const baseResolved = resolveLayerAgainstInventory(projectDefault, void 0, inventory);
  const effective = resolveLayerAgainstInventory(projectDefault, override, inventory);
  let isDirty = false;
  for (const item of inventory.skills) {
    if (effective.skills[item.id] !== baseResolved.skills[item.id]) {
      isDirty = true;
      break;
    }
  }
  if (!isDirty) {
    for (const item of inventory.plugins) {
      if (effective.plugins[item.id] !== baseResolved.plugins[item.id]) {
        isDirty = true;
        break;
      }
    }
  }
  if (!isDirty) {
    for (const item of inventory.mcps) {
      if (effective.mcps[item.id] !== baseResolved.mcps[item.id]) {
        isDirty = true;
        break;
      }
    }
  }
  return { ...effective, isDirty };
}
function applyMutationToLayer(layer, item) {
  const next = cloneLayer(layer);
  if (item.kind === "skill") {
    next.skills[item.id] = item.value;
  } else if (item.kind === "plugin") {
    next.plugins[item.id] = item.value;
  } else {
    next.mcps[item.id] = item.value;
  }
  return next;
}
function setTargetItemState(state, target, item, now = /* @__PURE__ */ new Date()) {
  const next = {
    version: 1,
    projectDefaults: { ...state.projectDefaults },
    draftOverrides: { ...state.draftOverrides },
    conversationOverrides: { ...state.conversationOverrides }
  };
  if (target.conversationId === null) {
    const existingDraft = state.draftOverrides[target.projectId];
    const baseLayer = existingDraft?.layer ?? createEmptyPolicyLayer();
    next.draftOverrides[target.projectId] = {
      layer: applyMutationToLayer(baseLayer, item),
      createdAt: now.toISOString(),
      ttlMs: existingDraft?.ttlMs ?? DEFAULT_DRAFT_TTL_MS
    };
  } else {
    const existingConv = state.conversationOverrides[target.conversationId] ?? createEmptyPolicyLayer();
    next.conversationOverrides[target.conversationId] = applyMutationToLayer(existingConv, item);
  }
  return next;
}
function applyConversationToProjectDefault(state, projectId, conversationId) {
  const sourceLayer = conversationId === null ? state.draftOverrides[projectId]?.layer : state.conversationOverrides[conversationId];
  if (!sourceLayer) return state;
  const existingDefault = cloneLayer(state.projectDefaults[projectId]);
  const mergedDefault = {
    skills: { ...existingDefault.skills, ...sourceLayer.skills },
    plugins: { ...existingDefault.plugins, ...sourceLayer.plugins },
    mcps: { ...existingDefault.mcps, ...sourceLayer.mcps }
  };
  const next = {
    version: 1,
    projectDefaults: {
      ...state.projectDefaults,
      [projectId]: mergedDefault
    },
    draftOverrides: { ...state.draftOverrides },
    conversationOverrides: { ...state.conversationOverrides }
  };
  if (conversationId === null) {
    delete next.draftOverrides[projectId];
  } else {
    delete next.conversationOverrides[conversationId];
  }
  return next;
}
function resetConversationToProjectDefault(state, projectId, conversationId) {
  const next = {
    version: 1,
    projectDefaults: { ...state.projectDefaults },
    draftOverrides: { ...state.draftOverrides },
    conversationOverrides: { ...state.conversationOverrides }
  };
  if (conversationId === null) {
    delete next.draftOverrides[projectId];
  } else {
    delete next.conversationOverrides[conversationId];
  }
  return next;
}

// src/core/migration.ts
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync as existsSync6,
  mkdirSync as mkdirSync2,
  readdirSync as readdirSync2,
  readFileSync as readFileSync2,
  renameSync as renameSync2,
  rmSync,
  statSync as statSync3,
  writeFileSync as writeFileSync2
} from "node:fs";
import { homedir as homedir6 } from "node:os";
import { isAbsolute as isAbsolute4, join as join12, relative as relative2 } from "node:path";
function getDefaultGlobalConfigDir() {
  return join12(homedir6(), ".gemini", "config");
}
function getDefaultBackupRoot() {
  return join12(homedir6(), ".lift", "backups");
}
function readMcpServersMap(configPath) {
  if (!existsSync6(configPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync2(configPath, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const servers = parsed.mcpServers;
    if (servers && typeof servers === "object" && !Array.isArray(servers)) {
      return servers;
    }
    return {};
  } catch {
    return {};
  }
}
function writeMcpServersMap(configPath, servers) {
  mkdirSync2(join12(configPath, ".."), { recursive: true });
  let root = { mcpServers: servers };
  if (existsSync6(configPath)) {
    try {
      const parsed = JSON.parse(readFileSync2(configPath, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        root = { ...parsed, mcpServers: servers };
      }
    } catch {
    }
  }
  const tmpPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync2(tmpPath, JSON.stringify(root, null, 2) + "\n", "utf8");
  renameSync2(tmpPath, configPath);
}
function detectRelativePathsInMcp(entry) {
  const candidates = [];
  if (typeof entry.command === "string") candidates.push(entry.command);
  if (Array.isArray(entry.args)) {
    for (const arg of entry.args) {
      if (typeof arg === "string") candidates.push(arg);
    }
  }
  for (const val of candidates) {
    const trimmed = val.trim();
    if (!trimmed || trimmed.startsWith("-")) continue;
    if (trimmed.startsWith("./") || trimmed.startsWith("../") || trimmed.startsWith(".\\") || trimmed.startsWith("..\\")) {
      return true;
    }
    if ((trimmed.includes("/") || trimmed.includes("\\")) && !trimmed.startsWith("@") && !/^[a-zA-Z]+:\/\//.test(trimmed) && !isAbsolute4(trimmed)) {
      return true;
    }
  }
  return false;
}
function isPathGitTracked(projectDir, targetPath) {
  try {
    const rel = relative2(projectDir, targetPath).replace(/\\/g, "/");
    const out = execFileSync("git", ["ls-files", "--", rel], {
      cwd: projectDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2e3
    });
    return out.trim().length > 0;
  } catch {
    return false;
  }
}
function scanLegacyProjectAssets(projectId, projectDir, globalConfigDir = getDefaultGlobalConfigDir()) {
  if (!projectId || !projectId.trim()) {
    throw new Error("projectId is required");
  }
  const projectPluginsDir = join12(projectDir, ".agents", "plugins");
  const globalPluginsDir = join12(globalConfigDir, "plugins");
  const globalMcpPath = join12(globalConfigDir, "mcp_config.json");
  const globalServers = readMcpServersMap(globalMcpPath);
  const plugins = [];
  const mcps = [];
  if (existsSync6(projectPluginsDir)) {
    for (const entry of readdirSync2(projectPluginsDir).sort()) {
      if (entry.startsWith(".")) continue;
      const fullPath = join12(projectPluginsDir, entry);
      try {
        if (!statSync3(fullPath).isDirectory()) continue;
      } catch {
        continue;
      }
      if (entry === "local-mcps") {
        const localMcpPath = join12(fullPath, "mcp_config.json");
        const localServers = readMcpServersMap(localMcpPath);
        const tracked = isPathGitTracked(projectDir, localMcpPath);
        for (const [serverName, serverDef] of Object.entries(localServers)) {
          mcps.push({
            name: serverName,
            configPath: localMcpPath,
            globalConflict: Object.prototype.hasOwnProperty.call(globalServers, serverName),
            hasRelativePaths: detectRelativePathsInMcp(serverDef),
            gitTracked: tracked
          });
        }
        continue;
      }
      plugins.push({
        name: entry,
        path: fullPath,
        globalConflict: existsSync6(join12(globalPluginsDir, entry)),
        gitTracked: isPathGitTracked(projectDir, fullPath)
      });
    }
  }
  return { projectId, projectDir, plugins, mcps };
}
function migrateProjectAssetsToGlobal(projectId, projectDir, opts = {}) {
  if (!projectId || !projectId.trim()) {
    throw new Error("projectId is required for migrateProjectAssetsToGlobal");
  }
  const globalConfigDir = opts.globalConfigDir ?? getDefaultGlobalConfigDir();
  const statePath = opts.statePath ?? getDefaultPolicyStatePath();
  const backupRoot = opts.backupRoot ?? getDefaultBackupRoot();
  const conflictStrategy = opts.conflictStrategy ?? "skip";
  const scan = scanLegacyProjectAssets(projectId, projectDir, globalConfigDir);
  const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
  const safeProjId = projectId.replace(/[^A-Za-z0-9._-]/g, "_");
  const backupPath = join12(backupRoot, `migration-${safeProjId}-${stamp}`);
  mkdirSync2(backupPath, { recursive: true });
  const projectPluginsDir = join12(projectDir, ".agents", "plugins");
  const globalPluginsDir = join12(globalConfigDir, "plugins");
  const globalMcpPath = join12(globalConfigDir, "mcp_config.json");
  const hadProjectPluginsDir = existsSync6(projectPluginsDir);
  const hadGlobalMcpConfig = existsSync6(globalMcpPath);
  if (hadProjectPluginsDir) {
    cpSync(projectPluginsDir, join12(backupPath, "project-plugins"), { recursive: true });
  }
  if (hadGlobalMcpConfig) {
    cpSync(globalMcpPath, join12(backupPath, "global-mcp_config.json"));
  }
  const movedPlugins = [];
  const movedMcps = [];
  const skippedConflicts = [];
  const warnings = [];
  const errors = [];
  const addedGlobalPlugins = [];
  const overwrittenGlobalPlugins = [];
  mkdirSync2(globalPluginsDir, { recursive: true });
  for (const plugin of scan.plugins) {
    if (plugin.gitTracked) {
      warnings.push(`Plugin "${plugin.name}" was tracked in Git; review git status after migration.`);
    }
    const destDir = join12(globalPluginsDir, plugin.name);
    if (plugin.globalConflict) {
      if (conflictStrategy === "skip") {
        skippedConflicts.push(`plugin:${plugin.name}`);
        continue;
      }
      cpSync(destDir, join12(backupPath, "overwritten-global-plugins", plugin.name), { recursive: true });
      overwrittenGlobalPlugins.push(plugin.name);
      rmSync(destDir, { recursive: true, force: true });
    } else {
      addedGlobalPlugins.push(plugin.name);
    }
    try {
      cpSync(plugin.path, destDir, { recursive: true });
      rmSync(plugin.path, { recursive: true, force: true });
      movedPlugins.push(plugin.name);
    } catch (err) {
      errors.push(`Failed to move plugin "${plugin.name}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (scan.mcps.length > 0) {
    const localMcpsDir = join12(projectPluginsDir, "local-mcps");
    const localMcpPath = join12(localMcpsDir, "mcp_config.json");
    const localServers = readMcpServersMap(localMcpPath);
    const globalServers = readMcpServersMap(globalMcpPath);
    const remainingLocal = {};
    for (const mcp of scan.mcps) {
      if (mcp.hasRelativePaths) {
        warnings.push(`MCP "${mcp.name}" contains relative paths that may need updating after moving to Global.`);
      }
      if (mcp.gitTracked) {
        warnings.push(`MCP "${mcp.name}" config was tracked in Git; review git status after migration.`);
      }
      if (mcp.globalConflict && conflictStrategy === "skip") {
        skippedConflicts.push(`mcp:${mcp.name}`);
        remainingLocal[mcp.name] = localServers[mcp.name];
        continue;
      }
      globalServers[mcp.name] = localServers[mcp.name];
      movedMcps.push(mcp.name);
    }
    if (movedMcps.length > 0) {
      writeMcpServersMap(globalMcpPath, globalServers);
    }
    if (Object.keys(remainingLocal).length === 0) {
      rmSync(localMcpsDir, { recursive: true, force: true });
    } else {
      writeMcpServersMap(localMcpPath, remainingLocal);
    }
  }
  const manifest = {
    version: 1,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    projectId,
    projectDir,
    globalConfigDir,
    hadProjectPluginsDir,
    hadGlobalMcpConfig,
    addedGlobalPlugins,
    overwrittenGlobalPlugins
  };
  writeFileSync2(join12(backupPath, "rollback-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  if (movedPlugins.length > 0 || movedMcps.length > 0) {
    const syntheticConv = `__migration_${Date.now()}`;
    updatePolicyState((state) => {
      let next = state;
      for (const name of movedPlugins) {
        next = setTargetItemState(next, { projectId, conversationId: syntheticConv }, { kind: "plugin", id: name, value: "on" });
      }
      for (const name of movedMcps) {
        next = setTargetItemState(next, { projectId, conversationId: syntheticConv }, { kind: "mcp", id: name, value: "on" });
      }
      next = applyConversationToProjectDefault(next, projectId, syntheticConv);
      return { state: next, result: null };
    }, statePath);
  }
  return { backupPath, movedPlugins, movedMcps, skippedConflicts, warnings, errors };
}
function rollbackMigration(backupPath) {
  const manifestPath = join12(backupPath, "rollback-manifest.json");
  if (!existsSync6(manifestPath)) {
    return { restored: false, errors: [`Missing rollback manifest: ${manifestPath}`] };
  }
  const errors = [];
  const manifest = JSON.parse(readFileSync2(manifestPath, "utf8"));
  const projectPluginsDir = join12(manifest.projectDir, ".agents", "plugins");
  const globalPluginsDir = join12(manifest.globalConfigDir, "plugins");
  const globalMcpPath = join12(manifest.globalConfigDir, "mcp_config.json");
  try {
    for (const name of manifest.addedGlobalPlugins) {
      rmSync(join12(globalPluginsDir, name), { recursive: true, force: true });
    }
    for (const name of manifest.overwrittenGlobalPlugins) {
      const saved = join12(backupPath, "overwritten-global-plugins", name);
      if (existsSync6(saved)) {
        const dest = join12(globalPluginsDir, name);
        rmSync(dest, { recursive: true, force: true });
        cpSync(saved, dest, { recursive: true });
      }
    }
    const savedGlobalMcp = join12(backupPath, "global-mcp_config.json");
    if (manifest.hadGlobalMcpConfig && existsSync6(savedGlobalMcp)) {
      cpSync(savedGlobalMcp, globalMcpPath);
    } else if (!manifest.hadGlobalMcpConfig && existsSync6(globalMcpPath)) {
      rmSync(globalMcpPath, { force: true });
    }
    const savedProjPlugins = join12(backupPath, "project-plugins");
    rmSync(projectPluginsDir, { recursive: true, force: true });
    if (manifest.hadProjectPluginsDir && existsSync6(savedProjPlugins)) {
      mkdirSync2(join12(manifest.projectDir, ".agents"), { recursive: true });
      cpSync(savedProjPlugins, projectPluginsDir, { recursive: true });
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }
  return { restored: errors.length === 0, errors };
}

// src/cdp/topbar-bridge.ts
import { readFile as readFile9 } from "node:fs/promises";
import { homedir as homedir7 } from "node:os";
import { join as join13 } from "node:path";
function getDefaultElectronUserDataDirs(platform = process.platform, home = homedir7(), env = process.env) {
  if (platform === "win32") {
    const appData = env.APPDATA || join13(home, "AppData", "Roaming");
    const localAppData = env.LOCALAPPDATA || join13(home, "AppData", "Local");
    return [
      join13(appData, "Antigravity"),
      join13(localAppData, "Antigravity"),
      join13(appData, "Antigravity IDE")
    ];
  }
  if (platform === "darwin") {
    return [
      join13(home, "Library", "Application Support", "Antigravity"),
      join13(home, "Library", "Application Support", "Antigravity IDE")
    ];
  }
  return [
    join13(home, ".config", "Antigravity"),
    join13(home, ".config", "Antigravity IDE")
  ];
}
async function discoverDevToolsActivePorts(userDataDirs) {
  const dirs = userDataDirs ?? getDefaultElectronUserDataDirs();
  const ports = [];
  const seen = /* @__PURE__ */ new Set();
  for (const dir of dirs) {
    try {
      const raw = await readFile9(join13(dir, "DevToolsActivePort"), "utf8");
      const firstLine = raw.split(/\r?\n/)[0]?.trim() ?? "";
      const port = Number.parseInt(firstLine, 10);
      if (Number.isFinite(port) && port >= 1 && port <= 65535 && !seen.has(port)) {
        seen.add(port);
        ports.push(port);
      }
    } catch {
    }
  }
  return ports;
}
var DEFAULT_MORE_BUTTON_SELECTORS = [
  'button[aria-label="Additional Options"]',
  'button[aria-label="More options"]',
  'button[aria-label="More Actions..."]',
  'button[data-testid="more-options"]',
  '[role="button"][aria-label="Additional Options"]',
  '[role="button"][aria-label="More options"]',
  '[role="button"][aria-label="More Actions..."]',
  '[role="button"][aria-label*="More"]',
  '[role="button"][aria-label*="Options"]',
  '[role="button"][aria-label*="\u66F4\u591A"]',
  'button[aria-label*="\u66F4\u591A"]',
  ".codicon-ellipsis"
];
var TOPBAR_RPC_BINDING = "__liftTopbarRpc";
function buildTopbarInjectionScript(autoOpenOnNewChat) {
  const selectorsJson = JSON.stringify([
    ...DEFAULT_MORE_BUTTON_SELECTORS,
    'button[aria-label*="More"]',
    'button[aria-label*="Options"]',
    'button[title*="More"]',
    'button[title*="Options"]',
    'button[title*="\u66F4\u591A"]',
    '[role="button"][title*="More"]',
    '[role="button"][title*="Options"]',
    '[role="button"][title*="\u66F4\u591A"]'
  ]);
  const bindingName = JSON.stringify(TOPBAR_RPC_BINDING);
  return `(function(){
  window.__liftTopbarAutoOpen = ${autoOpenOnNewChat ? "true" : "false"};
  if (window.__liftTopbarMounted) {
    if (typeof window.__liftTopbarEnsureMount === 'function') {
      window.__liftTopbarEnsureMount();
    }
    return 'already-mounted';
  }
  window.__liftTopbarMounted = true;
  var pending = new Map();
  var nextId = 1;
  window.__liftTopbarRpcResolve = function(id, res, err) {
    var entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (err) entry.reject(new Error(String(err)));
    else entry.resolve(res);
  };
  function rpc(method, params) {
    return new Promise(function(resolve, reject) {
      var fn = window[${bindingName}];
      if (typeof fn !== 'function') {
        reject(new Error('CDP binding unavailable'));
        return;
      }
      var id = nextId++;
      pending.set(id, { resolve: resolve, reject: reject });
      try {
        fn(JSON.stringify({ id: id, method: method, params: params || {} }));
      } catch (e) {
        pending.delete(id);
        reject(e);
      }
    });
  }
  var selectors = ${selectorsJson};
  function normalizeAnchorTarget(el) {
    if (!el) return null;
    var cur = el;
    if (cur.tagName !== 'BUTTON' && cur.getAttribute && cur.getAttribute('role') !== 'button') {
      var parentBtn = cur.closest ? cur.closest('button, [role="button"]') : null;
      if (parentBtn) cur = parentBtn;
    }
    if (cur.parentElement && cur.parentElement.tagName === 'LI' && cur.parentElement.parentNode) {
      return cur.parentElement;
    }
    return cur;
  }
  function findAnchor() {
    var candidates = [];
    for (var i = 0; i < selectors.length; i++) {
      var list = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < list.length; j++) {
        var norm = normalizeAnchorTarget(list[j]);
        if (norm && norm.parentNode && candidates.indexOf(norm) === -1) {
          candidates.push(norm);
        }
      }
    }
    if (candidates.length === 0) return null;
    var visible = candidates.filter(function(el) {
      if (typeof el.getBoundingClientRect !== 'function') return true;
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    var pool = visible.length > 0 ? visible : candidates;
    pool.sort(function(a, b) {
      if (typeof a.getBoundingClientRect !== 'function' || typeof b.getBoundingClientRect !== 'function') return 0;
      var ra = a.getBoundingClientRect();
      var rb = b.getBoundingClientRect();
      var aTopBand = ra.top <= 120 ? 0 : 1;
      var bTopBand = rb.top <= 120 ? 0 : 1;
      if (aTopBand !== bTopBand) return aTopBand - bTopBand;
      if (Math.abs(ra.top - rb.top) > 16) return ra.top - rb.top;
      return rb.right - ra.right;
    });
    return pool[0] || null;
  }
  var opened = false;
  var btn = null;
  var host = null;
  var bodyEl = null;
  var budgetTextEl = null;
  var budgetFillEl = null;
  var footerEl = null;
  var lastAutoOpenedKey = '';

  function makeSegGroup(options, activeVal, onSelect) {
    var grp = document.createElement('div');
    grp.className = 'seg';
    options.forEach(function(opt) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-btn' + (activeVal === opt ? ' active-' + opt : '');
      b.textContent = opt;
      b.addEventListener('click', function(ev) {
        ev.stopPropagation();
        if (activeVal !== opt) onSelect(opt);
      });
      grp.appendChild(b);
    });
    return grp;
  }

  function renderItemRow(item, kind, modes) {
    var row = document.createElement('div');
    row.className = 'row';
    var left = document.createElement('div');
    left.className = 'row-left';
    var tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = item.scope === 'project' ? '\u5C08\u6848' : kind.toUpperCase();
    var nameSpan = document.createElement('span');
    nameSpan.className = 'name';
    nameSpan.title = item.name;
    nameSpan.textContent = item.name;
    left.appendChild(tag);
    left.appendChild(nameSpan);
    var seg = makeSegGroup(modes, item.state, function(nextVal) {
      rpc('toggle', { kind: kind, id: item.id, value: nextVal })
        .then(renderPopover)
        .catch(function(e){ renderPopover({ error: e.message }); });
    });
    row.appendChild(left);
    row.appendChild(seg);
    return row;
  }

  function renderPopover(state) {
    if (!bodyEl) return;
    bodyEl.textContent = '';
    if (footerEl) footerEl.textContent = '';
    if (!state || state.error) {
      var errDiv = document.createElement('div');
      errDiv.className = 'muted';
      errDiv.textContent = (state && state.error) || 'Lift Switcher ready';
      bodyEl.appendChild(errDiv);
      return;
    }
    var used = typeof state.budgetTokens === 'number' ? state.budgetTokens : 0;
    var cap = typeof state.budgetCap === 'number' && state.budgetCap > 0 ? state.budgetCap : 20000;
    var pct = Math.min(100, Math.round((used / cap) * 100));
    if (budgetTextEl) {
      budgetTextEl.textContent = '~' + used.toLocaleString() + ' / ' + cap.toLocaleString() + ' (' + pct + '%)';
    }
    if (budgetFillEl) {
      budgetFillEl.style.width = pct + '%';
      budgetFillEl.style.background = pct > 85 ? '#ff6b8b' : pct > 60 ? '#f5b942' : '#3dd68c';
    }

    var skills = Array.isArray(state.skills) ? state.skills : [];
    var plugins = Array.isArray(state.plugins) ? state.plugins : [];
    var mcps = Array.isArray(state.mcps) ? state.mcps : [];

    if (skills.length === 0 && plugins.length === 0 && mcps.length === 0) {
      var emptyDiv = document.createElement('div');
      emptyDiv.className = 'muted';
      emptyDiv.textContent = '\u5C1A\u7121\u53EF\u7BA1\u7406\u7684\u64F4\u5145\u80FD\u529B';
      bodyEl.appendChild(emptyDiv);
      return;
    }

    if (skills.length > 0) {
      var skHdr = document.createElement('div');
      skHdr.className = 'sec-hdr';
      skHdr.textContent = 'Skills (' + skills.length + ')';
      bodyEl.appendChild(skHdr);
      skills.forEach(function(s) {
        bodyEl.appendChild(renderItemRow(s, 'skill', ['auto', 'manual', 'off']));
      });
    }

    if (plugins.length > 0) {
      var plHdr = document.createElement('div');
      plHdr.className = 'sec-hdr';
      plHdr.textContent = 'Plugins (' + plugins.length + ')';
      bodyEl.appendChild(plHdr);
      plugins.forEach(function(p) {
        bodyEl.appendChild(renderItemRow(p, 'plugin', ['on', 'off']));
        (p.bundledSkills || []).forEach(function(bs) {
          var sub = renderItemRow(bs, 'skill', ['auto', 'manual', 'off']);
          sub.style.paddingLeft = '12px';
          bodyEl.appendChild(sub);
        });
        (p.bundledMcps || []).forEach(function(bm) {
          var subM = renderItemRow(bm, 'mcp', ['on', 'off']);
          subM.style.paddingLeft = '12px';
          bodyEl.appendChild(subM);
        });
      });
    }

    if (mcps.length > 0) {
      var mcpHdr = document.createElement('div');
      mcpHdr.className = 'sec-hdr';
      mcpHdr.textContent = 'MCP \u4F3A\u670D\u5668 (' + mcps.length + ')';
      bodyEl.appendChild(mcpHdr);
      mcps.forEach(function(m) {
        bodyEl.appendChild(renderItemRow(m, 'mcp', ['on', 'off']));
      });
    }

    if (state.isDirty && footerEl) {
      var resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'ftr-btn';
      resetBtn.textContent = '\u91CD\u8A2D\u70BA\u9810\u8A2D';
      resetBtn.addEventListener('click', function() {
        rpc('resetDefault', {}).then(renderPopover).catch(function(){});
      });
      var applyBtn = document.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'ftr-btn primary';
      applyBtn.textContent = '\u5957\u7528\u70BA\u9810\u8A2D';
      applyBtn.addEventListener('click', function() {
        rpc('applyDefault', {}).then(renderPopover).catch(function(){});
      });
      footerEl.appendChild(resetBtn);
      footerEl.appendChild(applyBtn);
    }
  }

  function positionPopover() {
    if (!btn || !host) return;
    var rect = btn.getBoundingClientRect();
    host.style.top = Math.max(8, rect.bottom + 6) + 'px';
    host.style.right = Math.max(8, window.innerWidth - rect.right) + 'px';
  }
  function openPopover() {
    if (!host) return;
    opened = true;
    positionPopover();
    host.style.display = 'block';
    rpc('state', {}).then(renderPopover).catch(function(e){ renderPopover({ error: e.message }); });
  }
  function closePopover() {
    if (!host) return;
    opened = false;
    host.style.display = 'none';
  }
  function ensurePopoverHost() {
    if (host && document.body && document.body.contains(host)) return;
    host = document.createElement('div');
    host.setAttribute('data-lift-topbar-popover', 'true');
    host.style.cssText = 'position:fixed;z-index:2147483647;display:none;';
    var shadow = host.attachShadow({ mode: 'open' });
    var style = document.createElement('style');
    style.textContent = ':host{font-family:system-ui,-apple-system,sans-serif}.panel{width:330px;max-height:440px;display:flex;flex-direction:column;background:#171a23;color:#e6e9f2;border:1px solid #2a3040;border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,0.45);font-size:12px;overflow:hidden}.hdr{padding:9px 11px;border-bottom:1px solid #2a3040;background:#1e222e}.hdr-top{display:flex;justify-content:space-between;align-items:center;font-weight:600;margin-bottom:5px}.track{height:5px;background:#262c3d;border-radius:999px;overflow:hidden}.fill{height:100%;width:0%;background:#3dd68c;transition:width .18s ease}.body{padding:6px 10px;overflow-y:auto;max-height:330px}.sec-hdr{font-size:10px;font-weight:700;text-transform:uppercase;color:#9aa3b2;padding:6px 0 3px;border-bottom:1px solid rgba(255,255,255,0.06);margin-top:4px}.row{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 0}.row-left{display:flex;align-items:center;gap:5px;min-width:0;flex:1}.tag{font-size:10px;opacity:0.8;border:1px solid rgba(255,255,255,0.18);border-radius:4px;padding:0 4px;flex-shrink:0}.name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.seg{display:inline-flex;border:1px solid #353d54;border-radius:5px;overflow:hidden;flex-shrink:0}.seg-btn{border:none;background:transparent;color:#9aa4b8;font-size:10px;padding:2px 6px;cursor:pointer}.seg-btn.active-auto{background:#f5b942;color:#0f1117;font-weight:700}.seg-btn.active-manual{background:#3dd68c;color:#0f1117;font-weight:700}.seg-btn.active-on{background:#6d8cff;color:#fff;font-weight:700}.seg-btn.active-off{background:#ff6b8b;color:#0f1117;font-weight:700}.ftr{display:flex;justify-content:space-between;gap:6px;padding:7px 10px;border-top:1px solid #2a3040;background:#1e222e}.ftr:empty{display:none}.ftr-btn{border:1px solid #39425c;background:transparent;color:#cbd5e8;border-radius:6px;padding:3px 8px;font-size:11px;cursor:pointer}.ftr-btn.primary{background:#6d8cff;border-color:#6d8cff;color:#fff;font-weight:600}.muted{opacity:0.75;padding:8px 0}';
    var panel = document.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('data-lift-shadow-root', 'true');
    var hdr = document.createElement('div');
    hdr.className = 'hdr';
    var hdrTop = document.createElement('div');
    hdrTop.className = 'hdr-top';
    var titleSpan = document.createElement('span');
    titleSpan.textContent = 'Antigravity Lift \xB7 Context \u9810\u7B97';
    budgetTextEl = document.createElement('span');
    budgetTextEl.textContent = '0 / 20,000';
    hdrTop.appendChild(titleSpan);
    hdrTop.appendChild(budgetTextEl);
    var track = document.createElement('div');
    track.className = 'track';
    budgetFillEl = document.createElement('div');
    budgetFillEl.className = 'fill';
    track.appendChild(budgetFillEl);
    hdr.appendChild(hdrTop);
    hdr.appendChild(track);
    bodyEl = document.createElement('div');
    bodyEl.className = 'body';
    footerEl = document.createElement('div');
    footerEl.className = 'ftr';
    panel.appendChild(hdr);
    panel.appendChild(bodyEl);
    panel.appendChild(footerEl);
    shadow.appendChild(style);
    shadow.appendChild(panel);
    document.body.appendChild(host);
  }

  function checkBlankChatAutoOpen() {
    if (!window.__liftTopbarAutoOpen || !btn || !host) return;
    var ta = document.querySelector('textarea');
    if (!ta || ta.value) return;
    var key = String(location.href || '') + '::' + String(document.title || '');
    if (key === lastAutoOpenedKey) return;
    var hasMessages = Boolean(
      document.querySelector('[data-message-id], .chat-message, .conversation-turn, [data-testid*="message"]')
    );
    if (!hasMessages) {
      lastAutoOpenedKey = key;
      openPopover();
    }
  }

  function tryMount() {
    if (!document.body) return false;
    var existingBtn = document.querySelector('[data-lift-topbar-btn]');
    if (existingBtn) {
      btn = existingBtn;
      ensurePopoverHost();
      return true;
    }
    var anchor = findAnchor();
    if (!anchor || !anchor.parentNode) return false;
    ensurePopoverHost();
    btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-lift-topbar-btn', 'true');
    btn.setAttribute('aria-label', 'Antigravity Lift');
    btn.textContent = 'Lift';
    btn.style.cssText = 'display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;margin:0 4px;border-radius:6px;border:1px solid rgba(128,128,128,0.35);background:rgba(128,128,128,0.14);color:inherit;font-size:11px;font-weight:600;cursor:pointer;vertical-align:middle;flex-shrink:0;';
    anchor.parentNode.insertBefore(btn, anchor);
    btn.addEventListener('click', function(ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (opened) closePopover();
      else openPopover();
    });
    checkBlankChatAutoOpen();
    return true;
  }

  document.addEventListener('pointerdown', function(ev) {
    if (!opened) return;
    if (ev.target === btn || ev.target === host || (btn && btn.contains(ev.target)) || (host && host.contains(ev.target))) return;
    closePopover();
  });
  document.addEventListener('input', function(ev) {
    if (opened && ev.target && ev.target.tagName === 'TEXTAREA') closePopover();
  }, true);

  window.__liftTopbarEnsureMount = tryMount;
  tryMount();

  if (typeof MutationObserver === 'function' && document.body) {
    var scheduled = false;
    var obs = new MutationObserver(function() {
      if (scheduled) return;
      scheduled = true;
      setTimeout(function() {
        scheduled = false;
        if (!window.__liftTopbarMounted) return;
        if (!document.querySelector('[data-lift-topbar-btn]')) {
          tryMount();
        } else {
          checkBlankChatAutoOpen();
        }
      }, 120);
    });
    obs.observe(document.body, { childList: true, subtree: true });
    window.__liftTopbarObserver = obs;
  }
  window.__liftTopbarUnmount = function() {
    window.__liftTopbarMounted = false;
    if (window.__liftTopbarObserver) {
      try { window.__liftTopbarObserver.disconnect(); } catch (e) {}
      window.__liftTopbarObserver = null;
    }
    var b = document.querySelector('[data-lift-topbar-btn]');
    if (b) b.remove();
    var p = document.querySelector('[data-lift-topbar-popover]');
    if (p) p.remove();
  };
  return document.querySelector('[data-lift-topbar-btn]') ? 'mounted' : 'observer-waiting';
})();`;
}
var TopbarBridge = class {
  cdpEnabled;
  port;
  autoOpenOnNewChat;
  probeTimeoutMs;
  autoReconnect;
  reconnectIntervalMs;
  userDataDirs;
  onRpc;
  webSocketFactory;
  status = "disabled";
  activePort;
  injected = false;
  lastError;
  ws = null;
  reconnectTimer = null;
  cdpMsgId = 1;
  constructor(opts) {
    this.cdpEnabled = Boolean(opts.cdpEnabled);
    this.port = opts.port ?? 9222;
    this.autoOpenOnNewChat = opts.autoOpenOnNewChat ?? true;
    this.probeTimeoutMs = opts.probeTimeoutMs ?? 800;
    this.autoReconnect = Boolean(opts.autoReconnect);
    this.reconnectIntervalMs = opts.reconnectIntervalMs ?? 5e3;
    this.userDataDirs = opts.userDataDirs;
    this.onRpc = opts.onRpc;
    this.webSocketFactory = opts.webSocketFactory;
    this.status = this.cdpEnabled ? "unavailable" : "disabled";
  }
  ensureReconnectTimer() {
    if (!this.autoReconnect || !this.cdpEnabled || this.reconnectTimer) return;
    this.reconnectTimer = setInterval(() => {
      if (this.status !== "connected" || !this.injected) {
        void this.probeOnce().catch(() => {
        });
      }
    }, this.reconnectIntervalMs);
    if (typeof this.reconnectTimer.unref === "function") {
      this.reconnectTimer.unref();
    }
  }
  clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearInterval(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
  sendCdpCommand(ws, method, params = {}) {
    const id = this.cdpMsgId++;
    ws.send(JSON.stringify({ id, method, params }));
    return id;
  }
  closeCurrentSocket() {
    const prev = this.ws;
    this.ws = null;
    if (prev) {
      try {
        prev.close();
      } catch {
      }
    }
  }
  async attachToTarget(wsUrl) {
    const createWs = this.webSocketFactory ?? (typeof globalThis.WebSocket === "function" ? (url) => new globalThis.WebSocket(url) : void 0);
    if (!createWs) return false;
    this.closeCurrentSocket();
    const ws = createWs(wsUrl);
    this.ws = ws;
    return new Promise((resolvePromise) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!ok && this.ws === ws) {
          this.ws = null;
          this.injected = false;
        }
        resolvePromise(ok);
      };
      const timer = setTimeout(() => {
        this.lastError = "CDP WebSocket attach timed out";
        try {
          ws.close();
        } catch {
        }
        finish(false);
      }, this.probeTimeoutMs);
      ws.addEventListener("open", () => {
        try {
          const script = buildTopbarInjectionScript(this.autoOpenOnNewChat);
          this.sendCdpCommand(ws, "Runtime.enable");
          this.sendCdpCommand(ws, "Page.enable");
          this.sendCdpCommand(ws, "Runtime.addBinding", { name: TOPBAR_RPC_BINDING });
          this.sendCdpCommand(ws, "Page.addScriptToEvaluateOnNewDocument", { source: script });
          this.sendCdpCommand(ws, "Runtime.evaluate", { expression: script });
          this.injected = true;
          finish(true);
        } catch (err) {
          this.lastError = err instanceof Error ? err.message : String(err);
          finish(false);
        }
      });
      ws.addEventListener("message", (ev) => {
        try {
          const raw = typeof ev.data === "string" ? ev.data : String(ev.data ?? "");
          const msg = JSON.parse(raw);
          if (msg.method !== "Runtime.bindingCalled" || msg.params?.name !== TOPBAR_RPC_BINDING) {
            return;
          }
          const req = JSON.parse(String(msg.params.payload ?? "{}"));
          if (typeof req.id !== "number" || typeof req.method !== "string") return;
          const rpcId = req.id;
          Promise.resolve(
            this.onRpc ? this.onRpc(req.method, req.params ?? {}) : { ok: true }
          ).then((result) => {
            if (this.ws === ws && ws.readyState === 1) {
              this.sendCdpCommand(ws, "Runtime.evaluate", {
                expression: `window.__liftTopbarRpcResolve && window.__liftTopbarRpcResolve(${rpcId}, ${JSON.stringify(result)}, null);`
              });
            }
          }).catch((err) => {
            const errMsg = err instanceof Error ? err.message : String(err);
            if (this.ws === ws && ws.readyState === 1) {
              this.sendCdpCommand(ws, "Runtime.evaluate", {
                expression: `window.__liftTopbarRpcResolve && window.__liftTopbarRpcResolve(${rpcId}, null, ${JSON.stringify(errMsg)});`
              });
            }
          });
        } catch {
        }
      });
      ws.addEventListener("error", () => {
        this.lastError = "CDP WebSocket connection error";
        finish(false);
      });
      ws.addEventListener("close", () => {
        if (this.ws === ws) {
          this.ws = null;
          this.injected = false;
          if (this.cdpEnabled && settled) {
            this.status = "unavailable";
          }
        }
        finish(false);
      });
    });
  }
  async probePort(port) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.probeTimeoutMs);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: controller.signal
      });
      if (!res.ok) {
        return { ok: false, error: `HTTP ${res.status}` };
      }
      const targets = await res.json().catch(() => []);
      return { ok: true, targets };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      clearTimeout(timer);
    }
  }
  async probeOnce() {
    const discovered = await discoverDevToolsActivePorts(this.userDataDirs);
    const candidates = [];
    const seen = /* @__PURE__ */ new Set();
    for (const p of [...discovered, this.port]) {
      if (p >= 1 && p <= 65535 && !seen.has(p)) {
        seen.add(p);
        candidates.push(p);
      }
    }
    let lastErr = "No active CDP port found";
    let reachablePort;
    for (const candidatePort of candidates) {
      const probe = await this.probePort(candidatePort);
      if (!probe.ok) {
        lastErr = probe.error ?? lastErr;
        continue;
      }
      reachablePort = candidatePort;
      const targets = Array.isArray(probe.targets) ? probe.targets : [];
      const pageTargets = targets.filter(
        (t) => t?.type === "page" && typeof t.webSocketDebuggerUrl === "string" && !String(t.url ?? "").startsWith("devtools://") && !String(t.url ?? "").startsWith("sidecar://") && !String(t.url ?? "").startsWith("chrome-extension://")
      ).sort((a, b) => {
        const ua = String(a.url ?? "");
        const ub = String(b.url ?? "");
        const aBlank = ua === "" || ua === "about:blank" ? 1 : 0;
        const bBlank = ub === "" || ub === "about:blank" ? 1 : 0;
        return aBlank - bBlank;
      });
      for (const target of pageTargets) {
        if (!target.webSocketDebuggerUrl) continue;
        const attached = await this.attachToTarget(target.webSocketDebuggerUrl);
        if (attached) {
          this.activePort = candidatePort;
          this.status = "connected";
          this.lastError = void 0;
          return this.status;
        }
      }
      lastErr = pageTargets.length === 0 ? "Waiting for Antigravity main window target" : this.lastError ?? "Failed to attach to CDP page target";
    }
    this.injected = false;
    this.lastError = lastErr;
    if (reachablePort !== void 0) {
      this.activePort = reachablePort;
      this.status = "reconnecting";
      return this.status;
    }
    this.activePort = void 0;
    this.status = "unavailable";
    return this.status;
  }
  async start() {
    if (!this.cdpEnabled) {
      await this.stop();
      this.status = "disabled";
      this.lastError = void 0;
      return this.status;
    }
    const result = await this.probeOnce();
    this.ensureReconnectTimer();
    return result;
  }
  getStatus() {
    return {
      status: this.status,
      port: this.port,
      ...this.activePort ? { activePort: this.activePort } : {},
      autoOpenOnNewChat: this.autoOpenOnNewChat,
      injected: this.injected,
      ...this.lastError ? { lastError: this.lastError } : {}
    };
  }
  async stop() {
    this.clearReconnectTimer();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        if (ws.readyState === 1) {
          this.sendCdpCommand(ws, "Runtime.evaluate", {
            expression: "window.__liftTopbarUnmount && window.__liftTopbarUnmount();"
          });
        }
      } catch {
      }
      try {
        ws.close();
      } catch {
      }
    }
    this.activePort = void 0;
    this.injected = false;
    this.status = this.cdpEnabled ? "unavailable" : "disabled";
  }
};

// src/cdp/provision.ts
import { execFile as execFile5 } from "node:child_process";
import { existsSync as existsSync7 } from "node:fs";
import { readFile as readFile10, writeFile as writeFile9 } from "node:fs/promises";
import { homedir as homedir8 } from "node:os";
import { join as join14 } from "node:path";
import { promisify as promisify3 } from "node:util";
var execFileAsync3 = promisify3(execFile5);
var CDP_DYNAMIC_PORT_FLAGS = "--remote-debugging-port=0 --remote-allow-origins=http://127.0.0.1";
function patchArgvJsonContent(raw, enable) {
  const hasPortProp = /"remote-debugging-port"\s*:\s*"[^"]*"/i.test(raw);
  if (enable) {
    if (hasPortProp) {
      return { content: raw, changed: false };
    }
    const trimmed = raw.trim();
    if (!trimmed || trimmed === "{}") {
      return {
        content: '{\n  "remote-debugging-port": "0"\n}\n',
        changed: true
      };
    }
    const lastBrace = raw.lastIndexOf("}");
    if (lastBrace === -1) {
      return {
        content: '{\n  "remote-debugging-port": "0"\n}\n',
        changed: true
      };
    }
    const before = raw.slice(0, lastBrace).trimEnd();
    const needsComma = before.length > 0 && !before.endsWith("{") && !before.endsWith(",");
    const insertion = `${needsComma ? "," : ""}
  "remote-debugging-port": "0"
`;
    return {
      content: `${before}${insertion}${raw.slice(lastBrace)}`,
      changed: true
    };
  }
  if (!hasPortProp) {
    return { content: raw, changed: false };
  }
  const stripped = raw.replace(/,\s*\r?\n\s*"remote-debugging-port"\s*:\s*"[^"]*"/gi, "").replace(/\r?\n?\s*"remote-debugging-port"\s*:\s*"[^"]*"\s*,?/gi, "");
  return { content: stripped, changed: stripped !== raw };
}
function patchLaunchArguments(existingArgs, enable) {
  const cleaned = existingArgs.replace(/(?:^|\s)--remote-debugging-port=\S+/gi, "").replace(/(?:^|\s)--remote-allow-origins=\S+/gi, "").replace(/\s+/g, " ").trim();
  if (!enable) {
    return { args: cleaned, changed: cleaned !== existingArgs.trim() };
  }
  const next = cleaned ? `${cleaned} ${CDP_DYNAMIC_PORT_FLAGS}` : CDP_DYNAMIC_PORT_FLAGS;
  return { args: next, changed: next !== existingArgs.trim() };
}
function buildWindowsProvisionPowerShell() {
  return [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$enable = ($env:LIFT_CDP_ENABLE -eq '1')",
    "$candidateDirs = New-Object System.Collections.Generic.List[string]",
    "if ($env:LIFT_CDP_DIRS_JSON) {",
    "  try {",
    "    $fromEnv = $env:LIFT_CDP_DIRS_JSON | ConvertFrom-Json",
    "    foreach ($item in @($fromEnv)) {",
    "      if ($item) { [void]$candidateDirs.Add([string]$item) }",
    "    }",
    "  } catch {}",
    "}",
    "foreach ($special in @('Desktop', 'Programs', 'StartMenu')) {",
    "  try {",
    "    $sp = [Environment]::GetFolderPath($special)",
    "    if ($sp) { [void]$candidateDirs.Add($sp) }",
    "  } catch {}",
    "}",
    "foreach ($od in @($env:OneDrive, $env:OneDriveConsumer)) {",
    "  if ($od) {",
    "    [void]$candidateDirs.Add((Join-Path $od 'Desktop'))",
    "  }",
    "}",
    "$seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)",
    "$ws = New-Object -ComObject WScript.Shell",
    "$updated = New-Object System.Collections.Generic.List[string]",
    "$flags = '--remote-debugging-port=0 --remote-allow-origins=http://127.0.0.1'",
    "foreach ($d in $candidateDirs) {",
    "  if (-not $d -or -not $seen.Add($d)) { continue }",
    "  if (-not (Test-Path -LiteralPath $d)) { continue }",
    "  $files = @()",
    "  try {",
    "    $files = @(Get-ChildItem -LiteralPath $d -Recurse -Filter '*Antigravity*.lnk' -ErrorAction SilentlyContinue)",
    "  } catch {}",
    "  foreach ($f in $files) {",
    "    try {",
    "      $sc = $ws.CreateShortcut($f.FullName)",
    "      if ($sc.TargetPath -notmatch '(?i)[\\\\/]Antigravity(\\.exe)?$') { continue }",
    "      $orig = [string]$sc.Arguments",
    "      $cleaned = ($orig -replace '(?i)(?:^|\\s)--remote-debugging-port=\\S+', '' -replace '(?i)(?:^|\\s)--remote-allow-origins=\\S+', '' -replace '\\s+', ' ').Trim()",
    "      if ($enable) {",
    "        $next = if ($cleaned) { $cleaned + ' ' + $flags } else { $flags }",
    "      } else {",
    "        $next = $cleaned",
    "      }",
    "      if ($next -ne $orig.Trim()) {",
    "        $sc.Arguments = $next",
    "        $sc.Save()",
    "        [void]$updated.Add($f.FullName)",
    "      }",
    "    } catch {}",
    "  }",
    "}",
    "ConvertTo-Json -InputObject @($updated.ToArray()) -Compress"
  ].join("\n");
}
function resolveWindowsPowerShellExecutable() {
  if (process.platform === "win32") {
    const sysRoot = process.env.SystemRoot || "C:\\Windows";
    const fullPath = join14(sysRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    if (existsSync7(fullPath)) {
      return fullPath;
    }
  }
  return "powershell.exe";
}
var defaultExecCommand = async (file, args, opts) => {
  const { stdout, stderr } = await execFileAsync3(file, args, {
    timeout: opts.timeout ?? 15e3,
    windowsHide: opts.windowsHide ?? true,
    env: opts.env,
    encoding: "utf8"
  });
  return { stdout: String(stdout ?? ""), stderr: String(stderr ?? "") };
};
async function provisionWindowsShortcuts(enable, home, appData, execCmd) {
  const localAppData = process.env.LOCALAPPDATA || join14(home, "AppData", "Local");
  const dirs = [
    join14(appData, "Microsoft", "Windows", "Start Menu", "Programs"),
    join14(localAppData, "Microsoft", "Windows", "Start Menu", "Programs"),
    join14(home, "Desktop"),
    join14(appData, "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar")
  ].filter((d) => existsSync7(d));
  const psScript = buildWindowsProvisionPowerShell();
  const encoded = Buffer.from(psScript, "utf16le").toString("base64");
  const psExe = resolveWindowsPowerShellExecutable();
  const { stdout } = await execCmd(
    psExe,
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    {
      timeout: 15e3,
      windowsHide: true,
      env: {
        ...process.env,
        LIFT_CDP_DIRS_JSON: JSON.stringify(dirs),
        LIFT_CDP_ENABLE: enable ? "1" : "0"
      }
    }
  );
  const trimmed = stdout.trim();
  if (!trimmed || trimmed === "null") return [];
  const parsed = JSON.parse(trimmed);
  return Array.isArray(parsed) ? parsed.filter(Boolean) : parsed ? [parsed] : [];
}
async function provisionCdpLaunch(opts) {
  const action = opts.enable ? "enable" : "disable";
  const platform = opts.platform ?? process.platform;
  const home = opts.homeDir ?? homedir8();
  const appData = opts.appDataDir ?? process.env.APPDATA ?? join14(home, "AppData", "Roaming");
  const execCmd = opts.execCommand ?? defaultExecCommand;
  const updatedTargets = [];
  const errors = [];
  if (platform === "win32") {
    try {
      const shortcuts = await provisionWindowsShortcuts(opts.enable, home, appData, execCmd);
      updatedTargets.push(...shortcuts);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  for (const dirName of [".antigravity", ".antigravity-ide"]) {
    const ideDir = join14(home, dirName);
    if (!existsSync7(ideDir)) continue;
    const argvPath = join14(ideDir, "argv.json");
    try {
      let raw = "{}";
      try {
        raw = await readFile10(argvPath, "utf8");
      } catch {
        raw = "{}";
      }
      const patched = patchArgvJsonContent(raw, opts.enable);
      if (patched.changed) {
        await writeFile9(argvPath, patched.content, "utf8");
        updatedTargets.push(argvPath);
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (platform === "linux") {
    const desktopCandidates = [
      join14(home, ".local", "share", "applications", "antigravity.desktop"),
      join14(home, ".local", "share", "applications", "antigravity-ide.desktop")
    ];
    for (const desktopPath of desktopCandidates) {
      if (!existsSync7(desktopPath)) continue;
      try {
        const raw = await readFile10(desktopPath, "utf8");
        const updated = raw.replace(/^(Exec=)(.+)$/m, (_m, prefix, cmd) => {
          const patched = patchLaunchArguments(cmd, opts.enable);
          return `${prefix}${patched.args}`;
        });
        if (updated !== raw) {
          await writeFile9(desktopPath, updated, "utf8");
          updatedTargets.push(desktopPath);
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }
  if (updatedTargets.length === 0 && errors.length > 0) {
    const errSummary = errors[0];
    return {
      ok: false,
      action,
      updatedTargets,
      requiresRestart: false,
      warning: errSummary,
      message: `\u81EA\u52D5\u8A2D\u5B9A\u555F\u52D5\u6377\u5F91\u5931\u6557\uFF08${errSummary}\uFF09\u3002\u8ACB\u6539\u7528\u4E0B\u65B9\u624B\u52D5\u555F\u52D5\u6307\u4EE4\u91CD\u555F Antigravity\u3002`
    };
  }
  const message = updatedTargets.length > 0 ? opts.enable ? `\u5DF2\u66F4\u65B0 ${updatedTargets.length} \u500B\u555F\u52D5\u9805\u76EE\uFF0C\u8ACB\u5B8C\u5168\u95DC\u9589\u6240\u6709 Antigravity \u8996\u7A97\uFF08\u542B\u80CC\u666F\u884C\u7A0B\uFF09\u5F8C\u91CD\u65B0\u555F\u52D5\uFF0C\u4EE5\u81EA\u52D5\u555F\u7528\u9802\u90E8\u5DE5\u5177\u5217\u6309\u9215\u3002` : `\u5DF2\u5F9E ${updatedTargets.length} \u500B\u555F\u52D5\u9805\u76EE\u79FB\u9664 CDP \u53C3\u6578\uFF0C\u91CD\u65B0\u555F\u52D5 Antigravity \u5F8C\u751F\u6548\u3002` : opts.enable ? "\u627E\u4E0D\u5230\u53EF\u81EA\u52D5\u66F4\u65B0\u7684 Antigravity \u555F\u52D5\u6377\u5F91\uFF08\u6216\u5DF2\u8A2D\u5B9A\u5B8C\u6210\uFF09\uFF1B\u8ACB\u5B8C\u5168\u95DC\u9589\u4E26\u4EE5\u4E0B\u65B9\u555F\u52D5\u6307\u4EE4\u91CD\u555F Antigravity\u3002" : "\u6240\u6709\u555F\u52D5\u6377\u5F91\u5DF2\u70BA\u9810\u8A2D\u72C0\u614B\uFF0C\u7121\u9808\u8B8A\u66F4\u3002";
  return {
    ok: true,
    action,
    updatedTargets,
    requiresRestart: updatedTargets.length > 0,
    message,
    ...errors.length > 0 ? { warning: errors[0] } : {}
  };
}

// sidecars/panel/src/backend.ts
var activeTopbarBridge = null;
var activeTopbarConfigKey = "";
async function syncTopbarBridge(settings) {
  const cdpEnabled = Boolean(settings.cdpEnabled);
  const port = settings.cdpPort ?? 9222;
  const autoOpenOnNewChat = settings.autoOpenOnNewChat ?? true;
  const nextKey = `${cdpEnabled}:${port}:${autoOpenOnNewChat}`;
  if (!cdpEnabled) {
    if (activeTopbarBridge) {
      await activeTopbarBridge.stop().catch(() => {
      });
      activeTopbarBridge = null;
    }
    activeTopbarConfigKey = nextKey;
    return { status: "disabled", port, autoOpenOnNewChat, injected: false };
  }
  if (activeTopbarBridge && activeTopbarConfigKey === nextKey) {
    const current = activeTopbarBridge.getStatus();
    if (current.status === "connected" && current.injected) {
      return current;
    }
    await activeTopbarBridge.start();
    return activeTopbarBridge.getStatus();
  }
  if (activeTopbarBridge) {
    await activeTopbarBridge.stop().catch(() => {
    });
    activeTopbarBridge = null;
  }
  const bridge = new TopbarBridge({
    cdpEnabled: true,
    port,
    autoOpenOnNewChat,
    probeTimeoutMs: 900,
    autoReconnect: true,
    reconnectIntervalMs: 5e3,
    onRpc: async (method, params) => {
      if (method === "state") {
        const r = await dispatchApi("/api/switcher/state", params);
        return r.body;
      }
      if (method === "toggle") {
        const r = await dispatchApi("/api/switcher/toggle", params);
        return r.body;
      }
      if (method === "applyDefault") {
        const r = await dispatchApi("/api/switcher/apply-default", params);
        return r.body;
      }
      if (method === "resetDefault") {
        const r = await dispatchApi("/api/switcher/reset-default", params);
        return r.body;
      }
      return { error: `Unknown topbar RPC method: ${method}` };
    }
  });
  activeTopbarBridge = bridge;
  activeTopbarConfigKey = nextKey;
  await bridge.start();
  return bridge.getStatus();
}
async function initBackgroundServices() {
  try {
    const runtimeEnv = detectRuntimeEnvironment();
    if (!runtimeEnv.cdpProbeSupported) return;
    const paths = getEnvPaths();
    const settings = await readLiftSettings(paths.liftHome);
    if (settings.cdpEnabled) {
      await syncTopbarBridge(settings);
    }
  } catch {
  }
}
var PROTECTED_API_PREFIXES = [
  "/api/switcher/",
  "/api/migration/",
  "/api/cdp/",
  "/api/command/run",
  "/api/telemetry/conversation"
];
var mutationCounter = 0;
var READ_ONLY_ROUTES = /* @__PURE__ */ new Set([
  "/api/init",
  "/api/projects/rescan",
  "/api/settings/get",
  "/api/history/list",
  "/api/update/check",
  "/api/resources",
  "/api/skills/content",
  "/api/marketplace/search",
  "/api/switcher/state",
  "/api/migration/scan",
  "/api/cdp/status",
  "/api/cdp/guide",
  "/api/telemetry/conversation",
  "/api/revision"
]);
async function statFingerprint(targetPath) {
  try {
    const st = await stat7(targetPath);
    return `${targetPath}:${Math.trunc(st.mtimeMs)}:${st.size}`;
  } catch {
    return `${targetPath}:missing`;
  }
}
async function dirFingerprint(dirPath, keyFiles = []) {
  const parts = [await statFingerprint(dirPath)];
  try {
    const entries = await readdir5(dirPath, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const childPath = join15(dirPath, entry.name);
      parts.push(await statFingerprint(childPath));
      if (entry.isDirectory() && keyFiles.length > 0) {
        for (const kf of keyFiles) {
          parts.push(await statFingerprint(join15(childPath, kf)));
        }
      }
    }
  } catch {
  }
  return parts.join("|");
}
async function computeBackendRevision(pathsArg, projectDir) {
  const p = pathsArg ?? getEnvPaths();
  const fileTargets = [
    join15(p.liftHome, "policy-state.json"),
    join15(p.liftHome, "settings.json"),
    p.mcpConfigPath,
    join15(p.geminiHome, "config", "mcp_config.json"),
    join15(p.geminiHome, "config", "config.json")
  ];
  const dirTargets = [
    { dir: join15(p.geminiHome, "config", "skills"), keyFiles: ["SKILL.md"] },
    { dir: join15(p.geminiHome, "config", "disabled-skills"), keyFiles: ["SKILL.md"] },
    { dir: join15(p.geminiHome, "config", "plugins"), keyFiles: ["plugin.json", "mcp_config.json"] },
    { dir: join15(p.geminiHome, "config", "projects") },
    { dir: join15(p.liftHome, "disabled", "plugins") },
    { dir: join15(p.liftHome, "disabled", "mcps") }
  ];
  if (projectDir && projectDir !== "global") {
    const resolvedProj = resolve9(projectDir);
    dirTargets.push(
      { dir: join15(resolvedProj, ".agents", "skills"), keyFiles: ["SKILL.md"] },
      { dir: join15(resolvedProj, ".agents", "plugins"), keyFiles: ["plugin.json", "mcp_config.json"] },
      { dir: join15(resolvedProj, ".agents", "disabled-skills"), keyFiles: ["SKILL.md"] }
    );
    fileTargets.push(join15(resolvedProj, ".agents", "plugins", "local-mcps", "mcp_config.json"));
  }
  const [fileParts, dirParts] = await Promise.all([
    Promise.all(fileTargets.map((f) => statFingerprint(f))),
    Promise.all(dirTargets.map((d) => dirFingerprint(d.dir, d.keyFiles)))
  ]);
  const hash = createHash("sha256");
  hash.update(`m:${mutationCounter}
`);
  for (const fp of fileParts) hash.update(`${fp}
`);
  for (const dp of dirParts) hash.update(`${dp}
`);
  return hash.digest("hex").slice(0, 16);
}
function resolveSwitcherMutationConversationId(payload, caller) {
  const targetMode = typeof payload.targetMode === "string" ? payload.targetMode : void 0;
  const hasPayloadConv = typeof payload.conversationId === "string" && payload.conversationId.trim().length > 0;
  const wantsConversation = targetMode === "conversation" || targetMode !== "projectDefault" && hasPayloadConv;
  if (!wantsConversation) {
    return { ok: true, conversationId: null };
  }
  const trustedConv = caller?.trustedConversationId ? validateConversationId(caller.trustedConversationId.trim()) : null;
  if (!trustedConv) {
    return {
      ok: false,
      status: 403,
      error: "Per-conversation override requires a host-verified conversationId"
    };
  }
  return { ok: true, conversationId: trustedConv };
}
function validateLocalRequestAuth(pathname, headers, expectedToken, fallbackBodyToken) {
  if (!PROTECTED_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return { ok: true };
  }
  const normalized = {};
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      normalized[k.toLowerCase()] = Array.isArray(v) ? String(v[0] ?? "") : String(v ?? "");
    }
  }
  const providedToken = normalized["x-lift-token"] || fallbackBodyToken || "";
  const hasValidToken = Boolean(expectedToken && providedToken === expectedToken);
  const origin = normalized["origin"] || "";
  if (origin) {
    const isAllowedLocalOrigin = /^(https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?|sidecar:\/\/|vscode-webview:\/\/)/i.test(
      origin
    ) || origin.toLowerCase() === "null" && hasValidToken;
    if (!isAllowedLocalOrigin) {
      return { ok: false, status: 403, error: `Forbidden origin: ${origin}` };
    }
  }
  if (expectedToken && !hasValidToken) {
    return { ok: false, status: 403, error: "Missing or invalid X-Lift-Token" };
  }
  return { ok: true };
}
function maskSecret(value) {
  if (!value) return "";
  if (value.length <= 4) return "\u2022\u2022\u2022\u2022";
  return `\u2022\u2022\u2022\u2022${value.slice(-4)}`;
}
function inferTransport3(raw) {
  if (raw.command !== void 0) return "stdio";
  const declared = raw.type ?? raw.transport;
  if (declared === "sse" || declared === "http" || declared === "streamable-http" || declared === "stdio") {
    return declared;
  }
  const url = raw.url ?? raw.serverUrl;
  if (url) return url.endsWith("/sse") ? "sse" : "http";
  return "stdio";
}
async function listProfiles(liftHome) {
  const profilesDir = join15(liftHome, "profiles");
  let entries;
  try {
    entries = await readdir5(profilesDir);
  } catch {
    return [];
  }
  const profiles = [];
  for (const entry of entries.sort()) {
    if (!entry.endsWith(".json")) continue;
    const name = entry.slice(0, -".json".length);
    try {
      profiles.push(await loadProfile(liftHome, name));
    } catch {
    }
  }
  return profiles;
}
async function scanDisabledSkillsDir(dir, scope) {
  let entries;
  try {
    entries = await readdir5(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const result = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === "global" || entry.name === "projects") continue;
    const skillPath = join15(dir, entry.name);
    const skillMdPath = join15(skillPath, "SKILL.md");
    let hasSkillMd = false;
    let description;
    let disableModelInvocation = false;
    let userInvocable = true;
    try {
      hasSkillMd = (await stat7(skillMdPath)).isFile();
      if (hasSkillMd) {
        const content = await readFile11(skillMdPath, "utf8");
        const parsed = parseSkillFrontmatter(content);
        description = parsed.description;
        disableModelInvocation = parsed.disableModelInvocation;
        userInvocable = parsed.userInvocable;
      }
    } catch {
      hasSkillMd = false;
    }
    const invocationMode = disableModelInvocation ? "manual" : "auto";
    result.push({
      name: entry.name,
      path: skillPath,
      scope,
      hasSkillMd,
      enabled: false,
      origin: scope,
      invocationMode,
      ...description ? { description } : {},
      disableModelInvocation,
      userInvocable,
      writable: true
    });
  }
  return result;
}
async function listDisabledSkills(liftHome, projectDir, geminiHome) {
  const roots = [
    { dir: getSkillStashRoot(liftHome, "global", void 0, geminiHome), scope: "global" }
  ];
  if (projectDir) {
    roots.push({
      dir: getSkillStashRoot(liftHome, "project", projectDir, geminiHome),
      scope: "project"
    });
  }
  const seen = /* @__PURE__ */ new Set();
  const result = [];
  for (const root of roots) {
    const items = await scanDisabledSkillsDir(root.dir, root.scope);
    for (const item of items) {
      const key = `${item.scope}:${item.name}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push(item);
      }
    }
  }
  return result;
}
async function listDisabledMcps(liftHome) {
  const stashRoot = join15(liftHome, "disabled", "mcps");
  let entries;
  try {
    entries = await readdir5(stashRoot);
  } catch {
    return [];
  }
  const results = [];
  for (const entry of entries.sort()) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = await readFile11(join15(stashRoot, entry), "utf8");
      const parsed = JSON.parse(raw);
      const name = parsed.name ?? entry.slice(0, -".json".length);
      const server = parsed.server ?? parsed;
      results.push({ name, configPath: parsed.configPath, server });
    } catch {
    }
  }
  return results;
}
async function ensureLocalMcpsPluginConfig(projectDir) {
  const pluginDir = join15(resolve9(projectDir), ".agents", "plugins", "local-mcps");
  await mkdir8(pluginDir, { recursive: true });
  const pluginJsonPath = join15(pluginDir, "plugin.json");
  if (!existsSync8(pluginJsonPath)) {
    await writeFile10(
      pluginJsonPath,
      `${JSON.stringify({ name: "local-mcps", displayName: "Local MCPs", version: "1.0.0" }, null, 2)}
`,
      "utf8"
    );
  }
  return join15(pluginDir, "mcp_config.json");
}
function getEnvPaths() {
  const liftHome = getLiftHome(process.env.LIFT_HOME);
  const geminiHome = process.env.GEMINI_HOME?.trim() || process.env.LIFT_GEMINI_HOME?.trim() || join15(homedir9(), ".gemini");
  const agentsHome = join15(homedir9(), ".agents");
  const mcpConfigPath = process.env.LIFT_MCP_CONFIG?.trim() || join15(geminiHome, "config", "mcp_config.json");
  const pluginsRoot = process.env.LIFT_PLUGINS_ROOT?.trim() || join15(geminiHome, "config", "plugins");
  const builtinSkillsRoot = DEFAULT_BUILTIN_SKILLS_ROOT;
  return {
    liftHome,
    geminiHome,
    agentsHome,
    mcpConfigPath,
    pluginsRoot,
    builtinSkillsRoot
  };
}
function resolvePluginRepoRoot() {
  if (process.env.LIFT_PLUGIN_ROOT?.trim()) {
    return resolve9(process.env.LIFT_PLUGIN_ROOT.trim());
  }
  const here = dirname10(fileURLToPath(import.meta.url));
  const candidates = [
    resolve9(here, "../.."),
    resolve9(here, "../../.."),
    process.cwd()
  ];
  for (const candidate of candidates) {
    if (existsSync8(join15(candidate, "plugin.json"))) {
      return candidate;
    }
  }
  return resolve9(here, "../..");
}
function isSafeProjectCwd(candidate) {
  const resolved = resolve9(candidate);
  const home = resolve9(homedir9());
  if (resolved === home || resolved === "/" || resolved.startsWith("/opt/antigravity/")) {
    return false;
  }
  const repoRoot = resolvePluginRepoRoot();
  if (resolved === repoRoot || resolved.startsWith(`${repoRoot}/sidecars`)) {
    return false;
  }
  return existsSync8(join15(resolved, ".git")) || existsSync8(join15(resolved, ".antigravity")) || existsSync8(join15(resolved, ".agents")) || existsSync8(join15(resolved, ".agent")) || existsSync8(join15(resolved, ".gemini")) || existsSync8(join15(resolved, ".mcp.json"));
}
function normalizeWorkspaceEntries(rawList) {
  if (!Array.isArray(rawList)) return [];
  const resolved = [];
  for (const item of rawList) {
    if (typeof item !== "string" || !item.trim()) continue;
    const localPath = uriToLocalPath(item) ?? item.trim();
    if (localPath) {
      resolved.push(resolve9(localPath));
    }
  }
  return Array.from(new Set(resolved));
}
function parseWorkspaceHints(payload) {
  const fromPayload = normalizeWorkspaceEntries(payload?.workspaceUris);
  if (payload?.hasHostWorkspace === true && Array.isArray(payload?.workspaceUris)) {
    return fromPayload;
  }
  const raw = process.env.ANTIGRAVITY_WORKSPACE_DIRS || process.env.WORKSPACE_FOLDERS || process.env.ANTIGRAVITY_PROJECT_DIR || "";
  const fromEnv = raw.trim() ? raw.split(process.platform === "win32" ? ";" : ":").map((s) => s.trim()).filter(Boolean).map((s) => resolve9(uriToLocalPath(s) ?? s)) : [];
  const combined = Array.from(/* @__PURE__ */ new Set([...fromPayload, ...fromEnv]));
  if (combined.length > 0) {
    return combined;
  }
  const cwd = process.cwd();
  return isSafeProjectCwd(cwd) ? [resolve9(cwd)] : [];
}
async function extractSkillVersion(skillPath) {
  try {
    const mdPath = skillPath.endsWith(".md") ? skillPath : join15(skillPath, "SKILL.md");
    const content = await readFile11(mdPath, "utf8");
    const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fmMatch) return void 0;
    const verMatch = fmMatch[1].match(/^\s*version\s*:\s*["']?([^"'\r\n]+)["']?/m);
    return verMatch?.[1]?.trim() || void 0;
  } catch {
    return void 0;
  }
}
function mergeSkillsWithProjectPriority(batches) {
  const byPath = /* @__PURE__ */ new Map();
  for (const batch of batches) {
    for (const s of batch) {
      const key = normalizePath(s.path);
      const existing = byPath.get(key);
      if (!existing || existing.scope !== "project" && s.scope === "project") {
        byPath.set(key, s);
      }
    }
  }
  return Array.from(byPath.values());
}
async function computeScopeSummary(paths, projectDirs, includeGlobal) {
  const seenRootNorms = /* @__PURE__ */ new Set();
  const combinedScopedRoots = [];
  const folderScopedRootsMap = /* @__PURE__ */ new Map();
  const addScopedRoot = (r, targetList) => {
    const resolved = resolve9(r.path);
    if (resolved.startsWith("/opt/antigravity/")) return;
    const entry = { path: resolved, scope: r.scope };
    if (targetList) {
      const targetNorm = normalizePath(resolved);
      if (!targetList.some((x) => normalizePath(x.path) === targetNorm)) {
        targetList.push(entry);
      }
    }
    const norm = normalizePath(resolved);
    if (!seenRootNorms.has(norm)) {
      seenRootNorms.add(norm);
      combinedScopedRoots.push(entry);
    }
  };
  for (const dir of projectDirs) {
    const dirRoots = [];
    const roots = await resolveScopedPluginRoots({
      geminiHome: paths.geminiHome,
      projectDir: dir,
      includeGlobal: false
    });
    for (const r of roots) {
      addScopedRoot(r, dirRoots);
    }
    folderScopedRootsMap.set(dir, dirRoots);
  }
  const globalScopedRoots = [];
  if (includeGlobal) {
    const roots = await resolveScopedPluginRoots({
      geminiHome: paths.geminiHome,
      envPluginsRoot: process.env.LIFT_PLUGINS_ROOT,
      includeGlobal: true
    });
    for (const r of roots) {
      addScopedRoot(r, globalScopedRoots);
    }
  }
  const scannedPlugins = await scanPluginsFromRoots(combinedScopedRoots.map((r) => r.path));
  const activePlugins = [];
  const seenPluginKeys = /* @__PURE__ */ new Set();
  for (const p of scannedPlugins) {
    const key = normalizePath(p.path);
    if (!seenPluginKeys.has(key)) {
      seenPluginKeys.add(key);
      activePlugins.push(p);
    }
  }
  const mcpPathSet = /* @__PURE__ */ new Set();
  const mcpPaths = [];
  const addMcpPath = (p) => {
    const norm = normalizePath(p);
    if (!mcpPathSet.has(norm)) {
      mcpPathSet.add(norm);
      mcpPaths.push(p);
    }
  };
  for (const plugin of activePlugins) {
    addMcpPath(join15(plugin.path, "mcp_config.json"));
  }
  if (includeGlobal) {
    for (const p of resolveMcpConfigPaths(paths.geminiHome, void 0, process.env.LIFT_MCP_CONFIG)) {
      addMcpPath(p);
    }
    addMcpPath(paths.mcpConfigPath);
  }
  const skillPromises = projectDirs.map(
    (dir) => listAllCallableSkills({
      projectDir: dir,
      geminiHome: paths.geminiHome,
      agentsHome: paths.agentsHome,
      builtinSkillsRoot: paths.builtinSkillsRoot,
      scopedPluginRoots: folderScopedRootsMap.get(dir) ?? [],
      includeGlobal: false,
      includeSystem: false
    })
  );
  if (includeGlobal) {
    skillPromises.push(
      listAllCallableSkills({
        projectDir: void 0,
        geminiHome: paths.geminiHome,
        agentsHome: paths.agentsHome,
        builtinSkillsRoot: paths.builtinSkillsRoot,
        scopedPluginRoots: globalScopedRoots,
        includeGlobal: true,
        includeSystem: false
      })
    );
  }
  const [activeSkillsBatches, activeMcps] = await Promise.all([
    Promise.all(skillPromises),
    readMergedMcpConfigWithSource(mcpPaths)
  ]);
  const activeSkills = mergeSkillsWithProjectPriority(activeSkillsBatches).map((s) => ({
    ...s,
    enabled: true
  }));
  const rawMcps = Object.entries(activeMcps).map(([name, entry]) => ({
    name,
    scope: "project",
    transport: inferTransport3(entry.server),
    command: entry.server.command,
    args: entry.server.args,
    url: entry.server.url ?? entry.server.serverUrl,
    configPath: entry.configPath,
    envKeys: [],
    maskedEnv: {},
    enabled: true
  }));
  const budget = buildContextBudget({
    skills: activeSkills,
    mcps: rawMcps
  });
  return {
    skillCount: activeSkills.length,
    pluginCount: activePlugins.filter((p) => p.name !== "local-mcps").length,
    mcpCount: rawMcps.length,
    totalTokens: budget.totalTokens,
    windowPercent: budget.windowPercent
  };
}
async function enrichProjectsWithSummaries(paths, projects) {
  const folderSet = /* @__PURE__ */ new Set();
  for (const p of projects) {
    for (const dir of p.paths) {
      if (dir && existsSync8(dir)) folderSet.add(dir);
    }
  }
  const folderEntries = await Promise.all(
    Array.from(folderSet).map(async (dir) => [dir, await computeScopeSummary(paths, [dir], false)])
  );
  const folderMap = new Map(folderEntries);
  const [globalSummary, enrichedProjects] = await Promise.all([
    computeScopeSummary(paths, [], true),
    Promise.all(
      projects.map(async (p) => {
        const existingDirs = p.paths.filter((d) => d && existsSync8(d));
        const summary = existingDirs.length > 0 ? await computeScopeSummary(paths, existingDirs, true) : await computeScopeSummary(paths, [], true);
        const folderSummaries = {};
        for (const dir of p.paths) {
          const fs = folderMap.get(dir);
          if (fs) folderSummaries[dir] = fs;
        }
        return {
          ...p,
          summary,
          folderSummaries
        };
      })
    )
  ]);
  return { projects: enrichedProjects, globalSummary };
}
async function syncRecordedFolders(liftHome, workspaceHints, projects) {
  const recentEntries = await readAntigravityRecentProjectEntries().catch(() => []);
  const allPaths = /* @__PURE__ */ new Set();
  for (const ws of workspaceHints) {
    if (ws && existsSync8(ws)) allPaths.add(ws);
  }
  for (const p of projects) {
    for (const dir of p.paths) {
      if (dir && existsSync8(dir)) allPaths.add(dir);
    }
  }
  for (const r of recentEntries) {
    if (r.path && existsSync8(r.path)) allPaths.add(r.path);
  }
  if (allPaths.size > 0) {
    await recordHistoryFolders(liftHome, Array.from(allPaths)).catch(() => {
    });
  }
}
async function dispatchApi(pathname, payload = {}, acceptLanguage, caller) {
  const res = await dispatchApiInner(pathname, payload, acceptLanguage, caller);
  if (res.status >= 200 && res.status < 300 && !READ_ONLY_ROUTES.has(pathname)) {
    mutationCounter += 1;
  }
  return res;
}
async function dispatchApiInner(pathname, payload = {}, acceptLanguage, caller) {
  const paths = getEnvPaths();
  try {
    switch (pathname) {
      case "/api/init": {
        const workspaceHints = parseWorkspaceHints(payload);
        const hasHostWorkspace = payload?.hasHostWorkspace === true;
        const repoDir = resolvePluginRepoRoot();
        await recoverInterruptedPluginUpdate(repoDir).catch(() => {
        });
        const runtimeEnvironment = detectRuntimeEnvironment();
        const hostConversationId = caller?.trustedConversationId ? validateConversationId(caller.trustedConversationId.trim()) : null;
        let settings = await readLiftSettings(paths.liftHome);
        let autoUpdateResult = null;
        if (isWeeklyUpdateDue(settings)) {
          autoUpdateResult = await applyPluginUpdate({ repoDir, liftHome: paths.liftHome });
          settings = await readLiftSettings(paths.liftHome);
        }
        const [rawProjects, profiles, version, hostAppearance] = await Promise.all([
          scanLocalProjects({
            workspaceFolders: workspaceHints,
            liftHome: paths.liftHome
          }),
          listProfiles(paths.liftHome),
          readPluginVersion(repoDir),
          readHostAppearance(paths.geminiHome)
        ]);
        await syncRecordedFolders(paths.liftHome, workspaceHints, rawProjects);
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        if (settings.cdpEnabled && runtimeEnvironment.cdpProbeSupported) {
          void syncTopbarBridge(settings).catch(() => {
          });
        }
        const locale = settings.locale === "auto" ? resolveLocale(acceptLanguage) : settings.locale;
        return {
          status: 200,
          body: {
            locale,
            projects,
            globalSummary,
            profiles,
            activeWorkspace: workspaceHints[0] ?? null,
            activeWorkspacePaths: workspaceHints,
            hasHostWorkspace,
            settings,
            hostAppearance,
            version,
            autoUpdateResult,
            runtimeEnvironment,
            ...hostConversationId ? { hostConversationId } : {}
          }
        };
      }
      case "/api/projects/rescan": {
        const workspaceHints = parseWorkspaceHints(payload);
        const [rawProjects, profiles] = await Promise.all([
          scanLocalProjects({
            workspaceFolders: workspaceHints,
            liftHome: paths.liftHome
          }),
          listProfiles(paths.liftHome)
        ]);
        await syncRecordedFolders(paths.liftHome, workspaceHints, rawProjects);
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        return {
          status: 200,
          body: {
            projects,
            globalSummary,
            profiles,
            activeWorkspace: workspaceHints[0] ?? null,
            activeWorkspacePaths: workspaceHints,
            hasHostWorkspace: payload?.hasHostWorkspace === true
          }
        };
      }
      case "/api/projects/register": {
        const rawPath = String(payload.path ?? "").trim();
        if (!rawPath) {
          return { status: 400, body: { error: "Missing project path" } };
        }
        const resolved = resolvePathWithTilde(homedir9(), rawPath);
        await registerProject(paths.liftHome, resolved);
        const rawProjects = await scanLocalProjects({
          workspaceFolders: parseWorkspaceHints(payload),
          liftHome: paths.liftHome
        });
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        return { status: 200, body: { projects, globalSummary, registeredPath: resolved } };
      }
      case "/api/projects/rename": {
        const projectId = String(payload.id ?? "").trim();
        const nextName = String(payload.name ?? "").trim();
        if (!projectId) {
          return { status: 400, body: { error: "Missing project id" } };
        }
        if (!nextName) {
          return { status: 400, body: { error: "Missing project name" } };
        }
        let renamed;
        try {
          renamed = await renameAntigravityProjectJson(paths.geminiHome, projectId, nextName);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const status = /not found/i.test(msg) ? 404 : 400;
          return { status, body: { error: msg } };
        }
        const rawProjects = await scanLocalProjects({
          workspaceFolders: parseWorkspaceHints(payload),
          liftHome: paths.liftHome
        });
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        const matched = projects.find((p) => p.id === renamed.id);
        return {
          status: 200,
          body: {
            projects,
            globalSummary,
            renamedId: renamed.id,
            renamedPath: matched?.path ?? ""
          }
        };
      }
      case "/api/projects/mount": {
        const projectId = String(payload.id ?? "").trim();
        const rawFolder = String(payload.folderPath ?? "").trim();
        if (!projectId) {
          return { status: 400, body: { error: "Missing project id" } };
        }
        if (!rawFolder) {
          return { status: 400, body: { error: "Missing folder path" } };
        }
        const resolvedFolder = resolvePathWithTilde(homedir9(), rawFolder);
        let mounted;
        try {
          mounted = await mountFolderToAntigravityProjectJson(
            paths.geminiHome,
            projectId,
            resolvedFolder
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const status = /not found/i.test(msg) ? 404 : 400;
          return { status, body: { error: msg } };
        }
        await recordHistoryFolders(paths.liftHome, [mounted.folderPath], { undismiss: true });
        const globalPluginRoots = (await resolvePluginRoots({
          geminiHome: paths.geminiHome,
          envPluginsRoot: process.env.LIFT_PLUGINS_ROOT
        })).map((r) => resolve9(r)).filter((r) => !r.startsWith("/opt/antigravity/"));
        const [globalPlugins, globalSkills, globalMcps] = await Promise.all([
          scanPluginsFromRoots(globalPluginRoots),
          listAllCallableSkills({
            geminiHome: paths.geminiHome,
            agentsHome: paths.agentsHome,
            builtinSkillsRoot: paths.builtinSkillsRoot,
            pluginsRoots: globalPluginRoots,
            includeSystem: false
          }),
          readMergedMcpConfigWithSource([
            ...resolveMcpConfigPaths(paths.geminiHome, void 0, process.env.LIFT_MCP_CONFIG),
            paths.mcpConfigPath
          ])
        ]);
        const globalPluginMap = new Map(globalPlugins.map((p) => [p.name, p]));
        const globalSkillMap = new Map(
          globalSkills.filter((s) => s.scope === "global").map((s) => [s.name, s])
        );
        const globalMcpSet = new Set(Object.keys(globalMcps));
        for (const gp of globalPlugins) {
          const gpMcps = await readMcpConfig(join15(gp.path, "mcp_config.json")).catch(() => ({}));
          for (const k of Object.keys(gpMcps)) globalMcpSet.add(k);
        }
        const incomingPluginRoot = join15(mounted.folderPath, ".agents", "plugins");
        const incomingPlugins = await scanPluginsFromRoots([incomingPluginRoot]);
        const incomingAllSkills = await listAllCallableSkills({
          projectDir: mounted.folderPath,
          geminiHome: paths.geminiHome,
          agentsHome: paths.agentsHome,
          builtinSkillsRoot: paths.builtinSkillsRoot,
          scopedPluginRoots: [{ path: incomingPluginRoot, scope: "project" }],
          includeGlobal: false,
          includeSystem: false
        });
        const incomingSkills = incomingAllSkills.filter(
          (s) => s.scope === "project" && !s.pluginName && (resolve9(s.path) === mounted.folderPath || resolve9(s.path).startsWith(`${mounted.folderPath}/`) || resolve9(s.path).startsWith(`${mounted.folderPath}\\`))
        );
        const incomingMcpEntries = [];
        for (const ip of incomingPlugins) {
          const cfgPath = join15(ip.path, "mcp_config.json");
          const mcpsInPlugin = await readMcpConfig(cfgPath).catch(() => ({}));
          for (const mcpName of Object.keys(mcpsInPlugin)) {
            incomingMcpEntries.push({ name: mcpName, configPath: cfgPath, pluginName: ip.name });
          }
        }
        const globalConflicts = [];
        const disabledIncomingKeys = /* @__PURE__ */ new Set();
        for (const skill of incomingSkills) {
          const globalMatch = globalSkillMap.get(skill.name);
          if (globalMatch) {
            const [folderVersion, globalVersion] = await Promise.all([
              extractSkillVersion(skill.path),
              extractSkillVersion(globalMatch.path)
            ]);
            await toggleSkill({
              name: skill.name,
              activeRoot: dirname10(skill.path),
              liftHome: paths.liftHome,
              enable: false,
              scope: "project",
              projectDir: mounted.folderPath,
              geminiHome: paths.geminiHome
            });
            disabledIncomingKeys.add(`skill:${skill.name}`);
            const newerInFolder = Boolean(folderVersion) && compareVersions(folderVersion, globalVersion) > 0;
            globalConflicts.push({
              kind: "skill",
              name: skill.name,
              folderPath: mounted.folderPath,
              itemPath: skill.path,
              folderVersion,
              globalVersion,
              newerInFolder
            });
          }
        }
        for (const plugin of incomingPlugins) {
          const globalMatch = globalPluginMap.get(plugin.name);
          if (globalMatch) {
            await togglePlugin({
              name: plugin.name,
              pluginPath: plugin.path,
              liftHome: paths.liftHome,
              enable: false,
              defaultTargetRoot: join15(paths.geminiHome, "config", "plugins")
            });
            disabledIncomingKeys.add(`plugin:${plugin.name}`);
            const newerInFolder = Boolean(plugin.version) && compareVersions(plugin.version, globalMatch.version) > 0;
            globalConflicts.push({
              kind: "plugin",
              name: plugin.name,
              folderPath: mounted.folderPath,
              itemPath: plugin.path,
              folderVersion: plugin.version,
              globalVersion: globalMatch.version,
              newerInFolder
            });
          }
        }
        for (const mcp of incomingMcpEntries) {
          if (disabledIncomingKeys.has(`plugin:${mcp.pluginName}`)) continue;
          if (globalMcpSet.has(mcp.name)) {
            await toggleMcpServer(mcp.configPath, paths.liftHome, mcp.name, false);
            disabledIncomingKeys.add(`mcp:${mcp.name}`);
            globalConflicts.push({
              kind: "mcp",
              name: mcp.name,
              folderPath: mounted.folderPath,
              itemPath: mcp.configPath,
              configPath: mcp.configPath,
              newerInFolder: false
            });
          }
        }
        const otherFolders = mounted.paths.filter(
          (p) => normalizePath(p) !== normalizePath(mounted.folderPath) && existsSync8(p)
        );
        const folderConflicts = [];
        for (const otherDir of otherFolders) {
          const otherPluginRoot = join15(otherDir, ".agents", "plugins");
          const otherPlugins = await scanPluginsFromRoots([otherPluginRoot]);
          const otherAllSkills = await listAllCallableSkills({
            projectDir: otherDir,
            geminiHome: paths.geminiHome,
            agentsHome: paths.agentsHome,
            builtinSkillsRoot: paths.builtinSkillsRoot,
            scopedPluginRoots: [{ path: otherPluginRoot, scope: "project" }],
            includeGlobal: false,
            includeSystem: false
          });
          const otherSkills = otherAllSkills.filter(
            (s) => s.scope === "project" && !s.pluginName && (resolve9(s.path) === otherDir || resolve9(s.path).startsWith(`${otherDir}/`) || resolve9(s.path).startsWith(`${otherDir}\\`))
          );
          const otherSkillMap = new Map(otherSkills.map((s) => [s.name, s]));
          const otherPluginMap = new Map(otherPlugins.map((p) => [p.name, p]));
          const otherMcpMap = /* @__PURE__ */ new Map();
          for (const op of otherPlugins) {
            const cfgPath = join15(op.path, "mcp_config.json");
            const mcpsInPlugin = await readMcpConfig(cfgPath).catch(() => ({}));
            for (const mcpName of Object.keys(mcpsInPlugin)) {
              otherMcpMap.set(mcpName, cfgPath);
            }
          }
          for (const skill of incomingSkills) {
            if (disabledIncomingKeys.has(`skill:${skill.name}`)) continue;
            const existingSkill = otherSkillMap.get(skill.name);
            if (existingSkill) {
              const [existingVer, incomingVer] = await Promise.all([
                extractSkillVersion(existingSkill.path),
                extractSkillVersion(skill.path)
              ]);
              folderConflicts.push({
                kind: "skill",
                name: skill.name,
                existing: { folderPath: otherDir, itemPath: existingSkill.path, version: existingVer },
                incoming: { folderPath: mounted.folderPath, itemPath: skill.path, version: incomingVer }
              });
            }
          }
          for (const plugin of incomingPlugins) {
            if (disabledIncomingKeys.has(`plugin:${plugin.name}`)) continue;
            const existingPlugin = otherPluginMap.get(plugin.name);
            if (existingPlugin) {
              folderConflicts.push({
                kind: "plugin",
                name: plugin.name,
                existing: {
                  folderPath: otherDir,
                  itemPath: existingPlugin.path,
                  version: existingPlugin.version
                },
                incoming: {
                  folderPath: mounted.folderPath,
                  itemPath: plugin.path,
                  version: plugin.version
                }
              });
            }
          }
          for (const mcp of incomingMcpEntries) {
            if (disabledIncomingKeys.has(`plugin:${mcp.pluginName}`) || disabledIncomingKeys.has(`mcp:${mcp.name}`)) {
              continue;
            }
            const existingCfg = otherMcpMap.get(mcp.name);
            if (existingCfg) {
              folderConflicts.push({
                kind: "mcp",
                name: mcp.name,
                existing: { folderPath: otherDir, itemPath: existingCfg, configPath: existingCfg },
                incoming: {
                  folderPath: mounted.folderPath,
                  itemPath: mcp.configPath,
                  configPath: mcp.configPath
                }
              });
            }
          }
        }
        const rawProjects = await scanLocalProjects({
          workspaceFolders: parseWorkspaceHints(payload),
          liftHome: paths.liftHome
        });
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        return {
          status: 200,
          body: {
            projects,
            globalSummary,
            mountedPath: mounted.folderPath,
            alreadyMounted: mounted.alreadyMounted,
            globalConflicts,
            folderConflicts
          }
        };
      }
      case "/api/projects/unmount": {
        const projectId = String(payload.id ?? "").trim();
        const rawFolder = String(payload.folderPath ?? "").trim();
        if (!projectId) {
          return { status: 400, body: { error: "Missing project id" } };
        }
        if (!rawFolder) {
          return { status: 400, body: { error: "Missing folder path" } };
        }
        const resolvedFolder = resolvePathWithTilde(homedir9(), rawFolder);
        try {
          await unmountFolderFromAntigravityProjectJson(
            paths.geminiHome,
            projectId,
            resolvedFolder
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const status = /not found/i.test(msg) ? 404 : 400;
          return { status, body: { error: msg } };
        }
        const rawProjects = await scanLocalProjects({
          workspaceFolders: parseWorkspaceHints(payload),
          liftHome: paths.liftHome
        });
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        return {
          status: 200,
          body: {
            projects,
            globalSummary,
            unmountedPath: resolvedFolder
          }
        };
      }
      case "/api/projects/resolve-conflict": {
        const action = String(payload.action ?? "");
        const kind = String(payload.kind ?? "");
        const name = String(payload.name ?? "").trim();
        const validateSafeDirName = (raw, label) => {
          const trimmed = raw.trim();
          if (!trimmed || trimmed === "." || trimmed === ".." || trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("..")) {
            throw new Error(`Invalid ${label} name "${raw}"`);
          }
          return trimmed;
        };
        const replaceGlobalDirSafely = async (globalDir, moveFn) => {
          const backupDir = `${globalDir}.bak-${process.pid}-${Date.now()}`;
          const hadGlobal = existsSync8(globalDir);
          if (hadGlobal) {
            await rename7(globalDir, backupDir);
          }
          try {
            await moveFn();
            if (hadGlobal) {
              await rm5(backupDir, { recursive: true, force: true });
            }
          } catch (err) {
            if (hadGlobal && existsSync8(backupDir) && !existsSync8(globalDir)) {
              await rename7(backupDir, globalDir).catch(() => {
              });
            }
            throw err;
          }
        };
        if (action === "promoteToGlobal") {
          const folderPath = String(payload.folderPath ?? "").trim();
          if (!name || !folderPath) {
            return { status: 400, body: { error: "Missing name or folderPath" } };
          }
          const resolvedFolder = resolve9(folderPath);
          if (resolvedFolder === "/opt/antigravity" || resolvedFolder.startsWith("/opt/antigravity/")) {
            return { status: 400, body: { error: "Cannot mutate /opt/antigravity system directory" } };
          }
          if (kind === "skill") {
            const safeName = validateSkillName(name);
            const activeRoot = join15(resolvedFolder, ".agents", "skills");
            await toggleSkill({
              name: safeName,
              activeRoot,
              liftHome: paths.liftHome,
              enable: true,
              scope: "project",
              projectDir: resolvedFolder,
              geminiHome: paths.geminiHome
            });
            const sourcePath = join15(activeRoot, safeName);
            if (!existsSync8(sourcePath)) {
              return { status: 404, body: { error: `Skill not found at ${sourcePath}` } };
            }
            const globalSkillDir = join15(paths.geminiHome, "config", "skills", safeName);
            await replaceGlobalDirSafely(
              globalSkillDir,
              () => moveSkill({
                name: safeName,
                sourcePath,
                targetRoot: join15(paths.geminiHome, "config", "skills")
              })
            );
          } else if (kind === "plugin") {
            const safeName = validateSafeDirName(name, "plugin");
            const activeRoot = join15(resolvedFolder, ".agents", "plugins");
            const pluginPath = join15(activeRoot, safeName);
            await togglePlugin({
              name: safeName,
              pluginPath,
              liftHome: paths.liftHome,
              enable: true,
              defaultTargetRoot: join15(paths.geminiHome, "config", "plugins")
            });
            if (!existsSync8(pluginPath)) {
              return { status: 404, body: { error: `Plugin not found at ${pluginPath}` } };
            }
            const globalPluginDir = join15(paths.geminiHome, "config", "plugins", safeName);
            await replaceGlobalDirSafely(
              globalPluginDir,
              () => movePlugin({
                name: safeName,
                sourcePath: pluginPath,
                targetRoot: join15(paths.geminiHome, "config", "plugins")
              })
            );
          } else {
            return { status: 400, body: { error: `Unsupported kind for promoteToGlobal: ${kind}` } };
          }
        } else if (action === "keepFolder") {
          const loser = payload.loser;
          if (!name || !loser?.folderPath) {
            return { status: 400, body: { error: "Missing loser details" } };
          }
          const resolvedLoserFolder = resolve9(loser.folderPath);
          if (resolvedLoserFolder === "/opt/antigravity" || resolvedLoserFolder.startsWith("/opt/antigravity/")) {
            return { status: 400, body: { error: "Cannot mutate /opt/antigravity system directory" } };
          }
          if (kind === "skill") {
            const safeName = validateSkillName(name);
            const skillsRoot = join15(resolvedLoserFolder, ".agents", "skills");
            await toggleSkill({
              name: safeName,
              activeRoot: skillsRoot,
              liftHome: paths.liftHome,
              enable: false,
              scope: "project",
              projectDir: resolvedLoserFolder,
              geminiHome: paths.geminiHome
            });
          } else if (kind === "plugin") {
            const safeName = validateSafeDirName(name, "plugin");
            const pluginPath = join15(resolvedLoserFolder, ".agents", "plugins", safeName);
            await togglePlugin({
              name: safeName,
              pluginPath,
              liftHome: paths.liftHome,
              enable: false,
              defaultTargetRoot: join15(paths.geminiHome, "config", "plugins")
            });
          } else if (kind === "mcp" && loser.configPath) {
            const pluginsRoot = resolve9(resolvedLoserFolder, ".agents", "plugins");
            const resolvedCfg = resolve9(loser.configPath);
            const isUnderPlugins = resolvedCfg.startsWith(`${pluginsRoot}/`) || resolvedCfg.startsWith(`${pluginsRoot}\\`);
            if (!isUnderPlugins || !resolvedCfg.endsWith("mcp_config.json")) {
              return { status: 400, body: { error: "Invalid MCP configPath for loser folder" } };
            }
            await toggleMcpServer(resolvedCfg, paths.liftHome, name, false);
          } else {
            return { status: 400, body: { error: `Unsupported kind or missing configPath: ${kind}` } };
          }
        } else {
          return { status: 400, body: { error: `Unknown resolve-conflict action: ${action}` } };
        }
        const rawProjects = await scanLocalProjects({
          workspaceFolders: parseWorkspaceHints(payload),
          liftHome: paths.liftHome
        });
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        return { status: 200, body: { ok: true, projects, globalSummary } };
      }
      case "/api/projects/remove": {
        const rawPath = String(payload.path ?? "").trim();
        if (!rawPath) {
          return { status: 400, body: { error: "Missing project path" } };
        }
        const resolved = resolvePathWithTilde(homedir9(), rawPath);
        await unregisterProject(paths.liftHome, resolved);
        const workspaceHints = parseWorkspaceHints(payload);
        const rawProjects = await scanLocalProjects({
          workspaceFolders: workspaceHints,
          liftHome: paths.liftHome
        });
        const { projects, globalSummary } = await enrichProjectsWithSummaries(paths, rawProjects);
        return {
          status: 200,
          body: {
            projects,
            globalSummary,
            removedPath: resolved,
            activeWorkspace: workspaceHints[0] ?? null
          }
        };
      }
      case "/api/locale": {
        const nextLocale = String(payload.locale ?? "auto");
        if (nextLocale === "auto" || nextLocale === "zh-TW" || nextLocale === "zh-CN" || nextLocale === "en") {
          await writeLiftSettings(paths.liftHome, { locale: nextLocale });
        }
        const settings = await readLiftSettings(paths.liftHome);
        const locale = settings.locale === "auto" ? resolveLocale(acceptLanguage) : settings.locale;
        return { status: 200, body: { locale, settings } };
      }
      case "/api/settings/get": {
        const repoDir = resolvePluginRepoRoot();
        const [settings, version, hostAppearance] = await Promise.all([
          readLiftSettings(paths.liftHome),
          readPluginVersion(repoDir),
          readHostAppearance(paths.geminiHome)
        ]);
        const locale = settings.locale === "auto" ? resolveLocale(acceptLanguage) : settings.locale;
        return { status: 200, body: { settings, hostAppearance, locale, version } };
      }
      case "/api/settings/update": {
        const patch = {};
        if (payload.locale === "auto" || payload.locale === "zh-TW" || payload.locale === "zh-CN" || payload.locale === "en") {
          patch.locale = payload.locale;
        }
        if (typeof payload.autoUpdateWeekly === "boolean") {
          patch.autoUpdateWeekly = payload.autoUpdateWeekly;
        }
        if (payload.theme === "auto" || payload.theme === "light" || payload.theme === "dark") {
          patch.theme = payload.theme;
        }
        if (payload.fontSize === "auto" || payload.fontSize === "sm" || payload.fontSize === "md" || payload.fontSize === "lg") {
          patch.fontSize = payload.fontSize;
        }
        if (typeof payload.autoOpenOnNewChat === "boolean") {
          patch.autoOpenOnNewChat = payload.autoOpenOnNewChat;
        }
        if (typeof payload.cdpEnabled === "boolean") {
          patch.cdpEnabled = payload.cdpEnabled;
        }
        if (typeof payload.cdpPort === "number" && Number.isFinite(payload.cdpPort) && payload.cdpPort >= 1024 && payload.cdpPort <= 65535) {
          patch.cdpPort = Math.floor(payload.cdpPort);
        }
        const settings = await writeLiftSettings(paths.liftHome, patch);
        if (patch.cdpEnabled !== void 0 || patch.cdpPort !== void 0 || patch.autoOpenOnNewChat !== void 0) {
          if (detectRuntimeEnvironment().cdpProbeSupported) {
            await syncTopbarBridge(settings).catch(() => {
            });
          }
        }
        const locale = settings.locale === "auto" ? resolveLocale(acceptLanguage) : settings.locale;
        return { status: 200, body: { settings, locale } };
      }
      case "/api/history/list": {
        const settings = await readLiftSettings(paths.liftHome);
        const rawFolders = await listAntigravityHistoryFolders({
          dismissedPaths: settings.dismissedHistoryPaths,
          recordedPaths: settings.recordedHistoryPaths
        });
        const folders = await Promise.all(
          rawFolders.map(async (f) => ({
            ...f,
            summary: f.exists ? await computeScopeSummary(paths, [f.path], false) : { skillCount: 0, pluginCount: 0, mcpCount: 0, totalTokens: 0, windowPercent: 0 }
          }))
        );
        return { status: 200, body: { folders } };
      }
      case "/api/history/remove": {
        const rawPath = String(payload.path ?? "").trim();
        if (!rawPath) {
          return { status: 400, body: { error: "Missing folder path" } };
        }
        const settings = await readLiftSettings(paths.liftHome);
        const currentFolders = await listAntigravityHistoryFolders({
          dismissedPaths: settings.dismissedHistoryPaths,
          recordedPaths: settings.recordedHistoryPaths
        });
        const targetKey = normalizePath(rawPath);
        const matched = currentFolders.find((f) => normalizePath(f.path) === targetKey);
        if (!matched) {
          return { status: 400, body: { error: "Folder path is not in history list" } };
        }
        const nextDismissed = Array.from(
          /* @__PURE__ */ new Set([...settings.dismissedHistoryPaths ?? [], matched.path])
        );
        const nextRecorded = (settings.recordedHistoryPaths ?? []).filter(
          (p) => normalizePath(p) !== targetKey
        );
        await writeLiftSettings(paths.liftHome, {
          dismissedHistoryPaths: nextDismissed,
          recordedHistoryPaths: nextRecorded
        });
        const rawFolders = await listAntigravityHistoryFolders({
          dismissedPaths: nextDismissed,
          recordedPaths: nextRecorded
        });
        const folders = await Promise.all(
          rawFolders.map(async (f) => ({
            ...f,
            summary: f.exists ? await computeScopeSummary(paths, [f.path], false) : { skillCount: 0, pluginCount: 0, mcpCount: 0, totalTokens: 0, windowPercent: 0 }
          }))
        );
        return { status: 200, body: { folders } };
      }
      case "/api/update/check": {
        const repoDir = resolvePluginRepoRoot();
        const result = await checkPluginUpdate({ repoDir, liftHome: paths.liftHome });
        const settings = await readLiftSettings(paths.liftHome);
        return { status: 200, body: { result, settings } };
      }
      case "/api/update/apply": {
        const repoDir = resolvePluginRepoRoot();
        const result = await applyPluginUpdate({ repoDir, liftHome: paths.liftHome });
        const settings = await readLiftSettings(paths.liftHome);
        return { status: 200, body: { result, settings } };
      }
      case "/api/resources": {
        const projectParam = typeof payload.project === "string" ? payload.project : null;
        const projectId = typeof payload.projectId === "string" && payload.projectId.trim() ? payload.projectId.trim() : null;
        const cfgEntries = await readAntigravityProjectConfigs(
          getAntigravityProjectConfigDir(paths.geminiHome)
        );
        const matchedCfg = projectId ? cfgEntries.find((c) => c.id === projectId) : void 0;
        const allowedKeys = /* @__PURE__ */ new Set();
        for (const cfg of cfgEntries) {
          for (const p of cfg.paths) allowedKeys.add(normalizePath(p));
        }
        for (const ws of parseWorkspaceHints(payload)) {
          allowedKeys.add(normalizePath(ws));
        }
        const settingsForHistory = await readLiftSettings(paths.liftHome);
        const histFolders = await listAntigravityHistoryFolders({
          dismissedPaths: settingsForHistory.dismissedHistoryPaths,
          recordedPaths: settingsForHistory.recordedHistoryPaths
        });
        for (const h of histFolders) {
          allowedKeys.add(normalizePath(h.path));
        }
        const rawCandidateDirs = [];
        if (Array.isArray(payload.projectPaths)) {
          for (const p of payload.projectPaths) {
            if (typeof p === "string" && p.trim()) {
              const resolved = resolve9(p.trim());
              if (allowedKeys.has(normalizePath(resolved))) {
                rawCandidateDirs.push(resolved);
              }
            }
          }
        } else if (matchedCfg && matchedCfg.paths.length > 0) {
          rawCandidateDirs.push(...matchedCfg.paths);
        } else if (projectParam && projectParam !== "global" && projectParam.trim().length > 0) {
          const resolved = resolve9(projectParam.trim());
          if (!resolved.startsWith("/opt/antigravity/")) {
            rawCandidateDirs.push(resolved);
          }
        }
        const projectDirs = [];
        const seenProjectKeys = /* @__PURE__ */ new Set();
        for (const dir of rawCandidateDirs) {
          const key = normalizePath(dir);
          if (key && !seenProjectKeys.has(key)) {
            seenProjectKeys.add(key);
            projectDirs.push(dir);
          }
        }
        const projectDir = projectDirs[0];
        const isUnderDir = (targetPath, baseDir) => {
          const resolvedTarget = process.platform === "win32" ? resolve9(targetPath).toLowerCase() : resolve9(targetPath);
          const resolvedBase = process.platform === "win32" ? resolve9(baseDir).toLowerCase() : resolve9(baseDir);
          return resolvedTarget === resolvedBase || resolvedTarget.startsWith(`${resolvedBase}/`) || resolvedTarget.startsWith(`${resolvedBase}\\`);
        };
        const isUnderAnyProjectDir = (targetPath) => projectDirs.some((dir) => isUnderDir(targetPath, dir));
        const isGlobalResourcePath = (targetPath) => {
          const resolvedTarget = resolve9(targetPath);
          return isUnderDir(resolvedTarget, paths.geminiHome) || isUnderDir(resolvedTarget, paths.agentsHome);
        };
        const seenRootNorms = /* @__PURE__ */ new Set();
        const combinedScopedRoots = [];
        const folderScopedRootsMap = /* @__PURE__ */ new Map();
        const projectPluginRootSet = /* @__PURE__ */ new Set();
        const addScopedRoot = (r, targetList) => {
          const resolved = resolve9(r.path);
          if (resolved.startsWith("/opt/antigravity/")) return;
          const entry = { path: resolved, scope: r.scope };
          const norm = normalizePath(resolved);
          if (r.scope === "project") {
            projectPluginRootSet.add(norm);
          }
          if (targetList && !targetList.some((x) => normalizePath(x.path) === norm)) {
            targetList.push(entry);
          }
          if (!seenRootNorms.has(norm)) {
            seenRootNorms.add(norm);
            combinedScopedRoots.push(entry);
          }
        };
        for (const dir of projectDirs) {
          const dirRoots = [];
          const roots = await resolveScopedPluginRoots({
            geminiHome: paths.geminiHome,
            projectDir: dir,
            includeGlobal: false
          });
          for (const r of roots) {
            addScopedRoot(r, dirRoots);
          }
          folderScopedRootsMap.set(dir, dirRoots);
        }
        const globalScopedRoots = [];
        {
          const roots = await resolveScopedPluginRoots({
            geminiHome: paths.geminiHome,
            envPluginsRoot: process.env.LIFT_PLUGINS_ROOT,
            includeGlobal: true
          });
          for (const r of roots) {
            addScopedRoot(r, globalScopedRoots);
          }
        }
        const scannedPlugins = await scanPluginsFromRoots(combinedScopedRoots.map((r) => r.path));
        const activePlugins = [];
        const seenPluginKeys = /* @__PURE__ */ new Set();
        for (const p of scannedPlugins) {
          const key = normalizePath(p.path);
          if (!seenPluginKeys.has(key)) {
            seenPluginKeys.add(key);
            activePlugins.push(p);
          }
        }
        const allDisabledPlugins = await listDisabledPlugins(paths.liftHome);
        const scopedDisabledPlugins = allDisabledPlugins.filter((p) => {
          if (isUnderAnyProjectDir(p.path)) return true;
          return isGlobalResourcePath(p.path);
        });
        const activePluginNames = new Set(activePlugins.map((p) => p.name));
        const rawPlugins = [
          ...activePlugins,
          ...scopedDisabledPlugins.filter((p) => !activePluginNames.has(p.name))
        ].map((p) => ({
          ...p,
          scope: isUnderAnyProjectDir(p.path) || projectPluginRootSet.has(normalizePath(dirname10(p.path))) ? "project" : "global"
        }));
        const mcpPathSet = /* @__PURE__ */ new Set();
        const mcpPaths = [];
        const addMcpPath = (p) => {
          const norm = normalizePath(p);
          if (!mcpPathSet.has(norm)) {
            mcpPathSet.add(norm);
            mcpPaths.push(p);
          }
        };
        const pluginMcpConfigMap = /* @__PURE__ */ new Map();
        for (const plugin of activePlugins) {
          const pluginMcpPath = join15(plugin.path, "mcp_config.json");
          pluginMcpConfigMap.set(normalizePath(pluginMcpPath), plugin.name);
          addMcpPath(pluginMcpPath);
        }
        for (const p of resolveMcpConfigPaths(paths.geminiHome, void 0, process.env.LIFT_MCP_CONFIG)) {
          addMcpPath(p);
        }
        addMcpPath(paths.mcpConfigPath);
        const activeSkillPromises = projectDirs.map(
          (dir) => listAllCallableSkills({
            projectDir: dir,
            geminiHome: paths.geminiHome,
            agentsHome: paths.agentsHome,
            builtinSkillsRoot: paths.builtinSkillsRoot,
            scopedPluginRoots: folderScopedRootsMap.get(dir) ?? [],
            includeGlobal: false,
            includeSystem: false
          })
        );
        activeSkillPromises.push(
          listAllCallableSkills({
            projectDir: void 0,
            geminiHome: paths.geminiHome,
            agentsHome: paths.agentsHome,
            builtinSkillsRoot: paths.builtinSkillsRoot,
            scopedPluginRoots: globalScopedRoots,
            includeGlobal: true,
            includeSystem: false
          })
        );
        const dirsForDisabledScan = projectDirs.length > 0 ? projectDirs : [void 0];
        const [
          activeSkillsBatches,
          disabledSkillsBatches,
          activeMcps,
          allDisabledMcps,
          allSecrets,
          projectInfo
        ] = await Promise.all([
          Promise.all(activeSkillPromises),
          Promise.all(
            dirsForDisabledScan.map((dir) => listDisabledSkills(paths.liftHome, dir, paths.geminiHome))
          ),
          readMergedMcpConfigWithSource(mcpPaths),
          listDisabledMcps(paths.liftHome),
          readLocalSecrets(paths.liftHome),
          (async () => {
            if (!projectDir) {
              if (matchedCfg) {
                return {
                  id: matchedCfg.id,
                  path: matchedCfg.path,
                  paths: matchedCfg.paths,
                  name: matchedCfg.name,
                  hasProjectConfig: false,
                  inheritsGlobal: true,
                  detectedDirs: [],
                  source: "antigravity",
                  configJsonPath: matchedCfg.configJsonPath,
                  ...matchedCfg.isScheduled ? { isScheduled: true } : {}
                };
              }
              return null;
            }
            const [reg, agEntries] = await Promise.all([
              readRegistry(paths.liftHome),
              matchedCfg ? Promise.resolve([]) : readAntigravityRecentProjectEntries()
            ]);
            const saved = reg.projectDetails?.[projectDir];
            const agLabel = agEntries.find((e) => e.path === projectDir)?.label;
            const customName = matchedCfg?.name || saved?.customName?.trim() || void 0;
            const envProjectName = process.env.ANTIGRAVITY_PROJECT_NAME?.trim() || void 0;
            const existingDirs = projectDirs.filter((d) => existsSync8(d));
            const baseInfo = existingDirs.length > 0 ? await inspectProjectConfig(existingDirs[0], "workspace", {
              customName,
              antigravityLabel: agLabel,
              envProjectName
            }) : saved ? {
              id: projectDir,
              path: projectDir,
              paths: projectDirs,
              name: customName || agLabel || saved.name || projectDir,
              hasProjectConfig: saved.hasProjectConfig,
              inheritsGlobal: saved.inheritsGlobal,
              detectedDirs: saved.detectedDirs,
              source: saved.source
            } : await inspectProjectConfig(projectDir, "workspace", {
              customName,
              antigravityLabel: agLabel,
              envProjectName
            });
            const detectedDirs = existingDirs.length > 0 ? await mergeDetectedProjectDirs(existingDirs, "workspace") : baseInfo.detectedDirs;
            const hasProjectConfig = detectedDirs.length > 0;
            const info = {
              ...baseInfo,
              hasProjectConfig,
              inheritsGlobal: !hasProjectConfig,
              detectedDirs
            };
            if (matchedCfg) {
              return {
                ...info,
                id: matchedCfg.id,
                paths: matchedCfg.paths,
                name: matchedCfg.name,
                configJsonPath: matchedCfg.configJsonPath,
                ...matchedCfg.isScheduled ? { isScheduled: true } : {}
              };
            }
            return { ...info, paths: projectDirs };
          })()
        ]);
        const activeSkills = mergeSkillsWithProjectPriority(activeSkillsBatches);
        const disabledSkills = [];
        const seenDisabledSkillKeys = /* @__PURE__ */ new Set();
        for (const batch of disabledSkillsBatches) {
          for (const d of batch) {
            const key = `${d.scope}:${normalizePath(d.path)}`;
            if (!seenDisabledSkillKeys.has(key)) {
              seenDisabledSkillKeys.add(key);
              disabledSkills.push(d);
            }
          }
        }
        let bundle = null;
        if (projectDir) {
          try {
            bundle = await readBundle(projectDir);
          } catch {
            bundle = null;
          }
        }
        const activeKeys = new Set(activeSkills.map((s) => `${s.scope}:${s.name}`));
        const combinedSkills = [
          ...activeSkills.map((s) => ({ ...s, enabled: true })),
          ...disabledSkills.filter((d) => !activeKeys.has(`${d.scope}:${d.name}`))
        ];
        const rawSkills = await Promise.all(
          combinedSkills.map(async (s) => {
            if (!s.hasSkillMd || !s.path) return s;
            try {
              const mdPath = s.path.endsWith(".md") ? s.path : join15(s.path, "SKILL.md");
              const content = await readFile11(mdPath, "utf8");
              return { ...s, expandedTokens: estimateTokens(content) };
            } catch {
              return s;
            }
          })
        );
        const projectKey = projectDir ? resolve9(projectDir) : "global";
        const localSecrets = allSecrets[projectKey] ?? {};
        const bundleMcpMap = /* @__PURE__ */ new Map();
        for (const m of bundle?.mcps ?? []) {
          bundleMcpMap.set(m.name, m);
        }
        const isProjectPluginMcp = (configPath) => projectPluginRootSet.has(normalizePath(dirname10(dirname10(configPath))));
        const inferMcpScope = (configPath, fallback) => {
          if (configPath && (isUnderAnyProjectDir(configPath) || isProjectPluginMcp(configPath))) {
            return "project";
          }
          if (configPath && isGlobalResourcePath(configPath)) {
            return "global";
          }
          return fallback ?? "global";
        };
        const formatMcp = (name, raw, enabled, configPath) => {
          const bundleEntry = bundleMcpMap.get(name);
          const rawEnv = raw.env && typeof raw.env === "object" ? raw.env : {};
          const keySet = /* @__PURE__ */ new Set([
            ...Object.keys(rawEnv),
            ...bundleEntry?.envKeys ?? []
          ]);
          const maskedEnv = {};
          for (const key of keySet) {
            const val = rawEnv[key] ?? localSecrets[key];
            if (val !== void 0) maskedEnv[key] = maskSecret(val);
          }
          const pluginName = configPath ? pluginMcpConfigMap.get(normalizePath(configPath)) : void 0;
          return {
            name,
            scope: inferMcpScope(configPath, bundleEntry?.scope),
            transport: bundleEntry?.transport ?? inferTransport3(raw),
            command: raw.command,
            args: raw.args,
            url: raw.url ?? raw.serverUrl,
            configPath,
            envKeys: Array.from(keySet).sort(),
            maskedEnv,
            enabled,
            ...pluginName ? { pluginName } : {}
          };
        };
        const scopedDisabledMcps = allDisabledMcps.filter(({ configPath }) => {
          if (!configPath) return true;
          if (isUnderAnyProjectDir(configPath) || isProjectPluginMcp(configPath)) return true;
          return isGlobalResourcePath(configPath);
        });
        const rawMcps = [
          ...Object.entries(activeMcps).map(
            ([name, entry]) => formatMcp(name, entry.server, true, entry.configPath)
          ),
          ...scopedDisabledMcps.filter(({ name }) => !(name in activeMcps)).map(({ name, configPath, server }) => formatMcp(name, server, false, configPath))
        ];
        const systemBuiltinSkills = await listSystemBuiltinSkills(paths.builtinSkillsRoot);
        const budget = buildContextBudget({
          skills: rawSkills,
          mcps: rawMcps
        });
        const toPct = (tokens) => budget.totalTokens > 0 ? Math.round(tokens / budget.totalTokens * 1e3) / 10 : 0;
        const pluginToMcpNames = /* @__PURE__ */ new Map();
        for (const m of rawMcps) {
          if (m.pluginName) {
            const list = pluginToMcpNames.get(m.pluginName) ?? [];
            list.push(m.name);
            pluginToMcpNames.set(m.pluginName, list);
          }
        }
        const skills = rawSkills.map((s) => {
          const estimatedTokens = estimateSkillTokens(s);
          const isSystemPath = resolve9(s.path).startsWith("/opt/antigravity/");
          const canSwitchMode = Boolean(s.hasSkillMd) && s.origin !== "builtin" && s.origin !== "workflow" && !isSystemPath && (s.writable !== false || s.origin === "plugin");
          const associatedPlugin = s.pluginName;
          const mcpMatches = s.pluginName ? pluginToMcpNames.get(s.pluginName) : void 0;
          const associatedMcp = mcpMatches?.[0];
          return {
            ...s,
            estimatedTokens,
            budgetPercent: toPct(estimatedTokens),
            canSwitchMode,
            ...associatedPlugin ? { associatedPlugin } : {},
            ...associatedMcp ? { associatedMcp } : {}
          };
        }).sort((a, b) => b.estimatedTokens - a.estimatedTokens || a.name.localeCompare(b.name));
        const toAssociatedSummary = (s) => ({
          name: s.name,
          path: s.path,
          scope: s.scope,
          invocationMode: s.invocationMode ?? "auto",
          estimatedTokens: s.estimatedTokens,
          canSwitchMode: s.canSwitchMode,
          enabled: s.enabled !== false
        });
        const mcps = rawMcps.map((m) => {
          const estimatedTokens = estimateMcpTokens(m);
          const associatedSkills = m.pluginName ? skills.filter((s) => s.pluginName === m.pluginName).map(toAssociatedSummary) : [];
          return {
            ...m,
            estimatedTokens,
            budgetPercent: toPct(estimatedTokens),
            ...associatedSkills.length > 0 ? { associatedSkills } : {}
          };
        }).sort((a, b) => b.estimatedTokens - a.estimatedTokens || a.name.localeCompare(b.name));
        const lsWorkspaceUris = projectDirs.length > 0 ? projectDirs.map((d) => pathToFileURL2(d).href) : void 0;
        const [globalDisabledPlugins, worktreeInfo, lsPlugins] = await Promise.all([
          readGlobalConfigDisabledPlugins(paths.geminiHome),
          projectDir && existsSync8(projectDir) ? detectGitWorktree(projectDir) : Promise.resolve(void 0),
          fetchLsPlugins(lsWorkspaceUris).catch(() => null)
        ]);
        const lsVerifiedNames = /* @__PURE__ */ new Set();
        const lsVerifiedPaths = /* @__PURE__ */ new Set();
        if (lsPlugins) {
          for (const lp of lsPlugins) {
            if (lp.enabled === false) continue;
            lsVerifiedNames.add(lp.name);
            if (lp.path) lsVerifiedPaths.add(normalizePath(lp.path));
          }
        }
        const enrichedProjectInfo = projectInfo && worktreeInfo?.isWorktree ? { ...projectInfo, worktreeInfo } : projectInfo;
        const plugins = rawPlugins.filter((p) => p.name !== "local-mcps").map((p) => {
          const blockedByGlobalConfig = globalDisabledPlugins.has(p.name);
          const isEffectivelyDisabled = p.enabled === false || p.scope !== "project" && blockedByGlobalConfig;
          const isLsVerified = lsPlugins !== null && !isEffectivelyDisabled && (lsVerifiedNames.has(p.name) || lsVerifiedPaths.has(normalizePath(p.path)));
          const associatedSkills = skills.filter((s) => s.pluginName === p.name).map(toAssociatedSummary);
          if (isEffectivelyDisabled) {
            return {
              ...p,
              enabled: false,
              estimatedTokens: 0,
              budgetPercent: 0,
              bundledMcpCount: 0,
              associatedSkills,
              ...blockedByGlobalConfig ? { blockedByGlobalConfig: true } : {}
            };
          }
          const skillTokens = skills.filter((s) => s.pluginName === p.name).reduce((sum, s) => sum + s.estimatedTokens, 0);
          const bundledMcps = mcps.filter((m) => m.pluginName === p.name);
          const mcpTokens = bundledMcps.reduce((sum, m) => sum + m.estimatedTokens, 0);
          const estimatedTokens = skillTokens + mcpTokens;
          return {
            ...p,
            estimatedTokens,
            budgetPercent: toPct(estimatedTokens),
            bundledMcpCount: bundledMcps.length,
            associatedSkills,
            ...blockedByGlobalConfig ? { blockedByGlobalConfig: true } : {},
            ...isLsVerified ? { lsVerified: true } : {}
          };
        }).sort((a, b) => b.estimatedTokens - a.estimatedTokens || a.name.localeCompare(b.name));
        const activeAutoSkills = skills.filter(
          (s) => s.enabled !== false && (s.invocationMode ?? "auto") === "auto"
        );
        const nonBuiltinAuto = activeAutoSkills.filter((s) => s.origin !== "plugin");
        const assocAuto = activeAutoSkills.filter((s) => s.origin === "plugin");
        const activeMcpItems = mcps.filter((m) => m.enabled);
        const nonBuiltinTokens = nonBuiltinAuto.reduce((sum, s) => sum + s.estimatedTokens, 0);
        const assocTokens = assocAuto.reduce((sum, s) => sum + s.estimatedTokens, 0);
        const systemBuiltinTokens = systemBuiltinSkills.reduce(
          (sum, s) => sum + estimateSkillTokens({ ...s, invocationMode: "auto", enabled: true }),
          0
        );
        const activeMcpTokens = activeMcpItems.reduce((sum, m) => sum + m.estimatedTokens, 0);
        const totalStandbyTokens = nonBuiltinTokens + assocTokens + systemBuiltinTokens + activeMcpTokens;
        const totalItems = nonBuiltinAuto.length + assocAuto.length + systemBuiltinSkills.length + activeMcpItems.length;
        const budgetWithOverview = {
          ...budget,
          overview: {
            maxTokens: budget.windowTokens,
            nonBuiltinSkills: { count: nonBuiltinAuto.length, standbyTokens: nonBuiltinTokens },
            associatedSkills: { count: assocAuto.length, standbyTokens: assocTokens },
            systemBuiltinSkills: {
              count: systemBuiltinSkills.length,
              standbyTokens: systemBuiltinTokens
            },
            activeMcps: { count: activeMcpItems.length, standbyTokens: activeMcpTokens },
            totalItems,
            totalStandbyTokens,
            usagePercent: Math.round(totalStandbyTokens / budget.windowTokens * 1e4) / 100
          }
        };
        return {
          status: 200,
          body: {
            project: projectDir ?? null,
            projectInfo: enrichedProjectInfo,
            skills,
            plugins,
            mcps,
            bundle,
            budget: budgetWithOverview
          }
        };
      }
      case "/api/skills/content": {
        const skillPath = typeof payload.path === "string" ? payload.path : void 0;
        if (skillPath) {
          const targetFile = skillPath.endsWith(".md") ? skillPath : join15(skillPath, "SKILL.md");
          const content = await readFile11(targetFile, "utf8");
          return { status: 200, body: { name: String(payload.name ?? ""), content } };
        }
        const safeName = validateSkillName(String(payload.name ?? ""));
        const candidates = [
          join15(paths.geminiHome, "antigravity", "skills", safeName, "SKILL.md"),
          join15(paths.geminiHome, "skills", safeName, "SKILL.md"),
          join15(paths.agentsHome, "skills", safeName, "SKILL.md")
        ];
        for (const c of candidates) {
          try {
            return { status: 200, body: { name: safeName, content: await readFile11(c, "utf8") } };
          } catch {
          }
        }
        return { status: 404, body: { error: `SKILL.md not found for "${safeName}"` } };
      }
      case "/api/skills/toggle": {
        const safeName = validateSkillName(String(payload.name ?? ""));
        const enable = Boolean(payload.enable);
        const projectParam = typeof payload.project === "string" ? payload.project : null;
        const hasProject = Boolean(projectParam && projectParam !== "global");
        const scope = payload.scope === "global" || !hasProject ? "global" : "project";
        const resolvedProject = hasProject ? resolve9(projectParam) : void 0;
        let activeRoot = scope === "project" && resolvedProject ? join15(resolvedProject, ".agents", "skills") : join15(paths.geminiHome, "config", "skills");
        if (!enable && typeof payload.path === "string") {
          activeRoot = resolve9(payload.path, "..");
        }
        await toggleSkill({
          name: safeName,
          activeRoot,
          liftHome: paths.liftHome,
          enable,
          scope,
          projectDir: scope === "project" ? resolvedProject : void 0,
          geminiHome: paths.geminiHome
        });
        return { status: 200, body: { ok: true } };
      }
      case "/api/skills/invocation-mode": {
        const skillPath = String(payload.path ?? "");
        const mode = payload.mode === "manual" ? "manual" : "auto";
        const writable = payload.writable !== false;
        if (!skillPath) {
          return { status: 400, body: { error: "Missing skill path" } };
        }
        await setSkillInvocationMode({ skillPath, mode, writable });
        return { status: 200, body: { ok: true } };
      }
      case "/api/plugins/toggle": {
        const name = String(payload.name ?? "");
        const pluginPath = String(payload.path ?? "");
        const enable = Boolean(payload.enable);
        if (!name || !pluginPath) {
          return { status: 400, body: { error: "Missing plugin name or path" } };
        }
        await togglePlugin({
          name,
          pluginPath,
          liftHome: paths.liftHome,
          enable,
          defaultTargetRoot: join15(paths.geminiHome, "config", "plugins"),
          geminiHome: paths.geminiHome
        });
        return { status: 200, body: { ok: true } };
      }
      case "/api/plugins/install": {
        const source = String(payload.source ?? "").trim();
        if (!source) {
          return { status: 400, body: { error: "Missing plugin source" } };
        }
        const projectParam = typeof payload.project === "string" ? payload.project : null;
        const hasProject = Boolean(projectParam && projectParam !== "global");
        const targetRoot = payload.scope === "project" && hasProject ? join15(resolve9(projectParam), ".agents", "plugins") : join15(paths.geminiHome, "config", "plugins");
        try {
          const plugin = await installPluginFromSource({
            source,
            targetRoot,
            name: typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : void 0,
            allowPluginHooks: Boolean(payload.allowPluginHooks)
          });
          return { status: 200, body: { ok: true, plugin } };
        } catch (err) {
          if (isPluginHooksConfirmationError(err)) {
            return {
              status: 200,
              body: { ok: false, needsConfirmHooks: true, hookFiles: err.hookFiles }
            };
          }
          throw err;
        }
      }
      case "/api/plugins/remove": {
        const name = String(payload.name ?? "").trim();
        const pluginPath = typeof payload.path === "string" ? payload.path : void 0;
        if (!name) {
          return { status: 400, body: { error: "Missing plugin name" } };
        }
        await removePlugin({
          name,
          pluginPath,
          liftHome: paths.liftHome
        });
        return { status: 200, body: { ok: true } };
      }
      case "/api/skills/install": {
        const source = String(payload.source ?? "").trim();
        if (!source) return { status: 400, body: { error: "Missing skill repository" } };
        const projectParam = typeof payload.project === "string" ? payload.project : null;
        const hasProject = Boolean(projectParam && projectParam !== "global");
        const scope = payload.scope === "project" && hasProject ? "project" : "global";
        const targetRoot = scope === "project" ? join15(resolve9(projectParam), ".agents", "skills") : join15(paths.geminiHome, "config", "skills");
        const installed = await installSkillFromGitHub({
          source,
          targetRoot,
          scope
        });
        return { status: 200, body: { ok: true, skill: installed } };
      }
      case "/api/mcps/toggle": {
        const name = String(payload.name ?? "");
        const enable = Boolean(payload.enable);
        const configPath = typeof payload.configPath === "string" && payload.configPath.trim().length > 0 ? payload.configPath.trim() : paths.mcpConfigPath;
        if (!name) return { status: 400, body: { error: "Missing MCP name" } };
        await toggleMcpServer(configPath, paths.liftHome, name, enable);
        return { status: 200, body: { ok: true } };
      }
      case "/api/mcps/add": {
        const name = String(payload.name ?? "").trim();
        if (!name) return { status: 400, body: { error: "Missing MCP name" } };
        const projectParam = typeof payload.project === "string" ? payload.project : null;
        const hasProject = Boolean(projectParam && projectParam !== "global");
        const scope = payload.scope === "project" && hasProject ? "project" : "global";
        const configPath = scope === "project" ? await ensureLocalMcpsPluginConfig(projectParam) : paths.mcpConfigPath;
        const transport = payload.transport ?? (payload.url ? "http" : "stdio");
        const entry = {
          name,
          scope,
          transport,
          command: typeof payload.command === "string" && payload.command.trim() ? payload.command.trim() : void 0,
          args: Array.isArray(payload.args) ? payload.args.map(String) : void 0,
          url: typeof payload.url === "string" && payload.url.trim() ? payload.url.trim() : void 0
        };
        const env = payload.env && typeof payload.env === "object" ? payload.env : void 0;
        const result = await upsertMcpServer(configPath, entry, env);
        if (result.conflict) {
          return { status: 409, body: { error: `MCP "${name}" already exists with a different definition` } };
        }
        return { status: 200, body: { ok: true } };
      }
      case "/api/mcps/remove": {
        const name = String(payload.name ?? "").trim();
        const configPath = typeof payload.configPath === "string" && payload.configPath.trim().length > 0 ? payload.configPath.trim() : paths.mcpConfigPath;
        if (!name) return { status: 400, body: { error: "Missing MCP name" } };
        await removeMcpServer(configPath, paths.liftHome, name);
        return { status: 200, body: { ok: true } };
      }
      case "/api/skills/move": {
        const name = validateSkillName(String(payload.name ?? ""));
        const sourcePath = String(payload.path ?? "").trim();
        const toScope = payload.toScope === "project" ? "project" : "global";
        const projectParam = typeof payload.project === "string" ? payload.project : null;
        if (!sourcePath) return { status: 400, body: { error: "Missing skill path" } };
        if (toScope === "project" && (!projectParam || projectParam === "global")) {
          return { status: 400, body: { error: "Project is required to move to project scope" } };
        }
        const targetRoot = toScope === "project" && projectParam ? join15(resolve9(projectParam), ".agents", "skills") : join15(paths.geminiHome, "config", "skills");
        const result = await moveSkill({ name, sourcePath, targetRoot });
        return { status: 200, body: { ok: true, path: result.path } };
      }
      case "/api/plugins/move": {
        const name = String(payload.name ?? "").trim();
        const sourcePath = String(payload.path ?? "").trim();
        const toScope = payload.toScope === "project" ? "project" : "global";
        const projectParam = typeof payload.project === "string" ? payload.project : null;
        if (!name || !sourcePath) {
          return { status: 400, body: { error: "Missing plugin name or path" } };
        }
        if (toScope === "project" && (!projectParam || projectParam === "global")) {
          return { status: 400, body: { error: "Project is required to move to project scope" } };
        }
        const targetRoot = toScope === "project" && projectParam ? join15(resolve9(projectParam), ".agents", "plugins") : join15(paths.geminiHome, "config", "plugins");
        const result = await movePlugin({ name, sourcePath, targetRoot });
        return { status: 200, body: { ok: true, path: result.path } };
      }
      case "/api/mcps/move": {
        const name = String(payload.name ?? "").trim();
        const sourceConfigPath = String(payload.configPath ?? "").trim();
        const toScope = payload.toScope === "project" ? "project" : "global";
        const projectParam = typeof payload.project === "string" ? payload.project : null;
        if (!name || !sourceConfigPath) {
          return { status: 400, body: { error: "Missing MCP name or configPath" } };
        }
        if (toScope === "project" && (!projectParam || projectParam === "global")) {
          return { status: 400, body: { error: "Project is required to move to project scope" } };
        }
        const targetConfigPath = toScope === "project" && projectParam ? await ensureLocalMcpsPluginConfig(projectParam) : paths.mcpConfigPath;
        await moveMcpServer({ name, sourceConfigPath, targetConfigPath });
        if (toScope === "global" && projectParam) {
          const localMcpsConfig = join15(resolve9(projectParam), ".agents", "plugins", "local-mcps", "mcp_config.json");
          if (normalizePath(sourceConfigPath) === normalizePath(localMcpsConfig)) {
            const remaining = await readMcpConfig(sourceConfigPath).catch(() => ({}));
            if (Object.keys(remaining).length === 0) {
              await rm5(dirname10(localMcpsConfig), { recursive: true, force: true });
            }
          }
        }
        return { status: 200, body: { ok: true, configPath: targetConfigPath } };
      }
      case "/api/marketplace/search": {
        const result = await searchMarketplace({
          query: typeof payload.query === "string" ? payload.query : "",
          category: payload.category ?? "all",
          registryUrl: typeof payload.registryUrl === "string" ? payload.registryUrl : void 0
        });
        return { status: 200, body: result };
      }
      case "/api/command/run": {
        const command = String(payload.command ?? "");
        const project = typeof payload.project === "string" ? payload.project : null;
        const effectiveCaller = caller ?? { source: "sidecar" };
        const result = await executeLiftCommand({
          command,
          project,
          caller: effectiveCaller,
          dispatch: (nextPath, nextPayload) => dispatchApi(nextPath, nextPayload ?? {}, acceptLanguage, effectiveCaller)
        });
        return { status: 200, body: result };
      }
      case "/api/commands/drop-install": {
        const rawFiles = Array.isArray(payload.files) ? payload.files : [];
        if (rawFiles.length === 0) {
          return { status: 400, body: { error: "No files provided" } };
        }
        const project = typeof payload.project === "string" && payload.project.trim() ? payload.project.trim() : null;
        const scope = payload.scope === "project" && project ? "project" : "global";
        const confirmLargeFile = Boolean(payload.confirmLargeFile);
        const LARGE_FILE_BYTES = 512 * 1024;
        const LARGE_FILE_TOKENS = 5e3;
        const parsedFiles = rawFiles.map((f) => {
          const item = f ?? {};
          const name = String(item.name ?? "file");
          const content = String(item.content ?? "");
          const sizeBytes = typeof item.sizeBytes === "number" ? item.sizeBytes : Buffer.byteLength(content, "utf8");
          const estimatedTokens = estimateTokens(content);
          return { name, content, sizeBytes, estimatedTokens };
        });
        const largeFiles = parsedFiles.filter(
          (f) => f.sizeBytes > LARGE_FILE_BYTES || f.estimatedTokens > LARGE_FILE_TOKENS
        );
        if (largeFiles.length > 0 && !confirmLargeFile) {
          return {
            status: 200,
            body: {
              ok: false,
              needsConfirm: true,
              largeFiles: largeFiles.map((f) => ({
                name: f.name,
                sizeBytes: f.sizeBytes,
                estimatedTokens: f.estimatedTokens
              }))
            }
          };
        }
        const installed = [];
        for (const file of parsedFiles) {
          const lower = file.name.toLowerCase();
          if (lower === "skill.md" || lower.endsWith(".md")) {
            const fm = parseSkillFrontmatter(file.content);
            const fallbackName = file.name.replace(/\.md$/i, "") || "dropped-skill";
            const skillName = validateSkillName(fm.name?.trim() || fallbackName);
            const skillsRoot = scope === "project" && project ? join15(resolve9(project), ".agents", "skills") : join15(paths.geminiHome, "config", "skills");
            const targetDir = join15(skillsRoot, skillName);
            const targetFile = join15(targetDir, "SKILL.md");
            assertSafeWriteDestination(targetFile, [skillsRoot]);
            await mkdir8(targetDir, { recursive: true });
            assertSafeWriteDestination(targetFile, [skillsRoot]);
            await writeFile10(targetFile, file.content, "utf8");
            installed.push({ kind: "skill", name: skillName, scope });
            continue;
          }
          if (lower.endsWith(".json")) {
            let json;
            try {
              json = JSON.parse(file.content);
            } catch {
              return {
                status: 400,
                body: { error: `Invalid JSON in ${file.name}` }
              };
            }
            if (json.mcpServers && typeof json.mcpServers === "object" && !Array.isArray(json.mcpServers)) {
              let targetConfigPath;
              if (scope === "project" && project) {
                const pluginsAllowedRoot = join15(resolve9(project), ".agents", "plugins");
                const localMcpsDir = join15(pluginsAllowedRoot, "local-mcps");
                const localMcpsConfig = join15(localMcpsDir, "mcp_config.json");
                assertSafeWriteDestination(localMcpsDir, [pluginsAllowedRoot]);
                assertSafeWriteDestination(localMcpsConfig, [pluginsAllowedRoot]);
                targetConfigPath = await ensureLocalMcpsPluginConfig(project);
                assertSafeWriteDestination(targetConfigPath, [pluginsAllowedRoot]);
              } else {
                targetConfigPath = paths.mcpConfigPath;
                assertSafeWriteDestination(targetConfigPath, [dirname10(paths.mcpConfigPath)]);
              }
              for (const [srvName, srvDef] of Object.entries(json.mcpServers)) {
                await upsertMcpServer(
                  targetConfigPath,
                  {
                    name: srvName,
                    scope,
                    transport: inferTransport3(srvDef),
                    command: srvDef.command,
                    args: srvDef.args,
                    url: srvDef.url ?? srvDef.serverUrl,
                    envKeys: srvDef.env ? Object.keys(srvDef.env) : void 0
                  },
                  srvDef.env
                );
                installed.push({ kind: "mcp", name: srvName, scope });
              }
              continue;
            }
            if (typeof json.name === "string" && json.name.trim()) {
              const pluginName = validateSkillName(json.name.trim());
              const pluginsRoot = scope === "project" && project ? join15(resolve9(project), ".agents", "plugins") : join15(paths.geminiHome, "config", "plugins");
              const pluginDir = join15(pluginsRoot, pluginName);
              const pluginJsonPath = join15(pluginDir, "plugin.json");
              assertSafeWriteDestination(pluginJsonPath, [pluginsRoot]);
              await mkdir8(pluginDir, { recursive: true });
              assertSafeWriteDestination(pluginJsonPath, [pluginsRoot]);
              await writeFile10(pluginJsonPath, file.content, "utf8");
              installed.push({ kind: "plugin", name: pluginName, scope });
              continue;
            }
          }
          return {
            status: 400,
            body: { error: `Unsupported file type for auto-install: ${file.name}` }
          };
        }
        return { status: 200, body: { ok: true, installed } };
      }
      case "/api/mcps/secrets": {
        const env = payload.env ?? {};
        const projectParam = typeof payload.project === "string" ? payload.project : null;
        const projectKey = projectParam && projectParam !== "global" ? resolve9(projectParam) : "global";
        await writeLocalSecrets(paths.liftHome, projectKey, env);
        return { status: 200, body: { ok: true } };
      }
      case "/api/bundle/export": {
        const projectParam = String(payload.project ?? "");
        if (!projectParam || projectParam === "global") {
          return { status: 400, body: { error: "Missing project directory" } };
        }
        const bundle = await exportProjectToBundle({
          projectDir: resolve9(projectParam),
          geminiHome: paths.geminiHome,
          mcpConfigPath: paths.mcpConfigPath,
          pluginsRoot: paths.pluginsRoot,
          name: typeof payload.name === "string" ? payload.name : void 0
        });
        return { status: 200, body: { ok: true, bundle } };
      }
      case "/api/bundle/sync": {
        const projectParam = String(payload.project ?? "");
        if (!projectParam || projectParam === "global") {
          return { status: 400, body: { error: "Missing project directory" } };
        }
        const report = await syncProject({
          projectDir: resolve9(projectParam),
          geminiHome: paths.geminiHome,
          mcpConfigPath: paths.mcpConfigPath,
          liftHome: paths.liftHome,
          pluginsRoot: paths.pluginsRoot,
          additive: Boolean(payload.additive),
          allowMissingEnv: payload.allowMissingEnv !== false,
          isTTY: false
        });
        return { status: 200, body: { ok: report.ok, report } };
      }
      case "/api/plugins/unblock-global": {
        const name = String(payload.name ?? "").trim();
        if (!name) {
          return { status: 400, body: { error: "Missing plugin name" } };
        }
        const res = await unblockPluginInGlobalConfig(paths.geminiHome, name);
        return { status: 200, body: { ok: true, ...res } };
      }
      case "/api/projects/sync-from-main": {
        const projectParam = String(payload.project ?? "").trim();
        if (!projectParam || projectParam === "global") {
          return { status: 400, body: { error: "Missing project directory" } };
        }
        const resolvedProject = resolve9(projectParam);
        const wt = await detectGitWorktree(resolvedProject);
        if (!wt.isWorktree || !wt.mainRepoPath) {
          return { status: 400, body: { error: "Target project is not a linked git worktree" } };
        }
        const sourceAgentsDir = join15(wt.mainRepoPath, ".agents");
        const report = await syncAgentsDirectory({
          sourceAgentsDir,
          targetProjectDir: resolvedProject,
          sourceProjectDir: wt.mainRepoPath,
          overwrite: Boolean(payload.overwrite),
          dryRun: Boolean(payload.dryRun),
          geminiHome: paths.geminiHome,
          unblockGlobal: Boolean(payload.unblockGlobal)
        });
        return {
          status: 200,
          body: { ok: report.ok, mainRepoPath: wt.mainRepoPath, report }
        };
      }
      case "/api/profiles/save": {
        const rawName = String(payload.name ?? payload.projectName ?? "").trim();
        const sanitizedName = rawName.replace(/\.\./g, "-").replace(/[\s/\\:*?"<>|]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").trim();
        const name = sanitizedName;
        if (!name) return { status: 400, body: { error: "Missing profile name" } };
        const projectParam = typeof payload.project === "string" ? payload.project : null;
        const rawDesc = typeof payload.description === "string" ? payload.description.trim() : "";
        let profile;
        if (projectParam && projectParam !== "global") {
          const resolvedProject = resolve9(projectParam);
          const snap = await snapshotProjectAgentsToProfile({
            projectDir: resolvedProject,
            liftHome: paths.liftHome,
            profileName: name
          });
          profile = {
            name,
            ...rawDesc ? { description: rawDesc } : {},
            sourceProjectDir: resolvedProject,
            ...snap.hasMaskedSecrets ? { hasMaskedSecrets: true } : {},
            skills: snap.skills,
            plugins: snap.plugins,
            mcps: snap.mcps
          };
        } else {
          profile = {
            name,
            ...rawDesc ? { description: rawDesc } : {},
            skills: [],
            plugins: [],
            mcps: []
          };
        }
        await saveProfile(paths.liftHome, profile);
        return { status: 200, body: { ok: true, profile } };
      }
      case "/api/profiles/apply": {
        const name = String(payload.name ?? "").trim();
        const projectParam = String(payload.project ?? "");
        if (!name || !projectParam || projectParam === "global") {
          return { status: 400, body: { error: "Missing profile name or project" } };
        }
        const resolvedProject = resolve9(projectParam);
        const profile = await loadProfile(paths.liftHome, name);
        const existingBundle = await readBundle(resolvedProject).catch(() => null);
        const bundle = {
          version: 1,
          ...existingBundle?.name ? { name: existingBundle.name } : {},
          appliedProfile: profile.name,
          skills: profile.skills,
          plugins: profile.plugins,
          mcps: profile.mcps
        };
        const dryRun = Boolean(payload.dryRun);
        if (!dryRun) {
          await writeBundle(resolvedProject, bundle);
        }
        const snapshotDir = getProfileSnapshotDir(paths.liftHome, profile.name);
        const report = await syncAgentsDirectory({
          sourceAgentsDir: snapshotDir,
          targetProjectDir: resolvedProject,
          sourceProjectDir: profile.sourceProjectDir,
          overwrite: Boolean(payload.overwrite),
          dryRun,
          geminiHome: paths.geminiHome,
          unblockGlobal: Boolean(payload.unblockGlobal)
        });
        return { status: 200, body: { ok: report.ok, bundle, report } };
      }
      case "/api/profiles/delete": {
        const name = String(payload.name ?? "").trim();
        if (!name) {
          return { status: 400, body: { error: "Missing profile name" } };
        }
        const res = await deleteProfile(paths.liftHome, name);
        return { status: 200, body: { ok: true, deleted: res.deleted } };
      }
      case "/api/switcher/state":
      case "/api/switcher/toggle":
      case "/api/switcher/apply-default":
      case "/api/switcher/reset-default": {
        const projectId = String(payload.projectId ?? payload.project ?? "global").trim() || "global";
        const policyPath = join15(paths.liftHome, "policy-state.json");
        let conversationId = null;
        if (pathname === "/api/switcher/state") {
          const trustedConv = caller?.trustedConversationId ? validateConversationId(caller.trustedConversationId.trim()) : null;
          const payloadConv = typeof payload.conversationId === "string" && payload.conversationId.trim() ? validateConversationId(payload.conversationId.trim()) : null;
          conversationId = trustedConv ?? payloadConv;
        } else {
          const convAuth = resolveSwitcherMutationConversationId(payload, caller);
          if (!convAuth.ok) {
            return { status: convAuth.status, body: { error: convAuth.error } };
          }
          conversationId = convAuth.conversationId;
        }
        let state = loadPolicyState(policyPath);
        if (pathname === "/api/switcher/toggle") {
          const kind = String(payload.kind ?? "");
          let id = String(payload.id ?? "").trim();
          let value = String(payload.value ?? "").trim();
          if (!id && typeof payload.name === "string" && payload.name.trim()) {
            const rawName = payload.name.trim();
            id = kind === "skill" && !rawName.includes(":") ? `global:${rawName}` : rawName;
          }
          if (!value && typeof payload.enabled === "boolean") {
            value = payload.enabled ? kind === "skill" ? "auto" : "on" : "off";
          }
          if (!id || !value || kind !== "skill" && kind !== "plugin" && kind !== "mcp") {
            return { status: 400, body: { error: "Invalid toggle payload (requires kind, id, value)" } };
          }
          state = updatePolicyState(
            (s) => {
              const updated = setTargetItemState(
                s,
                { projectId, conversationId },
                { kind, id, value }
              );
              return { state: updated, result: updated };
            },
            policyPath
          );
        } else if (pathname === "/api/switcher/apply-default") {
          state = updatePolicyState(
            (s) => {
              const updated = applyConversationToProjectDefault(s, projectId, conversationId);
              return { state: updated, result: updated };
            },
            policyPath
          );
        } else if (pathname === "/api/switcher/reset-default") {
          state = updatePolicyState(
            (s) => {
              const updated = resetConversationToProjectDefault(s, projectId, conversationId);
              return { state: updated, result: updated };
            },
            policyPath
          );
        }
        let rawInv;
        let skillMeta = /* @__PURE__ */ new Map();
        let pluginMeta = /* @__PURE__ */ new Map();
        let mcpMeta = /* @__PURE__ */ new Map();
        if (payload.inventory && typeof payload.inventory === "object") {
          rawInv = payload.inventory;
          for (const sk of rawInv.skills ?? []) {
            const scope = sk.id.startsWith("project:") ? "project" : "global";
            const name = sk.id.replace(/^(project|global):/, "");
            skillMeta.set(sk.id, { name, scope, tokens: 0 });
          }
          for (const pl of rawInv.plugins ?? []) {
            pluginMeta.set(pl.id, { name: pl.id });
          }
          for (const mc of rawInv.mcps ?? []) {
            mcpMeta.set(mc.id, { name: mc.id, tokens: 0 });
          }
        } else {
          const resData = await dispatchApi("/api/resources", {
            project: typeof payload.project === "string" ? payload.project : null,
            projectId: projectId !== "global" ? projectId : null
          });
          const resBody = resData.body ?? {};
          const invSkills = [];
          for (const s of resBody.skills ?? []) {
            const id = `${s.scope}:${s.name}`;
            const defaultState = !s.enabled ? "off" : s.invocationMode === "manual" ? "manual" : "auto";
            invSkills.push({ id, defaultState });
            skillMeta.set(id, {
              name: s.name,
              scope: s.scope,
              tokens: s.estimatedTokens ?? 0,
              ...s.pluginName ? { pluginId: s.pluginName } : {}
            });
          }
          const invPlugins = [];
          for (const p of resBody.plugins ?? []) {
            invPlugins.push({ id: p.name, defaultState: p.enabled ? "on" : "off" });
            pluginMeta.set(p.name, { name: p.name });
          }
          const invMcps = [];
          for (const m of resBody.mcps ?? []) {
            invMcps.push({ id: m.name, defaultState: m.enabled ? "on" : "off" });
            mcpMeta.set(m.name, {
              name: m.name,
              tokens: m.estimatedTokens ?? 0,
              ...m.pluginName ? { pluginId: m.pluginName } : {}
            });
          }
          rawInv = { skills: invSkills, plugins: invPlugins, mcps: invMcps };
        }
        const effective = resolveEffectivePolicy(state, projectId, conversationId, rawInv);
        let budgetTokens = 0;
        const allSkills = Object.entries(effective.skills).map(([id, st]) => {
          const meta = skillMeta.get(id) ?? {
            name: id.replace(/^(project|global):/, ""),
            scope: id.startsWith("project:") ? "project" : "global",
            tokens: 0
          };
          const pluginOff = meta.pluginId && effective.plugins[meta.pluginId] === "off";
          const effectiveState = pluginOff ? "off" : st;
          if (effectiveState === "auto") {
            budgetTokens += meta.tokens;
          }
          return {
            id,
            name: meta.name,
            scope: meta.scope,
            state: effectiveState,
            tokens: meta.tokens,
            ...meta.pluginId ? { pluginId: meta.pluginId } : {}
          };
        });
        const allMcps = Object.entries(effective.mcps).map(([id, st]) => {
          const meta = mcpMeta.get(id) ?? { name: id, tokens: 0 };
          const pluginOff = meta.pluginId && effective.plugins[meta.pluginId] === "off";
          const effectiveState = pluginOff ? "off" : st;
          if (effectiveState === "on") {
            budgetTokens += meta.tokens;
          }
          return {
            id,
            name: meta.name,
            state: effectiveState,
            tokens: meta.tokens,
            ...meta.pluginId ? { pluginId: meta.pluginId } : {}
          };
        });
        const plugins = Object.entries(effective.plugins).map(([id, st]) => {
          const meta = pluginMeta.get(id) ?? { name: id };
          return {
            id,
            name: meta.name,
            state: st,
            bundledSkills: allSkills.filter((s) => s.pluginId === id),
            bundledMcps: allMcps.filter((m) => m.pluginId === id)
          };
        });
        const standaloneSkills = allSkills.filter((s) => !s.pluginId);
        const standaloneMcps = allMcps.filter((m) => !m.pluginId);
        const settings = pathname === "/api/switcher/state" ? await readLiftSettings(paths.liftHome) : void 0;
        return {
          status: 200,
          body: {
            ok: true,
            projectId,
            conversationId,
            effective,
            isDirty: effective.isDirty,
            budgetTokens,
            budgetCap: 2e4,
            skills: standaloneSkills,
            plugins,
            mcps: standaloneMcps,
            ...settings ? { autoOpenOnNewChat: settings.autoOpenOnNewChat ?? true } : {}
          }
        };
      }
      case "/api/migration/scan": {
        const projectId = String(payload.projectId ?? payload.project ?? "").trim();
        const projectDir = String(payload.projectDir ?? payload.project ?? "").trim();
        if (!projectId || !projectDir) {
          return { status: 400, body: { error: "Missing projectId or projectDir" } };
        }
        const scan = scanLegacyProjectAssets(projectId, resolve9(projectDir), join15(paths.geminiHome, "config"));
        return { status: 200, body: { ok: true, scan } };
      }
      case "/api/migration/apply": {
        const projectId = String(payload.projectId ?? payload.project ?? "").trim();
        const projectDir = String(payload.projectDir ?? payload.project ?? "").trim();
        if (!projectId || !projectDir) {
          return { status: 400, body: { error: "Missing projectId or projectDir" } };
        }
        const conflictStrategy = payload.conflictStrategy === "overwrite" ? "overwrite" : "skip";
        const result = migrateProjectAssetsToGlobal(projectId, resolve9(projectDir), {
          globalConfigDir: join15(paths.geminiHome, "config"),
          statePath: join15(paths.liftHome, "policy-state.json"),
          backupRoot: join15(paths.liftHome, "backups"),
          conflictStrategy
        });
        return { status: 200, body: { ok: result.errors.length === 0, result } };
      }
      case "/api/migration/rollback": {
        const backupPath = String(payload.backupPath ?? "").trim();
        if (!backupPath) {
          return { status: 400, body: { error: "Missing backupPath" } };
        }
        const res = rollbackMigration(backupPath);
        return { status: res.restored ? 200 : 400, body: { ok: res.restored, ...res } };
      }
      case "/api/cdp/status": {
        const settings = await readLiftSettings(paths.liftHome);
        const enabled = Boolean(settings.cdpEnabled);
        const port = settings.cdpPort ?? 9222;
        const runtimeEnv = detectRuntimeEnvironment();
        if (!runtimeEnv.cdpProbeSupported) {
          return {
            status: 200,
            body: {
              ok: true,
              enabled,
              port,
              autoOpenOnNewChat: settings.autoOpenOnNewChat ?? true,
              status: enabled ? "unavailable" : "disabled",
              injected: false
            }
          };
        }
        const bridgeState = await syncTopbarBridge(settings);
        return {
          status: 200,
          body: {
            ok: true,
            enabled,
            port,
            ...bridgeState.activePort ? { activePort: bridgeState.activePort } : {},
            autoOpenOnNewChat: settings.autoOpenOnNewChat ?? true,
            status: bridgeState.status,
            injected: Boolean(bridgeState.injected),
            ...bridgeState.lastError ? { lastError: bridgeState.lastError } : {}
          }
        };
      }
      case "/api/cdp/provision": {
        const runtimeEnv = detectRuntimeEnvironment();
        if (!runtimeEnv.cdpProvisionSupported) {
          return {
            status: 400,
            body: {
              ok: false,
              error: runtimeEnv.isRemoteSsh ? "CDP provisioning is not supported in Remote SSH environments" : "CDP provisioning is not supported in WSL environments",
              runtimeEnvironment: runtimeEnv
            }
          };
        }
        const enable = payload.enable !== false;
        const result = await provisionCdpLaunch({ enable });
        const settings = await writeLiftSettings(paths.liftHome, { cdpEnabled: enable });
        const bridgeState = await syncTopbarBridge(settings).catch(() => ({
          status: enable ? "unavailable" : "disabled",
          port: settings.cdpPort ?? 9222,
          injected: false
        }));
        return {
          status: 200,
          body: {
            ...result,
            settings,
            status: bridgeState.status,
            ..."activePort" in bridgeState && bridgeState.activePort ? { activePort: bridgeState.activePort } : {}
          }
        };
      }
      case "/api/telemetry/conversation": {
        const rawTrusted = caller?.trustedConversationId;
        const rawId = typeof rawTrusted === "string" && rawTrusted.trim().length > 0 ? rawTrusted.trim() : typeof payload.conversationId === "string" ? payload.conversationId.trim() : "";
        const validId = validateConversationId(rawId);
        if (!validId) {
          return {
            status: 400,
            body: { error: "Invalid or missing conversationId" }
          };
        }
        const appDataDir = process.env.LIFT_APPDATA_DIR?.trim() || join15(paths.geminiHome, "antigravity");
        const telemetry = await readConversationTelemetry({
          conversationId: validId,
          geminiHome: paths.geminiHome,
          appDataDir
        });
        return {
          status: 200,
          body: {
            ok: true,
            ...telemetry
          }
        };
      }
      case "/api/revision": {
        const projectParam = typeof payload.project === "string" && payload.project.trim().length > 0 && payload.project.trim() !== "global" ? payload.project.trim() : Array.isArray(payload.projectPaths) && typeof payload.projectPaths[0] === "string" && payload.projectPaths[0].trim().length > 0 ? payload.projectPaths[0].trim() : void 0;
        const clientRevision = typeof payload.revision === "string" ? payload.revision.trim() : void 0;
        const revision = await computeBackendRevision(paths, projectParam);
        const unchanged = Boolean(clientRevision && clientRevision === revision);
        return {
          status: 200,
          body: {
            revision,
            unchanged
          }
        };
      }
      case "/api/cdp/guide": {
        const settings = await readLiftSettings(paths.liftHome);
        const port = settings.cdpPort ?? 9222;
        const flag = `--remote-debugging-port=${port} --remote-allow-origins=http://127.0.0.1`;
        const launchCommand = process.platform === "darwin" ? `open -a Antigravity --args ${flag}` : process.platform === "win32" ? `Antigravity.exe ${flag}` : `antigravity ${flag}`;
        return {
          status: 200,
          body: {
            ok: true,
            port,
            flag,
            launchCommand,
            securityWarning: "Enabling Electron CDP binds a local debugging port on 127.0.0.1. Any local process running as your user can inspect or control the Antigravity window while this flag is active. Opt-in only."
          }
        };
      }
      default:
        return { status: 404, body: { error: `Unknown API route: ${pathname}` } };
    }
  } catch (err) {
    return {
      status: 500,
      body: { error: err instanceof Error ? err.message : String(err) }
    };
  }
}
export {
  computeBackendRevision,
  dispatchApi,
  initBackgroundServices,
  validateLocalRequestAuth
};

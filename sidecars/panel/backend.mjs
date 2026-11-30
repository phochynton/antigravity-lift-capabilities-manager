// sidecars/panel/src/backend.ts
import { existsSync } from "node:fs";
import { mkdir as mkdir5, readdir as readdir4, readFile as readFile6, stat as stat5, writeFile as writeFile5 } from "node:fs/promises";
import { homedir as homedir4 } from "node:os";
import { dirname as dirname5, join as join7, resolve as resolve5 } from "node:path";

// src/core/bundle.ts
import { mkdir as mkdir4, readFile as readFile5, rename as rename4, stat as stat3, unlink as unlink3, writeFile as writeFile4 } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { dirname as dirname4, isAbsolute, join as join5, resolve as resolve3, sep } from "node:path";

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
async function upsertMcpServer(configPath, entry, envValues) {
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
    await atomicWriteJson(stashPath, { name, server: activeServer });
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
  const parsed = await readParsedMcpFile(configPath);
  parsed.servers[name] = serverToRestore;
  await writeMcpFile(configPath, parsed, parsed.servers);
  await unlink(stashPath);
}
function resolveMcpConfigPaths(geminiHome, projectDir) {
  const paths = [];
  if (projectDir) {
    paths.push(join(projectDir, ".agents", "mcp_config.json"));
    paths.push(join(projectDir, ".mcp.json"));
  }
  paths.push(join(geminiHome, "antigravity", "mcp_config.json"));
  paths.push(join(geminiHome, "antigravity-cli", "mcp_config.json"));
  paths.push(join(geminiHome, "config", "mcp_config.json"));
  paths.push(join(geminiHome, "mcp_config.json"));
  return paths;
}
async function readMergedMcpConfig(paths) {
  const merged = {};
  for (const configPath of [...paths].reverse()) {
    try {
      const entries = await readMcpConfig(configPath);
      Object.assign(merged, entries);
    } catch {
    }
  }
  return merged;
}

// src/core/plugins.ts
import { readdir, readFile as readFile2, stat } from "node:fs/promises";
import { join as join2 } from "node:path";
var DEFAULT_PLUGINS_ROOT = "/opt/antigravity/plugins";
function isEnoent2(err) {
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
    const raw = await readFile2(join2(pluginDir, "plugin.json"), "utf8");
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
  const skillsDir = join2(pluginDir, "skills");
  let entries;
  try {
    entries = await readdir(skillsDir);
  } catch (err) {
    if (isEnoent2(err)) {
      return [];
    }
    throw err;
  }
  const skills = [];
  for (const entry of entries) {
    if (entry.startsWith(".")) {
      continue;
    }
    if (await isDirectory(join2(skillsDir, entry))) {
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
    if (isEnoent2(err)) {
      return [];
    }
    throw err;
  }
  const plugins = [];
  for (const entry of entries.sort()) {
    if (entry.startsWith(".")) {
      continue;
    }
    const pluginPath = join2(pluginsRoot, entry);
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
async function resolvePluginRoots(opts) {
  const roots = [];
  if (opts.envPluginsRoot?.trim()) {
    roots.push(opts.envPluginsRoot.trim());
  }
  if (opts.projectDir) {
    roots.push(join2(opts.projectDir, ".agents", "plugins"));
    roots.push(...await readPluginsJsonEntries(join2(opts.projectDir, ".agents", "plugins.json")));
  }
  roots.push(join2(opts.geminiHome, "config", "plugins"));
  roots.push(...await readPluginsJsonEntries(join2(opts.geminiHome, "config", "plugins.json")));
  roots.push(join2(opts.geminiHome, "plugins"));
  roots.push(DEFAULT_PLUGINS_ROOT);
  return Array.from(new Set(roots));
}
async function scanPluginsFromRoots(roots) {
  const seen = /* @__PURE__ */ new Set();
  const all = [];
  for (const root of roots) {
    const found = await scanPlugins(root);
    for (const plugin of found) {
      if (!seen.has(plugin.name)) {
        seen.add(plugin.name);
        all.push(plugin);
      }
    }
  }
  return all.sort((a, b) => a.name.localeCompare(b.name));
}
function verifyRequiredPlugins(required, installed) {
  const installedNames = new Set(installed.map((p) => p.name));
  const missing = required.filter((entry) => entry.required && !installedNames.has(entry.name)).map((entry) => entry.name);
  return {
    ok: missing.length === 0,
    missing
  };
}

// src/core/skills.ts
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { cp, mkdir as mkdir2, mkdtemp, readdir as readdir2, readFile as readFile3, rename as rename2, rm, stat as stat2, writeFile as writeFile2 } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname as dirname2, join as join3, resolve } from "node:path";
var DEFAULT_BUILTIN_SKILLS_ROOT = "/opt/antigravity/builtin/skills";
var SKILL_MD = "SKILL.md";
function isEnoent3(err) {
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
    if (isEnoent3(err)) {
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
    if (isEnoent3(err)) {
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
    if (isEnoent3(err)) {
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
function getProjectStashKey(projectDir) {
  const resolved = resolve(projectDir);
  return createHash("sha256").update(resolved).digest("hex").slice(0, 16);
}
function getSkillStashRoot(liftHome, scope, projectDir) {
  const base = join3(liftHome, "disabled", "skills");
  if (scope === "global") {
    return join3(base, "global");
  }
  if (!projectDir) {
    throw new Error("projectDir is required for project-scoped skill stash");
  }
  return join3(base, "projects", getProjectStashKey(projectDir));
}
function getSkillStashPath(opts) {
  const safeName = validateSkillName(opts.name);
  return join3(getSkillStashRoot(opts.liftHome, opts.scope, opts.projectDir), safeName);
}
async function assertValidSkillDir(sourceDir) {
  if (!await isDirectory2(sourceDir)) {
    throw new Error(`Skill source directory does not exist: ${sourceDir}`);
  }
  const skillMdPath = join3(sourceDir, SKILL_MD);
  if (!await isFile(skillMdPath)) {
    throw new Error(`Missing ${SKILL_MD} in skill directory: ${sourceDir}`);
  }
}
async function moveDir(src, dest) {
  await mkdir2(dirname2(dest), { recursive: true });
  try {
    await rename2(src, dest);
  } catch (err) {
    if (!isExdev(err)) {
      throw err;
    }
    await cp(src, dest, { recursive: true, force: true });
    await rm(src, { recursive: true, force: true });
  }
}
var defaultCommandRunner = (cmd, args, opts) => new Promise((resolvePromise) => {
  execFile(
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
  const resolved = resolve(opts.skillPath);
  if (resolved.startsWith("/opt/antigravity/builtin/") || resolved.startsWith("/opt/antigravity/plugins/")) {
    throw new Error("Cannot change invocation mode for read-only built-in or plugin skill");
  }
  const targetFile = resolved.endsWith(".md") ? resolved : join3(resolved, SKILL_MD);
  let raw;
  try {
    raw = await readFile3(targetFile, "utf8");
  } catch (err) {
    if (isEnoent3(err)) {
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
  const dir = dirname2(targetFile);
  const tmpPath = join3(dir, `.tmp-skill-${process.pid}-${Date.now()}`);
  try {
    await writeFile2(tmpPath, finalContent, "utf8");
    await rename2(tmpPath, targetFile);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {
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
    if (isEnoent3(err)) {
      return [];
    }
    throw err;
  }
  const results = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) {
      continue;
    }
    const fullPath = join3(rootDir, entry.name);
    const dir = entry.isDirectory() || entry.isSymbolicLink() && await isDirectory2(fullPath);
    if (!dir) {
      continue;
    }
    const skillMdPath = join3(fullPath, SKILL_MD);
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
    const invocationMode = meta.origin === "builtin" || meta.origin === "plugin" ? "builtin" : parsed.disableModelInvocation ? "manual" : "auto";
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
    if (isEnoent3(err)) {
      return [];
    }
    throw err;
  }
  const results = [];
  for (const entry of entries) {
    if (!entry.name.endsWith(".md") || entry.name.startsWith(".")) {
      continue;
    }
    const fullPath = join3(rootDir, entry.name);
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
async function listSkills(opts) {
  const roots = [];
  if (opts.projectDir) {
    roots.push({ dir: join3(opts.projectDir, ".agents", "skills"), scope: "project", origin: "project" });
    roots.push({ dir: join3(opts.projectDir, ".gemini", "skills"), scope: "project", origin: "project" });
    roots.push({ dir: join3(opts.projectDir, ".agent", "skills"), scope: "project", origin: "project" });
  }
  roots.push({ dir: join3(opts.geminiHome, "antigravity", "skills"), scope: "global", origin: "global" });
  roots.push({ dir: join3(opts.geminiHome, "antigravity-cli", "skills"), scope: "global", origin: "global" });
  roots.push({ dir: join3(opts.geminiHome, "config", "skills"), scope: "global", origin: "global" });
  roots.push({ dir: join3(opts.geminiHome, "skills"), scope: "global", origin: "global" });
  if (opts.agentsHome) {
    roots.push({ dir: join3(opts.agentsHome, "skills"), scope: "global", origin: "global" });
  }
  const seenPaths = /* @__PURE__ */ new Set();
  const allSkills = [];
  for (const root of roots) {
    const resolvedRoot = resolve(root.dir);
    if (seenPaths.has(resolvedRoot)) {
      continue;
    }
    seenPaths.add(resolvedRoot);
    const skills = await scanSkillsRoot(root.dir, root.scope, {
      origin: root.origin,
      writable: true
    });
    allSkills.push(...skills);
  }
  return allSkills;
}
async function listAllCallableSkills(opts) {
  const baseSkills = await listSkills({
    projectDir: opts.projectDir,
    geminiHome: opts.geminiHome,
    agentsHome: opts.agentsHome
  });
  const all = [...baseSkills];
  const seenPaths = new Set(baseSkills.map((s) => resolve(s.path)));
  if (opts.projectDir) {
    const workflowDirs = [
      join3(opts.projectDir, ".agents", "workflows"),
      join3(opts.projectDir, ".agent", "workflows")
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
  const builtinRoot = opts.builtinSkillsRoot ?? DEFAULT_BUILTIN_SKILLS_ROOT;
  const builtinSkills = await scanSkillsRoot(builtinRoot, "global", {
    origin: "builtin",
    writable: false
  });
  for (const bs of builtinSkills) {
    const key = resolve(bs.path);
    if (!seenPaths.has(key)) {
      seenPaths.add(key);
      all.push(bs);
    }
  }
  const pluginRoots = opts.pluginsRoots ?? (opts.pluginsRoot ? [opts.pluginsRoot] : []);
  for (const pRoot of pluginRoots) {
    let pluginEntries = [];
    try {
      pluginEntries = await readdir2(pRoot);
    } catch {
      pluginEntries = [];
    }
    for (const pluginName of pluginEntries.sort()) {
      if (pluginName.startsWith(".")) continue;
      const pluginSkillsDir = join3(pRoot, pluginName, "skills");
      const pluginSkills = await scanSkillsRoot(pluginSkillsDir, "global", {
        origin: "plugin",
        writable: false,
        pluginName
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
async function installSkillFromLocal(opts) {
  const sourceResolved = resolve(opts.sourceDir);
  await assertValidSkillDir(sourceResolved);
  const rawName = opts.name ?? basename(sourceResolved);
  const safeName = validateSkillName(rawName);
  const destDir = join3(opts.targetRoot, safeName);
  await mkdir2(opts.targetRoot, { recursive: true });
  if (resolve(destDir) !== sourceResolved) {
    await cp(sourceResolved, destDir, {
      recursive: true,
      force: true,
      filter: (src) => basename(src) !== ".git"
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
  const targetRoot = join3(opts.projectDir, ".gemini", "skills");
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
  const tmpBase = await mkdtemp(join3(tmpdir(), "lift-gh-skill-"));
  const cloneDir = join3(tmpBase, "repo");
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
      await rm(cloneDir, { recursive: true, force: true });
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
    const skillSourceDir = parsed.subpath ? join3(cloneDir, parsed.subpath) : cloneDir;
    return await installSkillFromLocal({
      sourceDir: skillSourceDir,
      targetRoot: opts.targetRoot,
      name: parsed.skillName,
      scope: opts.scope
    });
  } finally {
    await rm(tmpBase, { recursive: true, force: true });
  }
}
async function toggleSkill(opts) {
  const safeName = validateSkillName(opts.name);
  const activePath = join3(opts.activeRoot, safeName);
  const inferredProjectDir = opts.projectDir ?? (opts.scope === "project" ? resolve(opts.activeRoot, "..", "..") : void 0);
  const scope = opts.scope ?? (inferredProjectDir ? "project" : "global");
  const stashRoot = getSkillStashRoot(opts.liftHome, scope, inferredProjectDir);
  const stashPath = join3(stashRoot, safeName);
  const legacyStashPath = join3(opts.liftHome, "disabled", "skills", safeName);
  if (!opts.enable) {
    if (!await pathExists(activePath)) {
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
  if (!await pathExists(sourceStashPath)) {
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

// src/core/state.ts
import { chmod, mkdir as mkdir3, readFile as readFile4, rename as rename3, unlink as unlink2, writeFile as writeFile3 } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname as dirname3, join as join4, resolve as resolve2 } from "node:path";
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
  return join4(homedir(), ".lift");
}
function isEnoent4(err) {
  return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}
async function readJsonFile(filePath, fallback) {
  let raw;
  try {
    raw = await readFile4(filePath, "utf8");
  } catch (err) {
    if (isEnoent4(err)) {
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
async function atomicWriteJson2(filePath, data, mode) {
  const dir = dirname3(filePath);
  await mkdir3(dir, { recursive: true });
  const tmpPath = join4(
    dir,
    `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const content = `${JSON.stringify(data, null, 2)}
`;
  try {
    await writeFile3(tmpPath, content, { encoding: "utf8", mode });
    if (mode !== void 0) {
      await chmod(tmpPath, mode);
    }
    await rename3(tmpPath, filePath);
  } catch (err) {
    await unlink2(tmpPath).catch(() => {
    });
    throw err;
  }
}
function validateProfileName(name) {
  const trimmed = name.trim();
  if (!trimmed || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed)) {
    throw new Error(
      `Invalid profile name "${name}": must start with alphanumeric and contain only letters, numbers, ".", "_", or "-"`
    );
  }
  return trimmed;
}
async function readRegistry(liftHome) {
  const filePath = join4(liftHome, REGISTRY_FILE);
  const data = await readJsonFile(filePath, { projects: [] });
  return {
    projects: Array.isArray(data.projects) ? data.projects : []
  };
}
async function registerProject(liftHome, projectPath) {
  const normalized = resolve2(projectPath);
  const registry = await readRegistry(liftHome);
  if (!registry.projects.includes(normalized)) {
    registry.projects.push(normalized);
  }
  await atomicWriteJson2(join4(liftHome, REGISTRY_FILE), registry);
  return registry;
}
async function saveProfile(liftHome, profile) {
  const safeName = validateProfileName(profile.name);
  const filePath = join4(liftHome, PROFILES_DIR, `${safeName}.json`);
  await atomicWriteJson2(filePath, { ...profile, name: safeName });
}
async function loadProfile(liftHome, name) {
  const safeName = validateProfileName(name);
  const filePath = join4(liftHome, PROFILES_DIR, `${safeName}.json`);
  let raw;
  try {
    raw = await readFile4(filePath, "utf8");
  } catch (err) {
    if (isEnoent4(err)) {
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
  const filePath = join4(liftHome, SECRETS_FILE);
  const data = await readJsonFile(
    filePath,
    {}
  );
  return data && typeof data === "object" ? data : {};
}
async function writeLocalSecrets(liftHome, projectKey, env) {
  const filePath = join4(liftHome, SECRETS_FILE);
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
  const filePath = join4(liftHome, MANAGED_MCPS_FILE);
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
  const key = resolve2(projectDir);
  return all[key] ?? all[projectDir] ?? [];
}
async function setManagedMcpsForProject(liftHome, projectDir, mcpNames) {
  const filePath = join4(liftHome, MANAGED_MCPS_FILE);
  const current = await readManagedMcps(liftHome);
  const key = resolve2(projectDir);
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
function isEnoent5(err) {
  return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}
async function pathExists2(targetPath) {
  try {
    await stat3(targetPath);
    return true;
  } catch (err) {
    if (isEnoent5(err)) {
      return false;
    }
    throw err;
  }
}
function expandTilde(inputPath) {
  if (inputPath === "~") {
    return homedir2();
  }
  if (inputPath.startsWith("~/")) {
    return join5(homedir2(), inputPath.slice(2));
  }
  return inputPath;
}
function resolvePathWithTilde(baseDir, inputPath) {
  const expanded = expandTilde(inputPath);
  return isAbsolute(expanded) ? resolve3(expanded) : resolve3(baseDir, expanded);
}
function isPathInsideOrEqual(targetPath, parentDir) {
  const resolvedTarget = resolve3(targetPath);
  const resolvedParent = resolve3(parentDir);
  return resolvedTarget === resolvedParent || resolvedTarget.startsWith(resolvedParent + sep);
}
async function atomicWriteJson3(filePath, data) {
  const dir = dirname4(filePath);
  await mkdir4(dir, { recursive: true });
  const tmpPath = join5(
    dir,
    `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const content = `${JSON.stringify(data, null, 2)}
`;
  try {
    await writeFile4(tmpPath, content, "utf8");
    await rename4(tmpPath, filePath);
  } catch (err) {
    await unlink3(tmpPath).catch(() => {
    });
    throw err;
  }
}
function getBundlePath(projectDir) {
  return join5(projectDir, BUNDLE_DIR, BUNDLE_FILE);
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
    if (isEnoent5(err)) {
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
  const vendoredRoot = resolve3(join5(opts.projectDir, ".gemini", "skills"));
  const skillMap = /* @__PURE__ */ new Map();
  for (const skill of installedSkills) {
    if (skill.scope !== "project" || !skill.hasSkillMd) {
      continue;
    }
    const existingEntry = existingProjectSkills.get(skill.name);
    const skillParent = resolve3(dirname4(skill.path));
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
  const envPath = join5(projectDir, ".env.local");
  let raw;
  try {
    raw = await readFile5(envPath, "utf8");
  } catch (err) {
    if (isEnoent5(err)) {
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
    const targetRoot = skill.scope === "project" ? join5(opts.projectDir, ".gemini", "skills") : join5(opts.geminiHome, "skills");
    const targetDir = join5(targetRoot, safeSkillName);
    const stashDir = getSkillStashPath({
      liftHome,
      name: safeSkillName,
      scope: skill.scope,
      projectDir: opts.projectDir
    });
    const legacyStashDir = join5(liftHome, "disabled", "skills", safeSkillName);
    try {
      if (await pathExists2(join5(targetDir, "SKILL.md"))) {
        continue;
      }
      if (await pathExists2(stashDir) || await pathExists2(legacyStashDir)) {
        await toggleSkill({
          name: safeSkillName,
          activeRoot: targetRoot,
          liftHome,
          enable: true,
          scope: skill.scope,
          projectDir: opts.projectDir
        });
        report.installedSkills.push(safeSkillName);
        continue;
      }
      if (skill.source === "vendored") {
        const agentFallback = join5(
          opts.projectDir,
          ".agent",
          "skills",
          safeSkillName
        );
        if (await pathExists2(join5(agentFallback, "SKILL.md"))) {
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
          activeRoot: dirname4(skill.path),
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
  const projectKey = resolve3(opts.projectDir);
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
  if (normalized === "zh" || normalized.startsWith("zh-tw") || normalized.startsWith("zh-hant") || normalized.startsWith("zh-hk") || normalized.startsWith("zh-mo")) {
    return "zh-TW";
  }
  return "en";
}

// src/core/projects.ts
import { readdir as readdir3, stat as stat4 } from "node:fs/promises";
import { homedir as homedir3 } from "node:os";
import { basename as basename2, join as join6, resolve as resolve4 } from "node:path";
var CONFIG_MARKERS = [".antigravity", ".agents", ".agent", ".gemini"];
var PROJECT_MARKERS = [...CONFIG_MARKERS, ".git"];
var SKIP_DIRS = /* @__PURE__ */ new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  "venv",
  ".venv",
  "__pycache__",
  "Library",
  "Applications"
]);
async function isDir(targetPath) {
  try {
    const info = await stat4(targetPath);
    return info.isDirectory();
  } catch {
    return false;
  }
}
async function inspectProjectConfig(projectDir, source = "scanned") {
  const resolved = resolve4(projectDir);
  const detectedDirs = [];
  for (const marker of CONFIG_MARKERS) {
    if (await isDir(join6(resolved, marker))) {
      detectedDirs.push(marker);
    }
  }
  const hasProjectConfig = detectedDirs.length > 0;
  return {
    path: resolved,
    name: basename2(resolved) || resolved,
    hasProjectConfig,
    inheritsGlobal: !hasProjectConfig,
    detectedDirs,
    source
  };
}
function getDefaultScanRoots(home = homedir3()) {
  return [
    home,
    join6(home, "projects"),
    join6(home, "Projects"),
    join6(home, "workspace"),
    join6(home, "workspaces"),
    join6(home, "code"),
    join6(home, "dev"),
    join6(home, "src")
  ];
}
async function scanRootForProjects(rootDir, maxDepth, found) {
  const resolvedRoot = resolve4(rootDir);
  if (!await isDir(resolvedRoot)) {
    return;
  }
  const queue = [{ dir: resolvedRoot, depth: 0 }];
  while (queue.length > 0) {
    const current = queue.shift();
    let isProject = false;
    for (const marker of PROJECT_MARKERS) {
      if (await isDir(join6(current.dir, marker))) {
        isProject = true;
        break;
      }
    }
    if (isProject && current.depth > 0) {
      found.add(current.dir);
      continue;
    }
    if (current.depth >= maxDepth) {
      continue;
    }
    let entries;
    try {
      entries = await readdir3(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) {
        continue;
      }
      queue.push({ dir: join6(current.dir, entry.name), depth: current.depth + 1 });
    }
  }
}
async function scanLocalProjects(opts) {
  const byPath = /* @__PURE__ */ new Map();
  for (const ws of opts.workspaceFolders ?? []) {
    const resolved = resolve4(ws);
    if (await isDir(resolved)) {
      byPath.set(resolved, "workspace");
    }
  }
  const registry = await readRegistry(opts.liftHome);
  for (const reg of registry.projects) {
    const resolved = resolve4(reg);
    if (!byPath.has(resolved) && await isDir(resolved)) {
      byPath.set(resolved, "registered");
    }
  }
  const discovered = /* @__PURE__ */ new Set();
  const roots = opts.scanRoots ?? getDefaultScanRoots();
  const maxDepth = opts.maxDepth ?? 2;
  for (const root of roots) {
    await scanRootForProjects(root, maxDepth, discovered);
  }
  for (const proj of discovered) {
    if (!byPath.has(proj)) {
      byPath.set(proj, "scanned");
    }
  }
  const results = [];
  for (const [projPath, source] of byPath.entries()) {
    results.push(await inspectProjectConfig(projPath, source));
  }
  const priority = {
    workspace: 0,
    registered: 1,
    scanned: 2
  };
  return results.sort((a, b) => {
    const pDiff = priority[a.source] - priority[b.source];
    if (pDiff !== 0) return pDiff;
    return a.name.localeCompare(b.name);
  });
}

// sidecars/panel/src/backend.ts
function maskSecret(value) {
  if (!value) return "";
  if (value.length <= 4) return "\u2022\u2022\u2022\u2022";
  return `\u2022\u2022\u2022\u2022${value.slice(-4)}`;
}
function inferTransport2(raw) {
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
  const profilesDir = join7(liftHome, "profiles");
  let entries;
  try {
    entries = await readdir4(profilesDir);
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
    entries = await readdir4(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const result = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === "global" || entry.name === "projects") continue;
    const skillPath = join7(dir, entry.name);
    let hasSkillMd = false;
    try {
      hasSkillMd = (await stat5(join7(skillPath, "SKILL.md"))).isFile();
    } catch {
      hasSkillMd = false;
    }
    result.push({
      name: entry.name,
      path: skillPath,
      scope,
      hasSkillMd,
      enabled: false,
      origin: scope,
      invocationMode: "auto",
      writable: true
    });
  }
  return result;
}
async function listDisabledSkills(liftHome, projectDir) {
  const roots = [
    { dir: getSkillStashRoot(liftHome, "global"), scope: "global" }
  ];
  if (projectDir) {
    roots.push({ dir: getSkillStashRoot(liftHome, "project", projectDir), scope: "project" });
  }
  roots.push({
    dir: join7(liftHome, "disabled", "skills"),
    scope: projectDir ? "project" : "global"
  });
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
  const stashRoot = join7(liftHome, "disabled", "mcps");
  let entries;
  try {
    entries = await readdir4(stashRoot);
  } catch {
    return [];
  }
  const results = [];
  for (const entry of entries.sort()) {
    if (!entry.endsWith(".json")) continue;
    try {
      const raw = await readFile6(join7(stashRoot, entry), "utf8");
      const parsed = JSON.parse(raw);
      const name = parsed.name ?? entry.slice(0, -".json".length);
      const server = parsed.server ?? parsed;
      results.push({ name, server });
    } catch {
    }
  }
  return results;
}
function getEnvPaths() {
  const liftHome = getLiftHome(process.env.LIFT_HOME);
  const geminiHome = process.env.GEMINI_HOME?.trim() || join7(homedir4(), ".gemini");
  const agentsHome = join7(homedir4(), ".agents");
  const mcpConfigPath = process.env.LIFT_MCP_CONFIG?.trim() || join7(geminiHome, "antigravity", "mcp_config.json");
  const pluginsRoot = process.env.LIFT_PLUGINS_ROOT?.trim() || DEFAULT_PLUGINS_ROOT;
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
async function readSavedLocale(liftHome) {
  try {
    const raw = await readFile6(join7(liftHome, "preferences.json"), "utf8");
    const parsed = JSON.parse(raw);
    if (parsed.locale === "zh-TW" || parsed.locale === "en") {
      return parsed.locale;
    }
  } catch {
  }
  return "auto";
}
async function writeSavedLocale(liftHome, locale) {
  const filePath = join7(liftHome, "preferences.json");
  await mkdir5(dirname5(filePath), { recursive: true });
  await writeFile5(filePath, `${JSON.stringify({ locale }, null, 2)}
`, "utf8");
}
function parseWorkspaceHints(payload) {
  const fromPayload = Array.isArray(payload?.workspaceUris) ? payload.workspaceUris.filter((v) => typeof v === "string" && v.trim().length > 0).map((v) => v.trim()) : [];
  const raw = process.env.ANTIGRAVITY_WORKSPACE_DIRS || process.env.WORKSPACE_FOLDERS || "";
  const fromEnv = raw.trim() ? raw.split(process.platform === "win32" ? ";" : ":").map((s) => s.trim()).filter(Boolean) : [];
  return Array.from(/* @__PURE__ */ new Set([...fromPayload, ...fromEnv]));
}
async function dispatchApi(pathname, payload = {}, acceptLanguage) {
  const paths = getEnvPaths();
  try {
    switch (pathname) {
      case "/api/init": {
        const workspaceHints = parseWorkspaceHints(payload);
        const [projects, profiles, savedLocale] = await Promise.all([
          scanLocalProjects({
            workspaceFolders: workspaceHints,
            scanRoots: getDefaultScanRoots(),
            liftHome: paths.liftHome,
            maxDepth: 2
          }),
          listProfiles(paths.liftHome),
          readSavedLocale(paths.liftHome)
        ]);
        const locale = savedLocale === "auto" ? resolveLocale(acceptLanguage) : savedLocale;
        return {
          status: 200,
          body: {
            locale,
            projects,
            profiles,
            activeWorkspace: workspaceHints[0] ?? null
          }
        };
      }
      case "/api/projects/rescan": {
        const workspaceHints = parseWorkspaceHints(payload);
        const [projects, profiles] = await Promise.all([
          scanLocalProjects({
            workspaceFolders: workspaceHints,
            scanRoots: getDefaultScanRoots(),
            liftHome: paths.liftHome,
            maxDepth: 2
          }),
          listProfiles(paths.liftHome)
        ]);
        return { status: 200, body: { projects, profiles } };
      }
      case "/api/projects/register": {
        const rawPath = String(payload.path ?? "").trim();
        if (!rawPath) {
          return { status: 400, body: { error: "Missing project path" } };
        }
        const resolved = resolvePathWithTilde(homedir4(), rawPath);
        await registerProject(paths.liftHome, resolved);
        const projects = await scanLocalProjects({
          workspaceFolders: parseWorkspaceHints(),
          scanRoots: getDefaultScanRoots(),
          liftHome: paths.liftHome,
          maxDepth: 2
        });
        return { status: 200, body: { projects, registeredPath: resolved } };
      }
      case "/api/locale": {
        const nextLocale = String(payload.locale ?? "auto");
        if (nextLocale === "auto" || nextLocale === "zh-TW" || nextLocale === "en") {
          await writeSavedLocale(paths.liftHome, nextLocale);
        }
        const saved = await readSavedLocale(paths.liftHome);
        const locale = saved === "auto" ? resolveLocale(acceptLanguage) : saved;
        return { status: 200, body: { locale } };
      }
      case "/api/resources": {
        const projectParam = typeof payload.project === "string" ? payload.project : null;
        const projectDir = projectParam && projectParam !== "global" && projectParam.trim().length > 0 ? resolve5(projectParam) : void 0;
        const pluginRoots = await resolvePluginRoots({
          geminiHome: paths.geminiHome,
          projectDir,
          envPluginsRoot: process.env.LIFT_PLUGINS_ROOT
        });
        const plugins = await scanPluginsFromRoots(pluginRoots);
        const mcpPaths = resolveMcpConfigPaths(paths.geminiHome, projectDir);
        if (!mcpPaths.includes(paths.mcpConfigPath)) {
          mcpPaths.push(paths.mcpConfigPath);
        }
        for (const plugin of plugins) {
          mcpPaths.push(join7(plugin.path, "mcp_config.json"));
        }
        const [
          activeSkills,
          disabledSkills,
          activeMcps,
          disabledMcps,
          allSecrets,
          projectInfo
        ] = await Promise.all([
          listAllCallableSkills({
            projectDir,
            geminiHome: paths.geminiHome,
            agentsHome: paths.agentsHome,
            builtinSkillsRoot: paths.builtinSkillsRoot,
            pluginsRoots: pluginRoots
          }),
          listDisabledSkills(paths.liftHome, projectDir),
          readMergedMcpConfig(mcpPaths),
          listDisabledMcps(paths.liftHome),
          readLocalSecrets(paths.liftHome),
          projectDir ? inspectProjectConfig(projectDir, "workspace") : Promise.resolve(null)
        ]);
        let bundle = null;
        if (projectDir) {
          try {
            bundle = await readBundle(projectDir);
          } catch {
            bundle = null;
          }
        }
        const activeKeys = new Set(activeSkills.map((s) => `${s.scope}:${s.name}`));
        const skills = [
          ...activeSkills.map((s) => ({ ...s, enabled: true })),
          ...disabledSkills.filter((d) => !activeKeys.has(`${d.scope}:${d.name}`))
        ];
        const projectKey = projectDir ? resolve5(projectDir) : "global";
        const localSecrets = allSecrets[projectKey] ?? {};
        const bundleMcpMap = /* @__PURE__ */ new Map();
        for (const m of bundle?.mcps ?? []) {
          bundleMcpMap.set(m.name, m);
        }
        const formatMcp = (name, raw, enabled) => {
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
          return {
            name,
            scope: bundleEntry?.scope ?? "project",
            transport: bundleEntry?.transport ?? inferTransport2(raw),
            command: raw.command,
            args: raw.args,
            url: raw.url ?? raw.serverUrl,
            envKeys: Array.from(keySet).sort(),
            maskedEnv,
            enabled
          };
        };
        const mcps = [
          ...Object.entries(activeMcps).map(([name, raw]) => formatMcp(name, raw, true)),
          ...disabledMcps.filter(({ name }) => !(name in activeMcps)).map(({ name, server }) => formatMcp(name, server, false))
        ].sort((a, b) => a.name.localeCompare(b.name));
        return {
          status: 200,
          body: {
            project: projectDir ?? null,
            projectInfo,
            skills,
            plugins,
            mcps,
            bundle
          }
        };
      }
      case "/api/skills/content": {
        const skillPath = typeof payload.path === "string" ? payload.path : void 0;
        if (skillPath) {
          const targetFile = skillPath.endsWith(".md") ? skillPath : join7(skillPath, "SKILL.md");
          const content = await readFile6(targetFile, "utf8");
          return { status: 200, body: { name: String(payload.name ?? ""), content } };
        }
        const safeName = validateSkillName(String(payload.name ?? ""));
        const candidates = [
          join7(paths.geminiHome, "antigravity", "skills", safeName, "SKILL.md"),
          join7(paths.geminiHome, "skills", safeName, "SKILL.md"),
          join7(paths.agentsHome, "skills", safeName, "SKILL.md")
        ];
        for (const c of candidates) {
          try {
            return { status: 200, body: { name: safeName, content: await readFile6(c, "utf8") } };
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
        const resolvedProject = hasProject ? resolve5(projectParam) : void 0;
        let activeRoot = scope === "project" && resolvedProject ? join7(resolvedProject, ".agents", "skills") : join7(paths.geminiHome, "skills");
        if (!enable && typeof payload.path === "string") {
          activeRoot = resolve5(payload.path, "..");
        } else if (enable && scope === "project" && resolvedProject) {
          if (!existsSync(join7(resolvedProject, ".agents", "skills")) && existsSync(join7(resolvedProject, ".gemini", "skills"))) {
            activeRoot = join7(resolvedProject, ".gemini", "skills");
          }
        }
        await toggleSkill({
          name: safeName,
          activeRoot,
          liftHome: paths.liftHome,
          enable,
          scope,
          projectDir: scope === "project" ? resolvedProject : void 0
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
      case "/api/mcps/toggle": {
        const name = String(payload.name ?? "");
        const enable = Boolean(payload.enable);
        if (!name) return { status: 400, body: { error: "Missing MCP name" } };
        await toggleMcpServer(paths.mcpConfigPath, paths.liftHome, name, enable);
        return { status: 200, body: { ok: true } };
      }
      case "/api/mcps/secrets": {
        const env = payload.env ?? {};
        const projectParam = typeof payload.project === "string" ? payload.project : null;
        const projectKey = projectParam && projectParam !== "global" ? resolve5(projectParam) : "global";
        await writeLocalSecrets(paths.liftHome, projectKey, env);
        return { status: 200, body: { ok: true } };
      }
      case "/api/bundle/export": {
        const projectParam = String(payload.project ?? "");
        if (!projectParam || projectParam === "global") {
          return { status: 400, body: { error: "Missing project directory" } };
        }
        const bundle = await exportProjectToBundle({
          projectDir: resolve5(projectParam),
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
          projectDir: resolve5(projectParam),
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
      case "/api/profiles/save": {
        const name = String(payload.name ?? "").trim();
        if (!name) return { status: 400, body: { error: "Missing profile name" } };
        const projectParam = typeof payload.project === "string" ? payload.project : null;
        let manifest;
        if (projectParam && projectParam !== "global") {
          try {
            manifest = await readBundle(resolve5(projectParam));
          } catch {
            manifest = await exportProjectToBundle({
              projectDir: resolve5(projectParam),
              geminiHome: paths.geminiHome,
              mcpConfigPath: paths.mcpConfigPath,
              pluginsRoot: paths.pluginsRoot,
              name
            });
          }
        } else {
          manifest = { skills: [], plugins: [], mcps: [] };
        }
        const profile = {
          name,
          skills: manifest.skills,
          plugins: manifest.plugins,
          mcps: manifest.mcps
        };
        await saveProfile(paths.liftHome, profile);
        return { status: 200, body: { ok: true, profile } };
      }
      case "/api/profiles/apply": {
        const name = String(payload.name ?? "").trim();
        const projectParam = String(payload.project ?? "");
        if (!name || !projectParam || projectParam === "global") {
          return { status: 400, body: { error: "Missing profile name or project" } };
        }
        const profile = await loadProfile(paths.liftHome, name);
        const bundle = {
          version: 1,
          name: profile.name,
          skills: profile.skills,
          plugins: profile.plugins,
          mcps: profile.mcps
        };
        await writeBundle(resolve5(projectParam), bundle);
        return { status: 200, body: { ok: true, bundle } };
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
  dispatchApi
};

#!/usr/bin/env node

// src/hooks/runtime.ts
import { createHash } from "node:crypto";
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import { dirname as dirname2 } from "node:path";

// src/core/policy.ts
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { homedir } from "node:os";
var DEFAULT_DRAFT_TTL_MS = 5 * 60 * 1e3;
var LOCK_STALE_MS = 1e4;
var LOCK_MAX_WAIT_MS = 3e3;
var LOCK_RETRY_MS = 15;
function getDefaultPolicyStatePath() {
  return join(homedir(), ".lift", "policy-state.json");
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
    if (!existsSync(statePath)) return;
    const dir = dirname(statePath);
    const ext = extname(statePath);
    const stem = basename(statePath, ext);
    const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
    const backupPath = join(dir, `${stem}.corrupt.${stamp}${ext || ".json"}`);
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
  const dir = dirname(statePath);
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
        const st = statSync(lockPath);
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
  const dir = dirname(statePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${statePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(state, null, 2) + "\n", "utf8");
  renameSync(tmpPath, statePath);
}
function loadPolicyState(statePath = getDefaultPolicyStatePath()) {
  if (!existsSync(statePath)) {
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
function bindDraftToConversation(state, projectId, rootConversationId, opts) {
  const draft = state.draftOverrides[projectId];
  if (!draft) {
    return { state, bound: false, reason: "no_draft" };
  }
  if (state.conversationOverrides[rootConversationId]) {
    return { state, bound: false, reason: "already_exists" };
  }
  if (opts?.hasPriorTurns) {
    return { state, bound: false, reason: "existing_conversation" };
  }
  const nowMs = (opts?.now ?? /* @__PURE__ */ new Date()).getTime();
  const createdMs = Date.parse(draft.createdAt);
  const ttlMs = draft.ttlMs > 0 ? draft.ttlMs : DEFAULT_DRAFT_TTL_MS;
  if (!Number.isFinite(createdMs) || nowMs - createdMs > ttlMs) {
    return { state, bound: false, reason: "expired" };
  }
  const next = {
    version: 1,
    projectDefaults: { ...state.projectDefaults },
    draftOverrides: { ...state.draftOverrides },
    conversationOverrides: {
      ...state.conversationOverrides,
      [rootConversationId]: cloneLayer(draft.layer)
    }
  };
  delete next.draftOverrides[projectId];
  return { state: next, bound: true };
}

// src/core/tool-naming.ts
var LIFT_ROUTER_SERVER_ID = "lift-router";
var LIFT_ROUTER_CALL_TOOL = "lift_mcp_call";
function asRecord(val) {
  return val && typeof val === "object" && !Array.isArray(val) ? val : null;
}
function parseMcpToolCall(toolCallName, args, knownServers = []) {
  const name = String(toolCallName || "").trim();
  if (!name) return null;
  if (name === "call_mcp_tool") {
    const serverName = typeof args?.ServerName === "string" ? args.ServerName.trim() : "";
    const toolName = typeof args?.ToolName === "string" ? args.ToolName.trim() : "";
    if (!serverName || !toolName) return null;
    if (serverName === LIFT_ROUTER_SERVER_ID && toolName === LIFT_ROUTER_CALL_TOOL) {
      const inner = asRecord(args?.Arguments);
      const targetServer = typeof inner?.serverId === "string" ? inner.serverId.trim() : "";
      const targetTool = typeof inner?.toolName === "string" ? inner.toolName.trim() : "";
      if (targetServer && targetTool) {
        return { serverId: targetServer, toolName: targetTool, viaRouter: true };
      }
    }
    return {
      serverId: serverName,
      toolName,
      viaRouter: serverName === LIFT_ROUTER_SERVER_ID
    };
  }
  const doubleIdx = name.indexOf("__");
  if (doubleIdx > 0 && !name.startsWith("mcp__")) {
    const serverId = name.slice(0, doubleIdx);
    const toolName = name.slice(doubleIdx + 2);
    if (serverId && toolName && (knownServers.length === 0 || knownServers.includes(serverId))) {
      return { serverId, toolName, viaRouter: false };
    }
  }
  if (name.startsWith("mcp__")) {
    const rest = name.slice(5);
    const sep = rest.indexOf("__");
    if (sep > 0) {
      return { serverId: rest.slice(0, sep), toolName: rest.slice(sep + 2), viaRouter: false };
    }
  }
  if (name.startsWith("mcp_")) {
    const rest = name.slice(4);
    const sorted = [...knownServers].sort((a, b) => b.length - a.length);
    for (const srv of sorted) {
      if (rest.startsWith(`${srv}_`) && rest.length > srv.length + 1) {
        return { serverId: srv, toolName: rest.slice(srv.length + 1), viaRouter: false };
      }
    }
  }
  return null;
}

// src/core/environment.ts
var STANDARD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
var REMOTE_CONTROL_ID_RE = /^rc~([A-Za-z0-9_-]{1,64})~([A-Za-z0-9_-]{1,120})$/;
function validateConversationId(id) {
  if (typeof id !== "string") return null;
  if (STANDARD_ID_RE.test(id) || REMOTE_CONTROL_ID_RE.test(id)) {
    return id;
  }
  return null;
}

// src/hooks/runtime.ts
function resolveRootConversationId(payload, env = process.env) {
  const candidates = [
    payload.rootConversationId,
    payload.parentConversationId,
    env.ANTIGRAVITY_ROOT_CONVERSATION_ID,
    payload.conversationId,
    env.ANTIGRAVITY_CONVERSATION_ID
  ];
  for (const val of candidates) {
    if (typeof val !== "string") continue;
    const valid = validateConversationId(val.trim());
    if (valid) {
      return valid;
    }
  }
  const cwd = payload.cwd || process.cwd();
  const hash = createHash("sha1").update(cwd).digest("hex").slice(0, 12);
  return `unscoped:${hash}`;
}
function transcriptHasPriorTurns(transcriptPath) {
  if (!transcriptPath || !existsSync2(transcriptPath)) return false;
  try {
    const raw = readFileSync2(transcriptPath, "utf8").trim();
    if (!raw) return false;
    return raw.split("\n").some((line) => line.trim().length > 0);
  } catch {
    return false;
  }
}
function normalizePathForMatch(p) {
  const forward = p.replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? forward.toLowerCase() : forward;
}
function extractToolTargetStrings(toolName, args) {
  if (!args) return [];
  const targets = [];
  const pushStr = (v) => {
    if (typeof v === "string" && v.trim()) targets.push(v.trim());
  };
  if (toolName === "read_file" || toolName === "view_file") {
    pushStr(args.Path);
    pushStr(args.path);
    pushStr(args.AbsolutePath);
    pushStr(args.filePath);
  } else if (toolName === "grep_search" || toolName === "find_by_name") {
    pushStr(args.SearchPath);
    pushStr(args.SearchDirectory);
    pushStr(args.path);
  } else if (toolName === "run_command") {
    pushStr(args.CommandLine);
    pushStr(args.commandLine);
    pushStr(args.command);
  }
  return targets;
}
function handleSessionStart(payload, opts) {
  const projectId = opts.resolveProjectId(payload);
  const rootId = resolveRootConversationId(payload, opts.env);
  const hasPriorTurns = typeof payload.initialNumSteps === "number" && payload.initialNumSteps > 0 || transcriptHasPriorTurns(payload.transcriptPath);
  const currentState = loadPolicyState(opts.statePath);
  let state = currentState;
  if (currentState.draftOverrides[projectId]) {
    state = updatePolicyState((live) => {
      const bound = bindDraftToConversation(live, projectId, rootId, {
        hasPriorTurns,
        now: opts.now
      });
      return { state: bound.state, result: bound.state };
    }, opts.statePath);
  }
  const inventory = opts.listInventory(projectId, payload);
  const effective = resolveEffectivePolicy(state, projectId, rootId, inventory);
  const autoSkills = inventory.skills.filter((s) => effective.skills[s.id] === "auto");
  if (autoSkills.length === 0) {
    return {};
  }
  const lines = autoSkills.map((s) => `- ${s.name} (${s.path})${s.description ? `: ${s.description}` : ""}`);
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: `[Antigravity Lift] Active auto-invoked Skills for this conversation:
${lines.join("\n")}`
        }
      }
    ]
  };
}
function handlePreInvocation(payload, _opts) {
  if ((payload.invocationNum ?? 0) > 0) {
    return {};
  }
  return {};
}
function handlePreToolUse(payload, opts) {
  const toolName = payload.toolCall?.name || "";
  if (!toolName) return {};
  const projectId = opts.resolveProjectId(payload);
  const rootId = resolveRootConversationId(payload, opts.env);
  const state = loadPolicyState(opts.statePath);
  const inventory = opts.listInventory(projectId, payload);
  const effective = resolveEffectivePolicy(state, projectId, rootId, inventory);
  const knownServers = [...inventory.mcps.map((m) => m.id), ...inventory.plugins.map((p) => p.id)];
  const parsedMcp = parseMcpToolCall(toolName, payload.toolCall?.args, knownServers);
  if (parsedMcp) {
    if (effective.mcps[parsedMcp.serverId] === "off" || effective.plugins[parsedMcp.serverId] === "off") {
      return {
        decision: "deny",
        reason: `[Antigravity Lift] "${parsedMcp.serverId}" is disabled for this conversation.`
      };
    }
    const qualified = `${parsedMcp.serverId}.${parsedMcp.toolName}`;
    if (opts.askTools?.has(qualified)) {
      return {
        decision: "ask",
        reason: `[Antigravity Lift] Tool "${qualified}" requires confirmation.`
      };
    }
  }
  const targets = extractToolTargetStrings(toolName, payload.toolCall?.args);
  if (targets.length > 0) {
    const disabledSkillDirs = inventory.skills.filter((s) => effective.skills[s.id] === "off" && s.path).map((s) => {
      const fileNorm = normalizePathForMatch(s.path);
      const lastSlash = fileNorm.lastIndexOf("/");
      const dirNorm = lastSlash > 0 ? fileNorm.slice(0, lastSlash) : dirname2(fileNorm);
      return {
        name: s.name,
        dirNorm,
        fileNorm
      };
    });
    for (const rawTarget of targets) {
      const targetNorm = normalizePathForMatch(rawTarget);
      for (const skill of disabledSkillDirs) {
        if (targetNorm === skill.fileNorm || targetNorm === skill.dirNorm || targetNorm.includes(`${skill.dirNorm}/`) || targetNorm.includes(skill.fileNorm)) {
          return {
            decision: "deny",
            reason: `[Antigravity Lift] Skill "${skill.name}" is disabled for this conversation.`
          };
        }
      }
    }
  }
  return {};
}

// src/hooks/cli.ts
async function readStdin() {
  let raw = "";
  for await (const chunk of process.stdin) {
    raw += String(chunk);
  }
  return raw;
}
async function main() {
  const event = process.argv[2] || "";
  const raw = await readStdin();
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.stdout.write("{}\n");
    return;
  }
  const opts = {
    resolveProjectId: (p) => p.workspacePaths?.[0] || p.cwd || process.cwd(),
    listInventory: () => ({ skills: [], plugins: [], mcps: [] })
  };
  let out = {};
  if (event === "SessionStart") {
    out = handleSessionStart(payload, opts);
  } else if (event === "PreInvocation") {
    out = handlePreInvocation(payload, opts);
  } else if (event === "PreToolUse") {
    out = handlePreToolUse(payload, opts);
  }
  process.stdout.write(`${JSON.stringify(out)}
`);
}
main().catch(() => {
  process.stdout.write("{}\n");
  process.exit(0);
});

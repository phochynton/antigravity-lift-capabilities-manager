#!/usr/bin/env node

// src/mcp/server.ts
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import { dirname as dirname2, join as join2 } from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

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

// src/core/tool-naming.ts
var LIFT_ROUTER_SERVER_ID = "lift-router";
var LIFT_ROUTER_DISCOVER_TOOL = "lift_mcp_discover";
var LIFT_ROUTER_CALL_TOOL = "lift_mcp_call";
var LIFT_ROUTER_SWITCHER_TOOL = "lift_open_switcher";

// src/core/mcp-proxy.ts
function extractHostRootConversationId(meta) {
  if (!meta || typeof meta !== "object") return null;
  const root = meta["antigravity.google/root_conversation_id"];
  if (typeof root === "string" && root.trim().length > 0) {
    return root.trim();
  }
  const conv = meta["antigravity.google/conversation_id"];
  if (typeof conv === "string" && conv.trim().length > 0) {
    return conv.trim();
  }
  return null;
}
function withTimeout(promise, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout after ${timeoutMs}ms (${label})`)), timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}
var McpRouterProxy = class {
  statePath;
  timeoutMs;
  clients;
  constructor(opts) {
    this.statePath = opts.statePath;
    this.timeoutMs = opts.timeoutMs ?? 5e3;
    this.clients = {};
    for (const [id, client] of Object.entries(opts.clients)) {
      if (id !== LIFT_ROUTER_SERVER_ID) {
        this.clients[id] = client;
      }
    }
  }
  assertConversationId(rootConversationId) {
    if (!rootConversationId || !rootConversationId.trim()) {
      throw new Error(
        "[Antigravity Lift] Fail-closed: missing host-verified root conversation ID in MCP request _meta."
      );
    }
    return rootConversationId.trim();
  }
  getEffectiveServerStates(projectId, rootConversationId) {
    const state = loadPolicyState(this.statePath);
    const inventory = {
      skills: [],
      plugins: [],
      mcps: Object.keys(this.clients).map((id) => ({ id, defaultState: "on" }))
    };
    return resolveEffectivePolicy(state, projectId, rootConversationId, inventory).mcps;
  }
  async discoverForConversation(projectId, rootConversationId) {
    const convId = this.assertConversationId(rootConversationId);
    const effectiveMcps = this.getEffectiveServerStates(projectId, convId);
    const enabledIds = Object.keys(this.clients).filter((id) => effectiveMcps[id] !== "off").sort();
    const tools = [];
    const errors = [];
    await Promise.all(
      enabledIds.map(async (serverId) => {
        try {
          const list = await withTimeout(this.clients[serverId].listTools(), this.timeoutMs, serverId);
          for (const tool of list) {
            tools.push({ serverId, ...tool });
          }
        } catch (err) {
          errors.push({
            serverId,
            message: err instanceof Error ? err.message : String(err)
          });
        }
      })
    );
    tools.sort((a, b) => `${a.serverId}:${a.name}`.localeCompare(`${b.serverId}:${b.name}`));
    errors.sort((a, b) => a.serverId.localeCompare(b.serverId));
    return { tools, errors };
  }
  async callUpstreamForConversation(projectId, rootConversationId, serverId, toolName, args) {
    const convId = this.assertConversationId(rootConversationId);
    if (serverId === LIFT_ROUTER_SERVER_ID) {
      throw new Error("[Antigravity Lift] Self-recursion blocked: lift-router cannot invoke itself.");
    }
    const client = this.clients[serverId];
    if (!client) {
      throw new Error(`[Antigravity Lift] Unknown upstream MCP server "${serverId}".`);
    }
    const effectiveMcps = this.getEffectiveServerStates(projectId, convId);
    if (effectiveMcps[serverId] === "off") {
      throw new Error(`[Antigravity Lift] MCP server "${serverId}" is disabled for this conversation.`);
    }
    return withTimeout(client.callTool(toolName, args), this.timeoutMs, `${serverId}.${toolName}`);
  }
  async dispose() {
    await Promise.all(
      Object.values(this.clients).map((c) => c.close().catch(() => {
      }))
    );
  }
};

// src/mcp/server.ts
var APP_URI = "ui://lift/switcher.html";
var APP_MIME = "text/html;profile=mcp-app";
var HERE = dirname2(fileURLToPath(import.meta.url));
var SWITCHER_HTML_PATH = join2(HERE, "switcher.html");
var FALLBACK_HTML = `<!doctype html><html><body style="font-family:system-ui;padding:16px">
<h3>Antigravity Lift Switcher</h3>
<p>Build <code>mcp/switcher.html</code> via <code>npm run build</code> to load the interactive UI.</p>
</body></html>`;
function readSwitcherHtml() {
  try {
    if (existsSync2(SWITCHER_HTML_PATH)) {
      return readFileSync2(SWITCHER_HTML_PATH, "utf8");
    }
  } catch {
  }
  return FALLBACK_HTML;
}
function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}
`);
}
function sendError(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}
var proxy = new McpRouterProxy({ clients: {} });
var rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = req;
  try {
    if (method === "initialize") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2025-11-25",
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "antigravity-lift-router", version: "2.0.0" }
        }
      });
      return;
    }
    if (method === "notifications/initialized") return;
    if (method === "resources/list") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          resources: [
            {
              uri: APP_URI,
              name: "Antigravity Lift Switcher",
              description: "Per-conversation hierarchical switcher for Skills, Plugins, and MCP servers.",
              mimeType: APP_MIME,
              _meta: { ui: { prefersBorder: false, csp: {} } }
            }
          ]
        }
      });
      return;
    }
    if (method === "resources/read") {
      if (params?.uri !== APP_URI) {
        sendError(id, -32002, `Resource not found: ${String(params?.uri ?? "")}`);
        return;
      }
      send({
        jsonrpc: "2.0",
        id,
        result: {
          contents: [
            {
              uri: APP_URI,
              mimeType: APP_MIME,
              text: readSwitcherHtml(),
              _meta: { ui: { prefersBorder: false, csp: {} } }
            }
          ]
        }
      });
      return;
    }
    if (method === "tools/list") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          tools: [
            {
              name: LIFT_ROUTER_SWITCHER_TOOL,
              title: "Antigravity Lift Switcher",
              description: "Open the per-conversation hierarchical Skills, Plugins, and MCP switcher UI.",
              inputSchema: {
                type: "object",
                properties: {
                  projectId: { type: "string", description: "Optional project identifier or path." }
                }
              },
              _meta: { ui: { resourceUri: APP_URI } }
            },
            {
              name: LIFT_ROUTER_DISCOVER_TOOL,
              title: "Discover Enabled MCP Tools",
              description: "List upstream MCP tools enabled for the current conversation.",
              inputSchema: {
                type: "object",
                properties: {
                  projectId: { type: "string", description: "Project identifier or workspace path." }
                }
              }
            },
            {
              name: LIFT_ROUTER_CALL_TOOL,
              title: "Call Enabled MCP Tool",
              description: "Invoke an upstream MCP tool if enabled for the current conversation.",
              inputSchema: {
                type: "object",
                properties: {
                  projectId: { type: "string" },
                  serverId: { type: "string" },
                  toolName: { type: "string" },
                  args: { type: "object" }
                },
                required: ["serverId", "toolName"]
              }
            },
            {
              name: "lift_app_get_state",
              description: "App-only: read switcher policy state for a project & conversation.",
              inputSchema: {
                type: "object",
                properties: { projectId: { type: "string" }, rootConversationId: { type: "string" } }
              },
              _meta: { ui: { visibility: ["app"] } }
            },
            {
              name: "lift_app_toggle_item",
              description: "App-only: toggle a Skill, Plugin, or MCP for the current conversation.",
              inputSchema: {
                type: "object",
                properties: {
                  projectId: { type: "string" },
                  rootConversationId: { type: "string" },
                  kind: { type: "string", enum: ["skill", "plugin", "mcp"] },
                  id: { type: "string" },
                  value: { type: "string" }
                },
                required: ["projectId", "kind", "id", "value"]
              },
              _meta: { ui: { visibility: ["app"] } }
            },
            {
              name: "lift_app_apply_default",
              description: "App-only: promote current conversation overrides to Project Default.",
              inputSchema: {
                type: "object",
                properties: { projectId: { type: "string" }, rootConversationId: { type: "string" } },
                required: ["projectId"]
              },
              _meta: { ui: { visibility: ["app"] } }
            },
            {
              name: "lift_app_reset_default",
              description: "App-only: reset current conversation overrides back to Project Default.",
              inputSchema: {
                type: "object",
                properties: { projectId: { type: "string" }, rootConversationId: { type: "string" } },
                required: ["projectId"]
              },
              _meta: { ui: { visibility: ["app"] } }
            }
          ]
        }
      });
      return;
    }
    if (method === "tools/call") {
      const toolName = String(params?.name ?? "");
      const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
      const meta = params?._meta && typeof params._meta === "object" ? params._meta : void 0;
      const hostRootId = extractHostRootConversationId(meta);
      const projectId = typeof args.projectId === "string" && args.projectId.trim() ? args.projectId.trim() : process.cwd();
      if (toolName === LIFT_ROUTER_SWITCHER_TOOL) {
        const state = loadPolicyState();
        const structuredContent = { projectId, rootConversationId: hostRootId, policy: state };
        send({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: `Opened Antigravity Lift Switcher for project "${projectId}" (conversation: ${hostRootId ?? "draft"}).` }],
            structuredContent
          }
        });
        return;
      }
      if (toolName === LIFT_ROUTER_DISCOVER_TOOL) {
        const result = await proxy.discoverForConversation(projectId, hostRootId);
        send({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            structuredContent: result
          }
        });
        return;
      }
      if (toolName === LIFT_ROUTER_CALL_TOOL) {
        const serverId = String(args.serverId ?? "");
        const targetTool = String(args.toolName ?? "");
        const innerArgs = args.args && typeof args.args === "object" ? args.args : {};
        const result = await proxy.callUpstreamForConversation(projectId, hostRootId, serverId, targetTool, innerArgs);
        send({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            structuredContent: { result }
          }
        });
        return;
      }
      if (toolName === "lift_app_get_state") {
        const convId = hostRootId ?? (typeof args.rootConversationId === "string" ? args.rootConversationId : null);
        const state = loadPolicyState();
        send({
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text: "ok" }], structuredContent: { projectId, rootConversationId: convId, policy: state } }
        });
        return;
      }
      if (toolName === "lift_app_toggle_item") {
        const convId = hostRootId ?? (typeof args.rootConversationId === "string" ? args.rootConversationId : null);
        const mutation = {
          kind: String(args.kind),
          id: String(args.id),
          value: String(args.value)
        };
        const next = updatePolicyState((s) => {
          const updated = setTargetItemState(s, { projectId, conversationId: convId }, mutation);
          return { state: updated, result: updated };
        });
        send({
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text: "ok" }], structuredContent: { projectId, rootConversationId: convId, policy: next } }
        });
        return;
      }
      if (toolName === "lift_app_apply_default") {
        const convId = hostRootId ?? (typeof args.rootConversationId === "string" ? args.rootConversationId : null);
        const next = updatePolicyState((s) => {
          const updated = applyConversationToProjectDefault(s, projectId, convId);
          return { state: updated, result: updated };
        });
        send({
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text: "ok" }], structuredContent: { projectId, rootConversationId: convId, policy: next } }
        });
        return;
      }
      if (toolName === "lift_app_reset_default") {
        const convId = hostRootId ?? (typeof args.rootConversationId === "string" ? args.rootConversationId : null);
        const next = updatePolicyState((s) => {
          const updated = resetConversationToProjectDefault(s, projectId, convId);
          return { state: updated, result: updated };
        });
        send({
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text: "ok" }], structuredContent: { projectId, rootConversationId: convId, policy: next } }
        });
        return;
      }
      sendError(id, -32601, `Unknown tool: ${toolName}`);
      return;
    }
    if (id !== void 0) {
      send({ jsonrpc: "2.0", id, result: {} });
    }
  } catch (err) {
    if (id !== void 0) {
      sendError(id, -32e3, err instanceof Error ? err.message : String(err));
    }
  }
});
process.on("SIGINT", () => {
  proxy.dispose().finally(() => process.exit(0));
});
process.on("SIGTERM", () => {
  proxy.dispose().finally(() => process.exit(0));
});

import React from 'react';
import { createRoot } from 'react-dom/client';
import {
  CapabilitySwitcher,
  type SwitcherAdapter,
  type SwitcherState,
  type ToggleItemRequest,
} from './components/CapabilitySwitcher';

let rpcSeq = 1;
const pendingRpc = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();

let currentProjectId = 'global';
let currentConversationId: string | null = null;
let cachedState: SwitcherState = {
  projectId: 'global',
  conversationId: null,
  isDirty: false,
  budgetTokens: 0,
  budgetCap: 20000,
  skills: [],
  plugins: [],
  mcps: [],
};

function callMcpAppTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  const id = rpcSeq++;
  return new Promise((resolve, reject) => {
    pendingRpc.set(id, { resolve, reject });
    window.parent.postMessage(
      {
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name, arguments: args },
      },
      '*',
    );
  });
}

function hydrateFromStructuredContent(sc: Record<string, unknown> | undefined): SwitcherState {
  if (!sc) return cachedState;
  if (typeof sc.projectId === 'string') currentProjectId = sc.projectId;
  if (typeof sc.rootConversationId === 'string' || sc.rootConversationId === null) {
    currentConversationId = sc.rootConversationId as string | null;
  }
  const policy = (sc.policy ?? {}) as {
    projectDefaults?: Record<string, { skills?: Record<string, string>; plugins?: Record<string, string>; mcps?: Record<string, string> }>;
    conversationOverrides?: Record<string, { skills?: Record<string, string>; plugins?: Record<string, string>; mcps?: Record<string, string> }>;
    draftOverrides?: Record<string, { layer?: { skills?: Record<string, string>; plugins?: Record<string, string>; mcps?: Record<string, string> } }>;
  };
  const def = policy.projectDefaults?.[currentProjectId] ?? {};
  const ov = currentConversationId
    ? (policy.conversationOverrides?.[currentConversationId] ?? {})
    : (policy.draftOverrides?.[currentProjectId]?.layer ?? {});
  const skillIds = Array.from(new Set([...Object.keys(def.skills ?? {}), ...Object.keys(ov.skills ?? {})]));
  const pluginIds = Array.from(new Set([...Object.keys(def.plugins ?? {}), ...Object.keys(ov.plugins ?? {})]));
  const mcpIds = Array.from(new Set([...Object.keys(def.mcps ?? {}), ...Object.keys(ov.mcps ?? {})]));

  const isDirty =
    Object.keys(ov.skills ?? {}).length > 0 ||
    Object.keys(ov.plugins ?? {}).length > 0 ||
    Object.keys(ov.mcps ?? {}).length > 0;

  cachedState = {
    projectId: currentProjectId,
    conversationId: currentConversationId,
    isDirty,
    budgetTokens: cachedState.budgetTokens,
    budgetCap: 20000,
    skills: skillIds.map((id) => ({
      id,
      name: id.replace(/^(project|global):/, ''),
      scope: id.startsWith('project:') ? 'project' : 'global',
      state: ((ov.skills?.[id] ?? def.skills?.[id] ?? 'manual') as 'auto' | 'manual' | 'off'),
      tokens: 0,
    })),
    plugins: pluginIds.map((id) => ({
      id,
      name: id,
      state: ((ov.plugins?.[id] ?? def.plugins?.[id] ?? 'on') as 'on' | 'off'),
      bundledSkills: [],
      bundledMcps: [],
    })),
    mcps: mcpIds.map((id) => ({
      id,
      name: id,
      state: ((ov.mcps?.[id] ?? def.mcps?.[id] ?? 'on') as 'on' | 'off'),
      tokens: 0,
    })),
  };
  return cachedState;
}

window.addEventListener('message', (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;
  if (typeof msg.id === 'number' && pendingRpc.has(msg.id)) {
    const entry = pendingRpc.get(msg.id)!;
    pendingRpc.delete(msg.id);
    if (msg.error) entry.reject(new Error(msg.error.message || 'MCP App RPC error'));
    else entry.resolve(msg.result);
    return;
  }
  if (msg.method === 'ui/notifications/tool-result') {
    hydrateFromStructuredContent(msg.params?.structuredContent as Record<string, unknown> | undefined);
  }
});

// Send SEP-1865 handshake on boot
try {
  window.parent.postMessage(
    {
      jsonrpc: '2.0',
      id: rpcSeq++,
      method: 'ui/initialize',
      params: { appInfo: { name: 'antigravity-lift-switcher', version: '2.0.0' }, protocolVersion: '2026-01-26' },
    },
    '*',
  );
  window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} }, '*');
} catch {
  // Standalone preview mode
}

const adapter: SwitcherAdapter = {
  async getState() {
    try {
      const res = (await callMcpAppTool('lift_app_get_state', {
        projectId: currentProjectId,
        rootConversationId: currentConversationId,
      })) as { structuredContent?: Record<string, unknown> };
      return hydrateFromStructuredContent(res?.structuredContent);
    } catch {
      return cachedState;
    }
  },
  async toggleItem(req: ToggleItemRequest) {
    const res = (await callMcpAppTool('lift_app_toggle_item', {
      projectId: currentProjectId,
      rootConversationId: currentConversationId,
      kind: req.kind,
      id: req.id,
      value: req.value,
    })) as { structuredContent?: Record<string, unknown> };
    return hydrateFromStructuredContent(res?.structuredContent);
  },
  async applyDefault() {
    const res = (await callMcpAppTool('lift_app_apply_default', {
      projectId: currentProjectId,
      rootConversationId: currentConversationId,
    })) as { structuredContent?: Record<string, unknown> };
    return hydrateFromStructuredContent(res?.structuredContent);
  },
  async resetDefault() {
    const res = (await callMcpAppTool('lift_app_reset_default', {
      projectId: currentProjectId,
      rootConversationId: currentConversationId,
    })) as { structuredContent?: Record<string, unknown> };
    return hydrateFromStructuredContent(res?.structuredContent);
  },
  async openSidecar() {
    window.open('sidecar://antigravity-lift/panel/', '_blank');
  },
};

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<CapabilitySwitcher adapter={adapter} />);
}

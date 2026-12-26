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
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { homedir } from 'node:os';

export type SkillPolicyState = 'auto' | 'manual' | 'off';
export type TogglePolicyState = 'on' | 'off';

export interface PolicyLayer {
  skills: Record<string, SkillPolicyState>;
  plugins: Record<string, TogglePolicyState>;
  mcps: Record<string, TogglePolicyState>;
}

export interface DraftEntry {
  layer: PolicyLayer;
  createdAt: string;
  ttlMs: number;
}

export interface PolicyStateFile {
  version: 1;
  projectDefaults: Record<string, PolicyLayer>;
  draftOverrides: Record<string, DraftEntry>;
  conversationOverrides: Record<string, PolicyLayer>;
}

export interface PolicyInventory {
  skills: Array<{ id: string; defaultState: SkillPolicyState }>;
  plugins: Array<{ id: string; defaultState: TogglePolicyState }>;
  mcps: Array<{ id: string; defaultState: TogglePolicyState }>;
}

export interface EffectivePolicyResult {
  skills: Record<string, SkillPolicyState>;
  plugins: Record<string, TogglePolicyState>;
  mcps: Record<string, TogglePolicyState>;
  isDirty: boolean;
}

export type PolicyItemMutation =
  | { kind: 'skill'; id: string; value: SkillPolicyState }
  | { kind: 'plugin'; id: string; value: TogglePolicyState }
  | { kind: 'mcp'; id: string; value: TogglePolicyState };

export interface PolicyTarget {
  projectId: string;
  conversationId: string | null;
}

export type DraftBindRejectReason =
  | 'already_exists'
  | 'existing_conversation'
  | 'expired'
  | 'no_draft';

export const DEFAULT_DRAFT_TTL_MS = 5 * 60 * 1000;
const LOCK_STALE_MS = 10_000;
const LOCK_MAX_WAIT_MS = 3_000;
const LOCK_RETRY_MS = 15;

export function getDefaultPolicyStatePath(): string {
  return join(homedir(), '.lift', 'policy-state.json');
}

export function createEmptyPolicyLayer(): PolicyLayer {
  return { skills: {}, plugins: {}, mcps: {} };
}

export function createEmptyPolicyState(): PolicyStateFile {
  return {
    version: 1,
    projectDefaults: {},
    draftOverrides: {},
    conversationOverrides: {},
  };
}

function cloneLayer(layer?: Partial<PolicyLayer>): PolicyLayer {
  return {
    skills: { ...(layer?.skills ?? {}) },
    plugins: { ...(layer?.plugins ?? {}) },
    mcps: { ...(layer?.mcps ?? {}) },
  };
}

function normalizeStateFile(raw: unknown): PolicyStateFile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) return null;

  const state = createEmptyPolicyState();

  if (obj.projectDefaults && typeof obj.projectDefaults === 'object' && !Array.isArray(obj.projectDefaults)) {
    for (const [k, v] of Object.entries(obj.projectDefaults as Record<string, unknown>)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        state.projectDefaults[k] = cloneLayer(v as Partial<PolicyLayer>);
      }
    }
  }

  if (obj.conversationOverrides && typeof obj.conversationOverrides === 'object' && !Array.isArray(obj.conversationOverrides)) {
    for (const [k, v] of Object.entries(obj.conversationOverrides as Record<string, unknown>)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        state.conversationOverrides[k] = cloneLayer(v as Partial<PolicyLayer>);
      }
    }
  }

  if (obj.draftOverrides && typeof obj.draftOverrides === 'object' && !Array.isArray(obj.draftOverrides)) {
    for (const [k, v] of Object.entries(obj.draftOverrides as Record<string, unknown>)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const entry = v as Record<string, unknown>;
        const createdAt = typeof entry.createdAt === 'string' ? entry.createdAt : new Date().toISOString();
        const ttlMs = typeof entry.ttlMs === 'number' && entry.ttlMs > 0 ? entry.ttlMs : DEFAULT_DRAFT_TTL_MS;
        state.draftOverrides[k] = {
          layer: cloneLayer(entry.layer as Partial<PolicyLayer>),
          createdAt,
          ttlMs,
        };
      }
    }
  }

  return state;
}

function backupCorruptFile(statePath: string): void {
  try {
    if (!existsSync(statePath)) return;
    const dir = dirname(statePath);
    const ext = extname(statePath);
    const stem = basename(statePath, ext);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = join(dir, `${stem}.corrupt.${stamp}${ext || '.json'}`);
    copyFileSync(statePath, backupPath);
  } catch {
    // Best-effort backup; never crash on recovery.
  }
}

function sleepSync(ms: number): void {
  const sab = new SharedArrayBuffer(4);
  const view = new Int32Array(sab);
  Atomics.wait(view, 0, 0, ms);
}

function withPolicyLock<T>(statePath: string, fn: () => T): T {
  const dir = dirname(statePath);
  mkdirSync(dir, { recursive: true });
  const lockPath = `${statePath}.lock`;
  const deadline = Date.now() + LOCK_MAX_WAIT_MS;
  let fd: number | null = null;

  while (fd === null) {
    try {
      fd = openSync(lockPath, 'wx');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'EEXIST') throw err;

      // Recover stale lock left by a crashed process
      try {
        const st = statSync(lockPath);
        if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
          unlinkSync(lockPath);
          continue;
        }
      } catch {
        // Lock was released concurrently; retry immediately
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
      // ignore
    }
    try {
      unlinkSync(lockPath);
    } catch {
      // ignore
    }
  }
}

function writePolicyStateAtomic(state: PolicyStateFile, statePath: string): void {
  const dir = dirname(statePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${statePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(state, null, 2) + '\n', 'utf8');
  renameSync(tmpPath, statePath);
}

export function loadPolicyState(statePath: string = getDefaultPolicyStatePath()): PolicyStateFile {
  if (!existsSync(statePath)) {
    return createEmptyPolicyState();
  }

  try {
    const raw = readFileSync(statePath, 'utf8');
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

export function updatePolicyState<T>(
  mutator: (state: PolicyStateFile) => { state: PolicyStateFile; result: T },
  statePath: string = getDefaultPolicyStatePath(),
): T {
  return withPolicyLock(statePath, () => {
    const current = loadPolicyState(statePath);
    const { state: next, result } = mutator(current);
    writePolicyStateAtomic(next, statePath);
    return result;
  });
}

function resolveLayerAgainstInventory(
  baseLayer: PolicyLayer | undefined,
  overrideLayer: PolicyLayer | undefined,
  inventory: PolicyInventory,
): { skills: Record<string, SkillPolicyState>; plugins: Record<string, TogglePolicyState>; mcps: Record<string, TogglePolicyState> } {
  const skills: Record<string, SkillPolicyState> = {};
  for (const item of inventory.skills) {
    skills[item.id] = overrideLayer?.skills[item.id] ?? baseLayer?.skills[item.id] ?? item.defaultState;
  }

  const plugins: Record<string, TogglePolicyState> = {};
  for (const item of inventory.plugins) {
    plugins[item.id] = overrideLayer?.plugins[item.id] ?? baseLayer?.plugins[item.id] ?? item.defaultState;
  }

  const mcps: Record<string, TogglePolicyState> = {};
  for (const item of inventory.mcps) {
    mcps[item.id] = overrideLayer?.mcps[item.id] ?? baseLayer?.mcps[item.id] ?? item.defaultState;
  }

  return { skills, plugins, mcps };
}

export function resolveEffectivePolicy(
  state: PolicyStateFile,
  projectId: string,
  conversationId: string | null,
  inventory: PolicyInventory,
): EffectivePolicyResult {
  const projectDefault = state.projectDefaults[projectId];
  const override =
    conversationId === null
      ? state.draftOverrides[projectId]?.layer
      : state.conversationOverrides[conversationId];

  const baseResolved = resolveLayerAgainstInventory(projectDefault, undefined, inventory);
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

function applyMutationToLayer(layer: PolicyLayer, item: PolicyItemMutation): PolicyLayer {
  const next = cloneLayer(layer);
  if (item.kind === 'skill') {
    next.skills[item.id] = item.value;
  } else if (item.kind === 'plugin') {
    next.plugins[item.id] = item.value;
  } else {
    next.mcps[item.id] = item.value;
  }
  return next;
}

export function setTargetItemState(
  state: PolicyStateFile,
  target: PolicyTarget,
  item: PolicyItemMutation,
  now: Date = new Date(),
): PolicyStateFile {
  const next: PolicyStateFile = {
    version: 1,
    projectDefaults: { ...state.projectDefaults },
    draftOverrides: { ...state.draftOverrides },
    conversationOverrides: { ...state.conversationOverrides },
  };

  if (target.conversationId === null) {
    const existingDraft = state.draftOverrides[target.projectId];
    const baseLayer = existingDraft?.layer ?? createEmptyPolicyLayer();
    next.draftOverrides[target.projectId] = {
      layer: applyMutationToLayer(baseLayer, item),
      createdAt: now.toISOString(),
      ttlMs: existingDraft?.ttlMs ?? DEFAULT_DRAFT_TTL_MS,
    };
  } else {
    const existingConv = state.conversationOverrides[target.conversationId] ?? createEmptyPolicyLayer();
    next.conversationOverrides[target.conversationId] = applyMutationToLayer(existingConv, item);
  }

  return next;
}

export function applyConversationToProjectDefault(
  state: PolicyStateFile,
  projectId: string,
  conversationId: string | null,
): PolicyStateFile {
  const sourceLayer =
    conversationId === null
      ? state.draftOverrides[projectId]?.layer
      : state.conversationOverrides[conversationId];

  if (!sourceLayer) return state;

  const existingDefault = cloneLayer(state.projectDefaults[projectId]);
  const mergedDefault: PolicyLayer = {
    skills: { ...existingDefault.skills, ...sourceLayer.skills },
    plugins: { ...existingDefault.plugins, ...sourceLayer.plugins },
    mcps: { ...existingDefault.mcps, ...sourceLayer.mcps },
  };

  const next: PolicyStateFile = {
    version: 1,
    projectDefaults: {
      ...state.projectDefaults,
      [projectId]: mergedDefault,
    },
    draftOverrides: { ...state.draftOverrides },
    conversationOverrides: { ...state.conversationOverrides },
  };

  if (conversationId === null) {
    delete next.draftOverrides[projectId];
  } else {
    delete next.conversationOverrides[conversationId];
  }

  return next;
}

export function resetConversationToProjectDefault(
  state: PolicyStateFile,
  projectId: string,
  conversationId: string | null,
): PolicyStateFile {
  const next: PolicyStateFile = {
    version: 1,
    projectDefaults: { ...state.projectDefaults },
    draftOverrides: { ...state.draftOverrides },
    conversationOverrides: { ...state.conversationOverrides },
  };

  if (conversationId === null) {
    delete next.draftOverrides[projectId];
  } else {
    delete next.conversationOverrides[conversationId];
  }

  return next;
}

export function bindDraftToConversation(
  state: PolicyStateFile,
  projectId: string,
  rootConversationId: string,
  opts?: { hasPriorTurns?: boolean; now?: Date },
): { state: PolicyStateFile; bound: boolean; reason?: DraftBindRejectReason } {
  const draft = state.draftOverrides[projectId];
  if (!draft) {
    return { state, bound: false, reason: 'no_draft' };
  }

  if (state.conversationOverrides[rootConversationId]) {
    return { state, bound: false, reason: 'already_exists' };
  }

  if (opts?.hasPriorTurns) {
    return { state, bound: false, reason: 'existing_conversation' };
  }

  const nowMs = (opts?.now ?? new Date()).getTime();
  const createdMs = Date.parse(draft.createdAt);
  const ttlMs = draft.ttlMs > 0 ? draft.ttlMs : DEFAULT_DRAFT_TTL_MS;
  if (!Number.isFinite(createdMs) || nowMs - createdMs > ttlMs) {
    return { state, bound: false, reason: 'expired' };
  }

  const next: PolicyStateFile = {
    version: 1,
    projectDefaults: { ...state.projectDefaults },
    draftOverrides: { ...state.draftOverrides },
    conversationOverrides: {
      ...state.conversationOverrides,
      [rootConversationId]: cloneLayer(draft.layer),
    },
  };
  delete next.draftOverrides[projectId];

  return { state: next, bound: true };
}

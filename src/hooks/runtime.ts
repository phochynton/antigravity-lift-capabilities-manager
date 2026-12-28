import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  bindDraftToConversation,
  loadPolicyState,
  resolveEffectivePolicy,
  updatePolicyState,
  type PolicyInventory,
  type SkillPolicyState,
  type TogglePolicyState,
} from '../core/policy.js';
import { parseMcpToolCall } from '../core/tool-naming.js';
import { validateConversationId } from '../core/environment.js';

export interface HookPayload {
  hookEventName?: string;
  conversationId?: string;
  rootConversationId?: string;
  parentConversationId?: string;
  cwd?: string;
  workspacePaths?: string[];
  transcriptPath?: string;
  invocationNum?: number;
  initialNumSteps?: number;
  toolCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
}

export interface HookSkillItem {
  id: string;
  name: string;
  description: string;
  path: string;
  defaultState: SkillPolicyState;
}

export interface HookInventory extends PolicyInventory {
  skills: HookSkillItem[];
  plugins: Array<{ id: string; defaultState: TogglePolicyState }>;
  mcps: Array<{ id: string; defaultState: TogglePolicyState }>;
}

export interface HookRuntimeOptions {
  statePath?: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
  askTools?: Set<string>;
  resolveProjectId: (payload: HookPayload) => string;
  listInventory: (projectId: string, payload: HookPayload) => HookInventory;
}

export function resolveRootConversationId(
  payload: HookPayload,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const candidates = [
    payload.rootConversationId,
    payload.parentConversationId,
    env.ANTIGRAVITY_ROOT_CONVERSATION_ID,
    payload.conversationId,
    env.ANTIGRAVITY_CONVERSATION_ID,
  ];
  for (const val of candidates) {
    if (typeof val !== 'string') continue;
    const valid = validateConversationId(val.trim());
    if (valid) {
      return valid;
    }
  }
  const cwd = payload.cwd || process.cwd();
  const hash = createHash('sha1').update(cwd).digest('hex').slice(0, 12);
  return `unscoped:${hash}`;
}

export function transcriptHasPriorTurns(transcriptPath?: string): boolean {
  if (!transcriptPath || !existsSync(transcriptPath)) return false;
  try {
    const raw = readFileSync(transcriptPath, 'utf8').trim();
    if (!raw) return false;
    return raw.split('\n').some((line) => line.trim().length > 0);
  } catch {
    return false;
  }
}

function normalizePathForMatch(p: string): string {
  const forward = p.replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? forward.toLowerCase() : forward;
}

function extractToolTargetStrings(toolName: string, args?: Record<string, unknown>): string[] {
  if (!args) return [];
  const targets: string[] = [];
  const pushStr = (v: unknown) => {
    if (typeof v === 'string' && v.trim()) targets.push(v.trim());
  };

  if (toolName === 'read_file' || toolName === 'view_file') {
    pushStr(args.Path);
    pushStr(args.path);
    pushStr(args.AbsolutePath);
    pushStr(args.filePath);
  } else if (toolName === 'grep_search' || toolName === 'find_by_name') {
    pushStr(args.SearchPath);
    pushStr(args.SearchDirectory);
    pushStr(args.path);
  } else if (toolName === 'run_command') {
    pushStr(args.CommandLine);
    pushStr(args.commandLine);
    pushStr(args.command);
  }
  return targets;
}

export function handleSessionStart(
  payload: HookPayload,
  opts: HookRuntimeOptions,
): Record<string, unknown> {
  const projectId = opts.resolveProjectId(payload);
  const rootId = resolveRootConversationId(payload, opts.env);
  const hasPriorTurns =
    (typeof payload.initialNumSteps === 'number' && payload.initialNumSteps > 0) ||
    transcriptHasPriorTurns(payload.transcriptPath);

  const currentState = loadPolicyState(opts.statePath);
  let state = currentState;

  if (currentState.draftOverrides[projectId]) {
    state = updatePolicyState((live) => {
      const bound = bindDraftToConversation(live, projectId, rootId, {
        hasPriorTurns,
        now: opts.now,
      });
      return { state: bound.state, result: bound.state };
    }, opts.statePath);
  }

  const inventory = opts.listInventory(projectId, payload);
  const effective = resolveEffectivePolicy(state, projectId, rootId, inventory);

  const autoSkills = inventory.skills.filter((s) => effective.skills[s.id] === 'auto');
  if (autoSkills.length === 0) {
    return {};
  }

  const lines = autoSkills.map((s) => `- ${s.name} (${s.path})${s.description ? `: ${s.description}` : ''}`);
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: `[Antigravity Lift] Active auto-invoked Skills for this conversation:\n${lines.join('\n')}`,
        },
      },
    ],
  };
}

export function handlePreInvocation(
  payload: HookPayload,
  _opts: HookRuntimeOptions,
): Record<string, unknown> {
  if ((payload.invocationNum ?? 0) > 0) {
    return {};
  }
  return {};
}

export function handlePreToolUse(
  payload: HookPayload,
  opts: HookRuntimeOptions,
): Record<string, unknown> {
  const toolName = payload.toolCall?.name || '';
  if (!toolName) return {};

  const projectId = opts.resolveProjectId(payload);
  const rootId = resolveRootConversationId(payload, opts.env);
  const state = loadPolicyState(opts.statePath);
  const inventory = opts.listInventory(projectId, payload);
  const effective = resolveEffectivePolicy(state, projectId, rootId, inventory);

  // 1. Guard MCP & Plugin tool calls
  const knownServers = [...inventory.mcps.map((m) => m.id), ...inventory.plugins.map((p) => p.id)];
  const parsedMcp = parseMcpToolCall(toolName, payload.toolCall?.args, knownServers);
  if (parsedMcp) {
    if (effective.mcps[parsedMcp.serverId] === 'off' || effective.plugins[parsedMcp.serverId] === 'off') {
      return {
        decision: 'deny',
        reason: `[Antigravity Lift] "${parsedMcp.serverId}" is disabled for this conversation.`,
      };
    }
    const qualified = `${parsedMcp.serverId}.${parsedMcp.toolName}`;
    if (opts.askTools?.has(qualified)) {
      return {
        decision: 'ask',
        reason: `[Antigravity Lift] Tool "${qualified}" requires confirmation.`,
      };
    }
  }

  // 2. Guardrail against accidental access to disabled Skill paths
  const targets = extractToolTargetStrings(toolName, payload.toolCall?.args);
  if (targets.length > 0) {
    const disabledSkillDirs = inventory.skills
      .filter((s) => effective.skills[s.id] === 'off' && s.path)
      .map((s) => {
        const fileNorm = normalizePathForMatch(s.path);
        const lastSlash = fileNorm.lastIndexOf('/');
        const dirNorm = lastSlash > 0 ? fileNorm.slice(0, lastSlash) : dirname(fileNorm);
        return {
          name: s.name,
          dirNorm,
          fileNorm,
        };
      });

    for (const rawTarget of targets) {
      const targetNorm = normalizePathForMatch(rawTarget);
      for (const skill of disabledSkillDirs) {
        if (
          targetNorm === skill.fileNorm ||
          targetNorm === skill.dirNorm ||
          targetNorm.includes(`${skill.dirNorm}/`) ||
          targetNorm.includes(skill.fileNorm)
        ) {
          return {
            decision: 'deny',
            reason: `[Antigravity Lift] Skill "${skill.name}" is disabled for this conversation.`,
          };
        }
      }
    }
  }

  return {};
}

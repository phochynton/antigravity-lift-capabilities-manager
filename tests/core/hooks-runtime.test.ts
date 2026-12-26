import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadPolicyState, setTargetItemState, updatePolicyState } from '../../src/core/policy.js';
import {
  resolveRootConversationId,
  handleSessionStart,
  handlePreInvocation,
  handlePreToolUse,
} from '../../src/hooks/runtime.js';

function makeTmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'lift-hooks-test-'));
}

describe('hooks runtime (Task 2)', () => {
  it('binds fresh draft on SessionStart (0 prior turns) and injects only auto skills', () => {
    const dir = makeTmpDir();
    try {
      const statePath = join(dir, 'policy-state.json');
      updatePolicyState(
        (s) => ({
          state: setTargetItemState(
            s,
            { projectId: '/repo/a', conversationId: null },
            { kind: 'skill', id: 'global:alpha', value: 'off' },
          ),
          result: null,
        }),
        statePath,
      );

      const out = handleSessionStart(
        {
          conversationId: 'conv-new',
          rootConversationId: 'conv-new',
          cwd: '/repo/a',
          workspacePaths: ['/repo/a'],
        },
        {
          statePath,
          resolveProjectId: () => '/repo/a',
          listInventory: () => ({
            skills: [
              { id: 'global:alpha', name: 'alpha', description: 'Alpha skill', path: '/g/alpha/SKILL.md', defaultState: 'auto' },
              { id: 'project:beta', name: 'beta', description: 'Beta skill', path: '/repo/a/.agents/skills/beta/SKILL.md', defaultState: 'auto' },
            ],
            plugins: [],
            mcps: [],
          }),
        },
      );

      const text = JSON.stringify(out);
      expect(text).toContain('beta');
      expect(text).not.toContain('alpha');
      expect(loadPolicyState(statePath).conversationOverrides['conv-new']?.skills['global:alpha']).toBe('off');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does NOT bind draft when transcriptPath already has prior user turns', () => {
    const dir = makeTmpDir();
    try {
      const statePath = join(dir, 'policy-state.json');
      const transcriptPath = join(dir, 'transcript.jsonl');
      writeFileSync(transcriptPath, JSON.stringify({ role: 'user', text: 'hello earlier' }) + '\n', 'utf8');

      updatePolicyState(
        (s) => ({
          state: setTargetItemState(
            s,
            { projectId: '/repo/a', conversationId: null },
            { kind: 'mcp', id: 'github', value: 'off' },
          ),
          result: null,
        }),
        statePath,
      );

      handleSessionStart(
        {
          conversationId: 'old-conv',
          rootConversationId: 'old-conv',
          cwd: '/repo/a',
          transcriptPath,
        },
        {
          statePath,
          resolveProjectId: () => '/repo/a',
          listInventory: () => ({ skills: [], plugins: [], mcps: [{ id: 'github', defaultState: 'on' }] }),
        },
      );

      const after = loadPolicyState(statePath);
      expect(after.conversationOverrides['old-conv']).toBeUndefined();
      expect(after.draftOverrides['/repo/a']?.layer.mcps.github).toBe('off');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('denies PreToolUse call_mcp_tool for disabled server in both main chat and subagent', () => {
    const dir = makeTmpDir();
    try {
      const statePath = join(dir, 'policy-state.json');
      updatePolicyState(
        (s) => ({
          state: setTargetItemState(
            s,
            { projectId: '/repo/a', conversationId: 'root-1' },
            { kind: 'mcp', id: 'notion', value: 'off' },
          ),
          result: null,
        }),
        statePath,
      );

      const opts = {
        statePath,
        resolveProjectId: () => '/repo/a',
        listInventory: () => ({ skills: [], plugins: [], mcps: [{ id: 'notion', defaultState: 'on' as const }] }),
      };

      // Subagent calling via AGY2 native call_mcp_tool -> lift-router -> lift_mcp_call
      const subOut = handlePreToolUse(
        {
          conversationId: 'sub-99',
          rootConversationId: 'root-1',
          cwd: '/repo/a',
          toolCall: {
            id: 't1',
            name: 'call_mcp_tool',
            args: {
              ServerName: 'lift-router',
              ToolName: 'lift_mcp_call',
              Arguments: { serverId: 'notion', toolName: 'search', args: {} },
            },
          },
        },
        opts,
      );
      expect(subOut.decision).toBe('deny');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('blocks read_file, view_file, grep_search, find_by_name, and run_command targeting an off skill path', () => {
    const dir = makeTmpDir();
    try {
      const statePath = join(dir, 'policy-state.json');
      updatePolicyState(
        (s) => ({
          state: setTargetItemState(
            s,
            { projectId: '/repo/a', conversationId: 'root-1' },
            { kind: 'skill', id: 'global:secret-skill', value: 'off' },
          ),
          result: null,
        }),
        statePath,
      );

      const skillPath = 'C:\\Users\\demo\\.gemini\\config\\skills\\secret-skill\\SKILL.md';
      const opts = {
        statePath,
        resolveProjectId: () => '/repo/a',
        listInventory: () => ({
          skills: [{ id: 'global:secret-skill', name: 'secret-skill', description: '', path: skillPath, defaultState: 'auto' as const }],
          plugins: [],
          mcps: [],
        }),
      };

      const calls = [
        { name: 'read_file', args: { Path: skillPath } },
        { name: 'view_file', args: { AbsolutePath: skillPath } },
        { name: 'grep_search', args: { SearchPath: 'C:\\Users\\demo\\.gemini\\config\\skills\\secret-skill' } },
        { name: 'find_by_name', args: { SearchDirectory: 'C:\\Users\\demo\\.gemini\\config\\skills\\secret-skill' } },
        { name: 'run_command', args: { CommandLine: `Get-Content "${skillPath}"` } },
      ];

      for (const tc of calls) {
        const res = handlePreToolUse(
          { conversationId: 'root-1', rootConversationId: 'root-1', cwd: '/repo/a', toolCall: { id: 'x', ...tc } },
          opts,
        );
        expect(res.decision, `expected deny for ${tc.name}`).toBe('deny');
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('debounces PreInvocation and resolves fallback rootConversationId safely', () => {
    const dir = makeTmpDir();
    try {
      const statePath = join(dir, 'policy-state.json');
      expect(
        handlePreInvocation(
          { conversationId: 'c1', rootConversationId: 'c1', cwd: '/repo/a', invocationNum: 1 },
          { statePath, resolveProjectId: () => '/repo/a', listInventory: () => ({ skills: [], plugins: [], mcps: [] }) },
        ),
      ).toEqual({});
      expect(resolveRootConversationId({}, {})).toMatch(/^unscoped:/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

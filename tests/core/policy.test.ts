import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  loadPolicyState,
  updatePolicyState,
  resolveEffectivePolicy,
  setTargetItemState,
  applyConversationToProjectDefault,
  resetConversationToProjectDefault,
  bindDraftToConversation,
} from '../../src/core/policy.js';

function makeTmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'lift-policy-test-'));
}

describe('policy engine (Task 1)', () => {
  it('inherits project default and isolates conversation overrides', () => {
    const dir = makeTmpDir();
    try {
      const statePath = join(dir, 'policy-state.json');
      let state = loadPolicyState(statePath);
      state = setTargetItemState(
        state,
        { projectId: 'proj-a', conversationId: 'conv-1' },
        { kind: 'skill', id: 'global:s1', value: 'off' },
      );
      state = applyConversationToProjectDefault(state, 'proj-a', 'conv-1');
      state = setTargetItemState(
        state,
        { projectId: 'proj-a', conversationId: 'conv-2' },
        { kind: 'skill', id: 'global:s1', value: 'auto' },
      );

      const inv = {
        skills: [{ id: 'global:s1', defaultState: 'manual' as const }],
        plugins: [{ id: 'plug-1', defaultState: 'on' as const }],
        mcps: [{ id: 'github', defaultState: 'on' as const }],
      };

      const r1 = resolveEffectivePolicy(state, 'proj-a', 'conv-1', inv);
      const r2 = resolveEffectivePolicy(state, 'proj-a', 'conv-2', inv);
      const r3 = resolveEffectivePolicy(state, 'proj-a', 'conv-3', inv);

      expect(r1.skills['global:s1']).toBe('off');
      expect(r1.isDirty).toBe(false);
      expect(r2.skills['global:s1']).toBe('auto');
      expect(r2.isDirty).toBe(true);
      expect(r3.skills['global:s1']).toBe('off');
      expect(r3.isDirty).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('ignores stale capability IDs absent from live inventory when computing isDirty', () => {
    const dir = makeTmpDir();
    try {
      const statePath = join(dir, 'policy-state.json');
      let state = loadPolicyState(statePath);
      state = setTargetItemState(
        state,
        { projectId: 'proj-a', conversationId: 'conv-1' },
        { kind: 'skill', id: 'global:deleted-skill', value: 'off' },
      );
      state = setTargetItemState(
        state,
        { projectId: 'proj-a', conversationId: 'conv-1' },
        { kind: 'mcp', id: 'deleted-mcp', value: 'off' },
      );

      const inv = {
        skills: [{ id: 'global:live-skill', defaultState: 'manual' as const }],
        plugins: [],
        mcps: [{ id: 'live-mcp', defaultState: 'on' as const }],
      };
      const res = resolveEffectivePolicy(state, 'proj-a', 'conv-1', inv);
      expect(res.isDirty).toBe(false);
      expect(res.skills['global:deleted-skill']).toBeUndefined();
      expect(res.mcps['deleted-mcp']).toBeUndefined();
      expect(res.skills['global:live-skill']).toBe('manual');
      expect(res.mcps['live-mcp']).toBe('on');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('backs up corrupted JSON before returning fresh state and serializes locked updates', () => {
    const dir = makeTmpDir();
    try {
      const statePath = join(dir, 'policy-state.json');
      writeFileSync(statePath, '{corrupt json', 'utf8');

      const state = loadPolicyState(statePath);
      expect(state.version).toBe(1);
      expect('activeContext' in state).toBe(false);
      expect(readdirSync(dir).some((f) => f.startsWith('policy-state.corrupt.'))).toBe(true);

      updatePolicyState(
        (s) => ({
          state: setTargetItemState(
            s,
            { projectId: 'p1', conversationId: 'c1' },
            { kind: 'mcp', id: 'm1', value: 'off' },
          ),
          result: 'ok1',
        }),
        statePath,
      );
      updatePolicyState(
        (s) => ({
          state: setTargetItemState(
            s,
            { projectId: 'p1', conversationId: 'c2' },
            { kind: 'mcp', id: 'm2', value: 'off' },
          ),
          result: 'ok2',
        }),
        statePath,
      );

      const reloaded = loadPolicyState(statePath);
      expect(reloaded.conversationOverrides.c1?.mcps.m1).toBe('off');
      expect(reloaded.conversationOverrides.c2?.mcps.m2).toBe('off');
      expect(readdirSync(dir).some((f) => f.endsWith('.lock'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses to bind draft to existing conversation, prior-turn conversation, or expired draft', () => {
    const dir = makeTmpDir();
    try {
      const t0 = new Date('2026-12-26T10:00:00Z');
      let state = loadPolicyState(join(dir, 'missing.json'));
      state = setTargetItemState(
        state,
        { projectId: 'proj-a', conversationId: null },
        { kind: 'mcp', id: 'github', value: 'off' },
        t0,
      );
      state = setTargetItemState(
        state,
        { projectId: 'proj-b', conversationId: null },
        { kind: 'mcp', id: 'github', value: 'on' },
        t0,
      );
      state = setTargetItemState(
        state,
        { projectId: 'proj-a', conversationId: 'existing-conv' },
        { kind: 'plugin', id: 'p1', value: 'off' },
        t0,
      );

      // 1. Existing override refuses draft
      const rExisting = bindDraftToConversation(state, 'proj-a', 'existing-conv', { hasPriorTurns: false, now: t0 });
      expect(rExisting.bound).toBe(false);
      expect(rExisting.reason).toBe('already_exists');

      // 2. Prior-turn conversation refuses draft
      const rPrior = bindDraftToConversation(state, 'proj-a', 'resumed-conv', { hasPriorTurns: true, now: t0 });
      expect(rPrior.bound).toBe(false);
      expect(rPrior.reason).toBe('existing_conversation');

      // 3. Expired draft (> 5 min TTL) refuses draft
      const rExpired = bindDraftToConversation(state, 'proj-a', 'late-conv', {
        hasPriorTurns: false,
        now: new Date('2026-12-26T10:06:00Z'),
      });
      expect(rExpired.bound).toBe(false);
      expect(rExpired.reason).toBe('expired');

      // 4. Fresh new conversation within TTL binds draft and leaves proj-b draft untouched
      const rOk = bindDraftToConversation(state, 'proj-a', 'brand-new-conv', {
        hasPriorTurns: false,
        now: new Date('2026-12-26T10:01:00Z'),
      });
      expect(rOk.bound).toBe(true);
      expect(rOk.state.conversationOverrides['brand-new-conv']?.mcps.github).toBe('off');
      expect(rOk.state.draftOverrides['proj-a']).toBeUndefined();
      expect(rOk.state.draftOverrides['proj-b']?.layer.mcps.github).toBe('on');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resets conversation override or draft back to project default', () => {
    const dir = makeTmpDir();
    try {
      let state = loadPolicyState(join(dir, 'missing.json'));
      state = setTargetItemState(
        state,
        { projectId: 'proj-a', conversationId: 'conv-1' },
        { kind: 'plugin', id: 'p1', value: 'off' },
      );
      state = resetConversationToProjectDefault(state, 'proj-a', 'conv-1');
      expect(state.conversationOverrides['conv-1']).toBeUndefined();

      state = setTargetItemState(
        state,
        { projectId: 'proj-a', conversationId: null },
        { kind: 'plugin', id: 'p1', value: 'off' },
      );
      state = resetConversationToProjectDefault(state, 'proj-a', null);
      expect(state.draftOverrides['proj-a']).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

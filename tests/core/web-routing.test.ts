import { describe, expect, it } from 'vitest';
import {
  resolveDisplayConversationId,
  resolvePanelView,
  sanitizeMutationPayload,
} from '../../web/src/routing.js';

describe('web/src/routing', () => {
  describe('resolvePanelView', () => {
    it('returns aux for root path without query override', () => {
      expect(resolvePanelView('/', '')).toBe('aux');
      expect(resolvePanelView('/index.html', '')).toBe('aux');
    });

    it('returns full for /full path without query override', () => {
      expect(resolvePanelView('/full', '')).toBe('full');
      expect(resolvePanelView('/full/', '')).toBe('full');
      expect(resolvePanelView('/full', '?foo=bar')).toBe('full');
    });

    it('respects explicit ?view= query parameter override', () => {
      expect(resolvePanelView('/', '?view=full')).toBe('full');
      expect(resolvePanelView('/full', '?view=aux')).toBe('aux');
      expect(resolvePanelView('/', '?foo=1&view=full&bar=2')).toBe('full');
      expect(resolvePanelView('/full', '?foo=1&view=aux')).toBe('aux');
    });
  });

  describe('resolveDisplayConversationId', () => {
    it('prefers hostId over sidecarId and URL query', () => {
      expect(
        resolveDisplayConversationId('host-1', 'sidecar-2', '?conversationId=url-3'),
      ).toBe('host-1');
    });

    it('falls back to sidecarId when hostId is absent or blank', () => {
      expect(
        resolveDisplayConversationId(undefined, 'sidecar-2', '?conversationId=url-3'),
      ).toBe('sidecar-2');
      expect(
        resolveDisplayConversationId('   ', 'sidecar-2', '?conversationId=url-3'),
      ).toBe('sidecar-2');
    });

    it('falls back to URL ?conversationId= when hostId and sidecarId are absent', () => {
      expect(
        resolveDisplayConversationId(undefined, undefined, '?conversationId=url-3'),
      ).toBe('url-3');
      expect(
        resolveDisplayConversationId(undefined, '', '?foo=1&conversationId=rc~dev~sess-1'),
      ).toBe('rc~dev~sess-1');
    });

    it('returns undefined when no conversationId is available', () => {
      expect(resolveDisplayConversationId(undefined, undefined, '')).toBeUndefined();
      expect(resolveDisplayConversationId('', '  ', '?other=1')).toBeUndefined();
    });
  });

  describe('sanitizeMutationPayload', () => {
    it('removes conversationId from mutation payloads without mutating input', () => {
      const input = { kind: 'skill', name: 'x', conversationId: 'spoofed' };
      const sanitized = sanitizeMutationPayload(input);
      expect(sanitized).toEqual({ kind: 'skill', name: 'x' });
      expect('conversationId' in sanitized).toBe(false);
      expect(input.conversationId).toBe('spoofed');
    });

    it('preserves payloads that do not contain conversationId', () => {
      const input = { kind: 'mcp', id: 'ctx7', value: 'off' };
      expect(sanitizeMutationPayload(input)).toEqual({
        kind: 'mcp',
        id: 'ctx7',
        value: 'off',
      });
    });
  });
});

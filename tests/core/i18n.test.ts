import { describe, expect, it } from 'vitest';
import { resolveLocale } from '../../src/core/i18n.js';

describe('resolveLocale', () => {
  it('maps Traditional Chinese locales to zh-TW', () => {
    expect(resolveLocale('zh-TW')).toBe('zh-TW');
    expect(resolveLocale('zh_TW.UTF-8')).toBe('zh-TW');
    expect(resolveLocale('zh-Hant')).toBe('zh-TW');
    expect(resolveLocale('zh-HK')).toBe('zh-TW');
    expect(resolveLocale('zh')).toBe('zh-TW');
  });

  it('falls back to en for English and other locales', () => {
    expect(resolveLocale('en')).toBe('en');
    expect(resolveLocale('en-US')).toBe('en');
    expect(resolveLocale('ja-JP')).toBe('en');
  });
});

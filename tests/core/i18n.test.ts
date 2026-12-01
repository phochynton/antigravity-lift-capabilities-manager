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

  it('maps Simplified Chinese locales to zh-CN', () => {
    expect(resolveLocale('zh-CN')).toBe('zh-CN');
    expect(resolveLocale('zh_CN.UTF-8')).toBe('zh-CN');
    expect(resolveLocale('zh-SG')).toBe('zh-CN');
    expect(resolveLocale('zh-Hans')).toBe('zh-CN');
  });

  it('falls back to en for English and other locales', () => {
    expect(resolveLocale('en')).toBe('en');
    expect(resolveLocale('en-US')).toBe('en');
    expect(resolveLocale('ja-JP')).toBe('en');
  });
});

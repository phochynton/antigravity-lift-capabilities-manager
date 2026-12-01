export type SupportedLocale = 'zh-TW' | 'zh-CN' | 'en';

export function resolveLocale(raw?: string): SupportedLocale {
  const candidate =
    raw?.trim() ||
    process.env.LC_ALL ||
    process.env.LC_MESSAGES ||
    process.env.LANG ||
    Intl.DateTimeFormat().resolvedOptions().locale ||
    'en';

  const normalized = candidate.toLowerCase().replace(/_/g, '-').split('.')[0];
  if (
    normalized.startsWith('zh-cn') ||
    normalized.startsWith('zh-sg') ||
    normalized.startsWith('zh-hans')
  ) {
    return 'zh-CN';
  }
  if (
    normalized === 'zh' ||
    normalized.startsWith('zh-tw') ||
    normalized.startsWith('zh-hant') ||
    normalized.startsWith('zh-hk') ||
    normalized.startsWith('zh-mo')
  ) {
    return 'zh-TW';
  }
  return 'en';
}

import en from './en';
import zh from './zh';

export type Dict = typeof en;
export type Locale = 'en' | 'zh';

const dicts: Record<Locale, Dict> = { en, zh };

/** 由页面路径推断语言：/zh/ 开头为中文，其余（根路由）为英文 */
export function getLocale(url: URL): Locale {
  const first = url.pathname.split('/').filter(Boolean)[0];
  return first === 'zh' ? 'zh' : 'en';
}

export function getDict(url: URL): Dict {
  return dicts[getLocale(url)];
}

/** 语言切换链接：/ ↔ /zh/ */
export function altLangHref(url: URL): string {
  const p = url.pathname;
  if (p.startsWith('/zh')) return p.replace(/^\/zh/, '') || '/';
  return '/zh' + (p.endsWith('/') ? p : p + '/');
}

export { en, zh };

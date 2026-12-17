import { createContext, useContext } from 'react';
// One catalog for the CLI bridge and the desktop UI. English strings are the keys.
import zh from '../../../src/ui.zh-CN.json';

export type Language = 'en' | 'zh-CN';
const catalogs: Record<Language, Record<string, string>> = { en: {}, 'zh-CN': zh };

export function translator(language: Language) {
  const catalog = catalogs[language] ?? {};
  return (text: string, vars?: Record<string, string | number>) => {
    let out = catalog[text] ?? text;
    if (vars) for (const [k, v] of Object.entries(vars)) out = out.replaceAll('{' + k + '}', String(v));
    return out;
  };
}

export type T = ReturnType<typeof translator>;
export const I18n = createContext<T>(translator('en'));
export const useT = () => useContext(I18n);

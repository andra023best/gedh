// Три теми (S-44): біла, графітова, синя. Початкове значення ставить public/theme-init.js.
import { useSyncExternalStore } from 'react';

export const THEMES = ['light', 'graphite', 'blue'] as const;
export type Theme = (typeof THEMES)[number];
const listeners = new Set<() => void>();

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export function getTheme(): Theme {
  const v = document.documentElement.getAttribute('data-theme') as Theme;
  return THEMES.includes(v) ? v : 'light';
}
export function setTheme(v: Theme) {
  document.documentElement.setAttribute('data-theme', v);
  try {
    localStorage.setItem('datapale.theme', v);
  } catch {
    /* вибір діє до закриття вкладки */
  }
  listeners.forEach((l) => l());
}
export const useTheme = () => useSyncExternalStore(subscribe, getTheme);

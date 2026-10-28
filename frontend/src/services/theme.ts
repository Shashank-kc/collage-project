import type { ThemeMode } from '../types';
import { updateUserThemePreference } from './api';

const STORAGE_KEY = 'codeguard_theme';

export function getStoredThemePreference(): ThemeMode {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === 'light' || val === 'dark' || val === 'system') {
      return val;
    }
  } catch {
    // Fallback if localStorage is inaccessible
  }
  return 'light';
}

export function getSystemTheme(): 'light' | 'dark' {
  if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function resolveEffectiveTheme(pref: ThemeMode): 'light' | 'dark' {
  if (pref === 'light') return 'light';
  if (pref === 'dark') return 'dark';
  return getSystemTheme();
}

export function applyTheme(pref: ThemeMode): 'light' | 'dark' {
  const effective = resolveEffectiveTheme(pref);
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', effective);
    document.documentElement.setAttribute('data-theme-preference', pref);
  }
  try {
    localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // Ignore quota/access errors
  }
  return effective;
}

export async function syncThemeWithUser(pref: ThemeMode, isAuthenticated: boolean): Promise<void> {
  applyTheme(pref);
  if (isAuthenticated) {
    try {
      await updateUserThemePreference(pref);
    } catch (err) {
      console.warn('Failed to persist theme preference to backend profile:', err);
    }
  }
}

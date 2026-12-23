import { createContext, useContext } from 'react';

// Alle beschikbare thema's
export const THEMES = [
  'current-light',
  'current-dark',
  'shadcn-light',
  'shadcn-dark',
  'spireflow-snowlight',
  'spireflow-midnight',
  'spireflow-charcoal',
  'spireflow-obsidian',
] as const;

export type Theme = typeof THEMES[number];
export type Mode = 'light' | 'dark' | 'system';

// Thema metadata voor UI
// Note: Internal IDs (current-*, shadcn-*) are kept for localStorage compatibility
export const THEME_INFO: Record<Theme, { label: string; family: string; mode: 'light' | 'dark' }> = {
  'current-light': { label: 'Pulsar Light', family: 'Pulsar', mode: 'light' },
  'current-dark': { label: 'Pulsar Dark', family: 'Pulsar', mode: 'dark' },
  'shadcn-light': { label: 'Slate Light', family: 'Slate', mode: 'light' },
  'shadcn-dark': { label: 'Slate Dark', family: 'Slate', mode: 'dark' },
  'spireflow-snowlight': { label: 'Snowlight', family: 'Spireflow', mode: 'light' },
  'spireflow-midnight': { label: 'Midnight', family: 'Spireflow', mode: 'dark' },
  'spireflow-charcoal': { label: 'Charcoal', family: 'Spireflow', mode: 'dark' },
  'spireflow-obsidian': { label: 'Obsidian', family: 'Spireflow', mode: 'dark' },
};

// Thema families met hun light/dark varianten
export const THEME_FAMILIES = {
  pulsar: { light: 'current-light', dark: 'current-dark' },
  slate: { light: 'shadcn-light', dark: 'shadcn-dark' },
  spireflow: { light: 'spireflow-snowlight', dark: 'spireflow-obsidian' },
} as const;

interface ThemeContextType {
  theme: Theme;
  mode: Mode;
  resolvedMode: 'light' | 'dark';
  setTheme: (theme: Theme) => void;
  setMode: (mode: Mode) => void;
  themes: typeof THEMES;
  themeInfo: typeof THEME_INFO;
}

export const ThemeContext = createContext<ThemeContextType | null>(null);

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}

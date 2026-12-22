/**
 * Selectable accent colors for the Settings screen's "Accent" picker. Each
 * has one value per theme, picked so it reads as text on a card and carries
 * its own button label there (accent-presets.test.ts holds them to that).
 * tokens.css derives hover, pressed and tinted versions, so an accent is
 * only these two colors.
 */
export interface AccentPreset {
  id: string;
  name: string;
  dark: string;
  light: string;
}

export const DEFAULT_ACCENT_ID = 'lamp';

export const ACCENT_PRESETS: AccentPreset[] = [
  { id: 'lamp', name: 'Lamp', dark: '#ffc27a', light: '#96500c' },
  { id: 'ember-400', name: 'Ember, light', dark: '#ffab8c', light: '#c2410c' },
  { id: 'ember-500', name: 'Ember', dark: '#ff9670', light: '#b93f12' },
  { id: 'ember-600', name: 'Ember, strong', dark: '#fb8660', light: '#a83a12' },
  { id: 'ember-700', name: 'Ember, deep', dark: '#f07d58', light: '#8f3010' },
  { id: 'red-500', name: 'Red', dark: '#ff9a9a', light: '#c92a2a' },
  { id: 'red-700', name: 'Red, deep', dark: '#f28080', light: '#9c1c1c' },
  { id: 'green-500', name: 'Green', dark: '#7ed491', light: '#237a35' },
  { id: 'green-700', name: 'Green, deep', dark: '#5fbf78', light: '#1a5c2a' },
  { id: 'blue-500', name: 'Blue', dark: '#8cc4ff', light: '#1466b3' },
  { id: 'blue-700', name: 'Blue, deep', dark: '#6fabf0', light: '#14539e' },
  { id: 'teal-500', name: 'Teal', dark: '#5fd6b4', light: '#077a5c' },
  { id: 'violet-500', name: 'Violet', dark: '#bda7ff', light: '#6741d9' },
];

export function resolveAccentPreset(id: string): AccentPreset {
  return ACCENT_PRESETS.find((p) => p.id === id) ?? ACCENT_PRESETS[0];
}

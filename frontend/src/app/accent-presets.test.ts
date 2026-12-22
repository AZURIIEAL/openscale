import { describe, expect, it } from 'vitest';
import { ACCENT_PRESETS, DEFAULT_ACCENT_ID, resolveAccentPreset } from './accent-presets';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Mirrors tokens.css: --surface-card and --text-on-brand in each theme.
const DARK = { card: '#223044', on: '#141b27' };
const LIGHT = { card: '#ffffff', on: '#ffffff' };

describe('accent presets', () => {
  it.each(ACCENT_PRESETS)('$name reads as text on a card and carries its own label, in both themes', ({ dark, light }) => {
    expect(contrast(dark, DARK.card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark, DARK.on)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(light, LIGHT.card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(light, LIGHT.on)).toBeGreaterThanOrEqual(4.5);
  });

  it('still knows every accent people have saved', () => {
    for (const id of ['ember-400', 'ember-500', 'ember-600', 'ember-700', 'red-500', 'red-700', 'green-500', 'green-700', 'blue-500', 'blue-700', 'teal-500', 'violet-500']) {
      expect(resolveAccentPreset(id).id).toBe(id);
    }
  });

  it('falls back to lamp', () => {
    expect(DEFAULT_ACCENT_ID).toBe('lamp');
    expect(resolveAccentPreset('no-such-accent').id).toBe('lamp');
  });
});

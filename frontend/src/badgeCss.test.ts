// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BADGE_TONES, badgeClass } from './lib/badge';

const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8');
const block = css.slice(css.indexOf('/* ---- Unified badges'));

type Rgba = [number, number, number, number];
function parseColor(v: string): Rgba {
  const hex = v.match(/^#([0-9a-f]{6})$/i);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as Rgba;
  const m = v.match(/^rgba?\(([^)]+)\)$/);
  if (!m) throw new Error(`unparsed colour ${v}`);
  const p = m[1].split(',').map((x) => Number(x.trim()));
  return [p[0], p[1], p[2], p[3] ?? 1];
}
const over = ([r, g, b, a]: Rgba, [R, G, B]: Rgba): Rgba => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];
const lum = ([r, g, b]: Rgba) => {
  const c = [r, g, b].map((x) => {
    const s = x / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a: Rgba, b: Rgba) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

function tone(name: string): { bg: Rgba; fg: Rgba } {
  const rule = block.match(new RegExp(`\\.badge-${name} \\{([^}]*)\\}`));
  if (!rule) throw new Error(`no rule for ${name}`);
  const get = (k: string) => parseColor(rule[1].match(new RegExp(`--badge-${k}: ([^;]+);`))![1].trim());
  return { bg: get('bg'), fg: get('fg') };
}

describe('unified badge css', () => {
  it('has one shared recipe: same min height, radius and weight for .badge and legacy .chip', () => {
    expect(block).toMatch(/\.badge,\s*\.chip \{[^}]*min-height: 24px;[^}]*border-radius: 12px;[^}]*font-weight: 600;/);
  });

  // Page canvas is #000; cards/drawers are at most ~9% white on black.
  const surfaces: Rgba[] = [
    [0, 0, 0, 1],
    [22, 22, 22, 1],
  ];
  for (const name of BADGE_TONES) {
    it(`tone ${name} text meets WCAG AA (>= 4.5:1) on black and on cards`, () => {
      const { bg, fg } = tone(name);
      for (const s of surfaces) expect(contrast(fg, over(bg, s))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('badgeClass builds the class list', () => {
    expect(badgeClass('success')).toBe('badge badge-success');
    expect(badgeClass('neutral', { wrap: true, className: 'x' })).toBe('badge badge-neutral badge-wrap x');
  });
});

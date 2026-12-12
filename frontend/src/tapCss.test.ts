// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHIP_REMOVE_CLASS, TAP_LINK_CLASS, TAP_TARGET_CLASS } from './lib/tap';

const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8');

describe('tap target css', () => {
  it('gives .tap-target and .tap-link a >= 40x40 hit area without changing visuals', () => {
    expect(CHIP_REMOVE_CLASS.split(' ')).toContain(TAP_TARGET_CLASS);
    const block = css.slice(css.indexOf('/* ---- Tap targets'));
    expect(block).toMatch(new RegExp(`\\.${TAP_TARGET_CLASS}::after,\\s*\\.${TAP_LINK_CLASS}::after\\s*\\{[^}]*min-width: 40px;[^}]*min-height: 40px;`));
    expect(block).toMatch(/\.tap-target,\s*\.tap-link\s*\{\s*position: relative;/);
  });

  it('chip x hit area stays 30px tall (chip row pitch 24 + 6) so stacked rows never overlap; >= 24px for WCAG 2.5.8', () => {
    const block = css.slice(css.indexOf('/* ---- Tap targets'));
    const m = block.match(/\.chip-remove::after\s*\{[^}]*min-height: (\d+)px;/);
    expect(Number(m?.[1])).toBeGreaterThanOrEqual(24);
    expect(Number(m?.[1])).toBeLessThanOrEqual(30);
  });

  it('phone nav rows are 40px (transparent 2px borders, highlight clipped to the padding box, no gap)', () => {
    const block = css.slice(css.indexOf('/* Phone nav drawer'));
    expect(block).toMatch(/nav\[aria-label='Main'\] \.nav-link \{\s*min-height: 40px;\s*border-top: 2px solid transparent;\s*border-bottom: 2px solid transparent;\s*background-clip: padding-box;/);
    expect(block).toMatch(/div:has\(> \.nav-link\) \{\s*gap: 0;/);
  });
});

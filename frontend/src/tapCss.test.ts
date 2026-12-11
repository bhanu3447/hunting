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
});

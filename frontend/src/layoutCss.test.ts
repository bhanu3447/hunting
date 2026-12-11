// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./index.css', import.meta.url), 'utf8');

describe('layout css guards', () => {
  it('never sets overflow-x:hidden on html/body (it breaks position:sticky for the sidebar and top bar)', () => {
    for (const m of css.matchAll(/(^|\n)([^{}\n]*\b(?:html|body)\b[^{}\n]*)\{([^}]*)\}/g)) {
      const sel = m[2].trim();
      if (/^(html|body)(,\s*(html|body))*$/.test(sel.replace(/\s+/g, ' '))) {
        expect(m[3], `selector "${sel}"`).not.toMatch(/overflow(-x)?:\s*(hidden|auto|scroll)/);
      }
    }
  });
  it('keeps scrollbars and card borders visible on black', () => {
    expect(css).toMatch(/::-webkit-scrollbar-track\s*\{\s*background:\s*rgba\(255, 255, 255, 0\.0[5-9]/);
    expect(css).toMatch(/:root\.dark \.card \{\s*border: 1px solid rgba\(255, 255, 255, 0\.1[4-9]/);
  });
});

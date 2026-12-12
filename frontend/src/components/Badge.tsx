// The one badge/pill recipe for the whole app (status, category, flags, DEMO, skills, filter tokens).
// Visuals live in the "Unified badges" block at the end of index.css: one height, one radius, one weight,
// seven tones with WCAG AA text contrast on the black canvas (tests: src/badgeCss.test.ts).
import type { ReactNode } from 'react';
import { badgeClass, type BadgeTone } from '../lib/badge';

/** `wrap` lets long free text (skills, details) break inside the pill instead of overflowing on phones. */
export function Badge({ tone = 'neutral', as: Tag = 'span', wrap, className, title, children }: { tone?: BadgeTone; as?: 'span' | 'li'; wrap?: boolean; className?: string; title?: string; children: ReactNode }) {
  return (
    <Tag className={badgeClass(tone, { wrap, className })} title={title}>
      {children}
    </Tag>
  );
}

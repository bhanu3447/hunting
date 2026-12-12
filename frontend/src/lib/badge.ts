// Badge tones (one recipe, see components/Badge.tsx and the "Unified badges" block in index.css).
export type BadgeTone = 'success' | 'warn' | 'danger' | 'info' | 'neutral' | 'violet' | 'solid-danger';

export const BADGE_TONES: readonly BadgeTone[] = ['success', 'warn', 'danger', 'info', 'neutral', 'violet', 'solid-danger'];

/** Class string for elements that cannot be <Badge> (e.g. a <Link> or <li> built elsewhere). */
export function badgeClass(tone: BadgeTone = 'neutral', opts: { wrap?: boolean; className?: string } = {}): string {
  return ['badge', `badge-${tone}`, opts.wrap ? 'badge-wrap' : '', opts.className ?? ''].filter(Boolean).join(' ');
}

/** Pick a tone from a status map, falling back to `fallback` for unknown values. */
export const toneOf = (map: Record<string, BadgeTone>, key: string | null | undefined, fallback: BadgeTone = 'neutral'): BadgeTone => (key != null && map[key]) || fallback;

// Shared semantic maps (status words used on several pages).
export const MATCH_CATEGORY_TONE: Record<string, BadgeTone> = { excellent: 'success', good: 'info', partial: 'warn', low: 'neutral' };
export const COMPONENT_STATUS_TONE: Record<string, BadgeTone> = { match: 'success', partial: 'warn', mismatch: 'danger', unknown: 'neutral' };
export const VERSION_STATUS_TONE: Record<string, BadgeTone> = { draft: 'neutral', approved: 'success', rejected: 'danger' };
export const RUN_STATUS_TONE: Record<string, BadgeTone> = { success: 'success', completed: 'success', failed: 'danger' };

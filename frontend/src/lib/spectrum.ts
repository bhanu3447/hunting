/** VIBGYOR data palette (violet, indigo, blue, green, yellow, orange, red), tuned for AA contrast on true black. */
export const SPECTRUM = ['#a78bfa', '#818cf8', '#38bdf8', '#34d399', '#fde047', '#fb923c', '#fb7185'] as const;

export const spectrumAt = (i: number): string => SPECTRUM[((i % SPECTRUM.length) + SPECTRUM.length) % SPECTRUM.length];

/** Left-to-right CSS gradient across the whole palette. */
export const SPECTRUM_GRADIENT = `linear-gradient(90deg, ${SPECTRUM.join(', ')})`;

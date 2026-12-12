// Build-time helpers for the service worker precache manifest (used by the swVersion plugin in vite.config.ts).
// Kept free of Vite imports so vitest can check them (src/swPrecache.test.ts).

/** Files above this size are left out of the install precache (they are still cached on first use). */
export const MAX_PRECACHE_BYTES = 2 * 1024 * 1024;

/** Placeholder inside public/sw.js: `const BUILD_ASSETS = [/*__SW_PRECACHE__*\/];` */
export const PRECACHE_MARKER = '/*__SW_PRECACHE__*/';

export interface BuiltFile {
  /** Path relative to the build output folder, any slash style (e.g. `assets\\pdf-x.js`). */
  path: string;
  size: number;
}

/** Sorted `assets/...` paths to precache: everything Vite emitted under assets/ up to `max` bytes (no source maps). */
export function precacheEntries(files: BuiltFile[], max: number = MAX_PRECACHE_BYTES): string[] {
  return files
    .map((f) => ({ ...f, path: f.path.replace(/\\/g, '/').replace(/^\.?\//, '') }))
    .filter((f) => f.path.startsWith('assets/') && !f.path.endsWith('.map') && f.size <= max)
    .map((f) => f.path)
    .sort();
}

/** Fills the version and the precache list into the sw.js source. Throws if the marker is missing (a silent no-op would
 * ship a worker that only precaches the shell again). */
export function stampServiceWorker(src: string, version: string, entries: string[]): string {
  if (!src.includes(PRECACHE_MARKER)) throw new Error(`sw.js: ${PRECACHE_MARKER} marker not found`);
  return src.replaceAll('__SW_VERSION__', version).replace(PRECACHE_MARKER, JSON.stringify(entries).slice(1, -1));
}

// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_PRECACHE_BYTES, PRECACHE_MARKER, precacheEntries, stampServiceWorker } from './swPrecache';

const SW = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

describe('service worker precache manifest (build plugin helpers)', () => {
  it('lists every assets/ file (any slash style), sorted, without source maps, files outside assets/ or oversized ones', () => {
    const list = precacheEntries([
      { path: 'assets\\pdf-DipdKTYB.js', size: 444_216 },
      { path: 'assets/pdf.worker.min-CIqJB0yW.mjs', size: 1_271_915 },
      { path: 'assets/index-DGBzyUbl.js', size: 511_562 },
      { path: 'assets/index-DGBzyUbl.js.map', size: 900 },
      { path: 'assets/huge-AbCdEf12.wasm', size: MAX_PRECACHE_BYTES + 1 },
      { path: 'icon-192.png', size: 5000 },
      { path: 'index.html', size: 900 },
    ]);
    expect(list).toEqual(['assets/index-DGBzyUbl.js', 'assets/pdf-DipdKTYB.js', 'assets/pdf.worker.min-CIqJB0yW.mjs']);
  });

  it('stamps public/sw.js: version + list, exactly one marker, result is valid JS', () => {
    expect(SW.split(PRECACHE_MARKER)).toHaveLength(2);
    const out = stampServiceWorker(SW, 'abc123def456', ['assets/a-12345678.js', 'assets/b-12345678.css']);
    expect(out).not.toContain('__SW_VERSION__');
    expect(out).not.toContain(PRECACHE_MARKER);
    expect(out).toContain('const BUILD_ASSETS = ["assets/a-12345678.js","assets/b-12345678.css"];');
    expect(out).toContain("const VERSION = 'abc123def456';");
    expect(() => new Function('self', 'caches', 'fetch', out)).not.toThrow();
  });

  it('refuses a worker without the marker (would silently ship a shell-only precache)', () => {
    expect(() => stampServiceWorker('const VERSION = "__SW_VERSION__";', 'v', [])).toThrow(/marker/);
  });
});

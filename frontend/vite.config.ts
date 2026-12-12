import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { precacheEntries, stampServiceWorker, type BuiltFile } from './src/swPrecache.ts';

const root = fileURLToPath(new URL('..', import.meta.url)); // hunting/ (for ../shared/*.json)

/** Every file under `dir` (recursive), path relative to `base`. */
function builtFiles(dir: string, base: string): BuiltFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = resolve(dir, e.name);
    return e.isDirectory() ? builtFiles(full, base) : [{ path: relative(base, full), size: statSync(full).size }];
  });
}

/** Stamps public/sw.js (copied to dist/) after the build:
 * - __SW_VERSION__ = hash of the built index.html + precache list: new cache name + byte-changed sw.js per deploy;
 * - the precache list = every dist/assets file up to MAX_PRECACHE_BYTES (lazy chunks: pdf.js + worker, supabaseApi,
 *   mockApi, ...), so code-split features work offline without having been opened online first. */
function swVersion(): Plugin {
  let outDir = 'dist';
  return {
    name: 'hunting-sw-version',
    apply: 'build',
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      const sw = resolve(outDir, 'sw.js');
      const index = resolve(outDir, 'index.html');
      if (!existsSync(sw) || !existsSync(index)) return;
      const entries = precacheEntries(builtFiles(resolve(outDir, 'assets'), outDir));
      const version = createHash('sha256').update(readFileSync(index)).update(entries.join('\n')).digest('hex').slice(0, 12);
      writeFileSync(sw, stampServiceWorker(readFileSync(sw, 'utf8'), version, entries));
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE || './',
  plugins: [react(), tailwindcss(), swVersion()],
  server: { fs: { allow: [root] } },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    testTimeout: 20000,
  },
});

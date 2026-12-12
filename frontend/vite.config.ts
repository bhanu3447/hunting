import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)); // hunting/ (for ../shared/*.json)

/** Stamps public/sw.js (copied to dist/) with a hash of the built index.html: new cache name + byte-changed sw.js per deploy. */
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
      const version = createHash('sha256').update(readFileSync(index)).digest('hex').slice(0, 12);
      writeFileSync(sw, readFileSync(sw, 'utf8').replaceAll('__SW_VERSION__', version));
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

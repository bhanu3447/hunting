/* Hunting service worker (hand-written, no dependencies). Registered from src/registerSw.ts in production only.
 *
 * Scope = the folder this file is served from (GitHub Pages: /<repo>/, local preview: /). Hash routing means every
 * page is the same document (index.html), so the app shell is: index.html + the hashed JS/CSS it references + icons.
 *
 * - install:   precache the shell (index.html is fetched, its ./assets/* references are precached too) plus every
 *              ./assets/* file of the build (BUILD_ASSETS, written by the plugin: lazy chunks such as pdf.js + its worker,
 *              supabaseApi, mockApi), so code-split features work offline before first use. One asset failing to
 *              download never aborts the install (it is fetched and cached on first use instead); only index.html is
 *              required.
 * - activate:  delete every cache of ours that is not the current version, then take control
 * - navigate:  network first; on success refresh the cached index.html; offline -> cached index.html
 * - ./assets/* (content-hashed by Vite, immutable): cache first, fill on miss
 * - other shell files (icons, manifest): cache first
 * - NEVER handled (go straight to the network, never cached): non-GET, cross-origin (Supabase REST/auth/storage,
 *   job boards, Gemini), requests carrying Authorization, API-like paths, Range requests, anything outside the scope.
 *
 * __SW_VERSION__ is replaced at build time (vite.config.ts swVersion plugin) with a hash of the built index.html and
 * the asset list, so every deploy gets a new cache name and a byte-different sw.js (which makes browsers install the
 * update). The same plugin fills BUILD_ASSETS (src/swPrecache.ts; files over 2 MB are left out); unbuilt it is [].
 */
const VERSION = '__SW_VERSION__';
const PREFIX = 'hunting-';
const CACHE = `${PREFIX}${VERSION}`;
const SCOPE = new URL(self.registration ? self.registration.scope : './', self.location.href).href;
const INDEX = new URL('index.html', SCOPE).href;
const SHELL = ['index.html', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'].map((p) => new URL(p, SCOPE).href);
// Paths relative to the scope, e.g. "assets/pdf-AbC123.js".
const BUILD_ASSETS = [/*__SW_PRECACHE__*/];
const API_PATH = /\/(rest|auth|storage|functions|realtime|graphql|api)\/v?\d*/i;

/** ./assets/<name>-<hash>.<ext> as emitted by Vite (and only inside our scope). */
function isHashedAsset(url) {
  return url.href.startsWith(new URL('assets/', SCOPE).href) && /-[\w-]{6,}\.\w+$/.test(url.pathname);
}

/** The only requests this worker ever touches. Everything else is left to the browser (not cached). */
function handled(request) {
  if (request.method !== 'GET') return false;
  if (request.headers.has('authorization') || request.headers.has('range')) return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  if (!url.href.startsWith(SCOPE)) return false;
  if (API_PATH.test(url.pathname.slice(new URL(SCOPE).pathname.length - 1))) return false;
  return true;
}

/** Same-origin ./assets/* URLs referenced by index.html (script src, link href incl. modulepreload). */
function assetsIn(html) {
  const out = new Set();
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const u = new URL(m[1], SCOPE);
    if (isHashedAsset(u)) out.add(u.href);
  }
  return [...out];
}

const cacheable = (res) => !!res && res.ok && res.type === 'basic';

async function precache() {
  const cache = await caches.open(CACHE);
  const res = await fetch(INDEX, { cache: 'no-cache' });
  if (!cacheable(res)) throw new Error(`index.html: HTTP ${res.status}`);
  const html = await res.clone().text();
  await cache.put(INDEX, res);
  const built = BUILD_ASSETS.map((p) => new URL(p, SCOPE)).filter(isHashedAsset).map((u) => u.href);
  const rest = [...new Set([...SHELL.filter((u) => u !== INDEX), ...assetsIn(html), ...built])];
  // Everything but index.html is best effort: one missing/failed file must not fail the install.
  await Promise.all(
    rest.map(async (u) => {
      try {
        const r = await fetch(u, { cache: 'no-cache' });
        if (cacheable(r)) await cache.put(u, r);
      } catch {
        /* offline during install: skip */
      }
    }),
  );
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    // Keep the newest shell; never store auth callback URLs (?code=..., ?token=...) as their own entries.
    if (cacheable(res) && !new URL(request.url).search) await cache.put(INDEX, res.clone());
    return res;
  } catch (err) {
    const cached = (await cache.match(INDEX, MATCH)) || (await caches.match(INDEX, MATCH));
    if (cached) return cached;
    throw err;
  }
}

// Hashed assets and shell files never vary by request headers, but some servers add `Vary: Origin` (vite preview does).
// Precache fetches carry no Origin while module scripts (<script type=module>, import()) do, so a Vary-aware match
// would miss every precached chunk offline: ignore Vary for these same-origin, content-addressed files.
const MATCH = { ignoreVary: true };

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request, MATCH);
  if (hit) return hit;
  const res = await fetch(request);
  if (cacheable(res)) await cache.put(request, res.clone());
  return res;
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (!handled(request)) return;
  const url = new URL(request.url);
  if (request.mode === 'navigate') event.respondWith(networkFirstNavigation(request));
  else if (isHashedAsset(url) || SHELL.includes(url.href)) event.respondWith(cacheFirst(request));
});

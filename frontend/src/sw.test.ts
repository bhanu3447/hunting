// @vitest-environment node
// Runs public/sw.js against a fake ServiceWorkerGlobalScope (caches, fetch, events) to check the caching rules.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const SRC = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const SCOPE = 'https://user.github.io/hunting/';

interface FakeRes {
  ok: boolean;
  status: number;
  type: string;
  body: string;
  clone(): FakeRes;
  text(): Promise<string>;
}
const res = (body: string, status = 200, type = 'basic'): FakeRes => ({
  ok: status >= 200 && status < 300,
  status,
  type,
  body,
  clone: () => res(body, status, type),
  text: async () => body,
});
const req = (url: string, init: { method?: string; mode?: string; headers?: Record<string, string> } = {}) => ({
  url: new URL(url, SCOPE).href,
  method: init.method ?? 'GET',
  mode: init.mode ?? 'cors',
  headers: new Headers(init.headers),
});
type Req = ReturnType<typeof req>;
const keyOf = (r: string | Req) => (typeof r === 'string' ? r : r.url);

const INDEX_HTML = `<!doctype html><html><head>
<link rel="manifest" href="./manifest.webmanifest" />
<script type="module" crossorigin src="/hunting/assets/index-B2x9_aZk.js"></script>
<link rel="modulepreload" crossorigin href="/hunting/assets/vendor-Cq1wErTy.js">
<link rel="stylesheet" crossorigin href="/hunting/assets/index-DhF3kQ9p.css">
</head><body><div id="root"></div></body></html>`;

function load(network: (url: string) => FakeRes | Promise<FakeRes>) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const store = new Map<string, Map<string, FakeRes>>();
  const open = async (name: string) => {
    if (!store.has(name)) store.set(name, new Map());
    const m = store.get(name)!;
    return {
      match: async (r: string | Req) => m.get(keyOf(r))?.clone(),
      put: async (r: string | Req, v: FakeRes) => void m.set(keyOf(r), v),
    };
  };
  const caches = {
    open,
    keys: async () => [...store.keys()],
    delete: async (n: string) => store.delete(n),
    match: async (r: string | Req) => {
      for (const m of store.values()) if (m.has(keyOf(r))) return m.get(keyOf(r))!.clone();
      return undefined;
    },
  };
  const fetch = vi.fn(async (r: string | Req) => network(keyOf(r)));
  const self = {
    registration: { scope: SCOPE },
    location: { href: `${SCOPE}sw.js`, origin: new URL(SCOPE).origin },
    addEventListener: (t: string, f: (e: unknown) => void) => void (listeners[t] = f),
    skipWaiting: vi.fn(async () => {}),
    clients: { claim: vi.fn(async () => {}) },
  };
  new Function('self', 'caches', 'fetch', SRC)(self, caches, fetch);
  const lifecycle = async (type: 'install' | 'activate') => {
    let p: Promise<unknown> = Promise.resolve();
    listeners[type]({ waitUntil: (x: Promise<unknown>) => (p = x) });
    await p;
  };
  const dispatch = (r: Req) => {
    let p: Promise<FakeRes> | null = null;
    listeners.fetch({ request: r, respondWith: (x: Promise<FakeRes>) => (p = x) });
    return p as Promise<FakeRes> | null;
  };
  return { store, fetch, self, lifecycle, dispatch };
}

const online = (url: string) => (url.endsWith('/hunting/') || url.endsWith('index.html') ? res(INDEX_HTML) : res(`body of ${url}`));
const offline = () => Promise.reject(new TypeError('Failed to fetch'));

describe('service worker (public/sw.js)', () => {
  it('precaches the app shell: index.html, icons/manifest and the hashed assets index.html references', async () => {
    const sw = load(online);
    await sw.lifecycle('install');
    const [name] = [...sw.store.keys()];
    expect(name).toBe('hunting-__SW_VERSION__');
    const keys = [...sw.store.get(name)!.keys()];
    expect(keys).toEqual(
      expect.arrayContaining([
        `${SCOPE}index.html`,
        `${SCOPE}manifest.webmanifest`,
        `${SCOPE}icon-192.png`,
        `${SCOPE}assets/index-B2x9_aZk.js`,
        `${SCOPE}assets/vendor-Cq1wErTy.js`,
        `${SCOPE}assets/index-DhF3kQ9p.css`,
      ]),
    );
    expect(sw.self.skipWaiting).toHaveBeenCalled();
  });

  it('serves hashed assets cache-first and fills the cache on a miss', async () => {
    const sw = load(online);
    await sw.lifecycle('install');
    sw.fetch.mockClear();
    expect((await sw.dispatch(req('assets/index-B2x9_aZk.js'))!).body).toContain('index-B2x9_aZk.js');
    expect(sw.fetch).not.toHaveBeenCalled();
    await sw.dispatch(req('assets/pdf-Zz9yXw8v.js'));
    expect(sw.fetch).toHaveBeenCalledTimes(1);
    await sw.dispatch(req('assets/pdf-Zz9yXw8v.js'));
    expect(sw.fetch).toHaveBeenCalledTimes(1);
  });

  it('navigation is network-first and falls back to the cached index.html offline', async () => {
    let net: (u: string) => FakeRes | Promise<FakeRes> = online;
    const sw = load((u) => net(u));
    await sw.lifecycle('install');
    expect((await sw.dispatch(req('./', { mode: 'navigate' }))!).body).toBe(INDEX_HTML);
    net = offline;
    const page = await sw.dispatch(req('./', { mode: 'navigate' }))!;
    expect(page.body).toBe(INDEX_HTML);
  });

  it('does not store auth callback navigations (?code=...) under their own URL', async () => {
    const sw = load(online);
    await sw.lifecycle('install');
    await sw.dispatch(req('./?code=secret', { mode: 'navigate' }));
    for (const m of sw.store.values()) expect([...m.keys()].some((k) => k.includes('code='))).toBe(false);
  });

  it('never handles or caches Supabase/API/auth, cross-origin, non-GET, Authorization or out-of-scope requests', async () => {
    const sw = load(online);
    await sw.lifecycle('install');
    const untouched = [
      req('https://abc.supabase.co/rest/v1/jobs?select=*'),
      req('https://abc.supabase.co/auth/v1/token?grant_type=password', { method: 'POST' }),
      req('https://abc.supabase.co/storage/v1/object/sign/resumes/x.pdf'),
      req('https://www.arbeitnow.com/api/job-board-api'),
      req('rest/v1/jobs'),
      req('auth/v1/user'),
      req('assets/index-B2x9_aZk.js', { method: 'POST' }),
      req('assets/index-B2x9_aZk.js', { headers: { Authorization: 'Bearer x' } }),
      req('https://user.github.io/other-repo/assets/index-B2x9_aZk.js'),
    ];
    for (const r of untouched) expect(sw.dispatch(r), r.url).toBeNull();
  });

  it('deletes old hunting-* caches on activate and keeps unrelated caches', async () => {
    const sw = load(online);
    sw.store.set('hunting-oldversion', new Map());
    sw.store.set('someone-else', new Map());
    await sw.lifecycle('install');
    await sw.lifecycle('activate');
    expect([...sw.store.keys()].sort()).toEqual(['hunting-__SW_VERSION__', 'someone-else']);
    expect(sw.self.clients.claim).toHaveBeenCalled();
  });

  it('install fails (so the old worker stays) when index.html cannot be fetched', async () => {
    const sw = load(() => res('nope', 404));
    await expect(sw.lifecycle('install')).rejects.toThrow(/index.html/);
  });
});

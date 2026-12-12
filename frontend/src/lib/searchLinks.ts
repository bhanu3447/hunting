// Tier 2 portals: parameterized search URLs only (guided manual — never automated / scraped).
export interface SearchLinkPrefs {
  target_roles: string[];
  locations: string[];
  work_modes: string[];
  min_experience: number;
}

export interface SearchLink {
  portal: string;
  role: string;
  url: string;
}

const enc = encodeURIComponent;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

type Builder = (role: string, loc: string, remote: boolean, exp: number) => string;

// MUST stay identical to job_sources/search_links.py (same vectors in utils.test.ts and tests/test_normalize.py).
// Checked live 2026-12-12 (KB §3): Instahyre `skills`/`location`, Cutshort `free_text` (keyword only),
// Wellfound role slugs are curated (unknown slug -> generic page), Hirist `/search/<slug>-jobs`.
const where = (l: string, remote: boolean) => (remote ? 'Remote' : l);
const instaLoc = (l: string, remote: boolean) => (remote ? 'Work From Home' : l.toLowerCase() === 'india' ? '' : l);

export const PORTALS: { name: string; build: Builder }[] = [
  {
    name: 'LinkedIn',
    build: (r, l, remote) =>
      `https://www.linkedin.com/jobs/search/?keywords=${enc(r)}&location=${enc(l)}${remote ? '&f_WT=2' : ''}&sortBy=DD`,
  },
  {
    name: 'Naukri',
    build: (r, l, remote, e) =>
      `https://www.naukri.com/${slug(r)}-jobs${remote ? '' : `-in-${slug(l)}`}?k=${enc(r)}${remote ? '&wfhType=2' : `&l=${enc(l)}`}&experience=${e}`,
  },
  {
    name: 'Instahyre',
    build: (r, l, remote) => {
      const il = instaLoc(l, remote);
      return `https://www.instahyre.com/search-jobs?skills=${enc(r)}${il ? `&location=${enc(il)}` : ''}`;
    },
  },
  { name: 'Cutshort', build: (r) => `https://cutshort.io/search-jobs?free_text=${enc(r)}` },
  {
    name: 'Wellfound',
    build: (r, l, remote) => (remote ? `https://wellfound.com/role/r/${slug(r)}` : `https://wellfound.com/role/l/${slug(r)}/${slug(l)}`),
  },
  { name: 'Hirist', build: (r) => `https://www.hirist.com/search/${slug(r)}-jobs` },
  { name: 'Foundit', build: (r, l, remote) => `https://www.foundit.in/srp/results?query=${enc(r)}&locations=${enc(where(l, remote))}` },
  { name: 'Indeed', build: (r, l, remote) => `https://in.indeed.com/jobs?q=${enc(r)}&l=${enc(where(l, remote))}&sort=date` },
];

export function buildSearchLinks(p: SearchLinkPrefs): SearchLink[] {
  const roles = p.target_roles.filter((r) => r.trim()).length ? p.target_roles.filter((r) => r.trim()) : ['Software Engineer'];
  const loc = p.locations.find((l) => l.trim()) ?? 'India';
  const remote = p.work_modes.includes('remote');
  const out: SearchLink[] = [];
  for (const portal of PORTALS) for (const role of roles) out.push({ portal: portal.name, role, url: portal.build(role.trim(), loc.trim(), remote, Math.max(0, Math.floor(p.min_experience))) });
  return out;
}

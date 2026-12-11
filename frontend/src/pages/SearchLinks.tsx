import { useApp } from '../app/context';
import { useAsync } from '../app/useAsync';
import { ErrorState, PageHeader, Spinner } from '../components/ui';
import { buildSearchLinks, PORTALS } from '../lib/searchLinks';
import { DEFAULT_PREFS } from '../lib/types';

export function SearchLinks() {
  const { api } = useApp();
  const prefs = useAsync(() => api.getPreferences());
  const links = prefs.data !== undefined ? buildSearchLinks(prefs.data ?? DEFAULT_PREFS) : [];
  return (
    <>
      <PageHeader
        title="Search links"
        subtitle="Tier 2 portals are not automated (no scraping). Open a search, then paste good jobs into Import job."
      />
      {prefs.error ? (
        <ErrorState message={prefs.error} onRetry={prefs.reload} />
      ) : prefs.data === undefined ? (
        <Spinner />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {PORTALS.map((p) => (
            <section key={p.name} className="card" aria-labelledby={`p-${p.name}`}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 id={`p-${p.name}`} className="font-semibold">{p.name}</h2>
                <span className="chip bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300">Guided manual — not automated</span>
              </div>
              <ul className="space-y-1 text-sm">
                {links
                  .filter((l) => l.portal === p.name)
                  .map((l) => (
                    <li key={l.url}>
                      <a className="text-indigo-700 underline tap-link dark:text-indigo-300" href={l.url} target="_blank" rel="noopener noreferrer">
                        Search “{l.role}” ↗
                      </a>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}

// Offline support: registers public/sw.js in production builds only (dev/test never get a worker, so no stale caches
// while developing). The URL is relative to the document: with hash routing the document is always the app root
// (GitHub Pages /<repo>/ or / locally), so './sw.js' and scope './' follow whatever Vite `base` the build used.
export function registerServiceWorker(prod: boolean = import.meta.env.PROD, nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator): boolean {
  if (!prod || !nav || !('serviceWorker' in nav)) return false;
  const register = () => {
    nav.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      /* offline support is optional: the app works without it */
    });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
  return true;
}

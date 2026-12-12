import { describe, expect, it, vi } from 'vitest';
import { registerServiceWorker } from './registerSw';

const fakeNav = () => {
  const register = vi.fn(() => Promise.resolve({}));
  return { nav: { serviceWorker: { register } } as unknown as Navigator, register };
};

describe('registerServiceWorker', () => {
  it('does nothing outside production builds', () => {
    const { nav, register } = fakeNav();
    expect(registerServiceWorker(false, nav)).toBe(false);
    expect(register).not.toHaveBeenCalled();
  });

  it('does nothing when the browser has no service worker support', () => {
    expect(registerServiceWorker(true, {} as Navigator)).toBe(false);
  });

  it('registers ./sw.js relative to the app root (works under the GitHub Pages /<repo>/ base) once the page has loaded', () => {
    const { nav, register } = fakeNav();
    expect(registerServiceWorker(true, nav)).toBe(true);
    if (document.readyState !== 'complete') window.dispatchEvent(new Event('load'));
    expect(register).toHaveBeenCalledWith('./sw.js', { scope: './' });
  });
});

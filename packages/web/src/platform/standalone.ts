/**
 * True when the app is running as an installed PWA (home-screen launch),
 * where the browser chrome — Safari's URL bar and bottom toolbar — is
 * absent. iOS exposes this only via the non-standard
 * `navigator.standalone`; other platforms report it through the
 * `display-mode: standalone` media query.
 */
export function isStandalonePWA(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

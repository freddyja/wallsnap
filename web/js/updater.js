// WallSnap update-on-focus check.
// On start, and every time the app regains focus or becomes visible, fetch version.json
// (no cache). If the server has a newer version, ask the service worker to update and
// reload once. A sessionStorage guard prevents reload loops.
import { compareVersions } from './math.js';

export const RELOAD_GUARD_KEY = 'wallsnap-reloaded-to';

export function createUpdater({
  currentVersion,
  versionUrl = './version.json',
  fetchFn = (...a) => fetch(...a),
  session = sessionStorage,
  reload = () => location.reload(),
  getRegistration = async () => (navigator.serviceWorker ? navigator.serviceWorker.getRegistration() : null),
  onStatus = () => {},
  minIntervalMs = 1000,
  now = () => Date.now(),
}) {
  let lastCheck = 0;
  let inFlight = null;

  async function fetchLatest() {
    const url = versionUrl + (versionUrl.includes('?') ? '&' : '?') + 't=' + now();
    const res = await fetchFn(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('version fetch ' + res.status);
    const data = await res.json();
    return String(data.version || '');
  }

  /** Returns 'current' | 'updating' | 'error' | 'skipped'. */
  function check(force = false, manual = false) {
    if (inFlight) return inFlight;
    if (!force && now() - lastCheck < minIntervalMs) return Promise.resolve('skipped');
    lastCheck = now();
    inFlight = (async () => {
      let latest;
      try {
        latest = await fetchLatest();
      } catch {
        onStatus('error');
        return 'error';
      }
      if (!latest || compareVersions(latest, currentVersion) <= 0) {
        onStatus('current');
        return 'current';
      }
      if (!manual && session.getItem(RELOAD_GUARD_KEY) === latest) {
        onStatus('current'); // already tried this version: never loop
        return 'current';
      }
      // A manual press bypasses the loop guard: a user tap cannot loop.
      session.setItem(RELOAD_GUARD_KEY, latest);
      onStatus('updating');
      try {
        const reg = await getRegistration();
        if (reg) await reg.update();
      } catch { /* ignore */ }
      reload();
      return 'updating';
    })().finally(() => { inFlight = null; });
    return inFlight;
  }

  function start() {
    check(true);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') check();
    });
    window.addEventListener('focus', () => check());
    window.addEventListener('pageshow', (e) => { if (e.persisted) check(true); });
  }

  /** Manual "Check for updates" button: always checks now. */
  function checkNow() {
    return check(true, true);
  }

  return { start, check, checkNow };
}

// Boost version selection: which data file to load for a hash, and how to load it.
// develop is the default and is represented by null; releases are labels like "1.92" (data/1.92.js).
// DOM-free apart from loadScript, so the rest is testable in Node.

import { parseHash } from './state.js';

/**
 * Version asked for by a location hash.
 * `version` is the label to load (null = develop); `unknown` is the requested label when it is not in `available`
 * (develop is loaded then), else null. Absent or `v=develop` means develop and is not unknown.
 * @param {string} hash e.g. "#asio&v=1.92"
 * @param {string[]} available release labels
 * @returns {{version: string|null, unknown: string|null}}
 */
export function parseVersion(hash, available) {
  const v = parseHash(hash).version;
  if (v === null) return { version: null, unknown: null };
  if (available.includes(v)) return { version: v, unknown: null };
  return { version: null, unknown: v };
}

const isDevelop = label => label == null || label === 'develop';

/** URL of the data file for a version label (null or "develop" = data.js). */
export function dataUrl(label) {
  return isDevelop(label) ? 'data.js' : `data/${label}.js`;
}

/** The hash without its `v=` part ("#asio&v=1.50&tests=1" -> "#asio&tests=1", "#v=1.50" -> ""). */
export function withoutVersion(hash) {
  const parts = String(hash || '').replace(/^#/, '').split('&').filter(p => p !== '' && !p.startsWith('v='));
  return parts.length ? `#${parts.join('&')}` : '';
}

/** Text shown for the loaded data: the picker's tooltip and the footer. */
export function stampText(label, stamp) {
  if (isDevelop(label)) return `Boost develop @ ${stamp.boostCommit}, ${stamp.boostDate}`;
  return stamp.ref ? `Boost ${label} (${stamp.ref})` : `Boost ${label}`;
}

/** Not-found notice for a library missing from the loaded version; develop keeps the original wording. */
export function notFoundText(label, id, tail) {
  const where = isDevelop(label) ? '' : ` in Boost ${label}`;
  return `Library not found${where}: "${id}". ${tail}`;
}

const shownName = label => (isDevelop(label) ? 'develop' : `Boost ${label}`);

/** Notice for a version that is not in the list; `shown` is the version that stays on screen (null = develop). */
export function unavailableText(label, shown) {
  return `Boost ${label} is not available. Showing ${shownName(shown)}.`;
}

/** Notice for a version whose data file failed to load; `shown` as in unavailableText. */
export function loadFailedText(label, shown) {
  return `Boost ${label} could not be loaded. Showing ${shownName(shown)}.`;
}

/**
 * Loader with a per-version cache: a version already loaded is never fetched again, and concurrent requests for one
 * version share one load. Data files are classic scripts that all assign `window.BOOSTDEP_DATA`, so loads run one at a time
 * and the global is read right after its own script ran. A failed load is not cached (a later request retries it).
 * @param {{urlOf?: (label: string|null) => string, load?: (url: string) => Promise<void>, read?: () => unknown, reset?: () => void}} [io]
 *   injectable for tests; the defaults use the page's scripts and `window.BOOSTDEP_DATA`
 * @returns {{get: (label: string|null) => Promise<any>}} `get` resolves to the data, rejects when it could not be loaded
 */
export function createDataLoader({
  urlOf = dataUrl,
  load = loadScript,
  read = () => window.BOOSTDEP_DATA,
  reset = () => { delete window.BOOSTDEP_DATA; },
} = {}) {
  const cache = new Map();
  let queue = Promise.resolve();
  return {
    get(label) {
      const key = isDevelop(label) ? 'develop' : label;
      const hit = cache.get(key);
      if (hit) return hit;
      const p = queue.then(async () => {
        reset();
        await load(urlOf(label));
        const data = read();
        if (!data) throw new Error('empty data file');
        return data;
      });
      queue = p.catch(() => {});
      cache.set(key, p);
      p.catch(() => cache.delete(key));
      return p;
    },
  };
}

/** Load a classic script; resolves when it ran, rejects when it failed to load. */
export function loadScript(url) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = url;
    s.charset = 'utf-8';
    s.onload = () => {
      s.remove();
      resolve();
    };
    s.onerror = () => {
      s.remove();
      reject(new Error(`Could not load ${url}`));
    };
    document.head.appendChild(s);
  });
}

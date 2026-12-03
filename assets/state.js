// Single state object and URL-hash (de)serialization.
// cat=- means no category selected (empty set); cat= alone means only uncategorized modules (the '' sentinel).
// Hash format: #<id>&key=0|1 (only options that differ from the default)&cat=IO,Math&std=11,14&layout=vertical&v=1.92
// layout is absent when automatic (portrait window = vertical, otherwise horizontal).
// v=<label> (e.g. v=1.92) picks a Boost release; absent (or v=develop) means develop and is never written.
// theme (dark|light|christmas) is absent unless the link carries one: it overrides the saved theme for the visit.
// The app writes it only for Christmas, or when the hash already had one, so normal users never see theme=dark.

import { FUN_NAMES } from './themes.js';

/** Every option key with its default. */
export const DEFAULT_OPTIONS = Object.freeze({
  background: true,
  deps: true,
  tdeps: true,
  rdeps: true,
  trdeps: true,
  category: true,
  paths: true,
  colorStd: true,
  sizeImportance: true,
  stdAltMarker: true,
  buildableMarker: true,
  toolMarker: true,
  deprecatedMarker: true,
  proposedMarker: true,
  labels: true,
  tests: false,
  examples: false,
});

/** Every theme name: the two plain ones plus one per fun mode (themes.js). */
export const THEMES = Object.freeze(['dark', 'light', ...FUN_NAMES]);

export function createState() {
  return {
    selected: null,
    notFound: null,
    layout: null,
    theme: null,
    version: null,
    options: { ...DEFAULT_OPTIONS },
    filters: { categories: null, cxxstd: null },
  };
}

function splitList(v) {
  return v.split(',').map(s => safeDecode(s)).filter(s => s !== '');
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Parse a location hash into a plain object. Unknown option keys are ignored.
 * @param {string} hash e.g. "#url&tests=1&cat=IO,Math"
 * @returns {{selected: string|null, options: Record<string, boolean>, categories: Set<string>|null, cxxstd: Set<string>|null, layout: 'horizontal'|'vertical'|null, theme: 'dark'|'light'|'christmas'|null, version: string|null}}
 */
export function parseHash(hash) {
  const parts = String(hash || '').replace(/^#/, '').split('&').filter(Boolean);
  const res = { selected: null, options: {}, categories: null, cxxstd: null, layout: null, theme: null, version: null };
  for (const p of parts) {
    const eq = p.indexOf('=');
    if (eq < 0) {
      if (res.selected === null) res.selected = safeDecode(p);
      continue;
    }
    const key = p.slice(0, eq);
    const val = p.slice(eq + 1);
    if (key === 'cat') res.categories = val === '-' ? new Set() : new Set(val.split(',').map(safeDecode));
    else if (key === 'std') res.cxxstd = new Set(splitList(val));
    else if (key === 'layout') res.layout = val === 'horizontal' || val === 'vertical' ? val : null;
    else if (key === 'v') res.version = val === '' || val === 'develop' ? null : safeDecode(val);
    else if (key === 'theme') res.theme = THEMES.includes(val) ? val : null;
    else if (Object.hasOwn(DEFAULT_OPTIONS, key) && (val === '0' || val === '1')) res.options[key] = val === '1';
  }
  return res;
}

/**
 * Serialize state to a hash string (with leading "#", or "" for the default view).
 */
export function serializeHash(state) {
  const parts = [];
  if (state.selected) parts.push(encodeURIComponent(state.selected));
  for (const [k, def] of Object.entries(DEFAULT_OPTIONS)) {
    if (state.options[k] !== def) parts.push(`${k}=${state.options[k] ? 1 : 0}`);
  }
  const list = s => [...s].map(encodeURIComponent).join(',');
  if (state.filters.categories) parts.push(`cat=${state.filters.categories.size ? list(state.filters.categories) : '-'}`);
  if (state.filters.cxxstd) parts.push(`std=${list(state.filters.cxxstd)}`);
  if (state.layout === 'horizontal' || state.layout === 'vertical') parts.push(`layout=${state.layout}`);
  if (state.version && state.version !== 'develop') parts.push(`v=${encodeURIComponent(state.version)}`);
  if (THEMES.includes(state.theme)) parts.push(`theme=${state.theme}`);
  return parts.length ? `#${parts.join('&')}` : '';
}

/**
 * Apply a parsed hash onto the state. Unknown selection ids set `notFound`.
 * @param {object} state
 * @param {ReturnType<typeof parseHash>} parsed
 * @param {Set<string>|Map<string, unknown>} knownIds
 */
export function applyParsed(state, parsed, knownIds) {
  if (parsed.selected && !knownIds.has(parsed.selected)) {
    state.selected = null;
    state.notFound = parsed.selected;
  } else {
    state.selected = parsed.selected;
    state.notFound = null;
  }
  state.options = { ...DEFAULT_OPTIONS, ...parsed.options };
  state.filters = { categories: parsed.categories, cxxstd: parsed.cxxstd };
  state.layout = parsed.layout;
  state.theme = parsed.theme;
  state.version = parsed.version;
}

/**
 * Re-resolve the selection after the library set changed (another Boost version): the id the user is looking at
 * (selected, or the one that was not found) is selected when `knownIds` has it, else kept in `notFound`.
 * Nothing is dropped, so going back to a version that has the library restores the selection.
 * @param {object} state
 * @param {Set<string>|Map<string, unknown>} knownIds
 */
export function applyVersionIds(state, knownIds) {
  const want = state.selected ?? state.notFound;
  if (want && knownIds.has(want)) {
    state.selected = want;
    state.notFound = null;
  } else if (want) {
    state.selected = null;
    state.notFound = want;
  }
}

/**
 * Tiny store keeping state, the URL hash and subscribers in sync.
 * change(fn, {push}) mutates state inside fn, rewrites the hash (pushState when `push`, else replaceState) and notifies
 * subscribers; it cannot change `state.version` (use setVersion). A change made while a version load from the URL (Back, a pasted link) is pending wins: that load is dropped.
 * A version the user picked with setVersion is not: it is applied on top of the current state when its load finishes.
 * The Boost version is switched in place, never by reloading: `resolveVersion(label)` (label null = develop) returns the
 * target version's known library ids (a Set or Map), or null when that version is unavailable (the caller shows why).
 * It may be async; setVersion() and a hashchange to another version wait for it. A newer request cancels an older one.
 * On null (or a throw) the shown version stays and the hash is rewritten to it with replaceState; `onVersionFailed(label, 'unavailable'|'load')`
 * is called just before the notification, and only when that result is applied (a superseded request reports nothing).
 * @param {Set<string>|Map<string, unknown>} knownIds ids of the version the hash names
 * @param {{resolveVersion?: (label: string|null) => (Set<string>|Map<string, unknown>|null|Promise<Set<string>|Map<string, unknown>|null>)}} [opts]
 */
export function createStore(knownIds, { resolveVersion = () => null, onVersionFailed = () => {} } = {}) {
  const state = createState();
  const subs = new Set();
  const notify = () => subs.forEach(fn => fn(state));
  let current = '';
  let ids = knownIds;
  let switchToken = 0;
  let changes = 0;

  function readHash() {
    applyParsed(state, parseHash(location.hash), ids);
    current = location.hash;
  }
  // The theme is per visit: only the first load reads it from the URL (and the app's menu sets it later).
  // History entries carry the theme they were created with, so reading it back would undo "Back to normal".
  // An id held only in state.notFound stays in the hash, since another Boost version may have it.
  function writeHash(push) {
    const next = serializeHash({ ...state, selected: state.selected ?? state.notFound });
    if (next === (current === '#' ? '' : current)) return;
    const url = location.pathname + location.search + next;
    history[push ? 'pushState' : 'replaceState'](null, '', url);
    current = next;
  }
  // Resolves to the ids, or to {failed} ('unavailable' when resolveVersion returned null, 'load' when it threw).
  const resolve = async label => {
    try {
      return (await resolveVersion(label)) ?? { failed: 'unavailable' };
    } catch {
      return { failed: 'load' };
    }
  };

  readHash();

  async function followHash(token) {
    const changesAtStart = changes;
    const parsed = parseHash(location.hash);
    const theme = state.theme;
    if (parsed.version === state.version) {
      readHash();
      state.theme = theme;
      writeHash(false);
      notify();
      return;
    }
    const next = await resolve(parsed.version);
    if (token !== switchToken || changes !== changesAtStart) return;
    current = location.hash;
    if (!next.failed) {
      ids = next;
      applyParsed(state, parsed, ids);
    } else {
      onVersionFailed(parsed.version, next.failed);
      applyParsed(state, { ...parsed, version: state.version }, ids);
    }
    state.theme = theme;
    writeHash(false);
    notify();
  }
  window.addEventListener('hashchange', () => {
    if (location.hash === current || (location.hash === '' && current === '')) return;
    return followHash(++switchToken);
  });

  return {
    state,
    subscribe(fn) { subs.add(fn); fn(state); },
    change(fn, { push = false } = {}) {
      const before = state.selected;
      const version = state.version;
      changes++;
      fn(state);
      state.version = version;
      if (state.selected !== before) state.notFound = null;
      writeHash(push);
      notify();
    },
    /**
     * Show another Boost version in place (null or "develop" = develop), pushing a history entry by default.
     * Resolves when done; a failed or superseded request leaves the version as it is.
     * @param {string|null} label
     * @param {{push?: boolean}} [opts]
     */
    async setVersion(label, { push = true } = {}) {
      const token = ++switchToken;
      const target = label === 'develop' || label === '' ? null : label;
      if (target === state.version) return;
      const next = await resolve(target);
      if (token !== switchToken) return;
      if (next.failed) {
        onVersionFailed(target, next.failed);
        return notify();
      }
      ids = next;
      state.version = target;
      applyVersionIds(state, ids);
      writeHash(push);
      notify();
    },
  };
}

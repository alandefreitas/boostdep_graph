import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_OPTIONS, createState, parseHash, serializeHash, applyParsed, applyVersionIds, createStore } from '../assets/state.js';

function stateFrom(hash, known = ['url', 'numeric~conversion', 'a b']) {
  const st = createState();
  applyParsed(st, parseHash(hash), new Set(known));
  return st;
}

test('default view serializes to an empty hash', () => {
  assert.equal(serializeHash(createState()), '');
  assert.equal(serializeHash(stateFrom('')), '');
  assert.equal(serializeHash(stateFrom('#')), '');
});

test('selection round-trips, including ~ and percent-encoded ids', () => {
  for (const id of ['url', 'numeric~conversion', 'a b']) {
    const st = stateFrom(`#${encodeURIComponent(id)}`);
    assert.equal(st.selected, id);
    assert.equal(serializeHash(st), `#${encodeURIComponent(id)}`);
  }
  assert.equal(serializeHash(stateFrom('#numeric~conversion')), '#numeric~conversion');
  assert.equal(serializeHash(stateFrom('#a%20b')), '#a%20b');
});

test('only non-default options are written, in DEFAULT_OPTIONS order', () => {
  const st = stateFrom('#url&tests=1&labels=0&examples=1&deps=1');
  assert.equal(st.options.tests, true);
  assert.equal(st.options.labels, false);
  assert.equal(serializeHash(st), '#url&labels=0&tests=1&examples=1');
  assert.equal(serializeHash(stateFrom('#url&tests=0')), '#url');
});

test('invalid option values and unknown keys are ignored', () => {
  assert.equal(serializeHash(stateFrom('#url&tests=2&bogus=1&foo')), '#url');
  assert.deepEqual(parseHash('#url&bogus=1').options, {});
});

test('#constructor=1 and other prototype names are not options', () => {
  for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const p = parseHash(`#${key}=1`);
    assert.deepEqual(p.options, {});
    assert.equal(p.selected, null);
  }
  const st = stateFrom('#constructor=1');
  assert.equal(st.selected, null);
  assert.deepEqual(st.options, { ...DEFAULT_OPTIONS });
});

test('unknown library sets notFound and keeps the rest of the state', () => {
  const st = stateFrom('#nope&tests=1');
  assert.equal(st.selected, null);
  assert.equal(st.notFound, 'nope');
  assert.equal(st.options.tests, true);
  assert.equal(stateFrom('#url').notFound, null);
});

test('cat= lists categories, cat=- is the empty set, absent is null', () => {
  assert.equal(parseHash('#url').categories, null);
  const some = stateFrom('#&cat=IO,Math');
  assert.deepEqual([...some.filters.categories], ['IO', 'Math']);
  assert.equal(serializeHash(some), '#cat=IO,Math');
  const none = stateFrom('#url&cat=-');
  assert.equal(none.filters.categories.size, 0);
  assert.equal(serializeHash(none), '#url&cat=-');
  const unc = parseHash('#cat=');
  assert.deepEqual([...unc.categories], ['']);
});

test('category names with commas, spaces and percent signs round-trip', () => {
  const st = createState();
  st.filters.categories = new Set(['Math, numerics', '100%', 'Text processing']);
  const hash = serializeHash(st);
  assert.deepEqual([...parseHash(hash).categories], ['Math, numerics', '100%', 'Text processing']);
});

test('std filter: 03 and 98 stay as written, others pass through', () => {
  assert.deepEqual([...parseHash('#std=03,11').cxxstd], ['03', '11']);
  assert.deepEqual([...parseHash('#std=98').cxxstd], ['98']);
  const st = stateFrom('#url&std=03,17');
  assert.equal(serializeHash(st), '#url&std=03,17');
  const only98 = stateFrom('#std=98');
  assert.equal(serializeHash(only98), '#std=98');
  assert.notEqual(serializeHash(only98), serializeHash(stateFrom('#std=03')));
});

test('full round-trip with selection, options and filters', () => {
  const hash = '#url&labels=0&tests=1&cat=IO,Math&std=11,14';
  assert.equal(serializeHash(stateFrom(hash)), hash);
});

test('malformed percent-encoding does not throw', () => {
  assert.equal(parseHash('#%E0%A4%A').selected, '%E0%A4%A');
  assert.deepEqual([...parseHash('#cat=%zz').categories], ['%zz']);
});

test('layout key: explicit values round-trip, absent or unknown means auto', () => {
  assert.equal(createState().layout, null);
  assert.equal(parseHash('#url').layout, null);
  assert.equal(serializeHash(stateFrom('#url&layout=vertical')), '#url&layout=vertical');
  assert.equal(serializeHash(stateFrom('#layout=horizontal')), '#layout=horizontal');
  assert.equal(stateFrom('#url&layout=sideways').layout, null);
  assert.equal(serializeHash(stateFrom('#url&layout=sideways')), '#url');
  const hash = '#url&labels=0&cat=IO&std=11&layout=vertical';
  assert.equal(serializeHash(stateFrom(hash)), hash);
});

test('theme key: valid values round-trip, absent or unknown means the saved theme', () => {
  assert.equal(createState().theme, null);
  assert.equal(parseHash('#url').theme, null);
  for (const t of ['dark', 'light', 'christmas']) assert.equal(serializeHash(stateFrom(`#url&theme=${t}`)), `#url&theme=${t}`);
  assert.equal(serializeHash(stateFrom('#theme=christmas')), '#theme=christmas');
  assert.equal(stateFrom('#url&theme=halloween').theme, null);
  assert.equal(serializeHash(stateFrom('#url&theme=halloween')), '#url');
  const hash = '#url&labels=0&cat=IO&std=11&layout=vertical&theme=christmas';
  assert.equal(serializeHash(stateFrom(hash)), hash);
  assert.equal(serializeHash(stateFrom('#url&tests=1')), '#url&tests=1');
});

test('v key: a release round-trips and keeps the other keys', () => {
  const st = stateFrom('#url&tests=1&cat=IO&layout=vertical&v=1.92');
  assert.equal(st.version, '1.92');
  assert.equal(st.selected, 'url');
  assert.equal(serializeHash(st), '#url&tests=1&cat=IO&layout=vertical&v=1.92');
  assert.equal(serializeHash(stateFrom('#v=1.92')), '#v=1.92');
});

test('v key: absent, empty or develop means develop and is never written', () => {
  for (const h of ['', '#url', '#url&v=develop', '#url&v=']) {
    const st = stateFrom(h);
    assert.equal(st.version, null);
    assert.equal(serializeHash(st), h === '' ? '' : '#url');
  }
  const st = stateFrom('#url&v=1.92');
  st.version = 'develop';
  assert.equal(serializeHash(st), '#url');
  st.version = null;
  assert.equal(serializeHash(st), '#url');
});

test('v key: existing hashes without it are unchanged', () => {
  for (const h of ['#url', '#url&labels=0&tests=1', '#numeric~conversion&cat=-&std=11,14&layout=horizontal&theme=christmas', '#theme=light']) {
    assert.equal(serializeHash(stateFrom(h)), h);
    assert.equal(stateFrom(h).version, null);
  }
});

function withFakeBrowser(initialHash, fn) {
  const saved = { location: globalThis.location, history: globalThis.history, window: globalThis.window };
  let listener = null;
  const calls = [];
  const loc = { hash: initialHash, pathname: '/p', search: '', reload: () => calls.push(['reload', loc.hash]) };
  globalThis.location = loc;
  globalThis.history = {
    pushState: (_s, _t, url) => { calls.push(['push', url]); loc.hash = url.includes('#') ? url.slice(url.indexOf('#')) : ''; },
    replaceState: (_s, _t, url) => { calls.push(['replace', url]); loc.hash = url.includes('#') ? url.slice(url.indexOf('#')) : ''; },
  };
  globalThis.window = { addEventListener: (ev, fn2) => { if (ev === 'hashchange') listener = fn2; } };
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete globalThis[k]; else globalThis[k] = v;
    }
  };
  // The browser's hashchange fires after the hash was set by the user, Back or a pasted link; `go` sets it and fires.
  const env = { loc, calls, go: hash => { loc.hash = hash; return listener(); }, fire: () => listener() };
  return Promise.resolve(fn(env)).finally(restore);
}

// Libraries per version, as the app's resolveVersion would return them; null label = develop.
const IDS = { null: new Set(['url', 'capy']), '1.92': new Set(['url', 'asio']), '1.77': new Set(['url']) };
const resolver = (log = []) => label => {
  log.push(label);
  return Promise.resolve(IDS[label] ?? null);
};

test('applyVersionIds: selection kept, restored from notFound, or parked in notFound', () => {
  const st = createState();
  st.selected = 'capy';
  applyVersionIds(st, new Set(['url']));
  assert.deepEqual([st.selected, st.notFound], [null, 'capy']);
  applyVersionIds(st, new Set(['url', 'capy']));
  assert.deepEqual([st.selected, st.notFound], ['capy', null]);
  applyVersionIds(st, new Set(['capy']));
  assert.deepEqual([st.selected, st.notFound], ['capy', null]);
  const none = createState();
  applyVersionIds(none, new Set(['url']));
  assert.deepEqual([none.selected, none.notFound], [null, null]);
});

test('setVersion switches in place: pushes v= once, notifies with the new version, never reloads', () => withFakeBrowser('#url&tests=1', async ({ calls }) => {
  const log = [];
  const store = createStore(IDS[null], { resolveVersion: resolver(log) });
  const seen = [];
  store.subscribe(s => seen.push(s.version));
  await store.setVersion('1.92');
  assert.equal(store.state.version, '1.92');
  assert.deepEqual(seen, [null, '1.92']);
  assert.deepEqual(calls, [['push', '/p#url&tests=1&v=1.92']]);
  assert.deepEqual(log, ['1.92']);
  await store.setVersion(null);
  assert.deepEqual(calls.at(-1), ['push', '/p#url&tests=1']);
  assert.equal(store.state.version, null);
  assert.equal(calls.some(c => c[0] === 'reload'), false);
}));

test('setVersion to the shown version does nothing; "develop" means null', () => withFakeBrowser('#url', async ({ calls }) => {
  const log = [];
  const store = createStore(IDS[null], { resolveVersion: resolver(log) });
  await store.setVersion(null);
  await store.setVersion('develop');
  assert.deepEqual(log, []);
  assert.deepEqual(calls, []);
}));

test('setVersion keeps selection, options, filters, layout and the visit theme', () => withFakeBrowser('#url&labels=0&cat=IO&layout=vertical&theme=christmas', async ({ calls }) => {
  const store = createStore(IDS[null], { resolveVersion: resolver() });
  await store.setVersion('1.92');
  assert.equal(store.state.selected, 'url');
  assert.equal(store.state.options.labels, false);
  assert.deepEqual([...store.state.filters.categories], ['IO']);
  assert.equal(store.state.layout, 'vertical');
  assert.equal(store.state.theme, 'christmas');
  assert.deepEqual(calls, [['push', '/p#url&labels=0&cat=IO&layout=vertical&v=1.92&theme=christmas']]);
}));

test('a library missing from the target stays in the hash as notFound and comes back with its version', () => withFakeBrowser('#capy', async ({ calls }) => {
  const store = createStore(IDS[null], { resolveVersion: resolver() });
  assert.equal(store.state.selected, 'capy');
  await store.setVersion('1.92');
  assert.equal(store.state.selected, null);
  assert.equal(store.state.notFound, 'capy');
  assert.deepEqual(calls.at(-1), ['push', '/p#capy&v=1.92']);
  await store.setVersion('1.77');
  assert.equal(store.state.notFound, 'capy');
  assert.deepEqual(calls.at(-1), ['push', '/p#capy&v=1.77']);
  await store.setVersion(null);
  assert.equal(store.state.selected, 'capy');
  assert.equal(store.state.notFound, null);
  assert.deepEqual(calls.at(-1), ['push', '/p#capy']);
}));

test('a switch with nothing selected pushes no id', () => withFakeBrowser('#v=1.92', async ({ calls }) => {
  const store = createStore(IDS['1.92'], { resolveVersion: resolver() });
  assert.equal(store.state.version, '1.92');
  await store.setVersion(null);
  assert.deepEqual(calls, [['push', '/p']]);
}));

test('an unavailable version leaves everything as it is and still notifies (the picker resets)', () => withFakeBrowser('#url', async ({ calls }) => {
  const store = createStore(IDS[null], { resolveVersion: label => (label === '1.50' ? null : Promise.reject(new Error('boom'))) });
  const seen = [];
  store.subscribe(s => seen.push(s.version));
  await store.setVersion('1.50');
  await store.setVersion('1.60');
  assert.equal(store.state.version, null);
  assert.deepEqual(seen, [null, null, null]);
  assert.deepEqual(calls, []);
}));

test('a newer switch cancels an older one still loading', () => withFakeBrowser('#url', async ({ calls }) => {
  const pending = {};
  const store = createStore(IDS[null], { resolveVersion: label => new Promise(res => { pending[label] = () => res(IDS[label]); }) });
  const first = store.setVersion('1.92');
  const second = store.setVersion('1.77');
  pending['1.77']();
  await second;
  pending['1.92']();
  await first;
  assert.equal(store.state.version, '1.77');
  assert.deepEqual(calls, [['push', '/p#url&v=1.77']]);
}));

test('change() cannot change the version and keeps a notFound id in the hash', () => withFakeBrowser('#capy&v=1.92', async ({ calls }) => {
  const store = createStore(IDS['1.92'], { resolveVersion: resolver() });
  assert.equal(store.state.notFound, 'capy');
  store.change(s => { s.version = null; s.options = { ...s.options, labels: false }; }, { push: true });
  assert.equal(store.state.version, '1.92');
  assert.equal(store.state.notFound, 'capy');
  assert.deepEqual(calls, [['push', '/p#capy&labels=0&v=1.92']]);
}));

test('Back to an entry of another version switches in place and keeps the visit theme', () => withFakeBrowser('#url&theme=christmas', async ({ loc, calls, go }) => {
  const store = createStore(IDS[null], { resolveVersion: resolver() });
  assert.equal(store.state.theme, 'christmas');
  store.state.theme = null;
  const seen = [];
  store.subscribe(s => seen.push([s.version, s.selected, s.theme]));
  await go('#asio&v=1.92&theme=christmas');
  assert.deepEqual(seen.at(-1), ['1.92', 'asio', null]);
  assert.deepEqual(calls, [['replace', '/p#asio&v=1.92']]);
  assert.equal(loc.hash, '#asio&v=1.92');
  assert.equal(calls.some(c => c[0] === 'reload'), false);
}));

test('hashchange to another version keeps an id that version lacks, in state and in the hash', () => withFakeBrowser('#url', async ({ calls, go }) => {
  const store = createStore(IDS[null], { resolveVersion: resolver() });
  await go('#asio&labels=0&cat=IO&v=1.77');
  assert.deepEqual([store.state.version, store.state.selected, store.state.notFound], ['1.77', null, 'asio']);
  assert.equal(store.state.options.labels, false);
  assert.deepEqual(calls, []);
  await go('#url&v=1.92');
  assert.deepEqual([store.state.version, store.state.selected, store.state.notFound], ['1.92', 'url', null]);
}));

test('hashchange to a version that is not available stays put and rewrites the hash to the shown version', () => withFakeBrowser('#url&v=1.92', async ({ calls, go }) => {
  const store = createStore(IDS['1.92'], { resolveVersion: resolver() });
  const seen = [];
  store.subscribe(s => seen.push(s.version));
  await go('#asio&tests=1&v=1.50');
  assert.equal(store.state.version, '1.92');
  assert.equal(store.state.selected, 'asio');
  assert.equal(store.state.options.tests, true);
  assert.deepEqual(calls, [['replace', '/p#asio&tests=1&v=1.92']]);
  assert.deepEqual(seen, ['1.92', '1.92']);
}));

test('hashchange within the same version applies at once', () => withFakeBrowser('#url&v=1.92', async ({ calls, go }) => {
  const log = [];
  const store = createStore(IDS['1.92'], { resolveVersion: resolver(log) });
  await go('#asio&v=1.92');
  assert.equal(store.state.selected, 'asio');
  assert.deepEqual(log, []);
  assert.deepEqual(calls, []);
}));

test('a hashchange supersedes a switch still loading', () => withFakeBrowser('#url', async ({ go }) => {
  const pending = {};
  const store = createStore(IDS[null], { resolveVersion: label => new Promise(res => { pending[label] = () => res(IDS[label]); }) });
  const first = go('#url&v=1.92');
  const second = go('#url&v=1.77');
  pending['1.77']();
  await second;
  pending['1.92']();
  await first;
  assert.equal(store.state.version, '1.77');
}));

test('toggling an option on #capy&v=1.77 keeps capy in the hash', () => withFakeBrowser('#capy&v=1.77', async ({ calls }) => {
  const store = createStore(IDS['1.77'], { resolveVersion: resolver() });
  store.change(s => { s.options = { ...s.options, tests: true }; });
  assert.deepEqual(calls, [['replace', '/p#capy&tests=1&v=1.77']]);
}));

test('Back within a version to an id it lacks keeps the id in the hash', () => withFakeBrowser('#url&v=1.77', async ({ loc, calls, go }) => {
  const store = createStore(IDS['1.77'], { resolveVersion: resolver() });
  await go('#capy&v=1.77');
  assert.deepEqual([store.state.selected, store.state.notFound], [null, 'capy']);
  assert.equal(loc.hash, '#capy&v=1.77');
  assert.deepEqual(calls, []);
}));

test('a change() made while a hash-initiated version load is pending wins over it', () => withFakeBrowser('#url', async ({ calls, go }) => {
  const pending = {};
  const store = createStore(IDS[null], { resolveVersion: label => new Promise(res => { pending[label] = () => res(IDS[label]); }) });
  const viaHash = go('#url&v=1.77');
  store.change(s => { s.options = { ...s.options, labels: false }; });
  pending['1.77']();
  await viaHash;
  assert.equal(store.state.version, null);
  assert.equal(store.state.options.labels, false);
  assert.deepEqual(calls, [['replace', '/p#url&labels=0']]);
}));

test('a picked version is applied on top of changes made while it loaded', () => withFakeBrowser('#url', async ({ calls }) => {
  const pending = {};
  const store = createStore(IDS[null], { resolveVersion: label => new Promise(res => { pending[label] = () => res(IDS[label]); }) });
  const picked = store.setVersion('1.92');
  store.change(s => { s.selected = 'capy'; s.options = { ...s.options, labels: false }; });
  pending['1.92']();
  await picked;
  assert.equal(store.state.version, '1.92');
  assert.equal(store.state.options.labels, false);
  assert.deepEqual([store.state.selected, store.state.notFound], [null, 'capy']);
  assert.deepEqual(calls, [['replace', '/p#capy&labels=0'], ['push', '/p#capy&labels=0&v=1.92']]);
}));

test('a failed version is reported only when its result is applied', () => withFakeBrowser('#url', async () => {
  const pending = {};
  const failed = [];
  const store = createStore(IDS[null], {
    resolveVersion: label => new Promise((res, rej) => { pending[label] = { ok: () => res(IDS[label]), fail: () => rej(new Error('x')) }; }),
    onVersionFailed: (label, why) => failed.push([label, why]),
  });
  const older = store.setVersion('1.60');
  const newer = store.setVersion('1.92');
  pending['1.60'].fail();
  await older;
  assert.deepEqual(failed, []);
  pending['1.92'].ok();
  await newer;
  assert.deepEqual(failed, []);
  assert.equal(store.state.version, '1.92');
  const bad = store.setVersion('1.50');
  pending['1.50'].fail();
  await bad;
  assert.deepEqual(failed, [['1.50', 'load']]);
}));

test('unavailable (null) and hash-initiated failures are reported with their reason', () => withFakeBrowser('#url', async ({ go }) => {
  const failed = [];
  const store = createStore(IDS[null], { resolveVersion: label => (label === '1.40' ? null : Promise.reject(new Error('x'))), onVersionFailed: (l, w) => failed.push([l, w]) });
  await store.setVersion('1.40');
  await go('#url&v=1.41');
  assert.deepEqual(failed, [['1.40', 'unavailable'], ['1.41', 'load']]);
}));

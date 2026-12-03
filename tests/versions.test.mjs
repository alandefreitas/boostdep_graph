import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVersion, dataUrl, withoutVersion, stampText, notFoundText, unavailableText, loadFailedText, createDataLoader } from '../assets/versions.js';

const AVAILABLE = ['1.100', '1.92', '1.91'];

test('parseVersion: absent and v=develop mean develop, not unknown', () => {
  assert.deepEqual(parseVersion('', AVAILABLE), { version: null, unknown: null });
  assert.deepEqual(parseVersion('#asio&tests=1', AVAILABLE), { version: null, unknown: null });
  assert.deepEqual(parseVersion('#asio&v=develop', AVAILABLE), { version: null, unknown: null });
  assert.deepEqual(parseVersion('#v=', AVAILABLE), { version: null, unknown: null });
});

test('parseVersion: a listed release is returned', () => {
  assert.deepEqual(parseVersion('#asio&v=1.92', AVAILABLE), { version: '1.92', unknown: null });
  assert.deepEqual(parseVersion('#v=1.100&tests=1', AVAILABLE), { version: '1.100', unknown: null });
});

test('parseVersion: an unlisted label falls back to develop and is reported', () => {
  assert.deepEqual(parseVersion('#asio&v=1.50', AVAILABLE), { version: null, unknown: '1.50' });
  assert.deepEqual(parseVersion('#v=1.92', []), { version: null, unknown: '1.92' });
  assert.deepEqual(parseVersion('#v=1.9', AVAILABLE), { version: null, unknown: '1.9' });
});

test('dataUrl: develop is data.js, a release is data/<label>.js', () => {
  assert.equal(dataUrl(null), 'data.js');
  assert.equal(dataUrl(undefined), 'data.js');
  assert.equal(dataUrl('develop'), 'data.js');
  assert.equal(dataUrl('1.92'), 'data/1.92.js');
});

test('withoutVersion drops only the v= part', () => {
  assert.equal(withoutVersion('#asio&v=1.50&tests=1'), '#asio&tests=1');
  assert.equal(withoutVersion('#v=1.50'), '');
  assert.equal(withoutVersion('#asio&tests=1'), '#asio&tests=1');
  assert.equal(withoutVersion(''), '');
});

test('stampText: develop keeps today wording, a release shows version and ref', () => {
  const s = { boostCommit: 'abc1234', boostDate: '2026-12-01', ref: 'boost-1.92.0' };
  assert.equal(stampText(null, s), 'Boost develop @ abc1234, 2026-12-01');
  assert.equal(stampText('1.92', s), 'Boost 1.92 (boost-1.92.0)');
  assert.equal(stampText('1.92', { boostCommit: 'x', boostDate: 'y' }), 'Boost 1.92');
});

test('notFoundText: develop wording is unchanged, a release names the version', () => {
  assert.equal(notFoundText(null, 'capy', 'Showing all libraries.'), 'Library not found: "capy". Showing all libraries.');
  assert.equal(notFoundText('1.92', 'capy', 'Showing the overview.'), 'Library not found in Boost 1.92: "capy". Showing the overview.');
});

test('notices name the version that stays on screen', () => {
  assert.equal(unavailableText('1.50', null), 'Boost 1.50 is not available. Showing develop.');
  assert.equal(unavailableText('1.50', '1.92'), 'Boost 1.50 is not available. Showing Boost 1.92.');
  assert.equal(loadFailedText('1.77', null), 'Boost 1.77 could not be loaded. Showing develop.');
  assert.equal(loadFailedText('1.77', '1.92'), 'Boost 1.77 could not be loaded. Showing Boost 1.92.');
});

// A fake page: loading a url runs "its script", which assigns the global the way data files do.
function fakePage(files, delay = () => Promise.resolve()) {
  const page = { global: undefined, loads: [], running: 0, maxRunning: 0 };
  page.io = {
    load: async url => {
      page.loads.push(url);
      page.running++;
      page.maxRunning = Math.max(page.maxRunning, page.running);
      await delay(url);
      page.running--;
      if (!(url in files)) throw new Error(`Could not load ${url}`);
      page.global = files[url];
    },
    read: () => page.global,
    reset: () => { page.global = undefined; },
  };
  return page;
}

test('createDataLoader: each version is fetched once, whatever the order of requests', async () => {
  const page = fakePage({ 'data.js': { v: 'develop' }, 'data/1.92.js': { v: '1.92' } });
  const loader = createDataLoader(page.io);
  assert.deepEqual(await loader.get(null), { v: 'develop' });
  assert.deepEqual(await loader.get('1.92'), { v: '1.92' });
  assert.deepEqual(await loader.get(null), { v: 'develop' });
  assert.deepEqual(await loader.get('develop'), { v: 'develop' });
  assert.deepEqual(await loader.get('1.92'), { v: '1.92' });
  assert.deepEqual(page.loads, ['data.js', 'data/1.92.js']);
});

test('createDataLoader: concurrent requests share one load and scripts never overlap', async () => {
  const page = fakePage({ 'data.js': { v: 'develop' }, 'data/1.92.js': { v: '1.92' }, 'data/1.77.js': { v: '1.77' } }, () => new Promise(r => setTimeout(r, 5)));
  const loader = createDataLoader(page.io);
  const all = await Promise.all([loader.get('1.92'), loader.get('1.77'), loader.get('1.92'), loader.get(null)]);
  assert.deepEqual(all, [{ v: '1.92' }, { v: '1.77' }, { v: '1.92' }, { v: 'develop' }]);
  assert.equal(page.loads.length, 3);
  assert.equal(page.maxRunning, 1);
});

test('createDataLoader: a failed or empty load rejects, is not cached, and does not block the next one', async () => {
  const files = { 'data/1.92.js': { v: '1.92' }, 'data/1.80.js': null };
  const page = fakePage(files);
  const loader = createDataLoader(page.io);
  await assert.rejects(loader.get('1.50'), /Could not load data\/1\.50\.js/);
  await assert.rejects(loader.get('1.80'), /empty data file/);
  assert.deepEqual(await loader.get('1.92'), { v: '1.92' });
  files['data/1.50.js'] = { v: '1.50' };
  assert.deepEqual(await loader.get('1.50'), { v: '1.50' });
  assert.deepEqual(page.loads, ['data/1.50.js', 'data/1.80.js', 'data/1.92.js', 'data/1.50.js']);
});

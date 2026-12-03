// Legend as control panel: every row shows a real sample (same SVG symbols and CSS classes as the graph),
// a plain-words label and a switch. Also category and C++ standard filters, and Reset.
import { DEFAULT_OPTIONS } from './state.js';
import { relationGroups, visibleModules, expandStd, cxxstdOrder, REL_OPTION } from './graph.js';
import { starPoints, ornamentGeom } from './fun.js';
import { h, el as s, diamondGeom, badgeGeom, stdClass, KIND_OPTION, BADGES, badgeOf } from './dom.js';

// One chip per standard; 98 and 03 share the '03' chip.
const STDS = cxxstdOrder.filter(k => k !== '98').map(k => [k, k === '03' ? 'C++98/03' : `C++${k}`]);
const SAMPLE_W = 46;
const NODE_X = 34;

/**
 * A small SVG that reuses the graph's classes. `edge` is an edge class string drawn into the node.
 * Badge geometry follows render.js: symbol centred on a point just inside the rim, at `badge.angle` degrees.
 */
function sample({ std = 'std-11', cls = '', r = 7, alt = false, badge = null, halo = false, edge = null, cx = edge ? NODE_X : SAMPLE_W / 2 } = {}) {
  const svg = sampleSvg();
  if (edge) s('path', { class: `edge ${edge}`, d: `M2,14 H${cx}` }, svg);
  const g = s('g', { class: `node ${std} ${cls}${alt ? ' alt' : ''}`.trim(), transform: `translate(${cx},14)` }, svg);
  if (halo) s('circle', { class: 'halo', r: r + 6 }, g);
  if (alt) {
    const { side } = diamondGeom(r);
    s('rect', { class: 'shape diamond', rx: 2, x: -side / 2, y: -side / 2, width: side, height: side, transform: 'rotate(45)' }, g);
    // Fun themes swap the diamond for a star ornament (CSS), as on the graph.
    const orn = ornamentGeom(r);
    s('polygon', { class: 'orn star shape', points: starPoints(orn.R) }, g);
    s('circle', { class: 'orn star-core', r: orn.core }, g);
  } else s('circle', { class: 'shape', r }, g);
  if (badge) {
    const bg = badgeGeom(r, badge.angle);
    s('use', { href: `#${badge.sym}`, class: 'badge', x: bg.x, y: bg.y, width: bg.size, height: bg.size }, g);
  }
  return svg;
}

function sampleSvg() {
  return s('svg', { class: 'lg-sample', width: SAMPLE_W, height: 28, viewBox: `0 0 ${SAMPLE_W} 28`, 'aria-hidden': 'true', focusable: 'false' });
}

function customSample(draw) {
  const svg = sampleSvg();
  draw(svg);
  return svg;
}

/**
 * @param {HTMLElement} root the <aside id="legend">
 * @param {object} graph from buildGraph()
 * @param {(fn: (state: object) => void) => void} onChange mutate state inside fn (store.change)
 * @param {{onLayout?: () => void, onClose?: (() => void)|null, onLeaveFun?: (() => void)|null, versionEl?: HTMLElement|null}} [handlers]
 *   `onLayout` is called after the panel collapses or expands (the stage size changed); `onClose` adds a close button
 *   to the header (phone drawer); `versionEl` (the Boost version select) is shown at the top of the panel on phones, where the top bar has none; `onLeaveFun` is called by the "Back to normal" link of the fun-mode note.
 * @returns {{update: (state: object, orientation: 'horizontal'|'vertical', fun?: object|null) => void, isModified: () => boolean}}
 *   `update` takes the orientation the graph is drawn in and the fun mode in effect (an entry of FUN, or null); in a fun mode the
 *   layout control is locked and Reset leaves the stored layout choice alone.
 */
export function createLegend(root, graph, onChange, { onLayout = () => {}, onClose = null, onLeaveFun = null, versionEl = null } = {}) {
  const switches = new Map();
  const counts = new Map();
  let inFun = false;

  // ---- generic pieces ----
  function row({ sampleEl, label, help, option, countKey, extra, graphOnly = false }) {
    const lab = h('label', 'lg-row');
    if (graphOnly) lab.classList.add('graph-only');
    lab.appendChild(sampleEl ?? h('span', 'lg-sample'));
    const text = h('span', 'lg-text');
    const top = h('span', 'lg-top');
    top.appendChild(h('span', 'lg-label', label));
    if (countKey) {
      const c = h('span', 'lg-count');
      counts.set(countKey, c);
      top.appendChild(c);
    }
    text.appendChild(top);
    if (help) text.appendChild(h('span', 'lg-help', help));
    lab.appendChild(text);
    if (option) {
      const input = h('input', 'lg-switch');
      input.type = 'checkbox';
      input.setAttribute('role', 'switch');
      input.addEventListener('change', () => onChange(st => { st.options[option] = input.checked; }));
      switches.set(option, input);
      lab.appendChild(input);
    } else lab.appendChild(h('span', 'lg-noswitch'));
    if (extra) {
      const wrap = h('div', 'lg-rowwrap');
      wrap.append(lab, extra);
      return wrap;
    }
    return lab;
  }

  function group(title, intro) {
    const d = h('details', 'lg-group');
    d.open = true;
    d.appendChild(h('summary', '', title));
    const body = h('div', 'lg-body');
    if (intro) body.appendChild(h('p', 'lg-intro', intro));
    d.appendChild(body);
    return { d, body };
  }

  // ---- header ----
  const head = h('div', 'lg-head');
  const toggle = h('button', 'lg-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-controls', 'legend-panel');
  const title = h('h2', 'lg-title', 'Legend & options');
  const reset = h('button', 'lg-reset', 'Reset');
  reset.type = 'button';
  reset.title = 'Back to the default view (keeps the selected library)';
  head.append(toggle, title, reset);
  if (onClose) {
    const close = h('button', 'icon-btn lg-close', '\u00d7');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close legend and options');
    close.addEventListener('click', onClose);
    head.appendChild(close);
  }
  const panel = h('div', 'lg-panel');
  panel.id = 'legend-panel';
  root.append(head, panel);
  if (versionEl) {
    const wrap = h('label', 'lg-version');
    wrap.append(h('span', 'lg-version-label', 'Boost version'), versionEl);
    versionEl.setAttribute('aria-label', 'Boost version');
    panel.appendChild(wrap);
  }

  function setCollapsed(v, save = true) {
    root.classList.toggle('collapsed', v);
    toggle.setAttribute('aria-expanded', String(!v));
    toggle.setAttribute('aria-label', v ? 'Show legend and options' : 'Hide legend and options');
    toggle.title = v ? 'Show legend and options' : 'Hide legend and options';
    toggle.textContent = v ? '»' : '«';
    panel.hidden = v;
    if (save) try { localStorage.setItem('bdg-legend', v ? 'closed' : 'open'); } catch { /* storage unavailable */ }
    if (save) onLayout();
  }
  toggle.addEventListener('click', () => setCollapsed(!root.classList.contains('collapsed')));
  let startCollapsed = window.innerWidth < 1280;
  try {
    const saved = localStorage.getItem('bdg-legend');
    if (saved) startCollapsed = saved === 'closed';
  } catch { /* storage unavailable */ }
  setCollapsed(startCollapsed, false);

  reset.addEventListener('click', () => onChange(st => {
    st.options = { ...DEFAULT_OPTIONS };
    st.filters = { categories: null, cxxstd: null };
    if (!inFun) st.layout = null;
  }));

  // ---- group: selected library ----
  const g1 = group('When a library is selected');
  const hint = h('p', 'lg-hint', 'Click a library to see what it depends on and what depends on it.');
  g1.body.appendChild(hint);
  const selRow = row({ sampleEl: sample({ cls: 'rel-self rel', halo: true, cx: NODE_X, edge: null, r: 6 }), label: 'Selected library', help: 'Glowing orange ring.' });
  g1.body.appendChild(selRow);
  const RELS = [
    ['dep', 'Direct dependencies', 'What it includes directly. Orange.'],
    ['tdep', 'Indirect dependencies', 'Needed through its dependencies. Light orange.'],
    ['rdep', 'Direct dependants', 'Libraries that use it directly. Blue.'],
    ['trdep', 'Indirect dependants', 'Use it through other libraries. Light blue.'],
  ];
  for (const [rel, label, help] of RELS) {
    g1.body.appendChild(row({ sampleEl: sample({ cls: `rel-${rel} rel`, edge: `hi-${rel}` }), label, help, option: REL_OPTION[rel], countKey: rel }));
  }
  g1.body.appendChild(row({ sampleEl: sample({ cls: 'rel-category rel' }), label: 'Same category', help: 'Shares a category with it. Green ring.', option: REL_OPTION.category, countKey: 'category', graphOnly: true }));
  const pathSample = customSample(svg => {
    const t = s('text', { x: 2, y: 18, class: 'lg-path' }, svg);
    t.textContent = 'a → b → c';
  });
  g1.body.appendChild(row({ sampleEl: pathSample, label: 'Dependency paths', help: 'Hover a library in the details panel to see how the two connect.', option: 'paths', graphOnly: true }));

  // ---- group: include ----
  const g2 = group('Dependency types');
  const COUNT_NOTE = 'The count leaves out libraries already shown in another role, so edges can come from more libraries.';
  const INCL = [
    ['test', 'Test dependencies', 'Also count what the library\u2019s tests pull in. Dashed orange.', `Blue dashed: libraries whose tests need it. ${COUNT_NOTE}`],
    ['example', 'Example dependencies', 'Also count what the library\u2019s examples pull in. Dotted orange.', `Blue dotted: libraries whose examples need it. ${COUNT_NOTE}`],
  ];
  for (const [kind, label, help, rhelp] of INCL) {
    const sub = row({ sampleEl: sample({ cls: `rel-${kind}rdep rel`, edge: `x-${kind} hi-xr` }), label: 'Dependants', help: rhelp, countKey: `${kind}r` });
    sub.classList.add('lg-sub');
    g2.body.appendChild(row({ sampleEl: sample({ cls: `rel-${kind}dep rel`, edge: `x-${kind} hi-x` }), label, help, option: KIND_OPTION[kind], countKey: kind, extra: sub }));
  }

  // ---- group: libraries ----
  const g3 = group('Libraries');
  const layoutBtns = new Map();
  const layoutRow = h('div', 'lg-layout');
  layoutRow.setAttribute('role', 'radiogroup');
  layoutRow.setAttribute('aria-label', 'Layout');
  layoutRow.appendChild(h('span', 'lg-label', 'Layout'));
  const seg = h('div', 'lg-seg');
  for (const [key, label] of [['horizontal', 'Horizontal'], ['vertical', 'Vertical']]) {
    const b = h('button', 'lg-seg-btn', label);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => onChange(st => { st.layout = key; }));
    b.addEventListener('keydown', e => {
      const keys = [...layoutBtns.keys()];
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const next = keys[(keys.indexOf(key) + step + keys.length) % keys.length];
      layoutBtns.get(next).focus();
      onChange(st => { st.layout = next; });
    });
    layoutBtns.set(key, b);
    seg.appendChild(b);
  }
  layoutRow.appendChild(seg);
  g3.body.appendChild(layoutRow);
  const stdChips = new Map();
  const stdCount = new Map(STDS.map(([k]) => [k, visibleModules(graph, { cxxstd: [k] }).size]));
  const chipWrap = h('div', 'lg-chips lg-stdchips');
  for (const [key, label] of STDS) {
    const c = h('label', 'lg-chip');
    const input = h('input');
    input.type = 'checkbox';
    input.setAttribute('aria-label', `Show ${label} libraries`);
    input.addEventListener('change', () => toggleStd(key, input.checked));
    const dot = s('svg', { class: 'lg-dot', width: 12, height: 12, viewBox: '-6 -6 12 12', 'aria-hidden': 'true' });
    const g = s('g', { class: `node ${stdClass(key)}` }, dot);
    s('circle', { class: 'shape', r: 4.5 }, g);
    c.append(input, dot, h('span', 'lg-chip-text', label), h('span', 'lg-chip-n', String(stdCount.get(key))));
    stdChips.set(key, input);
    chipWrap.appendChild(c);
  }
  const colorSample = customSample(svg => {
    [['std-11', 8], ['std-17', 23], ['std-23', 38]].forEach(([c, x]) => {
      const g = s('g', { class: `node ${c}`, transform: `translate(${x},14)` }, svg);
      s('circle', { class: 'shape', r: 5.5 }, g);
    });
  });
  g3.body.appendChild(row({ sampleEl: colorSample, label: 'Color = minimum C++ standard', help: 'Untick a standard to dim those libraries.', option: 'colorStd', extra: chipWrap }));
  const sizeSample = customSample(svg => {
    [[13, 4.5], [32, 10]].forEach(([x, r]) => {
      const g = s('g', { class: 'node std-none', transform: `translate(${x},14)` }, svg);
      s('circle', { class: 'shape', r }, g);
    });
  });
  g3.body.appendChild(row({ sampleEl: sizeSample, label: 'Size = how many libraries depend on it', help: 'Bigger means more widely used.', option: 'sizeImportance', graphOnly: true }));
  // Marker rows only appear when at least one library in the data carries that marker.
  const anyModule = pred => [...graph.modules.values()].some(pred);
  const hiddenOptions = new Set();
  const markerRows = [
    [m => m.stdAlternatives?.length, { sampleEl: sample({ alt: true, std: 'std-14' }), label: 'Diamond = has a standard alternative', help: 'Part of it now exists in the C++ standard library.', option: 'stdAltMarker' }],
    ...[
      ['buildable', 'Can be built separately', 'Has a compiled part (a library to link).'],
      ['tool', 'Boost tool', 'A program for developers, not a library.'],
      ['deprecated', 'Deprecated', 'Kept for compatibility, scheduled for removal.'],
      ['proposed', 'Proposed for Boost', 'Under review, not part of a release yet.'],
    ].map(([flag, label, help]) => [m => m[flag], { sampleEl: sample({ badge: badgeOf(flag), std: 'std-14' }), label, help, option: badgeOf(flag).option }]),
  ];
  for (const [pred, spec] of markerRows) {
    if (anyModule(pred)) g3.body.appendChild(row({ ...spec, graphOnly: true }));
    else hiddenOptions.add(spec.option);
  }
  const nameSample = customSample(svg => {
    const t = s('text', { x: SAMPLE_W / 2, y: 14, class: 'label lg-name', 'text-anchor': 'middle' }, svg);
    t.textContent = 'url';
  });
  g3.body.appendChild(row({ sampleEl: nameSample, label: 'Names', help: 'Labels next to the libraries.', option: 'labels', graphOnly: true }));
  const bgSample = customSample(svg => {
    s('path', { class: 'edge lg-bgedge', d: 'M2,22 C16,22 30,6 44,6' }, svg);
    s('path', { class: 'edge lg-bgedge', d: 'M2,6 C16,6 30,22 44,22' }, svg);
    s('path', { class: 'edge lg-bgedge', d: 'M2,14 H44' }, svg);
  });
  g3.body.appendChild(row({ sampleEl: bgSample, label: 'Background web', help: 'Faint lines for every dependency between libraries.', option: 'background', graphOnly: true }));

  // ---- group: categories ----
  const g4 = group('Categories', 'Untick a category to dim its libraries. Dimmed libraries keep their place.');
  const catCount = new Map();
  let uncategorized = 0;
  for (const m of graph.modules.values()) {
    if (!m.categories?.length) uncategorized++;
    for (const c of m.categories || []) catCount.set(c, (catCount.get(c) || 0) + 1);
  }
  const catList = [...catCount.keys()].sort((a, b) => (a < b ? -1 : 1));
  const bar = h('div', 'lg-bar');
  const allBtn = h('button', 'lg-mini', 'All');
  const noneBtn = h('button', 'lg-mini', 'None');
  allBtn.type = noneBtn.type = 'button';
  allBtn.addEventListener('click', () => onChange(st => { st.filters.categories = null; }));
  noneBtn.addEventListener('click', () => onChange(st => { st.filters.categories = new Set(); }));
  bar.append(allBtn, noneBtn);
  g4.body.appendChild(bar);
  const catWrap = h('div', 'lg-chips lg-catchips');
  const catChips = new Map();
  const allCatKeys = [...catList];
  const addCat = (key, label, n) => {
    const c = h('label', 'lg-chip');
    const input = h('input');
    input.type = 'checkbox';
    input.setAttribute('aria-label', `Show ${label} libraries`);
    input.addEventListener('change', () => toggleCat(key, input.checked));
    c.append(input, h('span', 'lg-chip-text', label), h('span', 'lg-chip-n', String(n)));
    catChips.set(key, input);
    catWrap.appendChild(c);
  };
  for (const name of catList) addCat(name, name, catCount.get(name));
  if (uncategorized) {
    addCat('', 'Uncategorized', uncategorized);
    allCatKeys.push('');
  }
  g4.body.appendChild(catWrap);

  // Fun-mode note (hidden in normal themes): says what is on and offers the way back.
  const funNote = h('div', 'lg-fun');
  funNote.hidden = true;
  const funTitle = h('span', 'lg-fun-title');
  const funBack = h('button', 'lg-fun-back', 'Back to normal');
  funBack.type = 'button';
  funBack.addEventListener('click', () => onLeaveFun?.());
  funNote.append(h('span', 'lg-fun-star', '\u2605'), funTitle, funBack);
  panel.append(funNote, g1.d, g2.d, g3.d, g4.d);

  // ---- filters ----
  const catIncluded = (set, key) => !set || [...set].some(c => c.toLowerCase() === key.toLowerCase());
  function toggleStd(key, on) {
    onChange(st => {
      const cur = st.filters.cxxstd;
      const have = expandStd(cur);
      const has = k => !have || have.has(k);
      const next = STDS.map(([k]) => k).filter(k => (k === key ? on : has(k)));
      st.filters.cxxstd = next.length === STDS.length ? null : new Set(next);
    });
  }
  function toggleCat(key, on) {
    onChange(st => {
      const cur = st.filters.categories;
      const next = allCatKeys.filter(k => (k.toLowerCase() === key.toLowerCase() ? on : catIncluded(cur, k)));
      st.filters.categories = next.length === allCatKeys.length ? null : new Set(next);
    });
  }

  // ---- state -> DOM ----
  function update(state, orientation, fun = null) {
    const o = state.options;
    inFun = Boolean(fun);
    funNote.hidden = !fun;
    if (fun) funTitle.textContent = `${fun.label} mode`;
    layoutRow.classList.toggle('locked', Boolean(fun));
    layoutRow.title = fun ? `${fun.label} mode uses the ${fun.orientation} layout` : '';
    for (const [key, b] of layoutBtns) {
      b.disabled = Boolean(fun);
      b.setAttribute('aria-checked', String(key === orientation));
      b.tabIndex = key === orientation ? 0 : -1;
      b.classList.toggle('on', key === orientation);
    }
    for (const [opt, input] of switches) input.checked = o[opt];
    const sel = state.selected;
    hint.hidden = Boolean(sel);
    const selLabel = selRow.querySelector('.lg-label');
    selLabel.textContent = sel ? `Selected: ${graph.modules.get(sel).name || sel}` : 'Selected library';

    const stds = state.filters.cxxstd;
    const expStds = expandStd(stds);
    const cats = state.filters.categories;
    const tally = { dep: 0, tdep: 0, rdep: 0, trdep: 0, category: 0, test: 0, example: 0, testr: 0, exampler: 0 };
    if (sel) {
      const vis = visibleModules(graph, { categories: cats, cxxstd: stds });
      vis.add(sel);
      const groups = relationGroups(graph, sel, { tests: o.tests, examples: o.examples });
      const count = ids => ids.filter(id => vis.has(id)).length;
      for (const k of ['dep', 'tdep', 'rdep', 'trdep', 'category']) tally[k] = count(groups[k]);
      // Preview: these counts show what switching tests/examples on would add.
      // A switch that is on counts exactly what the views show; one that is off counts as if it were on.
      for (const kind of ['test', 'example']) {
        const preview = relationGroups(graph, sel, { tests: o.tests || kind === 'test', examples: o.examples || kind === 'example' });
        tally[kind] = count(preview[`${kind}dep`]);
        tally[`${kind}r`] = count(preview[`${kind}rdep`]);
      }
    }
    const put = (key, n) => { const c = counts.get(key); if (c) c.textContent = sel ? `(${n})` : ''; };
    for (const k of Object.keys(tally)) put(k, tally[k]);

    for (const [k, input] of stdChips) input.checked = !expStds || expStds.has(k);
    for (const [k, input] of catChips) input.checked = catIncluded(cats, k);

    const isDefault = Object.keys(DEFAULT_OPTIONS).every(k => hiddenOptions.has(k) || o[k] === DEFAULT_OPTIONS[k]) && !cats && !stds && (inFun || !state.layout);
    reset.disabled = isDefault;
    root.classList.toggle('modified', !isDefault);
  }

  return { update, isModified: () => root.classList.contains('modified') };
}

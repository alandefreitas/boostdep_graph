// Wiring: data -> graph -> store -> views.
import { buildGraph, layout, importance } from './graph.js';
import { createStore } from './state.js';
import { setupTheme } from './theme-menu.js';
import { createGraphView } from './render.js';
import { createDetails } from './details.js';
import { createLegend } from './ui.js';
import { createFocus } from './focus.js';
import { h, $ } from './dom.js';
import { parseVersion, createDataLoader, withoutVersion, stampText, notFoundText, unavailableText, loadFailedText } from './versions.js';

// data/versions.js lists the release labels (newest first); develop is implicit. A missing file means no releases.
const available = Array.isArray(window.BOOSTDEP_VERSIONS) ? window.BOOSTDEP_VERSIONS.map(String) : [];

// One model per version, built the first time it is shown and kept: switching back never refetches or rebuilds it.
const loader = createDataLoader();
const modelPromises = new Map();
const ready = new Map();
const keyOf = label => label ?? 'develop';
function loadModel(label) {
  const key = keyOf(label);
  let p = modelPromises.get(key);
  if (!p) {
    p = loader.get(label).then(data => {
      const graph = buildGraph(data);
      const model = { version: label, data, graph, imp: importance(graph) };
      ready.set(key, model);
      return model;
    });
    modelPromises.set(key, p);
    p.catch(() => modelPromises.delete(key));
  }
  return p;
}

// First load: an unknown or failing v= falls back to develop with a notice and is dropped from the URL.
const asked = parseVersion(location.hash, available);
let firstVersion = asked.version;
// Set with a notice from a failed switch so the same notification (which may also change the selection) does not clear it.
let noticeKeep = false;
let versionNotice = asked.unknown ? unavailableText(asked.unknown, null) : null;
const dropVersionFromUrl = () => history.replaceState(null, '', location.pathname + location.search + withoutVersion(location.hash));
if (asked.unknown) dropVersionFromUrl();
let firstModel = null;
if (firstVersion) {
  try {
    firstModel = await loadModel(firstVersion);
  } catch {
    versionNotice = loadFailedText(firstVersion, null);
    firstVersion = null;
    dropVersionFromUrl();
  }
}
firstModel ??= await loadModel(null);

/** Footer text and the picker's tooltip for the shown version. */
function setupStamp(model) {
  const s = model.data.stamp;
  const text = stampText(model.version, s);
  $('foot').textContent = text;
  $('foot').title = `Generated ${s.generated}`;
  $('version').title = text;
}

/**
 * Fill the top-bar picker and make a clone of it for the phone legend; picking a version switches it in place.
 * `sync` shows a version in both (also resets them when a switch failed).
 */
function setupVersionPicker(store) {
  const select = $('version');
  select.replaceChildren(...['develop', ...available].map(label => {
    const o = h('option', '', label);
    o.value = label;
    return o;
  }));
  select.disabled = !available.length;
  const phone = select.cloneNode(true);
  phone.id = 'version-legend';
  const pick = value => store.setVersion(value === 'develop' ? null : value, { push: true });
  select.addEventListener('change', () => pick(select.value));
  phone.addEventListener('change', () => pick(phone.value));
  const sync = version => {
    select.value = version ?? 'develop';
    phone.value = select.value;
    phone.title = select.title;
  };
  return { phone, sync };
}

function setupSearch(getGraph, store, select) {
  const input = $('search');
  const list = $('search-results');
  let items = [];
  let active = -1;

  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    active = -1;
  };
  const paintActive = () => {
    [...list.children].forEach((li, i) => li.classList.toggle('active', i === active));
    if (active >= 0) list.children[active].scrollIntoView({ block: 'nearest' });
  };
  const choose = id => {
    if (!getGraph().modules.has(id)) return;
    input.value = '';
    input.blur();
    close();
    select(id);
  };
  const render = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) {
      items = [];
      return close();
    }
    const graph = getGraph();
    const score = id => {
      const m = graph.modules.get(id);
      const n = (m.name || '').toLowerCase();
      if (id === q || n === q) return 0;
      if (id.startsWith(q) || n.startsWith(q)) return 1;
      if (id.includes(q) || n.includes(q)) return 2;
      return 3;
    };
    items = graph.order.filter(id => score(id) < 3).sort((a, b) => score(a) - score(b) || (a < b ? -1 : 1)).slice(0, 12);
    list.replaceChildren();
    if (!items.length) list.appendChild(h('li', 'empty', 'No library matches'));
    for (const id of items) {
      const m = graph.modules.get(id);
      const li = h('li');
      li.setAttribute('role', 'option');
      li.append(h('span', 'r-name', m.name || id), h('span', 'r-desc', m.description || id));
      li.addEventListener('pointerdown', e => { e.preventDefault(); choose(id); });
      list.appendChild(li);
    }
    active = items.length ? 0 : -1;
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    paintActive();
  };

  input.addEventListener('input', render);
  const refresh = () => (input.value.trim() ? render() : close());
  input.addEventListener('focus', render);
  input.addEventListener('blur', close);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      paintActive();
    } else if (e.key === 'Enter') {
      if (items[active]) choose(items[active]);
    } else if (e.key === 'Escape') {
      input.value = '';
      input.blur();
    }
  });
  const refreshSearch = refresh;
  document.addEventListener('keydown', e => {
    const t = e.target;
    const typing = t instanceof HTMLElement && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) || (t.tagName === 'INPUT' && !/^(checkbox|radio|button)$/.test(t.type)));
    if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      input.focus();
      input.select();
    } else if (e.key === 'Escape' && !typing) {
      if (store.state.selected || store.state.notFound) {
        store.change(s => { s.selected = null; s.notFound = null; }, { push: true });
      }
    }
  });
  return { refresh: refreshSearch };
}

function main() {
  // The model on screen; replaced in place when the store switches version (see adopt).
  let model = firstModel;
  let graph = model.graph;
  let imp = model.imp;
  // Version switches are asked of the store, which resolves them through here: the target version's library ids, or null
  // (with the reason in versionNotice) when it is not available. The page never reloads.
  const resolveVersion = async label => {
    if (label !== null && !available.includes(label)) return null;
    return (await loadModel(label)).graph.modules;
  };
  // Called by the store only when it applies a failed switch, so a superseded request leaves no notice.
  const onVersionFailed = (label, why) => {
    versionNotice = (why === 'load' ? loadFailedText : unavailableText)(label, model.version);
    noticeKeep = true;
  };
  const store = createStore(graph.modules, { resolveVersion, onVersionFailed });
  const theme = setupTheme(store);
  let fun = theme.apply(store.state).fun;
  setupStamp(model);
  const picker = setupVersionPicker(store);
  picker.sync(store.state.version);
  const select = id => store.change(s => { s.selected = id; }, { push: true });
  const search = setupSearch(() => graph, store, select);

  const mq = window.matchMedia('(max-width:767px)');
  let mobileView = 'focus';
  let peek = true;
  let peekH = 86;
  const stageHidden = () => mq.matches && mobileView === 'focus';

  let view = null;
  // Aspect of the window, not of the stage: the stage narrows when the details panel docks beside it.
  const isPortrait = () => window.innerHeight > window.innerWidth;
  const effectiveLayout = () => fun?.orientation ?? store.state.layout ?? (isPortrait() ? 'vertical' : 'horizontal');
  let orientation = effectiveLayout();
  const applyOrientation = () => {
    const next = effectiveLayout();
    if (next === orientation) return false;
    if (store.state.layout == null && document.activeElement === $('search')) return false;
    orientation = next;
    view.setLayout(layout(graph, { orientation }), orientation);
    return true;
  };
  const makeLegend = () => createLegend($('legend'), graph, fn => store.change(fn), {
    onLayout: () => view?.relayout(),
    onClose: () => setDrawer(false),
    onLeaveFun: () => theme.leaveFun(),
    versionEl: picker.phone,
  });
  let legend = makeLegend();
  // Width the docked (in-flow) details panel takes from the stage, gap included: added back so the grid ignores the panel.
  const dockedWidth = () => {
    const d = $('details');
    if (d.hidden || mq.matches || getComputedStyle(d).position !== 'static') return 0;
    return d.offsetWidth + (parseFloat(getComputedStyle(d.parentElement).columnGap) || 0);
  };
  view = createGraphView($('graph'), graph, layout(graph, { orientation }), imp, orientation, dockedWidth);
  if (fun) view.setDecor(fun, !stageHidden());
  view.onSelect = id => select(id !== null && id === store.state.selected ? null : id);

  const details = createDetails($('details'), graph, {
    onSelect: select,
    onClose: () => select(null),
    onToggleFolded: () => {
      if (mq.matches) return;
      if (!syncInset() && store.state.selected) view.refocus();
    },
  });

  const sheet = $('details');
  const paintSheet = () => sheet.classList.toggle('peek', peek);
  const focusView = createFocus($('focus'), graph, imp, {
    onSelect: select,
    onOpenDetails: () => { peek = false; paintSheet(); syncInset(); },
  });

  /**
   * Show the model of the version the store switched to, in place: every view that derives from the data is pointed at it
   * (the legend is rebuilt, as its counts and marker rows come from the data) and the graph glides to the new layout.
   * The stage hidden on a phone has nothing to animate or highlight.
   */
  const adopt = (next, state) => {
    const refocus = document.activeElement === picker.phone;
    model = next;
    graph = next.graph;
    imp = next.imp;
    setupStamp(model);
    view.setGraph(graph, layout(graph, { orientation }), imp, { state, animate: !stageHidden(), highlight: !stageHidden() });
    details.setGraph(graph);
    focusView.setGraph(graph, imp);
    search.refresh();
    $('legend').replaceChildren();
    legend = makeLegend();
    if (refocus) picker.phone.focus({ preventScroll: true });
    versionNotice = null;
  };

  // Returns whether the graph's reserved inset changed (setInset has then already re-framed the selection).
  const syncInset = () => {
    const d = $('details');
    if (mq.matches) {
      if (!d.hidden && d.classList.contains('peek') && d.offsetHeight) peekH = d.offsetHeight + 16;
      const h = d.hidden ? 0 : peekH;
      document.body.style.setProperty('--sheet-h', `${h}px`);
      document.body.classList.toggle('sheet-on', h > 0);
      if (!stageHidden()) view.setInset({ right: 0, bottom: h });
      return false;
    }
    document.body.style.removeProperty('--sheet-h');
    document.body.classList.remove('sheet-on');
    const overlay = getComputedStyle(d).position === 'absolute' && !d.hidden;
    return view.setInset(overlay ? d.offsetWidth + 24 : 0);
  };
  window.matchMedia('(max-width:1279px)').addEventListener('change', syncInset);
  new ResizeObserver(syncInset).observe($('details'));

  // Bottom sheet: tap or drag the header to expand or collapse it.
  let drag = null;
  sheet.addEventListener('pointerdown', e => {
    if (!mq.matches || drag || e.target.closest('.det-close') || !e.target.closest('.det-head')) return;
    drag = { y: e.clientY, id: e.pointerId };
    try { e.target.closest('.det-head').setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
  });
  sheet.addEventListener('pointerup', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y;
    drag = null;
    peek = dy < -24 ? false : dy > 24 ? true : !peek;
    paintSheet();
    syncInset();
  });
  sheet.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.id) drag = null; });
  sheet.addEventListener('lostpointercapture', e => { if (drag && e.pointerId === drag.id) drag = null; });

  // Searching on a phone: fold the sheet away so the results are not covered.
  $('search').addEventListener('focus', () => {
    if (!mq.matches || peek) return;
    peek = true;
    paintSheet();
    syncInset();
  });

  // Legend drawer and the full-graph switch (phones only; CSS hides these controls elsewhere).
  const BEHIND_DRAWER = ['topbar', 'mbar', 'focus', 'stage', 'details', 'foot'];
  const setDrawer = open => {
    const was = document.body.classList.contains('drawer-open');
    document.body.classList.toggle('drawer-open', open);
    $('m-legend').setAttribute('aria-expanded', String(open));
    for (const id of BEHIND_DRAWER) {
      $(id).inert = open;
    }
    if (open) $('legend').querySelector('.lg-close')?.focus({ preventScroll: true });
    else if (was) $('m-legend').focus({ preventScroll: true });
  };
  $('m-legend').addEventListener('click', () => setDrawer(true));
  $('scrim').addEventListener('click', () => setDrawer(false));
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.body.classList.contains('drawer-open')) {
      e.stopImmediatePropagation();
      setDrawer(false);
    }
  }, true);

  const stage = $('stage');
  let stageVisible = stage.offsetWidth > 1 && stage.offsetHeight > 1;
  const showStage = () => {
    stageVisible = true;
    applyOrientation();
    view.update(store.state);
    legend.update(store.state, orientation, fun);
    syncInset();
    view.relayout();
    if (!store.state.selected) view.fit();
  };
  const setMobileView = v => {
    mobileView = v;
    document.body.classList.toggle('m-graph', v === 'graph');
    $('m-view').textContent = v === 'graph' ? 'Back to focus' : 'Full graph';
    if (v === 'graph' && mq.matches) showStage();
    else if (stageHidden()) stageVisible = false;
  };
  $('m-view').addEventListener('click', () => setMobileView(mobileView === 'graph' ? 'focus' : 'graph'));
  mq.addEventListener('change', () => {
    if (!mq.matches) setDrawer(false);
    if (!stageHidden()) showStage();
    else stageVisible = false;
    syncInset();
  });
  // Safety net when the media-query event is missed: relayout as soon as the stage becomes visible again.
  new ResizeObserver(() => {
    const vis = stage.offsetWidth > 1 && stage.offsetHeight > 1;
    if (vis && !stageVisible) showStage();
    else if (!vis) stageVisible = false;
  }).observe(stage);
  window.addEventListener('resize', () => {
    if (stageVisible && applyOrientation()) syncInset();
    legend.update(store.state, stageHidden() ? effectiveLayout() : orientation, fun);
  });

  const notice = $('notice');
  let lastSelected;
  store.subscribe(state => {
    if (state.selected !== lastSelected) { peek = true; paintSheet(); }
    const themed = theme.apply(state);
    if (themed.changed) {
      fun = themed.fun;
      view.setDecor(fun, false);
    }
    const nextModel = ready.get(keyOf(state.version));
    const switched = nextModel !== undefined && nextModel !== model;
    if (switched) adopt(nextModel, state);
    picker.sync(state.version);
    const live = !stageHidden();
    const reoriented = live && applyOrientation();
    if (live && reoriented) view.update(state);
    else if (themed.changed && live) view.setDecor(fun, true, state);
    else if (live && !switched) view.update(state);
    details.update(state);
    focusView.update(state);
    syncInset();
    legend.update(state, stageHidden() ? effectiveLayout() : orientation, fun);
    $('m-legend').classList.toggle('modified', legend.isModified());
    if (state.selected !== lastSelected && lastSelected !== undefined && !noticeKeep) versionNotice = null;
    noticeKeep = false;
    if (state.notFound) {
      const f = state.filters;
      notice.textContent = notFoundText(model.version, state.notFound, f.categories || f.cxxstd ? 'Showing the overview.' : 'Showing all libraries.');
      notice.hidden = false;
    } else if (versionNotice) {
      notice.textContent = versionNotice;
      notice.hidden = false;
    } else notice.hidden = true;
    if (state.selected !== lastSelected) {
      if (!stageHidden()) {
        if (state.selected) view.focus(state.selected);
        else if (lastSelected !== undefined && !switched) view.fit(true);
      }
      lastSelected = state.selected;
    }
  });

  // Debug hook for the browser console and manual checks; the app itself never reads it.
  window.bdg = { get graph() { return graph; }, store, view };
}

main();

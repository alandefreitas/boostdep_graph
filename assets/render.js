// Hand-written SVG renderer: builds the DOM once, then only toggles classes and attributes.
import { relationMap, extraNeeds, extraDependants, visibleModules, maxImportance, viewSet, REL_OPTION } from './graph.js';
import { h, el, diamondGeom, badgeGeom, stdClass, stdLabel, BADGES, KIND_OPTION, enabledKinds } from './dom.js';
import { addOrnaments, sizeOrnaments } from './fun.js';
import { createControls } from './controls.js';
import { diffGraphs, edgeKey, parseEdgeKey } from './diff.js';

const MIN_R = 4.5;
const LABEL_PX = 10.5;
const MAX_K = 6;
const CLICK_SLOP = 4;
const MOVE_MS = 400;
const HIGHLIGHT_MS = 3000;
// How long the switch marks take to fade out; the 6s transitions under .sw-fading in style.css must match.
const FADE_MS = 6000;
const GHOST_OPACITY = 0.55;
const ease = t => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);
// Options for the view buttons' "has no dependencies" check: every relation on, no test or example extras, no filters.
const ALL_RELS = { deps: true, tdeps: true, rdeps: true, trdeps: true, tests: false, examples: false };

/**
 * @typedef {object} GraphView
 * @property {((id: string|null) => void)|null} onSelect assign to receive node clicks (`null` when the background is clicked)
 * @property {(state: object) => void} update repaint classes, sizes and edges for a store state
 * @property {() => void} relayout recompute the grid from the stage size and redraw (also the decorations)
 * @property {(layout: Map<string, {x: number, y: number}>, orientation: 'horizontal'|'vertical') => void} setLayout swap the layout, re-place everything and refit or refocus
 * @property {(graph: object, layout: Map<string, {x: number, y: number}>, importance: Map<string, number>, opts?: {state?: object, animate?: boolean, highlight?: boolean, moveMs?: number, highlightMs?: number}) => void} setGraph
 *   show another version's graph in place: nodes glide to their new positions, new libraries and edges fade in, missing ones fade out. The marks are about the
 *   selected library: its new highlighted edges and newly related libraries show green, and the highlighted edges and related libraries it lost stay as red
 *   ghosts, for `highlightMs` (3 s), then fade out over 6 s. With nothing selected only added (green) and removed (red) libraries are marked. The camera does not move. `animate` false jumps to the end state; `highlight` false skips the marks. A new call cancels the old one cleanly.
 * @property {(mode: object|null, redraw?: boolean, state?: object|null) => void} setDecor switch the fun-mode decorations (a FUN entry or null);
 *   `redraw` false only stores the mode (stage hidden); `state` is the state the redraw should show
 * @property {(v: number|{right?: number, bottom?: number}) => boolean} setInset reserve space under an overlaid panel or sheet; true when it changed
 * @property {(animate?: boolean) => void} fit frame the whole graph
 * @property {(id: string) => void} focus select-and-frame: the library with its direct dependencies and dependants ("around")
 * @property {(ids: string[]) => void} focusSet frame the given libraries
 * @property {() => void} refocus re-run the last framing (used when the usable area changes)
 * @property {() => void} settle place labels now instead of after the camera stops (debug and tests)
 * @property {{labelsShown: number, labelsTotal: number, minRadius: number}} stats label-placement figures of the last settle
 */

/**
 * @param {SVGSVGElement} svg
 * @param {object} graph from buildGraph()
 * @param {Map<string, {x: number, y: number}>} layout from layout()
 * @param {Map<string, number>} importance from importance()
 * @param {'horizontal'|'vertical'} [orientation] orientation `layout` was computed for (drives grid steps and edge curves)
 * @param {() => number} [dockedWidth] width in px (with the gap) the docked details panel takes from the stage; 0 when it overlays, is hidden or is a phone sheet
 * @returns {GraphView}
 */
export function createGraphView(svg, graph, layout, importance, orientation = 'horizontal', dockedWidth = () => 0) {
  let maxImp = maxImportance(importance) || 1;
  const host = svg.parentElement;
  const tooltip = host.querySelector('#tooltip');

  // Grid steps come from the stage size, measured at creation and on relayout(); relayout() runs when the legend collapses or
  // expands, the phone stage appears, and the layout or the fun mode changes. The stage is always measured as if the docked
  // details panel were closed (`dockedWidth` adds its width back), so every path gives the same grid. Toggling options and
  // docking the panel never re-measure, so nodes never move. setLayout() swaps the grid (orientation change).
  let gx0 = 0, gx1 = 0, gy0 = 0, gy1 = 0;
  let vertical = orientation === 'vertical';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  let rMax = 14;
  let bounds = { x: 0, y: 0, w: 1, h: 1 };
  const pos = new Map();
  // Fun-mode decorations: the active mode (see fun.js), the extra margin it needs on all four sides, and the boxes labels avoid.
  let decorMode = null;
  let decorPad = { top: 0, bottom: 0, left: 0, right: 0 };
  let decorAvoid = [];
  let buildDecor = () => {};
  function computeGrid() {
    pos.clear();
    gx0 = Infinity; gx1 = -Infinity; gy0 = Infinity; gy1 = -Infinity;
    for (const p of layout.values()) {
      gx0 = Math.min(gx0, p.x); gx1 = Math.max(gx1, p.x);
      gy0 = Math.min(gy0, p.y); gy1 = Math.max(gy1, p.y);
    }
    const areaW = Math.max(host.clientWidth ? host.clientWidth + dockedWidth() : window.innerWidth, 400);
    const areaH = Math.max(host.clientHeight || window.innerHeight - 90, 300);
    const fitStep = (area, pad, span, lo, hi) => clamp((area - pad) / Math.max(1, span), lo, hi);
    const spanX = gx1 - gx0, spanY = gy1 - gy0;
    let xStep, yStep;
    if (vertical) {
      xStep = fitStep(areaW, 100, spanX, 22, 110);
      yStep = fitStep(areaH, 110, spanY, 24, 90);
      // Row step at its minimum means the fit is width-limited: stretch the levels by the overflow so the tree fills the height.
      yStep = clamp(yStep * Math.max(1, (spanX * xStep + 140) / areaW), 24, 90);
    } else {
      xStep = fitStep(areaW, 150, spanX, 36, 150);
      yStep = fitStep(areaH, 110, spanY, 14, 56);
    }
    rMax = Math.min(14, (vertical ? Math.min(xStep, yStep) : yStep) * 0.45);
    for (const [id, p] of layout) pos.set(id, { x: p.x * xStep, y: p.y * yStep });
    bounds = { x: gx0 * xStep - 70, y: gy0 * yStep - 40, w: (gx1 - gx0) * xStep + 140, h: (gy1 - gy0) * yStep + 90 };
    buildDecor();
    bounds.y -= decorPad.top;
    bounds.h += decorPad.top + decorPad.bottom;
    bounds.x -= decorPad.left;
    bounds.w += decorPad.left + decorPad.right;
  }
  computeGrid();

  const viewport = el('g', { class: 'viewport' }, svg);
  const gDecorBack = el('g', { class: 'decor decor-back' }, viewport);
  const gBg = el('g', { class: 'edges-bg' }, viewport);
  const gDecorMid = el('g', { class: 'decor decor-mid' }, viewport);
  const gGlow = el('g', { class: 'edges-glow' }, viewport);
  const gHi = el('g', { class: 'edges-hi' }, viewport);
  const gGhost = el('g', { class: 'edges-ghost' }, viewport);
  const gNodes = el('g', { class: 'nodes' }, viewport);
  const gDecorFront = el('g', { class: 'decor decor-front' }, viewport);

  buildDecor = () => {
    for (const g of [gDecorBack, gDecorMid, gDecorFront]) g.replaceChildren();
    decorPad = { top: 0, bottom: 0, left: 0, right: 0 };
    decorAvoid = [];
    if (!decorMode || !vertical || size().w < 2) return;
    const rows = new Map();
    for (const p of pos.values()) {
      const key = Math.round(p.y * 10);
      const r = rows.get(key) ?? { y: p.y, x0: Infinity, x1: -Infinity };
      r.x0 = Math.min(r.x0, p.x);
      r.x1 = Math.max(r.x1, p.x);
      rows.set(key, r);
    }
    const sorted = [...rows.values()].sort((a, b) => a.y - b.y);
    const top = sorted[0];
    const info = {
      rows: sorted,
      top: { x: (top.x0 + top.x1) / 2, y: top.y },
      base: sorted[sorted.length - 1],
      rMax,
      unit: rMax * 2.4,
      k: Math.min(size().w / bounds.w, size().h / bounds.h) * 0.85,
      bounds: { x0: bounds.x, y0: bounds.y, x1: bounds.x + bounds.w, y1: bounds.y + bounds.h },
    };
    const pad = decorMode.decorate({ back: gDecorBack, mid: gDecorMid, front: gDecorFront }, info);
    if (pad?.avoid) decorAvoid = pad.avoid;
    if (pad) decorPad = { top: pad.top || 0, bottom: pad.bottom || 0, left: pad.left || 0, right: pad.right || 0 };
  };

  const dCache = new Map();
  function curve(p, q) {
    const [u0, v0, u1, v1] = vertical ? [p.y, p.x, q.y, q.x] : [p.x, p.y, q.x, q.y];
    const du = u1 - u0;
    const tiny = Math.abs(du) < 1;
    const c = tiny ? 70 : du / 2;
    const pt = (u, v) => (vertical ? `${v},${u}` : `${u},${v}`);
    return `M${pt(u0, v0)}C${pt(u0 + c, v0)} ${pt(u1 - (tiny ? -70 : c), v1)} ${pt(u1, v1)}`;
  }
  function pathD(a, b) {
    const key = `${a}|${b}`;
    let d = dCache.get(key);
    if (d) return d;
    d = curve(pos.get(a), pos.get(b));
    dCache.set(key, d);
    return d;
  }

  function makeEdge(from, to) {
    return { from, to, path: el('path', { d: pathD(from, to), class: 'edge' }, gBg), cls: 'edge' };
  }
  let bgEdges = [];
  for (const id of graph.order) {
    for (const to of graph.out.get(id).lib) bgEdges.push(makeEdge(id, to));
  }

  const nodes = new Map();
  function makeNode(id) {
    const m = graph.modules.get(id);
    const p = pos.get(id);
    const g = el('g', { class: 'node', transform: `translate(${p.x},${p.y})` }, gNodes);
    g.dataset.id = id;
    const body = el('g', { class: 'body' }, g);
    const halo = el('circle', { class: 'halo' }, body);
    const circle = el('circle', { class: 'shape', r: 9 }, body);
    const diamond = el('rect', { class: 'shape diamond', rx: 2 }, body);
    const badges = BADGES.map(b => ({ ...b, u: el('use', { href: `#${b.sym}`, class: 'badge' }, body) }));
    const label = el('text', { class: 'label' }, g);
    label.textContent = m.name || id;
    const nd = { id, m, g, body, halo, circle, diamond, badges, label, cls: '', r: 0, s: 1, alt: Boolean(m.stdAlternatives?.length), off: false, dx: p.x, dy: p.y };
    nodes.set(id, nd);
    return nd;
  }
  for (const id of graph.order) makeNode(id);
  // Put a node at (x, y) in graph units; dx/dy are where it is drawn now (differs from pos while a version switch moves it).
  function place(nd, x, y) {
    nd.g.setAttribute('transform', `translate(${x},${y})`);
    nd.dx = x;
    nd.dy = y;
  }

  // ---- camera ----
  let k = 1, tx = 0, ty = 0;
  let interacted = false;
  let tween = 0;
  let fitK = 0.3;

  let inset = 0;
  let insetBottom = 0;
  // Left strip covered by the zoom/view button column, and that column's box in svg px (labels avoid it).
  let leftInset = 0;
  let ctrlBox = null;
  /** Usable framing area: `l` px reserved on the left, `w` x `h` usable after it (right/bottom insets already removed). */
  function size() {
    const r = svg.getBoundingClientRect();
    return { l: leftInset, w: Math.max(1, (r.width || 1) - inset - leftInset), h: Math.max(1, (r.height || 1) - insetBottom) };
  }

  function applyCamera() {
    viewport.setAttribute('transform', `translate(${tx},${ty}) scale(${k})`);
    svg.style.setProperty('--ls', `${(LABEL_PX / k).toFixed(2)}px`);
    svg.style.setProperty('--lh', `${(3 / k).toFixed(2)}px`);
    scheduleSettle();
  }

  // Work that only needs to happen once the camera stops: minimum node size and label placement.
  let settleTimer = 0;
  function scheduleSettle() {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(settle, 90);
  }
  function settle() {
    clearTimeout(settleTimer);
    applyScale();
    placeLabels();
  }

  function applyScale() {
    for (const nd of nodes.values()) {
      const s = Math.min(6, Math.max(1, MIN_R / (k * Math.max(nd.r, 1))));
      if (Math.abs(s - nd.s) > 0.01) {
        nd.s = s;
        nd.body.setAttribute('transform', s === 1 ? '' : `scale(${s.toFixed(3)})`);
      }
    }
  }

  let measureCtx = null;
  const widthCache = new Map();
  function textWidth(text, bold) {
    const key = `${bold ? 1 : 0}|${text}`;
    let v = widthCache.get(key);
    if (v === undefined) {
      measureCtx ??= document.createElement('canvas').getContext('2d');
      const fam = getComputedStyle(svg).fontFamily || 'sans-serif';
      measureCtx.font = `${bold ? 800 : 600} ${LABEL_PX}px ${fam}`;
      v = measureCtx.measureText(text).width;
      widthCache.set(key, v);
    }
    return v;
  }

  let labelsOn = true;
  let selId = null;
  const stats = { labelsShown: 0, labelsTotal: 0, minRadius: 0 };
  function placeLabels() {
    const { w: uw, h, l } = size();
    const w = uw + l;
    stats.labelsShown = 0;
    stats.labelsTotal = 0;
    stats.minRadius = Infinity;
    const cand = [];
    for (const nd of nodes.values()) {
      const p = pos.get(nd.id);
      const sx = tx + p.x * k;
      const sy = ty + p.y * k;
      nd.sx = sx;
      nd.sy = sy;
      nd.rs = nd.r * (nd.altShown ? 0.9 : 1) * nd.s * k;
      const vis = !nd.filtered && sx > -40 && sx < w + 40 && sy > -40 && sy < h + 40;
      nd.vis = vis;
      if (vis) {
        stats.labelsTotal++;
        stats.minRadius = Math.min(stats.minRadius, nd.rs);
        cand.push(nd);
      }
    }
    const placed = [];
    for (const nd of cand) placed.push([nd.sx - nd.rs, nd.sy - nd.rs, nd.sx + nd.rs, nd.sy + nd.rs, nd]);
    const hit = (b, skip) => {
      for (const q of placed) {
        if (q[4] === skip) continue;
        if (b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]) return true;
      }
      return false;
    };
    const prio = nd => (nd.id === selId ? 3 : nd.cls.includes(' rel ') || nd.cls.endsWith(' rel') ? 2 : 1);
    const imp = nd => importance.get(nd.id);
    cand.sort((a, b) => prio(b) - prio(a) || imp(b) - imp(a) || (a.id < b.id ? -1 : 1));
    const lh = LABEL_PX + 3;
    const labelBoxes = ctrlBox ? [ctrlBox] : [];
    // Decorations (hanging ornaments, gifts) keep labels off them: labels try another side or drop out.
    for (const [x0, y0, x1, y1] of decorAvoid) labelBoxes.push([tx + x0 * k, ty + y0 * k, tx + x1 * k, ty + y1 * k]);
    for (const nd of nodes.values()) nd.labelOn = false;
    if (labelsOn) {
      for (const nd of cand) {
        const self = nd.id === selId;
        const scale = self ? 1.3 : 1;
        const lw = textWidth(nd.label.textContent, self) * scale + 4;
        const hh = lh * scale;
        const options = [
          { x: nd.sx, y: nd.sy + nd.rs + 2 + hh / 2, anchor: 'middle', box: [nd.sx - lw / 2, nd.sy + nd.rs + 2, nd.sx + lw / 2, nd.sy + nd.rs + 2 + hh] },
          { x: nd.sx + nd.rs + 3, y: nd.sy, anchor: 'start', box: [nd.sx + nd.rs + 3, nd.sy - hh / 2, nd.sx + nd.rs + 3 + lw, nd.sy + hh / 2] },
          { x: nd.sx - nd.rs - 3, y: nd.sy, anchor: 'end', box: [nd.sx - nd.rs - 3 - lw, nd.sy - hh / 2, nd.sx - nd.rs - 3, nd.sy + hh / 2] },
          { x: nd.sx, y: nd.sy - nd.rs - 2 - hh / 2, anchor: 'middle', box: [nd.sx - lw / 2, nd.sy - nd.rs - 2 - hh, nd.sx + lw / 2, nd.sy - nd.rs - 2] },
        ];
        let chosen = null;
        const inside = b => b[0] >= 0 && b[2] <= w && b[1] >= 0 && b[3] <= h;
        for (const o of options) {
          if (inside(o.box) && !hit(o.box, nd) && !labelBoxes.some(b => o.box[0] < b[2] && o.box[2] > b[0] && o.box[1] < b[3] && o.box[3] > b[1])) { chosen = o; break; }
        }
        if (!chosen && self) {
          chosen = options.find(o => inside(o.box));
          if (!chosen) {
            const cx = Math.max(lw / 2, Math.min(w - lw / 2, nd.sx));
            const top = Math.max(0, Math.min(h - hh, nd.sy + nd.rs + 2));
            chosen = { x: cx, y: top + hh / 2, anchor: 'middle', box: [cx - lw / 2, top, cx + lw / 2, top + hh] };
          }
        }
        if (chosen) {
          labelBoxes.push(chosen.box);
          nd.label.setAttribute('x', ((chosen.x - nd.sx) / k).toFixed(2));
          nd.label.setAttribute('y', ((chosen.y - nd.sy) / k).toFixed(2));
          nd.label.setAttribute('text-anchor', chosen.anchor);
          nd.labelOn = true;
        }
      }
    }
    for (const nd of nodes.values()) {
      if (nd.labelOn !== nd.labelShown) {
        nd.label.style.display = nd.labelOn ? '' : 'none';
        nd.labelShown = nd.labelOn;
      }
      if (nd.labelOn) stats.labelsShown++;
    }
    if (!isFinite(stats.minRadius)) stats.minRadius = 0;
  }

  function computeFit() {
    const { l, w, h } = size();
    fitK = Math.min(w / bounds.w, h / bounds.h);
    return { k: fitK, x: l + (w - bounds.w * fitK) / 2 - bounds.x * fitK, y: (h - bounds.h * fitK) / 2 - bounds.y * fitK };
  }

  function clampK(v) {
    return Math.max(fitK * 0.7, Math.min(MAX_K, v));
  }

  function zoomAt(cx, cy, factor) {
    const nk = clampK(k * factor);
    const f = nk / k;
    tx = cx - (cx - tx) * f;
    ty = cy - (cy - ty) * f;
    k = nk;
    applyCamera();
  }

  function stopTween() {
    cancelAnimationFrame(tween);
    tween = 0;
  }

  function animateTo(target) {
    stopTween();
    const from = { k, x: tx, y: ty };
    const t0 = performance.now();
    const step = now => {
      const t = Math.min(1, (now - t0) / 280);
      const e = 1 - (1 - t) ** 3;
      k = from.k + (target.k - from.k) * e;
      tx = from.x + (target.x - from.x) * e;
      ty = from.y + (target.y - from.y) * e;
      applyCamera();
      if (t < 1) tween = requestAnimationFrame(step);
      else tween = 0;
    };
    tween = requestAnimationFrame(step);
  }

  function fit(animate = false) {
    viewMode = null;
    const f = computeFit();
    interacted = false;
    if (animate) animateTo(f);
    else { k = f.k; tx = f.x; ty = f.y; applyCamera(); }
  }

  /**
   * Animate the camera to frame the given module ids inside the usable area (insets and the button column excluded),
   * with 70 px of padding, zoom capped at 2.5 and never below the overview fit. Unknown ids are ignored.
   */
  function focusSet(list) {
    const ids = list.filter(n => pos.has(n));
    if (!ids.length) return;
    computeFit();
    interacted = true;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of ids) {
      const q = pos.get(n);
      x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x);
      y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y);
    }
    const pad = 70;
    const { l, w, h } = size();
    const bw = x1 - x0 + 2 * pad;
    const bh = y1 - y0 + 2 * pad;
    const nk = Math.max(fitK, Math.min(2.5, w / bw, h / bh));
    animateTo({ k: nk, x: l + w / 2 - ((x0 + x1) / 2) * nk, y: h / 2 - ((y0 + y1) / 2) * nk });
  }

  // The framing the user last asked for ('around' | 'deps' | 'dependants'); null after fit. Re-run when the usable area changes.
  let viewMode = null;
  // Visible set computed by the last update() (includes the selection).
  let lastVisible = null;

  /** Frame a view mode for the selection and remember it. */
  function showView(mode) {
    if (!selId || !lastState) return;
    const ids = viewSet(graph, selId, mode, lastState.options, lastVisible);
    if (ids.length < 2 && mode !== 'around') return;
    viewMode = mode;
    focusSet(ids);
  }

  /** Re-run the remembered framing (Around by default); used when the usable area changes. */
  function refocus() {
    if (selId) showView(viewMode ?? 'around');
  }

  /** Selection plus its direct library dependencies and dependants. */
  function focus(id) {
    if (!pos.has(id)) return;
    selId = id;
    showView('around');
  }

  // ---- input ----
  const pointers = new Map();
  let downTarget = null;
  let moved = 0;
  let pinch = null;
  const api = { onSelect: null };

  function localPoint(e) {
    const r = svg.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  svg.addEventListener('pointerdown', e => {
    if (e.button !== undefined && e.button > 0) return;
    stopTween();
    pointers.set(e.pointerId, localPoint(e));
    if (pointers.size === 1) { downTarget = e.target; moved = 0; }
    else moved = CLICK_SLOP + 1;
    try { svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    hideTooltip();
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
    }
  });

  svg.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) {
      if (e.pointerType === 'mouse') hover(e);
      return;
    }
    const prev = pointers.get(e.pointerId);
    const cur = localPoint(e);
    pointers.set(e.pointerId, cur);
    if (pointers.size === 1) {
      moved += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
      if (moved > CLICK_SLOP) {
        interacted = true;
        tx += cur.x - prev.x;
        ty += cur.y - prev.y;
        applyCamera();
      }
    } else if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      tx += cx - pinch.cx;
      ty += cy - pinch.cy;
      zoomAt(cx, cy, d / pinch.d);
      pinch = { d, cx, cy };
      interacted = true;
    }
  });

  function endPointer(e, cancelled) {
    if (!pointers.has(e.pointerId)) return;
    const wasSingle = pointers.size === 1;
    pointers.delete(e.pointerId);
    pinch = null;
    if (pointers.size === 1) moved = CLICK_SLOP + 1;
    if (wasSingle && !cancelled && moved <= CLICK_SLOP && api.onSelect) {
      const n = downTarget?.closest?.('.node');
      api.onSelect(n ? n.dataset.id : null);
    }
  }
  svg.addEventListener('pointerup', e => endPointer(e, false));
  svg.addEventListener('pointercancel', e => endPointer(e, true));
  svg.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hideTooltip(); });

  svg.addEventListener('wheel', e => {
    e.preventDefault();
    interacted = true;
    stopTween();
    const p = localPoint(e);
    const unit = e.deltaMode === 1 ? 16 : 1;
    const dy = e.deltaY * unit;
    zoomAt(p.x, p.y, Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0018)));
  }, { passive: false });

  function hover(e) {
    const n = e.target.closest?.('.node');
    if (!n) return hideTooltip();
    const nd = nodes.get(n.dataset.id);
    if (tooltip.dataset.id !== nd.id) fillTooltip(nd);
    const r = host.getBoundingClientRect();
    let x = e.clientX - r.left + 14;
    let y = e.clientY - r.top + 14;
    tooltip.hidden = false;
    x = Math.min(x, r.width - tooltip.offsetWidth - 8);
    y = Math.min(y, r.height - tooltip.offsetHeight - 8);
    tooltip.style.transform = `translate(${Math.max(8, x)}px,${Math.max(8, y)}px)`;
  }

  function fillTooltip(nd) {
    const m = nd.m;
    tooltip.dataset.id = nd.id;
    tooltip.replaceChildren();
    const title = h('div', 'tt-title', m.name || nd.id);
    title.append(' ', h('span', 'tt-std', stdLabel(m)));
    tooltip.appendChild(title);
    if (m.description) tooltip.appendChild(h('div', 'tt-desc', m.description));
  }

  function hideTooltip() {
    tooltip.hidden = true;
    delete tooltip.dataset.id;
  }

  // ---- state -> DOM ----
  let lastState = null;
  // Set while the diff highlight of a version switch is showing: the libraries and edges the new version added.
  let activeDiff = null;
  // The highlighted edges (and their fun-theme glow copies) drawn by the last rebuildEdges(), so a version switch can move them with their nodes.
  let hiPaths = [];
  function update(state) {
    lastState = state;
    const o = state.options;
    const sel = state.selected;
    const relMap = sel ? relationMap(graph, sel, { tests: o.tests, examples: o.examples }) : null;
    const visible = visibleModules(graph, {
      categories: state.filters.categories,
      cxxstd: state.filters.cxxstd,
    });
    if (sel) visible.add(sel);
    const relOf = id => (relMap ? relMap.get(id) : null);
    if (sel !== selId) viewMode = null;
    selId = sel;
    lastVisible = visible;
    paintViewButtons();
    labelsOn = o.labels;

    svg.classList.toggle('has-sel', Boolean(sel));
    svg.classList.toggle('no-labels', !o.labels);
    svg.classList.toggle('no-bg', !o.background);

    for (const nd of nodes.values()) {
      const rel = relOf(nd.id);
      const shown = rel && (rel === 'self' || o[REL_OPTION[rel]]) ? rel : null;
      const alt = nd.alt && o.stdAltMarker;
      const r = o.sizeImportance ? MIN_R + (rMax - MIN_R) * (importance.get(nd.id) / maxImp) : (MIN_R + rMax) / 2;
      const parts = ['node', o.colorStd ? stdClass(nd.m.cxxstd) : 'std-none'];
      nd.filtered = !visible.has(nd.id);
      if (nd.filtered) parts.push('filtered');
      else if (shown) parts.push(`rel-${shown}`, 'rel');
      else if (sel) parts.push('dim');
      if (alt) parts.push('alt');
      if (activeDiff?.addedNodes.has(nd.id)) parts.push('diff-add');
      const cls = parts.join(' ');
      if (cls !== nd.cls) { nd.g.setAttribute('class', cls); nd.cls = cls; }
      if (r !== nd.r || nd.altShown !== alt) {
        nd.r = r;
        nd.altShown = alt;
        const { rr: dr, side: s } = diamondGeom(r);
        nd.circle.setAttribute('r', r);
        nd.circle.style.display = alt ? 'none' : '';
        nd.diamond.style.display = alt ? '' : 'none';
        nd.diamond.setAttribute('x', -s / 2);
        nd.diamond.setAttribute('y', -s / 2);
        nd.diamond.setAttribute('width', s);
        nd.diamond.setAttribute('height', s);
        nd.diamond.setAttribute('transform', 'rotate(45)');
        nd.halo.setAttribute('r', (alt ? dr : r) + 6);
        sizeOrnaments(nd);
        for (const b of nd.badges) {
          const bg = badgeGeom(r, b.angle);
          b.u.setAttribute('x', bg.x);
          b.u.setAttribute('y', bg.y);
          b.u.setAttribute('width', bg.size);
          b.u.setAttribute('height', bg.size);
        }
      }
      for (const b of nd.badges) {
        const on = o[b.option] && nd.m[b.flag];
        if (b.on !== on) { b.u.style.display = on ? '' : 'none'; b.on = on; }
      }
    }

    rebuildEdges(sel, o, visible, relOf);
    settle();
  }

  const isOneOf = (v, ...xs) => xs.includes(v);

  function rebuildEdges(sel, o, visible, relOf) {
    const hi = [];
    const needs = {};
    if (sel) {
      // Edges follow the raw needs (colour = the edge's role: orange for needs, blue for dependants),
      // independent of the ranked ring on the target; rings and counts use relationGroups().
      for (const kind of enabledKinds(o)) {
        const n = extraNeeds(graph, sel, kind);
        needs[kind] = { direct: n.direct, all: new Set([...n.direct, ...n.transitive]), rdeps: extraDependants(graph, sel, kind) };
      }
    }
    for (const e of bgEdges) {
      let cls = 'edge';
      if (!visible.has(e.from) || !visible.has(e.to)) cls = 'edge dim';
      else if (sel) {
        const rf = relOf(e.from);
        const rt = relOf(e.to);
        let kind = null;
        if (e.from === sel && rt === 'dep') kind = 'dep';
        else if (isOneOf(rf, 'self', 'dep', 'tdep') && isOneOf(rt, 'dep', 'tdep')) kind = 'tdep';
        else if (e.to === sel && rf === 'rdep') kind = 'rdep';
        else if (isOneOf(rt, 'self', 'rdep', 'trdep') && isOneOf(rf, 'rdep', 'trdep')) kind = 'trdep';
        if (kind && o[REL_OPTION[kind]]) {
          cls = 'edge off';
          hi.push({ from: e.from, to: e.to, key: edgeKey('lib', e.from, e.to), cls: `edge hi-${kind}` });
        } else cls = 'edge dim';
      }
      if (activeDiff?.addedEdges.has(edgeKey('lib', e.from, e.to))) cls += ' diff-add';
      if (cls !== e.cls) { e.path.setAttribute('class', cls); e.cls = cls; }
    }
    for (const kind of enabledKinds(o)) {
      for (const id of graph.order) {
        if (!visible.has(id)) continue;
        for (const to of graph.out.get(id)[kind]) {
          if (!visible.has(to) || graph.out.get(id).lib.has(to)) continue;
          if (sel) {
            const rt = relOf(to);
            const need = id === sel && needs[kind].direct.has(to);
            const dependant = needs[kind].rdeps.has(id) && isOneOf(rt, 'self', 'rdep', 'trdep');
            if (!need && !dependant) continue;
            hi.push({ from: id, to, key: edgeKey(kind, id, to), cls: `edge x-${kind} ${need ? 'hi-x' : 'hi-xr'}` });
          } else {
            hi.push({ from: id, to, key: edgeKey(kind, id, to), cls: `edge x-${kind} faint-x` });
          }
        }
      }
    }
    for (const kind of Object.keys(needs)) {
      const all = needs[kind].all;
      for (const e of bgEdges) {
        if (all.has(e.from) && all.has(e.to) && visible.has(e.from) && visible.has(e.to)) {
          hi.push({ from: e.from, to: e.to, key: edgeKey('lib', e.from, e.to), cls: `edge x-${kind} hi-x` });
        }
      }
    }
    gHi.replaceChildren();
    gGlow.replaceChildren();
    const frag = document.createDocumentFragment();
    // Fun themes get a wide, faint copy under each highlighted edge: a baked glow with no filter to re-raster while panning.
    const glow = decorMode ? document.createDocumentFragment() : null;
    hiPaths = [];
    for (const e of hi) {
      const d = pathD(e.from, e.to);
      const cls = activeDiff?.addedEdges.has(e.key) ? `${e.cls} diff-add` : e.cls;
      hiPaths.push({ from: e.from, to: e.to, key: e.key, cls: e.cls, path: frag.appendChild(el('path', { d, class: cls })) });
      if (glow) hiPaths.push({ from: e.from, to: e.to, key: e.key, cls: e.cls, path: glow.appendChild(el('path', { d, class: cls })) });
    }
    gHi.appendChild(frag);
    if (glow) gGlow.appendChild(glow);
  }

  new ResizeObserver(() => {
    layoutControls();
    const { w, h } = size();
    if (w < 2 || h < 2) return;
    const f = computeFit();
    if (!interacted && !tween) { k = f.k; tx = f.x; ty = f.y; applyCamera(); }
    else fitK = f.k;
  }).observe(svg);

  const ctl = createControls(host, svg, {
    zoomBy(f) { const { l, w, h } = size(); interacted = true; stopTween(); zoomAt(l + w / 2, h / 2, f); },
    fit() { interacted = false; fit(true); },
    showView,
  });
  function paintViewButtons() {
    let info = null;
    if (selId) {
      const o = lastState.options;
      const others = (mode, options, visible) => viewSet(graph, selId, mode, options, visible).length - 1;
      info = { name: graph.modules.get(selId)?.name || selId };
      for (const mode of ['deps', 'dependants']) {
        // `total` only matters for the tooltip of an empty view, so it is computed just then.
        const count = others(mode, o, lastVisible);
        info[mode] = { count, total: count > 0 ? count : others(mode, ALL_RELS, null) };
      }
    }
    const empty = ctl.paintViews(info);
    if (selId && empty[viewMode]) viewMode = null;
  }
  ctl.paintIcons(vertical);

  /** Measure the button column: reserve its width on the left and keep labels off it. */
  function layoutControls() {
    const m = ctl.measure(insetBottom);
    if (m) ({ leftInset, ctrlBox } = m);
  }

  function relayout() {
    endSwitch(false);
    computeGrid();
    dCache.clear();
    for (const nd of nodes.values()) {
      const p = pos.get(nd.id);
      place(nd, p.x, p.y);
    }
    for (const e of bgEdges) e.path.setAttribute('d', pathD(e.from, e.to));
    if (lastState) update(lastState);
    layoutControls();
    const f = computeFit();
    if (selId) refocus();
    else if (!interacted && !tween) { k = f.k; tx = f.x; ty = f.y; applyCamera(); }
  }

  /**
   * Reserve space covered by an overlaid details panel; fit and focus centre in what is left.
   * A number reserves that many px on the right; {right, bottom} also reserves a bottom sheet. Returns whether anything changed.
   */
  function setInset(v) {
    const right = typeof v === 'number' ? v : v.right || 0;
    const bottom = typeof v === 'number' ? 0 : v.bottom || 0;
    if (right === inset && bottom === insetBottom) return false;
    inset = right;
    insetBottom = bottom;
    layoutControls();
    const f = computeFit();
    if (selId) refocus();
    else if (!interacted && !tween) { k = f.k; tx = f.x; ty = f.y; applyCamera(); }
    else applyCamera();
    return true;
  }

  // ---- version switch: move, fade, highlight ----
  let swRaf = 0;
  let swTimer = 0;
  let ghostEdges = [];
  const ghostNodes = new Map();
  // Removed libraries and edges unrelated to the selection: they fade out during the move and are gone when it ends.
  const fadeNodes = new Map();
  const fadeEdges = [];
  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  function dropFaded() {
    for (const nd of fadeNodes.values()) nd.g.remove();
    fadeNodes.clear();
    for (const e of fadeEdges) e.path.remove();
    fadeEdges.length = 0;
  }

  function removeGhosts() {
    dropFaded();
    for (const nd of ghostNodes.values()) nd.g.remove();
    ghostNodes.clear();
    for (const e of ghostEdges) e.path.remove();
    ghostEdges = [];
    svg.classList.remove('sw-fading', 'sw-active');
  }

  /** Stop a running switch where it is: no timers, no ghosts, no marks, no half-faded elements. Nodes keep their current place. */
  function endSwitch(repaint) {
    cancelAnimationFrame(swRaf);
    clearTimeout(swTimer);
    swRaf = 0;
    swTimer = 0;
    svg.classList.remove('sw-moving');
    for (const nd of nodes.values()) nd.g.style.opacity = '';
    for (const e of bgEdges) e.path.style.opacity = '';
    removeGhosts();
    const marked = activeDiff !== null;
    activeDiff = null;
    if (marked && repaint && lastState) update(lastState);
  }

  /**
   * Show another version's graph in place. The camera is left alone; see GraphView.setGraph.
   */
  function setGraph(nextGraph, nextLayout, nextImportance, { state = lastState, animate = true, highlight = true, moveMs = MOVE_MS, highlightMs = HIGHLIGHT_MS } = {}) {
    endSwitch(true);
    svg.classList.add('sw-active');
    const diff = diffGraphs(graph, nextGraph);
    // The marks are about the selected library: what the old view showed around it (its related libraries and highlighted edges)
    // against what the new view shows. Changes elsewhere in Boost just glide, fade in or fade out, unmarked.
    const related = () => new Set([...nodes.values()].filter(nd => nd.cls.split(' ').includes('rel')).map(nd => nd.id));
    const oldRelated = related();
    const oldHiKeys = new Set(hiPaths.map(h => h.key));
    const sel = state?.selected ?? null;
    const marksNode = id => (sel === null ? true : oldRelated.has(id));
    graph = nextGraph;
    layout = nextLayout;
    importance = nextImportance;
    maxImp = maxImportance(importance) || 1;
    hideTooltip();
    dCache.clear();
    computeGrid();

    // Removed libraries: a red ghost when the old view related them to the selection (or nothing is selected); else they fade out.
    for (const id of diff.removedNodes) {
      const nd = nodes.get(id);
      nodes.delete(id);
      nd.g.setAttribute('class', ['node', 'ghost', ...nd.cls.split(' ').filter(c => c.startsWith('std-'))].join(' '));
      (marksNode(id) ? ghostNodes : fadeNodes).set(id, nd);
    }
    const moving = [];
    const added = [];
    for (const id of graph.order) {
      const m = graph.modules.get(id);
      let nd = nodes.get(id);
      if (nd) {
        nd.m = m;
        nd.alt = Boolean(m.stdAlternatives?.length);
        nd.label.textContent = m.name || id;
        moving.push({ nd, fx: nd.dx, fy: nd.dy, to: pos.get(id) });
      } else {
        nd = makeNode(id);
        if (decorMode) addOrnaments(nd);
        nd.label.style.display = 'none';
        nd.labelShown = false;
        added.push(nd);
      }
    }

    // The colour each library edge had in the old version (orange/blue around the selection), so a removed one keeps it while it moves.
    const oldHiClass = new Map(hiPaths.filter(h => h.key.startsWith('lib:')).map(h => [`${h.from}>${h.to}`, h.cls]));
    const oldEdges = new Map(bgEdges.map(e => [`${e.from}>${e.to}`, e]));
    const addedEdges = [];
    bgEdges = [];
    for (const id of graph.order) {
      for (const to of graph.out.get(id).lib) {
        const key = `${id}>${to}`;
        let e = oldEdges.get(key);
        if (e) oldEdges.delete(key);
        else {
          e = makeEdge(id, to);
          if (diff.addedEdges.has(edgeKey('lib', id, to))) addedEdges.push(e);
        }
        bgEdges.push(e);
      }
    }
    // Removed edges stay as ghosts when the current options would have shown them (a hidden kind stays hidden),
    // and only when the old view highlighted them around the selection; the others fade out during the move.
    const o = state?.options ?? {};
    const showsGhost = (kind, from, to) => {
      const touches = sel !== null && (from === sel || to === sel);
      if (kind === 'lib') return o.background !== false || touches;
      return Boolean(o[KIND_OPTION[kind]]) && (sel === null || touches);
    };
    const endpointShown = id => ghostNodes.has(id) || fadeNodes.has(id) || nodes.has(id);
    const marksEdge = key => sel !== null && oldHiKeys.has(key);
    for (const e of oldEdges.values()) {
      if (!showsGhost('lib', e.from, e.to) || !endpointShown(e.from) || !endpointShown(e.to)) e.path.remove();
      else if (!marksEdge(edgeKey('lib', e.from, e.to))) fadeEdges.push({ from: e.from, to: e.to, path: e.path });
      else {
        e.path.setAttribute('class', oldHiClass.get(`${e.from}>${e.to}`) ?? 'edge');
        gGhost.appendChild(e.path);
        ghostEdges.push({ from: e.from, to: e.to, path: e.path });
      }
    }
    for (const key of diff.removedEdges) {
      const { kind, from, to } = parseEdgeKey(key);
      if (kind === 'lib' || !marksEdge(key) || !showsGhost(kind, from, to) || !endpointShown(from) || !endpointShown(to)) continue;
      ghostEdges.push({ from, to, path: el('path', { class: `edge x-${kind} faint-x` }, gGhost) });
    }

    lastState = state;
    update(state);
    computeFit();

    // Green marks: with a selection, the highlighted edges new in this version and the libraries newly related to it;
    // with none, only the libraries this version added.
    const newRelated = related();
    const marks = {
      addedNodes: new Set(sel === null ? diff.addedNodes : [...newRelated].filter(id => id !== sel && (diff.addedNodes.has(id) || !oldRelated.has(id)))),
      addedEdges: new Set(sel === null ? [] : hiPaths.map(h => h.key).filter(k => diff.addedEdges.has(k))),
    };
    const nodeAt = id => nodes.get(id) ?? ghostNodes.get(id) ?? fadeNodes.get(id);
    const setEdgeD = e => {
      const a = nodeAt(e.from);
      const b = nodeAt(e.to);
      if (a && b) e.path.setAttribute('d', curve({ x: a.dx, y: a.dy }, { x: b.dx, y: b.dy }));
    };
    const ghostsOnly = [...ghostNodes.values()];

    function startHighlight() {
      swRaf = 0;
      for (const m of moving) place(m.nd, m.to.x, m.to.y);
      for (const e of bgEdges) {
        e.path.setAttribute('d', pathD(e.from, e.to));
        e.path.style.opacity = '';
      }
      for (const nd of nodes.values()) nd.g.style.opacity = '';
      for (const nd of ghostNodes.values()) nd.g.style.opacity = '';
      for (const e of ghostEdges) {
        setEdgeD(e);
        e.path.style.opacity = '';
      }
      for (const h of hiPaths) {
        setEdgeD(h);
        h.path.style.opacity = '';
      }
      dropFaded();
      svg.classList.remove('sw-moving');
      settle();
      if (!highlight) return removeGhosts();
      activeDiff = marks;
      for (const nd of ghostNodes.values()) nd.g.classList.add('diff-del');
      for (const e of ghostEdges) e.path.setAttribute('class', `${e.path.getAttribute('class')} diff-del`);
      update(lastState);
      swTimer = setTimeout(endHighlight, highlightMs);
    }
    function endHighlight() {
      activeDiff = null;
      if (reducedMotion()) {
        update(lastState);
        return removeGhosts();
      }
      // Fade the marks out slowly: the same elements drop their green class under a long stroke transition (an update()
      // would rebuild the highlighted edges and snap them back), while the red ghosts fade to nothing.
      svg.classList.add('sw-fading');
      for (const nd of nodes.values()) {
        if (!nd.cls.split(' ').includes('diff-add')) continue;
        nd.cls = nd.cls.split(' ').filter(c => c !== 'diff-add').join(' ');
        nd.g.setAttribute('class', nd.cls);
      }
      for (const e of bgEdges) {
        if (!e.cls.split(' ').includes('diff-add')) continue;
        e.cls = e.cls.split(' ').filter(c => c !== 'diff-add').join(' ');
        e.path.setAttribute('class', e.cls);
      }
      for (const h of hiPaths) h.path.classList.remove('diff-add');
      swTimer = setTimeout(removeGhosts, FADE_MS + 30);
    }

    if (!animate || reducedMotion() || !moveMs) {
      startHighlight();
      return;
    }
    svg.classList.add('sw-moving');
    for (const nd of added) nd.g.style.opacity = '0';
    for (const e of addedEdges) e.path.style.opacity = '0';
    // Highlighted edges stay in colour and follow their nodes; the ones the new version added fade in like the rest.
    const movingHi = hiPaths;
    const addedHi = movingHi.filter(h => diff.addedEdges.has(h.key));
    for (const h of addedHi) h.path.style.opacity = '0';
    const t0 = performance.now();
    const frame = now => {
      const t = Math.min(1, Math.max(0, (now - t0) / moveMs));
      const k2 = ease(t);
      for (const m of moving) place(m.nd, m.fx + (m.to.x - m.fx) * k2, m.fy + (m.to.y - m.fy) * k2);
      for (const nd of added) nd.g.style.opacity = String(k2);
      for (const e of addedEdges) e.path.style.opacity = String(k2);
      for (const nd of ghostsOnly) nd.g.style.opacity = String(1 - k2 * (1 - GHOST_OPACITY));
      for (const nd of fadeNodes.values()) nd.g.style.opacity = String(1 - k2);
      for (const e of fadeEdges) {
        setEdgeD(e);
        e.path.style.opacity = String(1 - k2);
      }
      for (const e of bgEdges) setEdgeD(e);
      for (const h of movingHi) setEdgeD(h);
      for (const h of addedHi) h.path.style.opacity = String(k2);
      for (const e of ghostEdges) {
        setEdgeD(e);
        e.path.style.opacity = String(1 - k2 * (1 - GHOST_OPACITY));
      }
      if (t < 1) swRaf = requestAnimationFrame(frame);
      else startHighlight();
    };
    frame(t0);
  }

  /** Swap the grid (new layout() result and its orientation), re-place everything and refit or refocus. */
  function setLayout(next, nextOrientation) {
    endSwitch(false);
    layout = next;
    vertical = nextOrientation === 'vertical';
    ctl.paintIcons(vertical);
    stopTween();
    interacted = false;
    relayout();
  }

  /**
   * Switch the fun-mode decorations (a mode from fun.js, or null). `redraw` false only stores the mode (stage hidden):
   * the next relayout() draws it. Decorations live in the camera group, built once per relayout.
   */
  function setDecor(mode, redraw = true, state = null) {
    decorMode = mode;
    if (mode) for (const nd of nodes.values()) addOrnaments(nd);
    if (redraw) {
      if (state) lastState = state;
      if (!selId) interacted = false;
      relayout();
    }
  }

  layoutControls();
  fit();
  api.relayout = relayout;
  api.setDecor = setDecor;
  api.setLayout = setLayout;
  api.setGraph = setGraph;
  api.setInset = setInset;
  // Debug/test hooks (not used by the app): label-placement stats and a synchronous settle().
  api.stats = stats;
  api.settle = settle;
  api.update = update;
  api.fit = fit;
  api.focus = focus;
  api.focusSet = focusSet;
  api.refocus = refocus;
  return api;
}

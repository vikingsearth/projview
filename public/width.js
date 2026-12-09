/* the page card's width: a grip on each side of #content that you drag.
 * Each view keeps its own width (read, edit, history), because an editor with
 * a preview wants more room than a page of prose. The width is kept in
 * localStorage. A double-click on a grip goes back to the view's default. */

import { $ } from './dom.js';

const contentEl = $('content');
const viewerEl = $('viewer');
const breadcrumbEl = $('breadcrumb');

const MIN_WIDTH = 420;
const SNAP = 40;        // a drag this close to the viewer's edge means "full width"
const FULL = 'full';    // fill the viewer at any window size (not the same as the default)
const keyFor = (mode) => `pv-width-${mode}`;
const modeNow = () =>
  document.body.classList.contains('editing') ? 'edit'
    : document.body.classList.contains('history') ? 'history' : 'read';

// A width is px, FULL, or null (no choice made: the view's default applies).
function readWidth(mode) {
  try {
    const v = localStorage.getItem(keyFor(mode));
    if (v === FULL) return FULL;
    const n = Number(v);
    return n > 0 ? n : null;
  } catch { return null; }
}
function saveWidth(mode, w) {
  try { w ? localStorage.setItem(keyFor(mode), w === FULL ? FULL : String(Math.round(w))) : localStorage.removeItem(keyFor(mode)); } catch { /* not kept - fine */ }
}

// null clears the property, so the stylesheet's default for the view applies
function apply(w) {
  if (w === FULL) document.body.style.setProperty('--content-width', 'none');
  else if (w) document.body.style.setProperty('--content-width', `${Math.round(w)}px`);
  else document.body.style.removeProperty('--content-width');
}

// The width to keep when a drag puts the card's edges `wanted` px apart.
// `room` is the most the viewer can show. Near the edge it snaps to FULL, so
// a full-width card stays full in a wider window later. A narrow viewer has no
// room for both the snap zone and the minimum width, so it never snaps there:
// a drag on a small screen must not make the card full on a large one.
function widthFromDrag(wanted, room) {
  if (room - SNAP > MIN_WIDTH && wanted >= room - SNAP) return FULL;
  return Math.max(wanted, MIN_WIDTH);
}

const grips = ['left', 'right'].map((side) => {
  const g = document.createElement('div');
  g.className = `width-grip ${side}`;
  g.setAttribute('role', 'separator');
  g.setAttribute('aria-orientation', 'vertical');
  g.setAttribute('aria-label', 'page width');
  g.tabIndex = 0;
  g.title = 'drag to change the page width · double-click to reset';
  document.body.appendChild(g);
  return g;
});

// The grips sit in the middle of the card's side padding, from under the
// breadcrumb bar to the bottom of the viewer. Fixed, so they do not scroll.
function place() {
  const v = viewerEl.getBoundingClientRect();
  const c = contentEl.getBoundingClientRect();
  const inset = parseFloat(getComputedStyle(contentEl).paddingLeft) / 2;
  const top = breadcrumbEl.hidden ? v.top : breadcrumbEl.getBoundingClientRect().bottom;
  for (const g of grips) {
    const x = g.classList.contains('left') ? c.left + inset : c.right - inset;
    Object.assign(g.style, { left: `${x}px`, top: `${top}px`, height: `${v.bottom - top}px` });
  }
}

// Body classes change for other reasons too (the drag's own class): only a
// change of view loads that view's width.
let shownMode = null;
function onModeChange() {
  const mode = modeNow();
  if (mode === shownMode) return;
  shownMode = mode;
  apply(readWidth(mode));
  place();
}

for (const g of grips) {
  g.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    g.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing-width');
    const mode = modeNow();
    const inset = parseFloat(getComputedStyle(contentEl).paddingLeft) / 2;
    let px, moved = false;
    const move = (ev) => {
      const v = viewerEl.getBoundingClientRect();
      const c = contentEl.getBoundingClientRect();
      const centre = (c.left + c.right) / 2;
      // the card is centred, so both edges move: the grip stays under the pointer
      const wanted = 2 * (Math.abs(ev.clientX - centre) + inset);
      px = widthFromDrag(wanted, viewerEl.clientWidth || v.width);
      moved = true;
      apply(px);
    };
    // Remove all three listeners here. { once: true } removes only the one
    // that fires, so the other would stay and replay this save later.
    const up = () => {
      g.removeEventListener('pointermove', move);
      g.removeEventListener('pointerup', up);
      g.removeEventListener('pointercancel', up);
      document.body.classList.remove('resizing-width');
      if (moved) saveWidth(mode, px);
    };
    g.addEventListener('pointermove', move);
    g.addEventListener('pointerup', up);
    g.addEventListener('pointercancel', up);
  });
  g.addEventListener('dblclick', () => { saveWidth(modeNow(), null); apply(null); });
  g.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const grow = (e.key === 'ArrowRight') === g.classList.contains('right');
    const px = widthFromDrag(contentEl.offsetWidth + (grow ? 80 : -80), viewerEl.clientWidth);
    apply(px);
    saveWidth(modeNow(), px);
  });
}

new MutationObserver(onModeChange).observe(document.body, { attributes: true, attributeFilter: ['class'] });
new ResizeObserver(place).observe(contentEl);
new ResizeObserver(place).observe(viewerEl);
new MutationObserver(place).observe(breadcrumbEl, { attributes: true, attributeFilter: ['hidden'] });
onModeChange();

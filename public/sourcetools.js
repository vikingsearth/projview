/* the toolbar over the editor's source pane: word wrap and line numbers.
 * Each choice is kept in localStorage, so the next file opens the same way.
 * The gutter is a separate column next to the textarea. It moves with the
 * textarea's scroll. With wrap on, a mirror measures how many rows each line
 * takes, so each number stays level with the start of its line. */

export const SVG_WRAP = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="6" x2="21" y2="6"/><path d="M3 12h15a3 3 0 0 1 0 6h-4"/><polyline points="16 16 14 18 16 20"/><line x1="3" y1="18" x2="10" y2="18"/></svg>`;
export const SVG_LINES = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="10" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="10" y1="18" x2="21" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/></svg>`;

const KEYS = { wrap: 'pv-editor-wrap', lines: 'pv-editor-lines' };
const DEFAULTS = { wrap: false, lines: true };

function readOpt(name) {
  try { const v = localStorage.getItem(KEYS[name]); return v === null ? DEFAULTS[name] : v === '1'; } catch { return DEFAULTS[name]; }
}
function saveOpt(name, on) {
  try { localStorage.setItem(KEYS[name], on ? '1' : '0'); } catch { /* not kept - fine */ }
}

let current = null;   // { set(name, on), opts } for the open editor

export function toggleWrap() { current?.set('wrap', !current.opts.wrap); }

export function wireSourceTools(sourceEl, textarea) {
  const code = sourceEl.querySelector('.editor-code');
  const gutterIn = sourceEl.querySelector('.editor-gutter-in');
  const opts = { wrap: readOpt('wrap'), lines: readOpt('lines') };
  let shownCount = -1;
  let frame = 0;
  // wrap mode: the lines and row heights last measured, and the text width
  // they were measured at. A new width makes every line wrap differently.
  let measured = { lines: [], heights: [], width: -1 };
  let applied = [];   // the height last written to each gutter row ('' = one line)

  // The gutter's rows. Without wrap every line is one row high, so the rows
  // change only when the line count does. With wrap, each row takes the
  // height that its line takes in the mirror.
  const paint = () => {
    frame = 0;
    if (!opts.lines || !textarea.isConnected) return;
    const lines = textarea.value.split('\n');
    if (lines.length !== shownCount) {
      shownCount = lines.length;
      applied = [];
      gutterIn.replaceChildren(...lines.map((_, i) => {
        const row = document.createElement('div');
        row.textContent = String(i + 1);
        return row;
      }));
    }
    const heights = opts.wrap ? wrappedHeights(lines) : null;
    const rows = gutterIn.children;
    for (let i = 0; i < rows.length; i++) {
      const h = heights ? `${heights[i]}px` : '';
      if (applied[i] !== h) { rows[i].style.height = h; applied[i] = h; }
    }
    follow();
  };

  // Measure only the lines between the unchanged start and the unchanged end
  // of the text. A keystroke changes one line, so a large file stays fast.
  const wrappedHeights = (lines) => {
    const width = textWidth(textarea);
    if (width !== measured.width) {
      measured = { lines, heights: measureRows(textarea, lines, width), width };
      return measured.heights;
    }
    const old = measured.lines;
    const most = Math.min(old.length, lines.length);
    let head = 0;
    while (head < most && old[head] === lines[head]) head++;
    let tail = 0;
    while (tail < most - head && old[old.length - 1 - tail] === lines[lines.length - 1 - tail]) tail++;
    const heights = [
      ...measured.heights.slice(0, head),
      ...measureRows(textarea, lines.slice(head, lines.length - tail), width),
      ...measured.heights.slice(measured.heights.length - tail)
    ];
    measured = { lines, heights, width };
    return heights;
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };
  const follow = () => { gutterIn.style.transform = `translateY(${-textarea.scrollTop}px)`; };

  const set = (name, on) => {
    opts[name] = on;
    saveOpt(name, on);
    code.classList.toggle('wrap', opts.wrap);
    code.classList.toggle('lines', opts.lines);
    for (const b of sourceEl.querySelectorAll('.editor-tool')) {
      const isOn = opts[b.dataset.opt];
      b.classList.toggle('on', isOn);
      b.setAttribute('aria-pressed', String(isOn));
    }
    schedule();
  };

  for (const b of sourceEl.querySelectorAll('.editor-tool')) {
    b.addEventListener('click', () => { set(b.dataset.opt, !opts[b.dataset.opt]); textarea.focus(); });
  }
  textarea.addEventListener('input', schedule);
  textarea.addEventListener('scroll', follow);
  // A narrower pane wraps lines onto more rows. A new width measures every
  // line, so wait until a drag of the split or the page width stops.
  let resizeTimer = 0;
  const ro = new ResizeObserver(() => {
    if (!textarea.isConnected) { ro.disconnect(); return; }   // the editor closed
    if (!opts.wrap) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(schedule, 120);
  });
  ro.observe(textarea);

  current = { set, opts };
  set('wrap', opts.wrap);
  set('lines', opts.lines);
}

// The width that the textarea's text wraps at.
// clientWidth is rounded to a whole pixel, but the split can give the textarea
// a fractional width. Start from the real width, then remove the borders, the
// scrollbar and the padding, so the mirror wraps at the same place.
function textWidth(textarea) {
  const cs = getComputedStyle(textarea);
  const borders = parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
  const scrollbar = textarea.offsetWidth - textarea.clientWidth - borders;
  const padding = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  return textarea.getBoundingClientRect().width - borders - scrollbar - padding;
}

// The height of each line as the textarea wraps it. The mirror copies the
// textarea's font and text width, holds one block per line, and is removed
// after it is measured.
function measureRows(textarea, lines, width) {
  if (!lines.length) return [];
  const cs = getComputedStyle(textarea);
  const mirror = document.createElement('div');
  Object.assign(mirror.style, {
    position: 'absolute', visibility: 'hidden', left: '-9999px', top: '0',
    width: `${width}px`, font: cs.font, lineHeight: cs.lineHeight, tabSize: cs.tabSize,
    letterSpacing: cs.letterSpacing, whiteSpace: 'pre-wrap', overflowWrap: 'break-word'
  });
  for (const line of lines) {
    const row = document.createElement('div');
    row.textContent = line || '​';   // an empty line still takes one row
    mirror.appendChild(row);
  }
  document.body.appendChild(mirror);
  const heights = Array.from(mirror.children, (row) => row.getBoundingClientRect().height);
  mirror.remove();
  return heights;
}

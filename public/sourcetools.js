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

  // The gutter's rows. Without wrap every line is one row high, so the rows
  // change only when the line count does. With wrap, each row takes the
  // height that its line takes in the mirror.
  const paint = () => {
    frame = 0;
    if (!opts.lines || !textarea.isConnected) return;
    const lines = textarea.value.split('\n');
    if (lines.length !== shownCount) {
      shownCount = lines.length;
      gutterIn.replaceChildren(...lines.map((_, i) => {
        const row = document.createElement('div');
        row.textContent = String(i + 1);
        return row;
      }));
    }
    const heights = opts.wrap ? measureRows(textarea, lines) : null;
    const rows = gutterIn.children;
    for (let i = 0; i < rows.length; i++) rows[i].style.height = heights ? `${heights[i]}px` : '';
    follow();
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
  // a narrower pane wraps lines onto more rows
  const ro = new ResizeObserver(() => {
    if (!textarea.isConnected) { ro.disconnect(); return; }   // the editor closed
    if (opts.wrap) schedule();
  });
  ro.observe(textarea);

  current = { set, opts };
  set('wrap', opts.wrap);
  set('lines', opts.lines);
}

// The height of each line as the textarea wraps it. The mirror copies the
// textarea's font and text width, holds one block per line, and is removed
// after it is measured.
function measureRows(textarea, lines) {
  const cs = getComputedStyle(textarea);
  const width = textarea.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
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

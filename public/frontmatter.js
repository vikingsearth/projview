/* the frontmatter fold keeps its state. The server writes each fold open,
 * and every render (a keystroke in the editor, a live reload) writes it
 * again. So the last choice is kept in localStorage and set on each new fold.
 * One choice for all files, like the editor's wrap and line-number toggles. */

const KEY = 'pv-frontmatter-open';

function wantOpen() {
  try { return localStorage.getItem(KEY) !== '0'; } catch { return true; }
}

// 'toggle' does not bubble, so listen in the capture phase. A fold that find
// opens to show a match counts as the user's choice too.
document.addEventListener('toggle', (e) => {
  if (!e.target.matches?.('details.frontmatter')) return;
  try { localStorage.setItem(KEY, e.target.open ? '1' : '0'); } catch { /* not kept - fine */ }
}, true);

// The read view, the editor preview and history all render inside #viewer.
const apply = (root) => {
  const open = wantOpen();
  for (const d of root.querySelectorAll('details.frontmatter')) if (d.open !== open) d.open = open;
};
new MutationObserver((records) => {
  for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) apply(n.matches('details.frontmatter') ? n.parentNode : n);
}).observe(document.getElementById('viewer'), { childList: true, subtree: true });

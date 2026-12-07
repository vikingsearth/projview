/* file actions on the served tree: rename, reveal, reindex, copy paths.
   Everything but copying a relative path is local-only (the server refuses it
   on an exposed host, and the UI doesn't offer it there). */

import { state } from './store.js';
import { toast } from './toast.js';
import { copyText } from './clipboard.js';
import { loadTree } from './tree.js';
import { openFile } from './viewer.js';
import { isEditing } from './editor.js';
import { movedPath, stemLength } from './paths.js';

async function post(url, body) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: res.ok, body: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, body: { error: 'projview is not reachable' } };
  }
}

export async function copyPath(text) {
  toast(await copyText(text) ? `copied ${text}` : 'could not copy - clipboard blocked');
}

// The file manager's name on the machine projview runs on.
export const fileManagerLabel = () =>
  ({ darwin: 'Open in Finder', win32: 'Open in File Explorer' })[state.platform] || 'Open in File Manager';

// The path on disk in the OS's own form; null when the server didn't say
// (an exposed host never tells a visitor where it lives).
export function absolutePath(p) {
  if (!state.rootPath) return null;
  const win = state.platform === 'win32';
  const rootPath = state.rootPath.replace(/[\\/]+$/, '');
  return p ? rootPath + (win ? '\\' + p.replace(/\//g, '\\') : '/' + p) : rootPath;
}

// Rename `p` in place. The open file and expanded folders follow it.
export async function renamePath(p, name) {
  const touchesOpen = !!state.currentPath && movedPath(state.currentPath, p, p) !== null;
  if (touchesOpen && isEditing(state.currentPath)) { toast('save or close the editor first'); return false; }
  const { ok, body } = await post('/api/rename', { path: p, name });
  if (!ok) { toast(body.error || 'rename failed'); return false; }
  if (body.from === body.to) return true;
  for (const d of [...state.expanded]) {
    const n = movedPath(d, body.from, body.to);
    if (n) { state.expanded.delete(d); state.expanded.add(n); }
  }
  const open = state.currentPath && movedPath(state.currentPath, body.from, body.to);
  await loadTree();
  if (open) await openFile(open);
  toast(body.warning ? `renamed to ${name}, but ${body.warning}` : `renamed to ${name}`);
  return true;
}

export async function revealPath(p) {
  const { ok, body } = await post('/api/reveal', { path: p });
  if (!ok) toast(body.error || "couldn't open the file manager");
}

export async function reindexPath(p) {
  toast('reindexing…');
  const { ok, body } = await post('/api/reindex', { path: p });
  if (!ok) { toast(body.error || 'reindex failed'); return; }
  toast(`reindexed ${body.total} file${body.total === 1 ? '' : 's'}${body.removed ? `, dropped ${body.removed} gone` : ''}`);
}

// Swap `el` for a text box holding `name`, the stem preselected. Enter or
// leaving the box saves, Esc cancels. `commit(newName)` resolves true once the
// rename landed (its re-render replaces the box); otherwise `el` comes back and
// `onEnd` runs.
export function editName(el, { name, isDir = false, commit, onEnd, className = '' }) {
  const input = document.createElement('input');
  input.className = `rename-input ${className}`.trim();
  input.value = name;
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.setAttribute('aria-label', `rename ${name}`);
  const fit = () => { input.size = Math.max(input.value.length + 1, 6); };
  fit();
  el.replaceWith(input);
  input.focus();
  input.setSelectionRange(0, isDir ? name.length : stemLength(name));

  let done = false;
  const restore = () => { if (input.isConnected) input.replaceWith(el); onEnd?.(); };
  const finish = async (save) => {
    if (done) return;
    done = true;
    const next = input.value.trim();
    if (save && next && next !== name) {
      input.disabled = true;
      if (await commit(next)) { if (input.isConnected) restore(); return; }
    }
    restore();
  };
  input.addEventListener('input', fit);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();   // typing a name never reaches the page's shortcuts
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
  for (const ev of ['click', 'dblclick', 'contextmenu']) input.addEventListener(ev, (e) => e.stopPropagation());
}

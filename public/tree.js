/* left-nav file tree: render, expand/collapse, reveal */

import { $, esc, cssEsc } from './dom.js';
import { SVG_FOLDER, fileIcon, fileKind } from './icons.js';
import { state } from './store.js';
import { openFile } from './viewer.js';
import { editName, renamePath, revealPath, reindexPath, copyPath, absolutePath, fileManagerLabel } from './fileops.js';
import { openMenu } from './contextmenu.js';

const treeEl = $('tree');
const fileCountEl = $('file-count');
const versionEl = $('version');
let fileCount = 0;
let renderPending = false;   // a re-render that waited for a rename box to close

export async function loadTree() {
  const res = await fetch('/api/tree');
  const { root, tree, version, writable, persistent, rootPath, platform } = await res.json();
  state.treeData = tree;
  state.rootName = root;
  state.writable = !!writable;
  state.persistent = !!persistent;
  state.rootPath = rootPath || null;
  state.platform = platform || null;
  document.title = `${root} · projview`;
  if (version) versionEl.textContent = `version ${version}`;
  renderTree();
}

// (Re)build the tree DOM. Indentation comes from nesting children inside
// .children containers (which carry the guide line).
export function renderTree() {
  // never rebuild under someone typing a name: a live-reload event would wipe
  // the box. Once it closes, the tree catches up. (A disabled box is a rename
  // being saved - that re-render is the one that should replace it.)
  if (treeEl.querySelector('.rename-input:not(:disabled)')) { renderPending = true; return; }
  renderPending = false;
  fileCount = 0;
  treeEl.replaceChildren(...state.treeData.map(renderNode));
  fileCountEl.textContent = String(fileCount);
  markActive(state.currentPath);
}

function renderNode(node) {
  if (node.type === 'dir') return renderDir(node, node.children.map(renderNode));
  fileCount++;
  return renderFileRow(node);
}

function renderDir(node, kidEls) {
  const open = state.expanded.has(node.path);
  const wrap = document.createElement('div');
  const row = document.createElement('button');
  row.className = 'row dir';
  row.dataset.path = node.path;
  row.innerHTML =
    `<span class="twist">${open ? '▾' : '▸'}</span>` +
    `<span class="ico">${SVG_FOLDER}</span>` +
    `<span class="label">${esc(node.name)}</span>`;

  const kids = document.createElement('div');
  kids.className = 'children';
  kids.hidden = !open;
  for (const el of kidEls) kids.appendChild(el);

  row.addEventListener('click', () => {
    const nowOpen = kids.hidden;
    kids.hidden = !nowOpen;
    if (nowOpen) state.expanded.add(node.path); else state.expanded.delete(node.path);
    row.querySelector('.twist').textContent = nowOpen ? '▾' : '▸';
  });

  row.addEventListener('dblclick', (e) => { e.preventDefault(); startRename(node.path); });
  row.addEventListener('contextmenu', (e) => rowMenu(e, node.path, row));

  wrap.appendChild(row);
  wrap.appendChild(kids);
  return wrap;
}

function renderFileRow(node) {
  const row = document.createElement('button');
  row.className = 'row file' + (node.path === state.currentPath ? ' active' : '');
  row.dataset.path = node.path;
  row.innerHTML =
    `<span class="twist"></span>` +
    `<span class="ico ico-${fileKind(node.name)}">${fileIcon(node.name)}</span>` +
    `<span class="label">${esc(node.name)}</span>`;
  row.addEventListener('click', () => openFile(node.path));
  row.addEventListener('dblclick', (e) => { e.preventDefault(); startRename(node.path); });
  row.addEventListener('contextmenu', (e) => rowMenu(e, node.path, row));
  return row;
}

export function markActive(p) {
  for (const el of treeEl.querySelectorAll('.row.file.active')) el.classList.remove('active');
  if (!p) return;
  const el = treeEl.querySelector(`.row.file[data-path="${cssEsc(p)}"]`);
  if (el) el.classList.add('active');
}

// Expand every ancestor dir of a path. Returns true if anything changed.
function expandAncestors(p) {
  const parts = p.split('/');
  let changed = false;
  for (let i = 1; i < parts.length; i++) {
    const dir = parts.slice(0, i).join('/');
    if (!state.expanded.has(dir)) { state.expanded.add(dir); changed = true; }
  }
  return changed;
}

// Reveal a file in the nav: expand ancestors, re-mark active, scroll into view.
export function revealInTree(p) {
  if (!p) return;
  if (expandAncestors(p)) renderTree(); else markActive(p);
  const el = treeEl.querySelector(`.row.file[data-path="${cssEsc(p)}"]`);
  if (el) el.scrollIntoView({ block: 'nearest' });
}

// Reveal a directory (from a breadcrumb click): expand it + ancestors, scroll to it.
export function revealDir(dirPath) {
  expandAncestors(dirPath + '/x');   // expand dirPath and all its ancestors
  state.expanded.add(dirPath);
  renderTree();
  const el = treeEl.querySelector(`.row.dir[data-path="${cssEsc(dirPath)}"]`);
  if (el) el.scrollIntoView({ block: 'nearest' });
}

// Rename a file or folder in place: its row becomes a text box. (A folder's
// double-click toggles it twice first - open then shut - so it ends as it was.)
export function startRename(p) {
  const row = treeEl.querySelector(`.row[data-path="${cssEsc(p)}"]`);
  if (!row || !state.writable) return;
  const shell = document.createElement('div');   // a box can't live inside a <button>
  shell.className = `${row.className} renaming`;
  shell.innerHTML = row.innerHTML;
  row.replaceWith(shell);
  editName(shell.querySelector('.label'), {
    name: p.split('/').pop(),
    isDir: row.classList.contains('dir'),
    commit: (name) => renamePath(p, name),
    onEnd: () => {
      if (shell.isConnected) shell.replaceWith(row);
      row.focus();
      if (renderPending) renderTree();
    }
  });
}

// Right-click a row. Copying a relative path works everywhere; the rest acts
// on the machine projview runs on, so it's offered on local runs only.
function rowMenu(e, p, row) {
  e.preventDefault();
  const local = state.writable;
  const abs = absolutePath(p);
  const items = [
    ...(local ? [{ label: fileManagerLabel(), run: () => revealPath(p) }, { label: 'Rename', run: () => startRename(p) }, '-'] : []),
    { label: 'Copy Relative Path', run: () => copyPath(p) },
    ...(abs ? [{ label: 'Copy Absolute Path', run: () => copyPath(abs) }] : []),
    ...(local ? ['-', { label: 'Reindex…', run: () => reindexPath(p) }] : [])
  ];
  // from the keyboard (menu key, shift+F10) there's no pointer: open at the row
  let { clientX: x, clientY: y } = e;
  if (!x && !y) { const r = row.getBoundingClientRect(); x = r.left + 24; y = r.bottom; }
  openMenu(x, y, items, row);
}

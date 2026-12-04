/* clickable path breadcrumb at the top of the viewer */

import { $ } from './dom.js';
import { state } from './store.js';
import { revealDir } from './tree.js';
import { copyPath, editName, renamePath } from './fileops.js';
import { SVG_COPY } from './icons.js';

const breadcrumbEl = $('breadcrumb');
let shownPath = null;

// `exists` is false on the not-found page: no copy button for a path that isn't there.
export function renderBreadcrumb(p, exists = true) {
  // a live reload of the same file never wipes a name being typed (a disabled
  // box is a rename being saved - its re-render is for the new path anyway)
  if (p && p === shownPath && breadcrumbEl.querySelector('.rename-input:not(:disabled)')) return;
  shownPath = p;
  if (!p) { breadcrumbEl.hidden = true; return; }
  breadcrumbEl.hidden = false;
  const parts = p.split('/');
  const frag = document.createDocumentFragment();

  const root = document.createElement('span');
  root.className = 'crumb root';
  root.textContent = state.rootName;
  frag.appendChild(root);

  let acc = '';
  parts.forEach((seg, i) => {
    const sep = document.createElement('span');
    sep.className = 'crumb-sep';
    sep.textContent = '/';
    frag.appendChild(sep);

    acc = acc ? `${acc}/${seg}` : seg;
    const isFile = i === parts.length - 1;
    // the file's own name renames it on click - local runs, files that exist
    const renamable = isFile && exists && state.writable;
    const crumb = document.createElement(isFile && !renamable ? 'span' : 'button');
    crumb.className = 'crumb' + (isFile ? ' current' : ' dir') + (renamable ? ' renamable' : '');
    crumb.textContent = seg;
    if (!isFile) {
      const dirPath = acc;
      crumb.addEventListener('click', () => revealDir(dirPath));
    } else if (renamable) {
      crumb.title = 'rename';
      crumb.addEventListener('click', () => editName(crumb, {
        name: seg, className: 'crumb-input',
        commit: (name) => renamePath(p, name),
        onEnd: () => crumb.focus()
      }));
    }
    frag.appendChild(crumb);
  });
  if (exists) frag.appendChild(copyButton(p));
  breadcrumbEl.replaceChildren(frag);
}

// Copies the path relative to the served root, ready to paste into a terminal there.
function copyButton(p) {
  const btn = document.createElement('button');
  btn.className = 'crumb-copy';
  btn.title = 'copy relative path';
  btn.setAttribute('aria-label', 'copy relative path');
  btn.innerHTML = SVG_COPY;
  btn.addEventListener('click', () => copyPath(p));
  return btn;
}

/* clickable path breadcrumb at the top of the viewer */

import { $ } from './dom.js';
import { state } from './store.js';
import { revealDir } from './tree.js';
import { toast } from './toast.js';
import { copyText } from './clipboard.js';
import { SVG_COPY } from './icons.js';

const breadcrumbEl = $('breadcrumb');

// `exists` is false on the not-found page: no copy button for a path that isn't there.
export function renderBreadcrumb(p, exists = true) {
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
    const crumb = document.createElement(isFile ? 'span' : 'button');
    crumb.className = 'crumb' + (isFile ? ' current' : ' dir');
    crumb.textContent = seg;
    if (!isFile) {
      const dirPath = acc;
      crumb.addEventListener('click', () => revealDir(dirPath));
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
  btn.addEventListener('click', async () => {
    toast(await copyText(p) ? `copied ${p}` : 'could not copy - clipboard blocked');
  });
  return btn;
}

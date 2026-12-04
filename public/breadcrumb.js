/* clickable path breadcrumb at the top of the viewer */

import { $ } from './dom.js';
import { state } from './store.js';
import { revealDir } from './tree.js';
import { toast } from './toast.js';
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

// Copy synchronously first, inside the click: a hidden textarea + execCommand
// needs no permission or secure context. The async clipboard API is the
// backup - running it first could await a permission prompt long enough for
// the click's user activation to lapse, and then neither path would work.
async function copyText(text) {
  if (copyViaTextarea(text)) return true;
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

// select() moves focus into the textarea; put it back where it was afterwards
// so a keyboard user stays on the copy button.
function copyViaTextarea(text) {
  const prev = document.activeElement;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* unsupported */ }
  ta.remove();
  prev?.focus?.({ preventScroll: true });
  return ok;
}

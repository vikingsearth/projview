/* clickable path breadcrumb at the top of the viewer */

import { $ } from './dom.js';
import { state } from './store.js';
import { revealDir } from './tree.js';
import { toast } from './toast.js';

const SVG_COPY = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

const breadcrumbEl = $('breadcrumb');

export function renderBreadcrumb(p) {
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
  frag.appendChild(copyButton(p));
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

// The async clipboard API needs a secure context and permission; plain-http
// hosts and embedded browsers refuse it, so fall back to a hidden textarea.
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* unsupported */ }
  ta.remove();
  return ok;
}

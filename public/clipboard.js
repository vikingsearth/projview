/* copy text to the clipboard - shared by the breadcrumb and the tree menu */

// Copy synchronously first, inside the click: a hidden textarea + execCommand
// needs no permission or secure context. The async clipboard API is the
// backup - running it first could await a permission prompt long enough for
// the click's user activation to lapse, and then neither path would work.
export async function copyText(text) {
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

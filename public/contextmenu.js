/* a small right-click menu. openMenu(x, y, items, returnTo): items are
   { label, run } or '-' for a separator. Arrow keys move, Enter runs, Esc
   closes and puts focus back on `returnTo`. */

let menuEl = null;
let returnEl = null;

export function closeMenu(restoreFocus = false) {
  if (!menuEl) return;
  menuEl.remove();
  menuEl = null;
  document.removeEventListener('pointerdown', onOutside, true);
  document.removeEventListener('scroll', onScroll, true);
  window.removeEventListener('resize', onResize);
  window.removeEventListener('blur', onResize);
  if (restoreFocus) returnEl?.focus();
  returnEl = null;
}

const onOutside = (e) => { if (!menuEl?.contains(e.target)) closeMenu(); };
const onScroll = (e) => { if (!menuEl?.contains(e.target)) closeMenu(); };
const onResize = () => closeMenu();

export function openMenu(x, y, items, returnTo) {
  closeMenu();
  const menu = document.createElement('div');
  menu.className = 'ctx-menu';
  menu.setAttribute('role', 'menu');
  for (const item of items) {
    if (item === '-') {
      const sep = document.createElement('div');
      sep.className = 'ctx-sep';
      sep.setAttribute('role', 'separator');
      menu.appendChild(sep);
      continue;
    }
    const btn = document.createElement('button');
    btn.className = 'ctx-item';
    btn.setAttribute('role', 'menuitem');
    btn.textContent = item.label;
    // run inside the click: a copy needs the click's user activation
    btn.addEventListener('click', () => { closeMenu(); item.run(); });
    menu.appendChild(btn);
  }
  menu.addEventListener('keydown', onKey);
  menu.addEventListener('contextmenu', (e) => e.preventDefault());
  document.body.appendChild(menu);

  // keep it on screen: flip up / left near the edges
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, x + r.width > innerWidth - 4 ? x - r.width : x)}px`;
  menu.style.top = `${Math.max(4, y + r.height > innerHeight - 4 ? y - r.height : y)}px`;

  menuEl = menu;
  returnEl = returnTo || null;
  menu.querySelector('.ctx-item')?.focus();
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onResize);
  window.addEventListener('blur', onResize);
}

function onKey(e) {
  const items = [...menuEl.querySelectorAll('.ctx-item')];
  const i = items.indexOf(document.activeElement);
  const go = (n) => { e.preventDefault(); items[(n + items.length) % items.length]?.focus(); };
  e.stopPropagation();
  if (e.key === 'ArrowDown') go(i + 1);
  else if (e.key === 'ArrowUp') go(i < 0 ? items.length - 1 : i - 1);
  else if (e.key === 'Home') go(0);
  else if (e.key === 'End') go(items.length - 1);
  else if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
  else if (e.key === 'Tab') { e.preventDefault(); closeMenu(true); }
}

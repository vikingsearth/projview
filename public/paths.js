/* pure path helpers (no DOM) - importable by tests */

// Resolve an href relative to the directory of `fromFile` (both posix-style,
// repo-root-relative). Handles '.', '..', and bare names.
export function resolveRelative(fromFile, href) {
  const baseDir = fromFile && fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '';
  const parts = baseDir ? baseDir.split('/') : [];
  for (const seg of href.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

// Where `p` lands when `from` (a file, or a dir and everything under it) is
// renamed to `to`; null if the rename doesn't touch it. Mirrors the server's.
export function movedPath(p, from, to) {
  return p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : null;
}

// The part of a file name to preselect when renaming it: the stem, so typing
// replaces "notes" and keeps ".md". A dotfile or extensionless name selects all.
export function stemLength(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? dot : name.length;
}

import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js';
import { codeLang } from '../public/codetypes.js';

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const md = new MarkdownIt({
  html: true,
  linkify: true,
  typographer: true,
  highlight(code, lang) {
    if (lang && hljs.getLanguage(lang)) {
      try {
        return `<pre class="hljs"><code>${hljs.highlight(code, { language: lang }).value}</code></pre>`;
      } catch { /* fall through */ }
    }
    return `<pre class="hljs"><code>${escapeHtml(code)}</code></pre>`;
  }
});

// Intercept ```mermaid fences -> emit a div the client lib renders.
// Everything else keeps the default (highlighted) fence rendering.
const defaultFence = md.renderer.rules.fence.bind(md.renderer.rules);
md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const info = tokens[idx].info.trim().toLowerCase();
  if (info === 'mermaid') {
    return `<div class="mermaid">${escapeHtml(tokens[idx].content)}</div>\n`;
  }
  return defaultFence(tokens, idx, options, env, self);
};

// YAML frontmatter: a `---` line at the very top of the file, closed by a
// `---` or `...` line. A block rule, not a strip before render, so the parse
// that tags raw-view headings sees it too. Without it, the closing `---`
// under a line of text makes that text a setext heading. Not closed = not
// frontmatter, so the file renders as before. A leading BOM is allowed:
// markdown-it keeps it.
const FENCE_OPEN = /^\uFEFF?---[ \t]*$/;
const FENCE_CLOSE = /^(?:---|\.\.\.)[ \t]*$/;
const TOP_KEY = /^(?!-|#)\S[^:]*:(?:\s|$)/;

// A file can also start with a horizontal rule and have another one lower
// down. Take the block as frontmatter only if it reads as YAML: every line
// that starts at column 0 is a key, a comment or blank, and there is at least
// one key. An empty block is frontmatter too. A `# heading` reads as a YAML
// comment, so it does not count as a key.
function looksLikeYaml(lines) {
  let keys = 0;
  for (const l of lines) {
    if (!l.trim() || /^[ \t]/.test(l) || l.startsWith('#')) continue;
    if (!TOP_KEY.test(l)) return false;
    keys++;
  }
  return keys > 0 || lines.every((l) => !l.trim());
}

md.block.ruler.before('hr', 'front_matter', (state, startLine, endLine, silent) => {
  if (startLine !== 0 || state.parentType !== 'root') return false;
  const raw = (n) => state.src.slice(state.bMarks[n], state.eMarks[n]);
  if (!FENCE_OPEN.test(raw(0))) return false;
  let end = 1;
  while (end < endLine && !FENCE_CLOSE.test(raw(end))) end++;
  if (end >= endLine) return false;
  const lines = [];
  for (let n = 1; n < end; n++) lines.push(raw(n));
  if (!looksLikeYaml(lines)) return false;
  if (silent) return true;
  const token = state.push('front_matter', '', 0);
  token.content = state.getLines(1, end, 0, true);
  token.map = [0, end + 1];
  token.block = true;
  state.line = end + 1;
  return true;
});

// Shown exactly as written, as .yaml files are: highlighted, in a block that
// folds away. The summary counts the top-level keys. Large YAML is not
// highlighted, as in the code view. The client keeps the fold open or closed
// across renders (frontmatter.js).
md.renderer.rules.front_matter = (tokens, idx) => {
  const yaml = tokens[idx].content.replace(/\n$/, '');
  const keys = yaml.split('\n').filter((l) => TOP_KEY.test(l)).length;
  const label = keys === 0 ? '' : keys === 1 ? ' · 1 key' : ` · ${keys} keys`;
  const code = yaml.length <= HIGHLIGHT_LIMIT
    ? hljs.highlight(yaml, { language: 'yaml', ignoreIllegals: true }).value
    : escapeHtml(yaml);
  return `<details class="frontmatter" open><summary>frontmatter${label}</summary><pre class="hljs"><code>${code}</code></pre></details>\n`;
};

// kebab-case slug from heading text, stripped of punctuation.
function slugify(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '') || 'section';
}

// No leading \s*: it made a heading of many spaces quadratic (seconds of CPU per
// request). The whitespace before {#id} is trimmed after the match instead.
const EXPLICIT_ID = /\{#([\w-]+)\}\s*$/;
const stripExplicitId = (text) => text.replace(EXPLICIT_ID, '').trimEnd();

// Give every heading a stable id so #fragment links can target it.
// Honors an explicit trailing {#id}, otherwise slugs the heading text.
md.core.ruler.push('heading_anchors', (state) => {
  const used = Object.create(null);
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== 'heading_open') continue;
    const inline = tokens[i + 1];
    if (!inline || inline.type !== 'inline') continue;

    let id;
    const explicit = inline.content.match(EXPLICIT_ID);
    if (explicit) {
      id = explicit[1];
      inline.content = stripExplicitId(inline.content);
      // strip the visible {#id} from the rendered text token too
      const kids = inline.children || [];
      for (let j = kids.length - 1; j >= 0; j--) {
        if (kids[j].type === 'text' && EXPLICIT_ID.test(kids[j].content)) {
          kids[j].content = stripExplicitId(kids[j].content);
          break;
        }
      }
    } else {
      id = slugify(inline.content);
    }

    let unique = id;
    let n = 1;
    while (used[unique]) unique = `${id}-${n++}`;
    used[unique] = true;
    // prefix so heading ids can never collide with the app's own element ids
    // (e.g. a "## viewer" heading vs the <main id="viewer"> container)
    tokens[i].attrSet('id', `pv-${unique}`);
  }
});

// Raw HTML is allowed in markdown, but not the tags that act on the page
// itself: <meta http-equiv=refresh> navigates the viewer away, <base> re-points
// every link, <link> pulls in stylesheets or prefetches. The CSP stops script;
// this stops those. Looped, so a tag split around another (<me<meta>ta ...>)
// can't reassemble. Code spans and blocks are already escaped, so untouched.
const PAGE_TAGS = /<\/?(?:meta|base|link)\b[^>]*>?/gi;
function stripPageTags(html) {
  let prev;
  do { prev = html; html = html.replace(PAGE_TAGS, ''); } while (html !== prev);
  return html;
}

export function renderMarkdown(content) {
  return stripPageTags(md.render(content));
}

// A standalone .mmd file is one whole diagram.
export function renderMermaid(content) {
  return `<div class="mermaid">${escapeHtml(content)}</div>\n`;
}

// Re-indent JSON by walking its tokens rather than parse -> stringify, so the
// original literals survive untouched (big ints, 1.0, duplicate keys, key order).
// Assumes the input is already valid JSON (callers check with JSON.parse first).
export function formatJson(src, indent = 2) {
  const pad = (n) => '\n' + ' '.repeat(n * indent);
  let out = '';
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j;
    } else if (c === '{' || c === '[') {
      // keep empty containers compact: {} / []
      let j = i + 1;
      while (/\s/.test(src[j] || '')) j++;
      if (src[j] === (c === '{' ? '}' : ']')) { out += c + src[j]; i = j; continue; }
      out += c + pad(++depth);
    } else if (c === '}' || c === ']') {
      out += pad(--depth) + c;
    } else if (c === ',') {
      out += ',' + pad(depth);
    } else if (c === ':') {
      out += ': ';
    } else if (!/\s/.test(c)) {
      out += c;
    }
  }
  return out;
}

// Split highlight.js output into lines, closing + reopening any <span> that
// crosses a newline so each line is self-contained HTML.
function splitHighlightedLines(html) {
  const lines = [];
  const open = [];
  let cur = '';
  for (const m of html.matchAll(/<span[^>]*>|<\/span>|\n|[^<\n]+/g)) {
    const tok = m[0];
    if (tok === '\n') {
      lines.push(cur + '</span>'.repeat(open.length));
      cur = open.join('');
    } else {
      if (tok.startsWith('<span')) open.push(tok);
      else if (tok === '</span>') open.pop();
      cur += tok;
    }
  }
  lines.push(cur + '</span>'.repeat(open.length));
  return lines;
}

// A tab is 4 columns - the common editor default - here and in the CSS tab-size.
const leadingIndent = (line) => line.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length;

// The file's indent unit: the most common step between a line and a deeper next
// line. A mode, not a gcd, so one oddly indented line can't skew it. Default 2.
function indentStep(indents) {
  const counts = new Map();
  let prev = 0;
  for (const n of indents) {
    if (n === -1) continue;
    const d = n - prev;
    if (d >= 2 && d <= 8) counts.set(d, (counts.get(d) || 0) + 1);
    prev = n;
  }
  let best = 2, bestCount = 0;
  for (const [d, c] of counts) if (c > bestCount || (c === bestCount && d < best)) { best = d; bestCount = c; }
  return best;
}

// Big files skip syntax highlighting - hljs gets slow and nobody reads 2MB of JSON by colour.
const HIGHLIGHT_LIMIT = 2_000_000;
// Past this many lines only the head is rendered - the DOM, not the server, is the limit.
export const LINE_LIMIT = 50_000;

// A code view with line numbers and indent guides. Each line carries its
// indent depth (--i) so CSS can draw one guide per level (--step columns apart).
// lineAttrs: optional Map of line index -> extra attributes for that line's span.
// Other lines get an L<n> id, so app.js#L12 (GitHub's line-link form) lands there.
function renderCodeView(code, lang, note = '', lineAttrs = null) {
  let rawLines = code.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  if (rawLines.length > LINE_LIMIT) {
    note += notice(`showing the first ${LINE_LIMIT.toLocaleString('en')} of ${rawLines.length.toLocaleString('en')} lines`);
    rawLines = rawLines.slice(0, LINE_LIMIT);
  }
  const raw = rawLines.join('\n');
  const html = raw.length <= HIGHLIGHT_LIMIT && hljs.getLanguage(lang)
    ? hljs.highlight(raw, { language: lang, ignoreIllegals: true }).value
    : escapeHtml(raw);
  const lines = splitHighlightedLines(html);

  // blank lines borrow the shallower neighbour's indent so guides don't break
  const indents = rawLines.map((l) => (l.trim() ? leadingIndent(l) : -1));
  const step = indentStep(indents);
  const next = new Array(indents.length);
  for (let i = indents.length - 1, n = 0; i >= 0; i--) next[i] = n = indents[i] === -1 ? n : indents[i];
  for (let i = 0, prev = 0; i < indents.length; i++) {
    if (indents[i] === -1) indents[i] = Math.min(prev, next[i]);
    else prev = indents[i];
  }

  const body = lines
    .map((l, i) => `<span class="cl" style="--i:${indents[i]}"${lineAttrs?.get(i) || ` id="L${i + 1}"`}><span class="lc">${l}</span></span>`)
    .join('');
  return `${note}<pre class="hljs code-view" data-lang="${lang}" style="--step:${step}"><code>${body}</code></pre>\n`;
}

const notice = (msg) => `<div class="data-notice">${escapeHtml(msg)}</div>\n`;

// A file whose bytes aren't text (e.g. a .ts that is an MPEG-TS video segment).
export const renderBinary = () => notice('binary file - not shown');

// The text a JSON file is displayed as: re-indented when valid, as written when
// not (e.g. JSONC). Shared with the search index so snippet line numbers match
// the viewer's. A leading BOM is dropped - JSON.parse rejects it.
export function jsonDisplayText(content) {
  const src = content.replace(/^\uFEFF/, '');
  if (!src.trim()) return { text: '' };
  try {
    JSON.parse(src);
  } catch (err) {
    return { text: src, error: err.message };
  }
  return { text: formatJson(src) };
}

// JSON: pretty-printed when valid; shown as-is (with a note) when it isn't.
export function renderJson(content) {
  const { text, error } = jsonDisplayText(content);
  return renderCodeView(text, 'json', error ? notice(`not strict JSON, shown as-is - ${error}`) : '');
}

// YAML: indentation is meaning, so it's shown exactly as written (highlighted,
// with guides) rather than re-serialised - which would also choke on Helm templates.
export function renderYaml(content) {
  return renderCodeView(content, 'yaml');
}

// Code (cs, js, py, ...): its source exactly as written - highlighted, numbered,
// with indent guides. Never rendered: an .html file is shown, not run.
export function renderCode(name, content) {
  return renderCodeView(content, codeLang(name) || 'plaintext');
}

// The "raw" view of a markdown / mermaid file: its source in the code view
// (highlighted, numbered, with indent guides), exactly as written.
const SOURCE_LANG = { '.md': 'markdown', '.mmd': 'plaintext' };
export function renderSource(ext, content) {
  return renderCodeView(content, SOURCE_LANG[ext] || 'plaintext', '', ext === '.md' ? headingLines(content) : null);
}

// h1-h3 source lines of a markdown file, tagged with the same ids the rendered
// view gives its headings - so the outline and #fragment links work in raw too.
function headingLines(content) {
  const attrs = new Map();
  const tokens = md.parse(content, {});   // core rules run here, heading_anchors included
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type !== 'heading_open' || !t.map || !['h1', 'h2', 'h3'].includes(t.tag)) continue;
    const label = escapeHtml(tokens[i + 1]?.content || '').replace(/"/g, '&quot;');
    attrs.set(t.map[0], ` id="${t.attrGet('id')}" data-toc="${t.tag}" data-toc-label="${label}"`);
  }
  return attrs;
}

// `name` routes extensionless code files (.gitignore) that `ext` alone can't.
export function renderFile(ext, content, name = ext) {
  if (codeLang(name)) return renderCode(name, content);
  if (ext === '.mmd') return renderMermaid(content);
  if (ext === '.json') return renderJson(content);
  if (ext === '.yml' || ext === '.yaml') return renderYaml(content);
  return renderMarkdown(content);
}

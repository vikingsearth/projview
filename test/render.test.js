import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, renderMermaid, renderFile, formatJson, renderJson, renderYaml, LINE_LIMIT, renderSource, renderCode } from '../src/render.js';

test('headings get slug ids (pv- prefixed to avoid collisions)', () => {
  assert.match(renderMarkdown('# Hello World'), /<h1[^>]*id="pv-hello-world"/);
});

test('explicit {#id} wins and the literal is stripped from output', () => {
  const html = renderMarkdown('## Env Overrides {#env-overrides}');
  assert.match(html, /id="pv-env-overrides"/);
  assert.doesNotMatch(html, /\{#env-overrides\}/);
});

test('duplicate heading text yields deduped ids', () => {
  const html = renderMarkdown('# Same\n\n# Same');
  assert.match(html, /id="pv-same"/);
  assert.match(html, /id="pv-same-1"/);
});

test('```mermaid fence becomes a .mermaid div, not a <pre>', () => {
  const html = renderMarkdown('```mermaid\nflowchart TD\n  A-->B\n```');
  assert.match(html, /<div class="mermaid">/);
  assert.doesNotMatch(html, /<pre/);
});

test('non-mermaid fences still render as highlighted code', () => {
  assert.match(renderMarkdown('```js\nconst x = 1;\n```'), /<pre class="hljs"/);
});

test('renderMermaid wraps content and escapes angle brackets', () => {
  assert.match(renderMermaid('graph TD'), /^<div class="mermaid">/);
  assert.match(renderMermaid('A --> B'), /--&gt; B/);
});

test('renderFile routes .mmd to the mermaid wrapper', () => {
  assert.equal(renderFile('.mmd', 'graph TD'), renderMermaid('graph TD'));
});

test('formatJson re-indents without touching literals or strings', () => {
  const out = formatJson('{"a":[1,{}],"n":12345678901234567890,"s":"x,:{y","e":[]}');
  assert.equal(out, '{\n  "a": [\n    1,\n    {}\n  ],\n  "n": 12345678901234567890,\n  "s": "x,:{y",\n  "e": []\n}');
});

test('formatJson handles escaped quotes inside strings', () => {
  assert.equal(formatJson('{"q":"a\\"b,c"}'), '{\n  "q": "a\\"b,c"\n}');
});

test('renderJson pretty-prints valid JSON into a numbered code view', () => {
  const html = renderJson('{"a":{"b":1}}');
  assert.match(html, /<pre class="hljs code-view" data-lang="json"/);
  assert.equal((html.match(/class="cl"/g) || []).length, 5);   // one span per line
  assert.match(html, /style="--i:4"/);                          // "b" is two levels deep
  assert.doesNotMatch(html, /data-notice/);
});

test('renderJson shows invalid JSON as-is with a notice', () => {
  const html = renderJson('{ // jsonc\n "a": 1 }');
  assert.match(html, /class="data-notice">not strict JSON/);
  assert.match(html, /jsonc/);
});

test('renderYaml keeps the source indentation and detects the indent step', () => {
  const html = renderYaml('a:\n    b: 1\n    c:\n        - x\n');
  assert.match(html, /data-lang="yaml" style="--step:4"/);
  assert.match(html, /style="--i:8"/);
});

test('code view lines are self-contained when a span crosses a newline', () => {
  const html = renderYaml('k: |\n  one\n  two\n');
  const lines = html.replace(/<\/code><\/pre>\n$/, '').split('<span class="cl"').slice(1);
  assert.equal(lines.length, 3);
  for (const line of lines) {
    assert.equal(1 + (line.match(/<span/g) || []).length, (line.match(/<\/span>/g) || []).length);
  }
});

test('renderFile routes .json / .yml / .yaml to the code view', () => {
  for (const ext of ['.json', '.yml', '.yaml']) assert.match(renderFile(ext, '{}'), /code-view/);
});

test('renderJson pretty-prints valid JSON that starts with a BOM', () => {
  const html = renderJson('\uFEFF{"a":1}');
  assert.doesNotMatch(html, /data-notice/);
  assert.equal((html.match(/class="cl"/g) || []).length, 3);
});

test('indent step ignores a stray odd-indented line', () => {
  const yaml = 'a:\n    b:\n        c: 1\n    run: |\n       odd three-space line\n    d: 2\n';
  assert.match(renderYaml(yaml), /style="--step:4"/);
});

test('files past the line limit render only the head, with a notice', () => {
  const html = renderYaml(Array.from({ length: LINE_LIMIT + 5 }, (_, i) => `k${i}: v`).join('\n'));
  assert.equal((html.match(/class="cl"/g) || []).length, LINE_LIMIT);
  assert.match(html, /data-notice">showing the first 50,000 of 50,005 lines/);
});

test('renderSource shows markdown as numbered source, not rendered html', () => {
  const html = renderSource('.md', '# Title\n\n- item\n');
  assert.match(html, /data-lang="markdown"/);
  assert.equal((html.match(/class="cl"/g) || []).length, 3);
  assert.doesNotMatch(html, /<h1/);
});

test('renderSource shows mermaid as plain source, not a diagram div', () => {
  const html = renderSource('.mmd', 'flowchart LR\n  A --> B\n');
  assert.doesNotMatch(html, /class="mermaid"/);
  assert.match(html, /A --&gt; B/);
});

test('renderSource tags markdown h1-h3 lines with the rendered ids, for the outline', () => {
  const src = '# Title\n\ntext\n\n## Section One\n\n#### deep\n';
  const html = renderSource('.md', src);
  assert.match(html, /id="pv-title" data-toc="h1" data-toc-label="Title"/);
  assert.match(html, /id="pv-section-one" data-toc="h2" data-toc-label="Section One"/);
  assert.doesNotMatch(html, /data-toc="h4"/);
  // the same ids the rendered view uses, so #fragments land in both views
  assert.match(renderMarkdown(src), /id="pv-section-one"/);
});

test('renderCode shows code as highlighted, numbered source in its language', () => {
  const html = renderCode('Greeter.cs', 'class A\n{\n    int x;\n}\n');
  assert.match(html, /data-lang="csharp" style="--step:4"/);
  assert.equal((html.match(/class="cl"/g) || []).length, 4);
  assert.match(html, /hljs-keyword/);
});

test('renderCode never renders html - tags come out escaped', () => {
  const html = renderCode('page.html', '<script>alert(1)</script>\n<h1>hi</h1>\n');
  assert.match(html, /data-lang="xml"/);
  assert.doesNotMatch(html, /<script>|<h1>/);
  assert.match(html, /&lt;/);
});

test('renderFile routes code extensions to the code view', () => {
  for (const ext of ['.cs', '.css', '.html', '.js', '.ts', '.py']) assert.match(renderFile(ext, 'x'), /code-view/, ext);
  assert.match(renderFile('.TS', 'x'), /data-lang="typescript"/);
});

test('code view lines carry L<n> ids for #L line links', () => {
  const html = renderCode('a.js', 'one\ntwo\n');
  assert.match(html, /id="L1"/);
  assert.match(html, /id="L2"/);
});

test('raw markdown heading lines keep their heading id, not an L<n> id', () => {
  const html = renderSource('.md', '# Title\n\ntext\n');
  assert.doesNotMatch(html, /id="L1"/);
  assert.match(html, /id="L3"/);
});

test('a tab counts as 4 columns for indent guides', () => {
  assert.match(renderCode('a.go', 'func f() {\n\treturn\n}\n'), /style="--i:4"/);
});

test('php files highlight as php-template (html with php islands)', () => {
  assert.match(renderFile('.php', '<p><?php echo $x; ?></p>'), /data-lang="php-template"/);
});

test('a heading full of spaces renders fast (no quadratic {#id} match)', () => {
  const t = Date.now();
  renderMarkdown('# a' + ' '.repeat(120_000) + 'b');
  assert.ok(Date.now() - t < 1000, `took ${Date.now() - t}ms`);
  assert.match(renderMarkdown('## Title   {#custom-id}'), /<h2 id="pv-custom-id">Title<\/h2>/);
});

test('markdown can\'t carry tags that act on the page (meta refresh, base, link)', () => {
  const html = renderMarkdown('<meta http-equiv="refresh" content="0;url=https://evil.example/">\n\n<BASE href="https://evil.example/">\n\n<link rel=stylesheet href=//x>\n\n<me<meta>ta http-equiv=refresh>\n\n`<meta>` stays as code\n');
  assert.doesNotMatch(html, /<(meta|base|link)\b/i);
  assert.match(html, /<code>&lt;meta&gt;<\/code>/);
});

const FM = '---\ntitle: "Plan"\ntags:\n  - a\n  - b\ngenerated:\n  by: me\n---\n\n# Body\n';

test('frontmatter renders as a folding YAML block, not as body text', () => {
  const html = renderMarkdown(FM);
  assert.match(html, /^<details class="frontmatter" open><summary>frontmatter · 3 keys<\/summary><pre class="hljs">/);
  assert.match(html, /<h1[^>]*id="pv-body"/);
  assert.doesNotMatch(html, /<hr/);
  assert.doesNotMatch(html, /<h2/);   // the closing --- under text is not a setext heading
});

test('frontmatter keeps its YAML as written and escapes it', () => {
  const html = renderMarkdown('---\nnote: <b>x</b>\n...\ntext\n');
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(html, /frontmatter · 1 key</);
  assert.match(html, /<p>text<\/p>/);
});

test('a --- that is not closed, or not at the top, is not frontmatter', () => {
  assert.doesNotMatch(renderMarkdown('---\ntitle: x\n'), /frontmatter/);
  assert.doesNotMatch(renderMarkdown('intro\n\n---\na: b\n---\n'), /frontmatter/);
  assert.doesNotMatch(renderMarkdown('> ---\n> a: b\n> ---\n'), /frontmatter/);
});

test('the raw view outline ignores frontmatter and keeps heading lines right', () => {
  const html = renderSource('.md', FM);
  assert.equal((html.match(/data-toc=/g) || []).length, 1);
  assert.match(html, /<span class="cl"[^>]*id="pv-body" data-toc="h1"/);
  // the heading is source line 10, so lines 1-9 keep their L ids
  assert.match(html, /id="L9"/);
  assert.doesNotMatch(html, /id="L10"/);
});

test('a file that opens with a horizontal rule keeps its first section', () => {
  const html = renderMarkdown('---\n# Title\n\nSome text with a [link](a.md).\n\n---\n\nmore\n');
  assert.doesNotMatch(html, /frontmatter/);
  assert.match(html, /<h1[^>]*>Title<\/h1>/);
  assert.match(html, /<a href="a.md">link<\/a>/);
  // a list between two rules is markdown, not a YAML list
  assert.doesNotMatch(renderMarkdown('---\n- a\n- b\n---\n'), /frontmatter/);
});

test('frontmatter after a BOM, empty frontmatter, and comments in it', () => {
  assert.match(renderMarkdown('﻿---\na: 1\n---\n# x\n'), /frontmatter · 1 key</);
  assert.match(renderMarkdown('---\n---\n# x\n'), /<summary>frontmatter<\/summary>/);
  assert.match(renderMarkdown('---\n# about\ntitle: x\ndesc: |\n  line: one\n---\n'), /frontmatter · 2 keys</);
});

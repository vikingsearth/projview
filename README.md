# projview

a fast, zero-config local viewer for **markdown** + **mermaid** files. run it in
any directory, get a quiet localhost view - light or dark, following your OS - of
every `.md` / `.mmd` (plus `.json` / `.yaml`, and code files as read-only source) under it: rendered diagrams, search,
live reload. close it and nothing's left behind.

that's the product. point it at a docs folder, read comfortably, ctrl-c, gone.

## install

```bash
npm i -g projview     # global CLI
# or run without installing:
npx projview
```

## usage

```bash
# try it on the bundled sample docs (no setup needed)
projview --demo

# from the directory you want to browse
projview

# or point it somewhere
projview ./docs --port 5000
projview /path/to/notes --no-open
```

## what you get

| | |
| --- | --- |
| tree nav | every `.md` / `.mmd` / `.json` / `.yml` / `.yaml` and code file under the root, dot-dirs like `.github` / `.vscode` / `.claude` included (skips `node_modules`, `dist`, `.git`, tool caches, credential dirs like `.ssh` / `.aws`, lockfiles) |
| rendering | markdown + syntax-highlighted code + **mermaid diagrams** (with pan/zoom) |
| data files | JSON pretty-printed (literals kept exact), YAML shown as written - both with line numbers + indent guides |
| code files | `.cs` `.js` `.ts` `.py` `.html` `.css` `.go` `.java` `.sql` `.sh` and more - shown as highlighted source, never rendered (an `.html` file is not run) and never editable; minified `*.min.*` bundles are skipped. Dotfiles like `.gitignore` / `.editorconfig` show too; `.env` / `.npmrc` never do. On an exposed host, code and dot-dirs aren't served at all |
| search | `⌘K` palette - fuzzy filenames + full-text content with line snippets |
| in-file find | `⌘⇧K` (or `tab` in the palette) searches just the open page; every match is highlighted, `↵` / `⇧↵` step through them, `esc` clears. the browser's own `⌘F` is left alone |
| live reload | edit a file, the browser updates |
| source editor | `edit` (or press `e`) opens the raw text beside a live preview; `⌘S` saves to disk. local runs only - read-only when exposed on a network |
| history | the last 5 earlier versions of each file - from any change, not just projview's editor - to view and restore. kept until projview stops, or across runs with `--persist` |
| file actions | right-click a tree row: open in Finder / File Explorer, rename, copy relative or absolute path, reindex. double-click a row, or click the file name in the breadcrumb, to rename in place - comments and history follow the file. the breadcrumb's copy icon copies the relative path. local runs only, except copying a relative path |
| ephemeral | in-memory by default; nothing written to disk, nothing left behind |

see [samples/architecture.md](samples/architecture.md) for a mermaid demo.

---

## beyond viewing (optional)

the viewer is the point - everything below is opt-in and entirely ignorable.

### machine interface

subcommands that print JSON to stdout and exit (no server, no browser), if a
script or agent wants to query the same docs:

```bash
projview search "<query>" [path]   # ranked: filename matches + in-content hits w/ line snippets
projview tree [path]               # the file tree as JSON
projview comment add <file> "…"    # leave a comment (--heading <id> to anchor a section)
projview comments [file]           # list comments as JSON
projview usage [path]              # views + searches recorded by the viewer
```

```jsonc
// projview search "live reload"
{ "query": "live reload",
  "files":   [ /* fuzzy filename matches: {path, name, score} */ ],
  "content": [ { "path": "reference/api.md", "count": 4,
                 "snippets": [ { "line": 68, "text": "### live reload" } ] } ] }
```

### comments

notes on a whole file, a heading, or a selected passage - from the viewer (the
💬 button) or the CLI / HTTP API. text comments **re-anchor** as the doc changes
and flag themselves *orphaned* only if the quoted text truly disappears. they
need a persistent store to survive a restart; writes are **localhost-only** (an
exposed instance is read-only).

### persistence

by default the index is in-memory. opt in for a faster warm start, persistent
comments, or a queryable store:

```bash
projview docs --persist                                # sqlite cache in ~/.projview/cache
projview docs --store-url "sqlite:///tmp/docs.sqlite"  # a sqlite file you choose
projview docs --store-url "$DATABASE_URL"              # your own postgres (needs `pg`)
```

| backend | how |
| --- | --- |
| `memory` (default) | _(nothing)_ - ephemeral |
| `lite` (sqlite) | `--persist` |
| `superlite` (JSON) | `--store superlite --persist` |
| `custom` (sqlite/postgres URL) | `--store-url <url>` (or `DATABASE_URL`) |

on re-run it reloads the cache and only re-reads files whose mtime changed.
connection strings come from env/`~/.projview` - never commit credentials.

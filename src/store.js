/* pluggable persistence for the index, comments + usage.
 *
 * A Store persists three things so a re-spawn can warm-start and so comments /
 * usage survive a session:
 *   entries  - indexed files { path, name, ext, mtime, content }
 *   comments - notes on a file or a portion of it (see anchor model below)
 *   events   - usage signals { ts, type, file?, query?, count? }
 *   versions - earlier text of a file { id, file, mtime, replacedAt, content },
 *              newest VERSION_LIMIT kept per file (older ones are pruned)
 *
 * Backends:
 *   memory    - no disk persistence (ephemeral default; lives only this session)
 *   superlite - a JSON file
 *   lite      - sqlite via node:sqlite (built-in)
 *   custom    - a connection URL: sqlite://<file> or postgres://<...> (lazy `pg`)
 *
 * A comment's `anchor` is one of:
 *   { type: 'file' }                                  whole document
 *   { type: 'heading', id }                           a section (stable pv- id)
 *   { type: 'text', exact, prefix, suffix, section }  a quoted range (re-anchored
 *                                                      client-side; see 3c)
 * Everything above the store stays storage-agnostic.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';

// node:sqlite is flagged "experimental" and emits a noisy warning on use; we
// opted into it deliberately, so quiet just that one notice (others pass through).
const _emitWarning = process.emitWarning.bind(process);
process.emitWarning = (warning, ...rest) => {
  if (typeof warning === 'string' && warning.includes('SQLite is an experimental feature')) return;
  return _emitWarning(warning, ...rest);
};

const HOME = path.join(os.homedir(), '.projview');
const CACHE_DIR = path.join(HOME, 'cache');         // retained (--persist)
const EPHEMERAL_DIR = path.join(HOME, 'ephemeral'); // cleaned up on close
const CONFIG_FILE = path.join(HOME, 'config.json'); // default flags

const keyFor = (root) => createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 16);
const ensureDir = (d) => fs.mkdirSync(d, { recursive: true });
const redact = (url) => url.replace(/\/\/[^@/]*@/, '//***@');   // hide creds in logs

// Best-effort identity for comment authorship: git user.name, else OS username.
export function gitOrOsUser() {
  try { const n = execSync('git config user.name', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); if (n) return n; } catch { /* no git / no user.name */ }
  try { return os.userInfo().username || null; } catch { return null; }
}

// Normalize loose input into a full comment / event record (defaults + ids).
const newComment = (c) => ({
  id: c.id || randomUUID(),
  file: c.file,
  anchor: c.anchor || { type: 'file' },
  body: c.body,
  author: c.author ?? null,
  createdAt: c.createdAt || Date.now(),
  resolved: !!c.resolved
});
const newEvent = (e) => ({
  id: randomUUID(),
  ts: e.ts || Date.now(),
  type: e.type,
  file: e.file ?? null,
  query: e.query ?? null,
  count: e.count ?? null
});

// How many earlier versions of each file are kept.
export const VERSION_LIMIT = 5;
const newVersion = (v) => ({
  id: randomUUID(),
  file: v.file,
  mtime: v.mtime ?? null,          // when this text was written (its file mtime)
  replacedAt: v.replacedAt || Date.now(),
  content: v.content
});
// Where `file` lands when `from` (a file, or a dir and everything under it) is
// renamed to `to`; null if the rename doesn't touch it.
export const movedPath = (file, from, to) =>
  file === from ? to : file.startsWith(from + '/') ? to + file.slice(from.length) : null;
// SQL substr counts characters; JS .length counts UTF-16 units (an emoji is 2)
const charLength = (s) => [...s].length;

const versionMeta = ({ id, file, mtime, replacedAt, content }) => ({ id, file, mtime, replacedAt, size: Buffer.byteLength(content) });

// Aggregate raw events into something a human / agent can read at a glance.
function summarizeEvents(events) {
  const byType = {};
  const fileCounts = {};
  const searches = [];
  for (const e of events) {
    byType[e.type] = (byType[e.type] || 0) + 1;
    if (e.file) fileCounts[e.file] = (fileCounts[e.file] || 0) + 1;
    if (e.type === 'search' && e.query) searches.push(e.query);
  }
  const topFiles = Object.entries(fileCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([file, count]) => ({ file, count }));
  return { total: events.length, byType, topFiles, recentSearches: searches.slice(-10).reverse() };
}

function readConfigFile() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { return {}; }
}

// Resolve store config: CLI flags > env > ~/.projview/config.json > defaults.
export function resolveStoreConfig(flags = {}) {
  const env = process.env;
  const file = readConfigFile();
  const pick = (...vals) => vals.find((v) => v !== undefined);

  const url = pick(flags.storeUrl, env.PROJVIEW_STORE_URL, env.DATABASE_URL, file.storeUrl);
  const persist = pick(
    flags.persist,
    ['1', 'true'].includes(env.PROJVIEW_PERSIST) ? true : undefined,
    file.persist
  ) || false;
  let kind = pick(flags.store, env.PROJVIEW_STORE, file.store);
  if (!kind) kind = url ? 'custom' : persist ? 'lite' : 'memory';
  return { kind, url, persist };
}

export function createStore(config, root) {
  const cfg = config || { kind: 'memory' };
  switch (cfg.kind) {
    case 'memory': return memoryStore();
    case 'superlite': return superliteStore(root, cfg.persist);
    case 'lite': return sqliteAt(fileFor(root, cfg.persist, 'sqlite'), { cleanup: !cfg.persist });
    case 'custom': return customStore(cfg.url);
    default: throw new Error(`unknown store kind: ${cfg.kind}`);
  }
}

// True when a store keeps comments/usage across restarts. The CLI/server warn
// when it's false so a comment isn't silently lost on exit.
export function isPersistent(config) {
  const cfg = config || { kind: 'memory' };
  if (cfg.kind === 'memory') return false;
  if (cfg.kind === 'custom') return true;             // the user's own DB
  return !!cfg.persist;                                // superlite/lite: only with --persist
}

function fileFor(root, persist, ext) {
  const dir = persist ? CACHE_DIR : EPHEMERAL_DIR;
  ensureDir(dir);
  return path.join(dir, `${keyFor(root)}.${ext}`);
}

/* ---------- shared in-memory comment/event layer (memory + superlite) ---------- */

// Holds comments + events in memory; calls flush() after each mutation so a
// disk-backed wrapper (superlite) can persist. memory passes a no-op flush.
// Versions get their own flush: they're large, and shouldn't be rewritten on
// every page view or search event.
function inMemoryDocs(flush = async () => {}, flushVersions = flush) {
  const comments = new Map();   // id -> comment
  const events = [];            // append-only (stable ref - never reassigned)
  const versions = [];          // oldest first (stable ref - pruned in place)
  return {
    comments,
    events,
    versions,
    async addVersion(v) {
      const version = newVersion(v);
      versions.push(version);
      const mine = versions.filter((x) => x.file === version.file);
      for (const old of mine.slice(0, Math.max(0, mine.length - VERSION_LIMIT))) versions.splice(versions.indexOf(old), 1);
      await flushVersions();
      return versionMeta(version);
    },
    async listVersions(file) {
      return versions.filter((x) => x.file === file).reverse().map(versionMeta);
    },
    async getVersion(id) {
      return versions.find((x) => x.id === id) || null;
    },
    async addComment(c) {
      const comment = newComment(c);
      comments.set(comment.id, comment);
      await flush();
      return comment;
    },
    async listComments(file) {
      const all = [...comments.values()].sort((a, b) => a.createdAt - b.createdAt);
      return file ? all.filter((c) => c.file === file) : all;
    },
    async updateComment(id, patch) {
      const c = comments.get(id);
      if (!c) return null;
      Object.assign(c, patch, { id: c.id });   // id is immutable
      await flush();
      return c;
    },
    async deleteComment(id) {
      const ok = comments.delete(id);
      await flush();
      return ok;
    },
    async recordEvent(e) {
      events.push(newEvent(e));
      await flush();
    },
    async usageStats() { return summarizeEvents(events); },
    // a rename carries the file's comments and history with it
    async renamePath(from, to) {
      let c = 0, v = 0;
      for (const x of comments.values()) { const n = movedPath(x.file, from, to); if (n) { x.file = n; c++; } }
      for (const x of versions) { const n = movedPath(x.file, from, to); if (n) { x.file = n; v++; } }
      if (c) await flush();
      if (v) await flushVersions();
    }
  };
}

/* ---------- backends ---------- */

function memoryStore() {
  const docs = inMemoryDocs();
  return {
    kind: 'memory',
    async load() { return null; },
    async save() {},
    async update() {},
    async remove() {},
    addComment: docs.addComment,
    listComments: docs.listComments,
    updateComment: docs.updateComment,
    deleteComment: docs.deleteComment,
    recordEvent: docs.recordEvent,
    usageStats: docs.usageStats,
    addVersion: docs.addVersion,
    listVersions: docs.listVersions,
    getVersion: docs.getVersion,
    renamePath: docs.renamePath,
    async close() {},
    describe() { return 'in-memory (ephemeral - nothing persisted)'; }
  };
}

function superliteStore(root, persist) {
  const file = fileFor(root, persist, 'json');
  const versionsFile = file.replace(/\.json$/, '.versions.json');   // big, so written only when versions change
  // the index (every file's text - hundreds of MB in a code repo) lives in its
  // own file, so a view or search event doesn't rewrite it. One JSON line per
  // entry: a single JSON.stringify of it all can pass V8's max string length.
  const entriesFile = file.replace(/\.json$/, '.entries.jsonl');
  const entries = new Map();   // path -> entry
  let loaded = false;
  // Each of this store's files has its own write queue, and a write lands by
  // writing a temp file then renaming it over the old one: two flushes of a
  // file never interleave, and a crash mid-write leaves the previous file whole
  // - a half-written JSON file used to read back as "no comments at all". One
  // queue per file, so a view event never waits behind a full index rewrite.
  const chains = new Map();   // file -> its latest queued write
  const queued = (target, fn) => {
    const next = (chains.get(target) || Promise.resolve()).then(() => fn(), () => fn());
    chains.set(target, next);
    return next;
  };
  const settled = () => Promise.all([...chains.values()].map((w) => w.catch(() => {})));
  const atomic = async (target, writeTo) => {
    const tmp = `${target}.${process.pid}.tmp`;
    await writeTo(tmp);
    await fsp.rename(tmp, target);
  };
  const flush = () => queued(file, () => atomic(file, (tmp) => fsp.writeFile(tmp, JSON.stringify({
    builtAt: Date.now(),
    comments: [...docs.comments.values()],
    events: docs.events
  }))));
  // an index rewrite that hasn't started yet already covers any later change -
  // it writes the Map as it is when it runs - so changes in a burst share one
  let entriesPending = null;
  const flushEntries = () => (entriesPending ??= queued(entriesFile, () => { entriesPending = null; return atomic(entriesFile, async (tmp) => {
    const fh = await fsp.open(tmp, 'w');
    try {
      let chunk = '';
      for (const e of entries.values()) {
        chunk += JSON.stringify(e) + '\n';
        if (chunk.length > 1_000_000) { await fh.write(chunk); chunk = ''; }
      }
      if (chunk) await fh.write(chunk);
    } finally { await fh.close(); }
  }); }));
  const flushVersions = () => queued(versionsFile, () => atomic(versionsFile, (tmp) => fsp.writeFile(tmp, JSON.stringify(docs.versions))));
  const docs = inMemoryDocs(() => (loaded ? flush() : Promise.resolve()), () => (loaded ? flushVersions() : Promise.resolve()));
  // memoised: concurrent first calls share one load instead of each reading
  // the files and appending their comments, events and versions again
  let loading = null;
  const ensure = () => (loading ??= load());
  const load = async () => {
    try {
      const d = JSON.parse(await fsp.readFile(file, 'utf8'));
      for (const e of d.entries || []) entries.set(e.path, e);   // files written before the split
      for (const c of d.comments || []) docs.comments.set(c.id, c);
      for (const ev of d.events || []) docs.events.push(ev);
    } catch { /* fresh */ }
    try {
      for (const line of (await fsp.readFile(entriesFile, 'utf8')).split('\n')) {
        if (line) { const e = JSON.parse(line); entries.set(e.path, e); }
      }
    } catch { /* not indexed yet */ }
    try {
      for (const v of JSON.parse(await fsp.readFile(versionsFile, 'utf8'))) docs.versions.push(v);
    } catch { /* no history yet */ }
    loaded = true;
  };
  return {
    kind: 'superlite',
    file,
    versionsFile,
    entriesFile,
    async load() { await ensure(); return entries.size ? { entries: [...entries.values()] } : null; },
    async save(es) { await ensure(); entries.clear(); for (const e of es) entries.set(e.path, e); await flushEntries(); },
    async update(entry) { await ensure(); entries.set(entry.path, entry); await flushEntries(); },
    async remove(p) { await ensure(); entries.delete(p); await flushEntries(); },
    async addComment(c) { await ensure(); return docs.addComment(c); },
    async listComments(f) { await ensure(); return docs.listComments(f); },
    async updateComment(id, patch) { await ensure(); return docs.updateComment(id, patch); },
    async deleteComment(id) { await ensure(); return docs.deleteComment(id); },
    async recordEvent(e) { await ensure(); return docs.recordEvent(e); },
    async usageStats() { await ensure(); return docs.usageStats(); },
    async addVersion(v) { await ensure(); return docs.addVersion(v); },
    async listVersions(f) { await ensure(); return docs.listVersions(f); },
    async getVersion(id) { await ensure(); return docs.getVersion(id); },
    async renamePath(from, to) { await ensure(); return docs.renamePath(from, to); },
    async close({ keep } = {}) {
      await settled();   // the last change lands before exit, persisted or not
      if (!persist && !keep) {
        for (const f of [file, versionsFile, entriesFile]) { try { await fsp.unlink(f); } catch { /* gone */ } }
      }
    },
    describe() { return `superlite/json (${persist ? 'persisted' : 'ephemeral'}) ${file}`; }
  };
}

// sqlite-backed store at an explicit file. cleanup=true removes the file on close.
function sqliteAt(file, { cleanup }) {
  let db = null;
  const toComment = (r) => ({
    id: r.id, file: r.file, anchor: JSON.parse(r.anchor || '{"type":"file"}'),
    body: r.body, author: r.author, createdAt: r.createdAt, resolved: !!r.resolved
  });
  const open = async () => {
    if (db) return db;
    const { DatabaseSync } = await import('node:sqlite');
    db = new DatabaseSync(file);
    db.exec('CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, name TEXT, ext TEXT, mtime REAL, content TEXT)');
    db.exec('CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, file TEXT, anchor TEXT, body TEXT, author TEXT, createdAt REAL, resolved INTEGER)');
    db.exec('CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, ts REAL, type TEXT, file TEXT, query TEXT, count INTEGER)');
    db.exec('CREATE TABLE IF NOT EXISTS versions (id TEXT PRIMARY KEY, file TEXT, mtime REAL, replacedAt REAL, content TEXT)');
    return db;
  };
  const writeComment = (d, c) => d
    .prepare('INSERT OR REPLACE INTO comments (id, file, anchor, body, author, createdAt, resolved) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(c.id, c.file, JSON.stringify(c.anchor), c.body, c.author, c.createdAt, c.resolved ? 1 : 0);
  return {
    kind: 'lite',
    file,
    async load() {
      const d = await open();
      const rows = d.prepare('SELECT path, name, ext, mtime, content FROM files').all();
      return rows.length ? { entries: rows } : null;
    },
    async save(entries) {
      const d = await open();
      d.exec('BEGIN');
      d.exec('DELETE FROM files');
      const ins = d.prepare('INSERT OR REPLACE INTO files (path, name, ext, mtime, content) VALUES (?, ?, ?, ?, ?)');
      for (const e of entries) ins.run(e.path, e.name, e.ext, e.mtime, e.content);
      d.exec('COMMIT');
    },
    async update(entry) {
      const d = await open();
      d.prepare('INSERT OR REPLACE INTO files (path, name, ext, mtime, content) VALUES (?, ?, ?, ?, ?)')
        .run(entry.path, entry.name, entry.ext, entry.mtime, entry.content);
    },
    async remove(p) {
      const d = await open();
      d.prepare('DELETE FROM files WHERE path = ?').run(p);
    },
    async addComment(c) {
      const d = await open();
      const comment = newComment(c);
      writeComment(d, comment);
      return comment;
    },
    async listComments(file) {
      const d = await open();
      const rows = file
        ? d.prepare('SELECT * FROM comments WHERE file = ? ORDER BY createdAt').all(file)
        : d.prepare('SELECT * FROM comments ORDER BY createdAt').all();
      return rows.map(toComment);
    },
    async updateComment(id, patch) {
      const d = await open();
      const row = d.prepare('SELECT * FROM comments WHERE id = ?').get(id);
      if (!row) return null;
      const c = { ...toComment(row), ...patch, id };
      writeComment(d, c);
      return c;
    },
    async deleteComment(id) {
      const d = await open();
      return d.prepare('DELETE FROM comments WHERE id = ?').run(id).changes > 0;
    },
    async recordEvent(e) {
      const d = await open();
      const ev = newEvent(e);
      d.prepare('INSERT INTO events (id, ts, type, file, query, count) VALUES (?, ?, ?, ?, ?, ?)')
        .run(ev.id, ev.ts, ev.type, ev.file, ev.query, ev.count);
    },
    async usageStats() {
      const d = await open();
      return summarizeEvents(d.prepare('SELECT type, file, query FROM events').all());
    },
    async addVersion(v) {
      const d = await open();
      const version = newVersion(v);
      d.prepare('INSERT INTO versions (id, file, mtime, replacedAt, content) VALUES (?, ?, ?, ?, ?)')
        .run(version.id, version.file, version.mtime, version.replacedAt, version.content);
      d.prepare('DELETE FROM versions WHERE file = ? AND id NOT IN (SELECT id FROM versions WHERE file = ? ORDER BY replacedAt DESC LIMIT ?)')
        .run(version.file, version.file, VERSION_LIMIT);
      return versionMeta(version);
    },
    async listVersions(file) {
      const d = await open();
      return d.prepare('SELECT * FROM versions WHERE file = ? ORDER BY replacedAt DESC').all(file).map(versionMeta);
    },
    async getVersion(id) {
      const d = await open();
      return d.prepare('SELECT * FROM versions WHERE id = ?').get(id) || null;
    },
    // the file itself, then anything under it as a dir - prefix-compared, since
    // LIKE would read a % or _ in a file name as a wildcard
    async renamePath(from, to) {
      const d = await open();
      const n = charLength(from) + 1;
      for (const t of ['comments', 'versions']) {
        d.prepare(`UPDATE ${t} SET file = ? WHERE file = ?`).run(to, from);
        d.prepare(`UPDATE ${t} SET file = ? || substr(file, ?) WHERE substr(file, 1, ?) = ?`).run(to, n, n, from + '/');
      }
    },
    async close({ keep } = {}) {
      if (db) { db.close(); db = null; }
      if (cleanup && !keep) { try { await fsp.unlink(file); } catch { /* gone */ } }
    },
    describe() { return `lite/sqlite (${cleanup ? 'ephemeral' : 'persisted'}) ${file}`; }
  };
}

// custom: a connection URL the user supplies (--store-url / DATABASE_URL).
function customStore(url) {
  if (!url) throw new Error('custom store needs a connection URL (--store-url or DATABASE_URL)');
  let proto;
  try { proto = new URL(url).protocol.replace(':', ''); } catch { throw new Error(`invalid store URL: ${url}`); }

  if (proto === 'sqlite' || proto === 'file') {
    const f = url.replace(/^sqlite:\/\/|^file:\/\/|^sqlite:/, '') || ':memory:';
    return sqliteAt(path.resolve(f), { cleanup: false });   // the user's own file - never delete
  }
  if (proto === 'postgres' || proto === 'postgresql') return postgresStore(url);
  throw new Error(`unsupported store URL scheme "${proto}://" - use sqlite:// or postgres://`);
}

function postgresStore(url) {
  let client = null;
  const toComment = (r) => ({
    id: r.id, file: r.file,
    anchor: typeof r.anchor === 'string' ? JSON.parse(r.anchor) : (r.anchor || { type: 'file' }),
    body: r.body, author: r.author, createdAt: Number(r.createdat), resolved: !!r.resolved
  });
  const open = async () => {
    if (client) return client;
    let pg;
    try { pg = (await import('pg')).default; }
    catch { throw new Error('the postgres store needs the "pg" package - run: npm i pg'); }
    client = new pg.Client({ connectionString: url });
    await client.connect();
    await client.query('CREATE TABLE IF NOT EXISTS projview_files (path TEXT PRIMARY KEY, name TEXT, ext TEXT, mtime DOUBLE PRECISION, content TEXT)');
    await client.query('CREATE TABLE IF NOT EXISTS projview_comments (id TEXT PRIMARY KEY, file TEXT, anchor TEXT, body TEXT, author TEXT, createdat DOUBLE PRECISION, resolved BOOLEAN)');
    await client.query('CREATE TABLE IF NOT EXISTS projview_events (id TEXT PRIMARY KEY, ts DOUBLE PRECISION, type TEXT, file TEXT, query TEXT, count INTEGER)');
    await client.query('CREATE TABLE IF NOT EXISTS projview_versions (id TEXT PRIMARY KEY, file TEXT, mtime DOUBLE PRECISION, replacedat DOUBLE PRECISION, content TEXT)');
    return client;
  };
  // postgres folds unquoted identifiers to lower case
  const toVersion = (r) => ({ id: r.id, file: r.file, mtime: r.mtime == null ? null : Number(r.mtime), replacedAt: Number(r.replacedat), content: r.content });
  const writeComment = (c) => client.query(
    'INSERT INTO projview_comments (id, file, anchor, body, author, createdat, resolved) VALUES ($1, $2, $3, $4, $5, $6, $7)' +
      ' ON CONFLICT (id) DO UPDATE SET file = $2, anchor = $3, body = $4, author = $5, createdat = $6, resolved = $7',
    [c.id, c.file, JSON.stringify(c.anchor), c.body, c.author, c.createdAt, c.resolved]
  );
  return {
    kind: 'custom',
    async load() {
      const c = await open();
      const { rows } = await c.query('SELECT path, name, ext, mtime, content FROM projview_files');
      return rows.length ? { entries: rows } : null;
    },
    async save(entries) {
      const c = await open();
      await c.query('BEGIN');
      await c.query('DELETE FROM projview_files');
      for (const e of entries) {
        await c.query(
          'INSERT INTO projview_files (path, name, ext, mtime, content) VALUES ($1, $2, $3, $4, $5)' +
            ' ON CONFLICT (path) DO UPDATE SET name = $2, ext = $3, mtime = $4, content = $5',
          [e.path, e.name, e.ext, e.mtime, e.content]
        );
      }
      await c.query('COMMIT');
    },
    async update(entry) {
      const c = await open();
      await c.query(
        'INSERT INTO projview_files (path, name, ext, mtime, content) VALUES ($1, $2, $3, $4, $5)' +
          ' ON CONFLICT (path) DO UPDATE SET name = $2, ext = $3, mtime = $4, content = $5',
        [entry.path, entry.name, entry.ext, entry.mtime, entry.content]
      );
    },
    async remove(p) {
      const c = await open();
      await c.query('DELETE FROM projview_files WHERE path = $1', [p]);
    },
    async addComment(c) {
      await open();
      const comment = newComment(c);
      await writeComment(comment);
      return comment;
    },
    async listComments(file) {
      const c = await open();
      const { rows } = file
        ? await c.query('SELECT * FROM projview_comments WHERE file = $1 ORDER BY createdat', [file])
        : await c.query('SELECT * FROM projview_comments ORDER BY createdat');
      return rows.map(toComment);
    },
    async updateComment(id, patch) {
      const c = await open();
      const { rows } = await c.query('SELECT * FROM projview_comments WHERE id = $1', [id]);
      if (!rows.length) return null;
      const merged = { ...toComment(rows[0]), ...patch, id };
      await writeComment(merged);
      return merged;
    },
    async deleteComment(id) {
      const c = await open();
      return (await c.query('DELETE FROM projview_comments WHERE id = $1', [id])).rowCount > 0;
    },
    async recordEvent(e) {
      const c = await open();
      const ev = newEvent(e);
      await c.query('INSERT INTO projview_events (id, ts, type, file, query, count) VALUES ($1, $2, $3, $4, $5, $6)',
        [ev.id, ev.ts, ev.type, ev.file, ev.query, ev.count]);
    },
    async usageStats() {
      const c = await open();
      const { rows } = await c.query('SELECT type, file, query FROM projview_events');
      return summarizeEvents(rows);
    },
    async addVersion(v) {
      const c = await open();
      const version = newVersion(v);
      await c.query('INSERT INTO projview_versions (id, file, mtime, replacedat, content) VALUES ($1, $2, $3, $4, $5)',
        [version.id, version.file, version.mtime, version.replacedAt, version.content]);
      await c.query('DELETE FROM projview_versions WHERE file = $1 AND id NOT IN (SELECT id FROM projview_versions WHERE file = $1 ORDER BY replacedat DESC LIMIT $2)',
        [version.file, VERSION_LIMIT]);
      return versionMeta(version);
    },
    async listVersions(file) {
      const c = await open();
      const { rows } = await c.query('SELECT * FROM projview_versions WHERE file = $1 ORDER BY replacedat DESC', [file]);
      return rows.map((r) => versionMeta(toVersion(r)));
    },
    async getVersion(id) {
      const c = await open();
      const { rows } = await c.query('SELECT * FROM projview_versions WHERE id = $1', [id]);
      return rows.length ? toVersion(rows[0]) : null;
    },
    async renamePath(from, to) {
      const c = await open();
      const n = charLength(from) + 1;
      for (const t of ['projview_comments', 'projview_versions']) {
        await c.query(`UPDATE ${t} SET file = $1 WHERE file = $2`, [to, from]);
        await c.query(`UPDATE ${t} SET file = $1 || substr(file, $2::int) WHERE substr(file, 1, $3::int) = $4`, [to, n, n, from + '/']);
      }
    },
    async close() { if (client) { await client.end(); client = null; } },   // never drop the user's tables
    describe() { return `custom/postgres ${redact(url)}`; }
  };
}

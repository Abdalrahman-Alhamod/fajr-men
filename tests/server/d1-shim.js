// A small stand-in for a Cloudflare D1 binding over node:sqlite, for tests and the dev server.
// Covers only what server/src/handler.js uses: prepare().bind().first()/all()/run(), batch() and exec().

/** @type {any} */
let sqlite = null;
try {
  sqlite = await import('node:sqlite');
} catch {
  sqlite = null;
}

/** True when node:sqlite is available in this Node version. */
export const hasSqlite = !!sqlite;

const RETURNS_ROWS = /^\s*(select|with|pragma)\b|\breturning\b/i;

class Stmt {
  /** @param {any} db @param {string} sql @param {any[]} args */
  constructor(db, sql, args = []) {
    this.db = db;
    this.sql = sql;
    this.args = args;
  }

  /** @param {...any} args */
  bind(...args) {
    for (const a of args) {
      if (a === undefined) throw new Error('D1_TYPE_ERROR: undefined bind value');
    }
    return new Stmt(this.db, this.sql, args.map((a) => (typeof a === 'boolean' ? Number(a) : a)));
  }

  /** @param {string} [col] */
  async first(col) {
    const row = this.db.prepare(this.sql).get(...this.args);
    if (!row) return null;
    const plain = { ...row };
    return col === undefined ? plain : (plain[col] ?? null);
  }

  async all() {
    return this.exec();
  }

  async run() {
    return this.exec();
  }

  /** Synchronous body shared by run(), all() and batch(). */
  exec() {
    const st = this.db.prepare(this.sql);
    if (RETURNS_ROWS.test(this.sql)) {
      const results = st.all(...this.args).map((r) => ({ ...r }));
      const changes = /^\s*(select|with|pragma)\b/i.test(this.sql) ? 0 : results.length;
      return { success: true, results, meta: { changes, last_row_id: 0 } };
    }
    const r = st.run(...this.args);
    return { success: true, results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
}

/** Create an in-memory D1-like database. Throws when node:sqlite is missing. */
export function createD1(path = ':memory:') {
  if (!sqlite) throw new Error('node:sqlite is not available in this Node version');
  const db = new sqlite.DatabaseSync(path);
  return {
    /** @param {string} sql */
    prepare(sql) {
      return new Stmt(db, sql);
    },
    /** All statements in one transaction; a failure rolls every one back. @param {Stmt[]} stmts */
    async batch(stmts) {
      db.exec('BEGIN');
      try {
        const out = stmts.map((s) => s.exec());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    /** @param {string} sql */
    async exec(sql) {
      db.exec(sql);
      return { count: 0, duration: 0 };
    },
    close() {
      db.close();
    },
  };
}

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const titleFrom = (prompt) => {
  const line = prompt.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? line.slice(0, 57) + '…' : line;
};

/**
 * Local conversation archive shared by the CLI, the OpenClaw plugin and the
 * desktop client. A turn is only written once the model returned a complete
 * answer, so a failed or cancelled request never leaves half a turn behind.
 */
export class Archive {
  constructor(directory) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(directory, 'history.sqlite'));
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS turns (
        session TEXT NOT NULL, seq INTEGER NOT NULL, prompt TEXT NOT NULL,
        reply TEXT NOT NULL, backend TEXT NOT NULL, model TEXT NOT NULL,
        attachments TEXT NOT NULL, PRIMARY KEY(session, seq)
      );
      CREATE TABLE IF NOT EXISTS blobs (digest TEXT PRIMARY KEY, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS routing (
        session TEXT NOT NULL, seq INTEGER NOT NULL, decision TEXT, trace TEXT,
        PRIMARY KEY(session, seq)
      );
      CREATE TABLE IF NOT EXISTS tool_calls (
        session TEXT NOT NULL, seq INTEGER NOT NULL, calls TEXT NOT NULL,
        PRIMARY KEY(session, seq)
      );
      CREATE TABLE IF NOT EXISTS conversations (
        session TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '',
        pinned INTEGER NOT NULL DEFAULT 0, settings TEXT NOT NULL DEFAULT '{}',
        created INTEGER NOT NULL, updated INTEGER NOT NULL
      );
    `);
    // Conversations written by earlier versions only exist in `turns`.
    const now = Date.now();
    this.db.prepare(`INSERT OR IGNORE INTO conversations(session,title,created,updated)
      SELECT session, substr(prompt,1,60), ?, ? FROM turns t
      WHERE seq = (SELECT MIN(seq) FROM turns WHERE session = t.session)`).run(now, now);
  }

  sessions() {
    return this.db.prepare(`SELECT session FROM turns GROUP BY session
      ORDER BY MAX(rowid) DESC`).all().map(row => row.session);
  }

  /** Conversations, pinned first, then most recently updated. */
  conversations(query) {
    const rows = query?.trim()
      ? this.db.prepare(`SELECT c.* FROM conversations c WHERE c.title LIKE ?1 ESCAPE '\\'
          OR EXISTS (SELECT 1 FROM turns t WHERE t.session=c.session
            AND (t.prompt LIKE ?1 ESCAPE '\\' OR t.reply LIKE ?1 ESCAPE '\\'))
          ORDER BY c.pinned DESC, c.updated DESC LIMIT 200`)
        .all('%' + query.trim().replace(/[\\%_]/g, m => '\\' + m) + '%')
      : this.db.prepare('SELECT * FROM conversations ORDER BY pinned DESC, updated DESC').all();
    return rows.map(row => ({
      session: row.session,
      title: row.title,
      pinned: row.pinned === 1,
      settings: JSON.parse(row.settings),
      created: row.created,
      updated: row.updated,
    }));
  }

  conversation(session) {
    const row = this.db.prepare('SELECT session FROM conversations WHERE session=?').get(session);
    return row && this.conversations().find(c => c.session === session);
  }

  /** Create or update conversation metadata. Undefined fields are kept. */
  saveConversation(session, { title, pinned, settings } = {}) {
    const now = Date.now();
    const existing = this.db.prepare('SELECT * FROM conversations WHERE session=?').get(session);
    if (!existing) {
      this.db.prepare('INSERT INTO conversations VALUES (?,?,?,?,?,?)').run(
        session, title?.trim() ?? '', pinned ? 1 : 0,
        JSON.stringify(settings ?? {}), now, now);
    } else {
      this.db.prepare('UPDATE conversations SET title=?, pinned=?, settings=? WHERE session=?').run(
        title === undefined ? existing.title : title.trim(),
        pinned === undefined ? existing.pinned : pinned ? 1 : 0,
        settings === undefined ? existing.settings : JSON.stringify(settings),
        session);
    }
    return this.conversation(session);
  }

  removeConversation(session) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const table of ['turns', 'routing', 'tool_calls', 'conversations'])
        this.db.prepare(`DELETE FROM ${table} WHERE session=?`).run(session);
      // Attachments are deduplicated, so only drop bytes no turn references.
      this.db.exec(`DELETE FROM blobs WHERE digest NOT IN (
        SELECT json_extract(a.value,'$.digest') FROM turns, json_each(turns.attachments) a)`);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  blob(digest) {
    return this.db.prepare('SELECT data FROM blobs WHERE digest=?').get(digest)?.data;
  }

  history(session) {
    return this.db
      .prepare(
        `SELECT seq,prompt,reply,backend,model,attachments,routing.decision,routing.trace,
          routing.seq IS NOT NULL AS hasRouting, tool_calls.calls AS tools
        FROM turns LEFT JOIN routing USING(session,seq) LEFT JOIN tool_calls USING(session,seq)
      WHERE session=? ORDER BY seq DESC LIMIT 64`,
      )
      .all(session)
      .reverse()
      .map((row) => ({
        ...row,
        attachments: JSON.parse(row.attachments),
        tools: row.tools ? JSON.parse(row.tools) : [],
      }));
  }

  /**
   * Commit one turn. With `replace`, the latest turn is swapped for this one
   * (regenerate or edit) inside the same transaction.
   */
  append({ session, seq, prompt, reply, backend, model, media, routing, tools = [], replace = false }) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const latest = this.db
        .prepare('SELECT MAX(seq) AS n FROM turns WHERE session=?')
        .get(session);
      const expected = replace ? latest.n : (latest.n ?? 0) + 1;
      if (seq !== expected)
        throw new Error(
          'Conversation changed during inference. Submit again to use the latest history.',
        );
      if (replace) {
        this.db.prepare('DELETE FROM turns WHERE session=? AND seq=?').run(session, seq);
        this.db.prepare('DELETE FROM routing WHERE session=? AND seq=?').run(session, seq);
        this.db.prepare('DELETE FROM tool_calls WHERE session=? AND seq=?').run(session, seq);
      }
      const insert = this.db.prepare(
        'INSERT OR IGNORE INTO blobs VALUES (?,?)',
      );
      for (const file of media) insert.run(file.digest, file.bytes);
      const refs = media.map(({ digest, mime, kind }) => ({
        digest,
        mime,
        kind,
      }));
      this.db
        .prepare('INSERT INTO turns VALUES (?,?,?,?,?,?,?)')
        .run(session, seq, prompt, reply, backend, model, JSON.stringify(refs));
      if (routing) this.db.prepare('INSERT INTO routing VALUES (?,?,?,?)')
        .run(session, seq, routing.decision, routing.trace);
      if (tools.length) this.db.prepare('INSERT INTO tool_calls VALUES (?,?,?)')
        .run(session, seq, JSON.stringify(tools));
      const now = Date.now();
      this.db.prepare(`INSERT INTO conversations(session,title,created,updated) VALUES (?,?,?,?)
        ON CONFLICT(session) DO UPDATE SET updated=excluded.updated,
          title=CASE WHEN conversations.title='' THEN excluded.title ELSE conversations.title END`)
        .run(session, titleFrom(prompt), now, now);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  close() {
    this.db.close();
  }
}

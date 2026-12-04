import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const migrations = new URL('../drizzle/', import.meta.url);

export function createLocalDB(filename = ':memory:') {
  const sqlite = new DatabaseSync(filename);
  sqlite.exec('PRAGMA foreign_keys = ON; CREATE TABLE IF NOT EXISTS local_migrations (tag TEXT PRIMARY KEY);');
  const journal = JSON.parse(readFileSync(new URL('meta/_journal.json', migrations), 'utf8'));
  for (const { tag } of journal.entries) {
    if (sqlite.prepare('SELECT tag FROM local_migrations WHERE tag = ?').get(tag)) continue;
    sqlite.exec('BEGIN');
    try {
      sqlite.exec(readFileSync(new URL(tag + '.sql', migrations), 'utf8'));
      sqlite.prepare('INSERT INTO local_migrations VALUES (?)').run(tag);
      sqlite.exec('COMMIT');
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  }
  function prepare(sql, values = []) {
    const statement = sqlite.prepare(sql);
    return {
      bind(...next) { return prepare(sql, next); },
      first(column) {
        const row = statement.get(...values);
        return (column ? row?.[column] : row) ?? null;
      },
      all() { return { success: true, results: statement.all(...values) }; },
      run() {
        const result = statement.run(...values);
        return { success: true, results: [], meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
      },
    };
  }
  return {
    prepare,
    exec: sql => sqlite.exec(sql),
    batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => sqlite.close(),
  };
}

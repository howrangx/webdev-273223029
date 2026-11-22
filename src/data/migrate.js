const fs = require('node:fs');
const path = require('node:path');

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', 'migrations');

// Applies every migrations/*.sql file not yet recorded, in filename order; returns the names applied.
async function migrate(pool, dir = MIGRATIONS_DIR) {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    filename text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const { rows } = await pool.query('SELECT filename FROM schema_migrations');
  const done = new Set(rows.map((row) => row.filename));
  const pending = fs.readdirSync(dir).filter((name) => name.endsWith('.sql') && !done.has(name)).sort();

  const applied = [];
  for (const filename of pending) {
    const sql = fs.readFileSync(path.join(dir, filename), 'utf8');
    const client = await pool.connect();
    try {
      // The file and its record row commit together or not at all.
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
      await client.query('COMMIT');
      applied.push(filename);
    } catch (err) {
      await client.query('ROLLBACK');
      throw new Error(`Migration ${filename} failed: ${err.message}`, { cause: err });
    } finally {
      client.release();
    }
  }
  return applied;
}

module.exports = { migrate, MIGRATIONS_DIR };

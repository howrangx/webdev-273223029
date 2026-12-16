const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { migrate } = require('../src/data/migrate');
const { createPool } = require('../src/data/db');

// PostgreSQL error codes for a unique violation, a check violation and a not-null violation.
const UNIQUE_VIOLATION = { code: '23505' };
const CHECK_VIOLATION = { code: '23514' };
const NOT_NULL_VIOLATION = { code: '23502' };

describe('migration runner', { skip: skipDb }, () => {
  let db;

  before(async () => {
    db = await createTestDb();
  });

  after(async () => {
    if (db) await db.drop();
  });

  test('records 001_initial_schema.sql to 004_google_sign_in.sql and creates their tables', async () => {
    const recorded = await db.pool.query('SELECT filename FROM schema_migrations ORDER BY filename');
    assert.deepEqual(recorded.rows.map((row) => row.filename),
      ['001_initial_schema.sql', '002_study_sessions.sql', '003_session_notes.sql', '004_google_sign_in.sql']);

    const tables = await db.pool.query(
      'SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name',
      [db.schema],
    );
    assert.deepEqual(tables.rows.map((row) => row.table_name),
      ['auth_sessions', 'courses', 'memberships', 'oauth_states', 'schema_migrations', 'study_groups', 'study_sessions', 'users']);
  });

  test('users accept a missing password hash, and a Google account id belongs to one user only', async () => {
    await db.pool.query("INSERT INTO users (email, google_sub) VALUES ('g1@example.invalid', 'sub-1')");
    const { rows } = await db.pool.query("SELECT password_hash, password_signed_in_at FROM users WHERE email = 'g1@example.invalid'");
    assert.deepEqual(rows, [{ password_hash: null, password_signed_in_at: null }]);
    await assert.rejects(db.pool.query("INSERT INTO users (email, google_sub) VALUES ('g2@example.invalid', 'sub-1')"), UNIQUE_VIOLATION);
  });

  test('oauth_states needs a code verifier and an expiry, and holds each state once', async () => {
    await db.pool.query("INSERT INTO oauth_states (state, code_verifier, expires_at) VALUES ('s1', 'v', now())");
    await assert.rejects(db.pool.query("INSERT INTO oauth_states (state, code_verifier, expires_at) VALUES ('s1', 'v', now())"), UNIQUE_VIOLATION);
    await assert.rejects(db.pool.query("INSERT INTO oauth_states (state, expires_at) VALUES ('s2', now())"), NOT_NULL_VIOLATION);
    await assert.rejects(db.pool.query("INSERT INTO oauth_states (state, code_verifier) VALUES ('s3', 'v')"), NOT_NULL_VIOLATION);
  });

  test('a second run applies nothing', async () => {
    assert.deepEqual(await migrate(db.pool), []);
  });

  test('a broken migration throws, leaves no table from it, and records nothing', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrations-'));
    try {
      fs.writeFileSync(path.join(dir, '900_broken.sql'),
        'CREATE TABLE broken_one (id int);\nSELECT no_such_column FROM broken_one;\n');
      await assert.rejects(migrate(db.pool, dir), /Migration 900_broken\.sql failed/);

      const table = await db.pool.query(
        "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = $1 AND table_name = 'broken_one'",
        [db.schema],
      );
      assert.equal(table.rows[0].n, 0);
      const recorded = await db.pool.query("SELECT count(*)::int AS n FROM schema_migrations WHERE filename = '900_broken.sql'");
      assert.equal(recorded.rows[0].n, 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('memberships accept only pending or approved, once per user and group', async () => {
    const user = await db.pool.query("INSERT INTO users (email, password_hash) VALUES ('a@example.invalid', 'x') RETURNING id");
    const course = await db.pool.query("INSERT INTO courses (code, name) VALUES ('C1', 'Course') RETURNING id");
    const group = await db.pool.query(
      "INSERT INTO study_groups (course_id, owner_id, name) VALUES ($1, $2, 'G') RETURNING id",
      [course.rows[0].id, user.rows[0].id],
    );
    const ids = [user.rows[0].id, group.rows[0].id];
    await db.pool.query("INSERT INTO memberships (user_id, group_id, status) VALUES ($1, $2, 'approved')", ids);
    await assert.rejects(db.pool.query("INSERT INTO memberships (user_id, group_id, status) VALUES ($1, $2, 'pending')", ids), UNIQUE_VIOLATION);
    await assert.rejects(db.pool.query("UPDATE memberships SET status = 'banned'"), CHECK_VIOLATION);

    // Deleting a group with members removes its memberships too.
    await db.pool.query('DELETE FROM study_groups WHERE id = $1', [group.rows[0].id]);
    const left = await db.pool.query('SELECT count(*)::int AS n FROM memberships');
    assert.equal(left.rows[0].n, 0);
  });

  test('deleting a group removes its study sessions too', async () => {
    const user = await db.pool.query("INSERT INTO users (email, password_hash) VALUES ('s@example.invalid', 'x') RETURNING id");
    const course = await db.pool.query("INSERT INTO courses (code, name) VALUES ('C2', 'Course') RETURNING id");
    const group = await db.pool.query(
      "INSERT INTO study_groups (course_id, owner_id, name) VALUES ($1, $2, 'G2') RETURNING id",
      [course.rows[0].id, user.rows[0].id],
    );
    await db.pool.query(
      "INSERT INTO study_sessions (group_id, title, starts_at, place) VALUES ($1, 'Week 1', now(), 'Library')",
      [group.rows[0].id],
    );
    await db.pool.query('DELETE FROM study_groups WHERE id = $1', [group.rows[0].id]);
    const left = await db.pool.query('SELECT count(*)::int AS n FROM study_sessions');
    assert.equal(left.rows[0].n, 0);
  });

  test('users accept only a lower-case e-mail', async () => {
    await assert.rejects(db.pool.query("INSERT INTO users (email, password_hash) VALUES ('Upper@example.invalid', 'x')"), CHECK_VIOLATION);
  });
});

describe('createPool', () => {
  test('refuses a schema name that is not a plain identifier', () => {
    assert.throws(() => createPool({ connectionString: 'postgres://x', schema: 'a; DROP' }), /not a valid schema name/);
  });

  test('refuses a missing connection string', () => {
    assert.throws(() => createPool({}), /No database connection string/);
  });

  test('gives up on a new connection after 10 seconds', async () => {
    const pool = createPool({ connectionString: 'postgres://x' });
    assert.equal(pool.options.connectionTimeoutMillis, 10000);
    await pool.end();
  });

  // pg emits 'error' on the pool when the database drops an idle connection; without a listener, emit throws.
  test('R4: an idle connection dropped by the database does not throw', async () => {
    const pool = createPool({ connectionString: 'postgres://x' });
    assert.doesNotThrow(() => pool.emit('error', new Error('Connection terminated unexpectedly')));
    await pool.end();
  });
});

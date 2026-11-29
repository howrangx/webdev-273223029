const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { startApp, request, sessionCookieFrom } = require('./helpers/http');
const { seed } = require('../scripts/seed');

const ACCOUNT = { email: ' Seed@Example.Invalid ', password: 'seed password 1' };

describe('seed', { skip: skipDb }, () => {
  let db;
  let app;

  before(async () => {
    db = await createTestDb();
    app = await startApp({ pool: db.pool, publicBaseUrl: 'http://localhost:3000' });
  });

  after(async () => {
    if (app) await app.close();
    if (db) await db.drop();
  });

  // Counts the rows of a table in the test schema.
  async function count(table) {
    const { rows } = await db.pool.query(`SELECT count(*)::int AS n FROM ${table}`);
    return rows[0].n;
  }

  test('AC-14 after signing in with a seeded account, /groups shows the seeded groups with name, course and approved member count', async () => {
    await seed(db.pool, ACCOUNT);

    const login = await request(app.base, '/api/auth/login', {
      method: 'POST',
      body: { email: 'seed@example.invalid', password: ACCOUNT.password },
    });
    assert.equal(login.status, 200);
    const cookie = sessionCookieFrom(login);

    const page = await request(app.base, '/groups', { cookie });
    assert.equal(page.status, 200);

    const res = await request(app.base, '/api/groups', { cookie });
    assert.equal(res.status, 200);
    const { groups } = await res.json();
    assert.deepEqual(groups.map(({ id, ...rest }) => rest), [
      { name: 'Exam Prep Crew', courseCode: 'CS101', courseName: 'Introduction to Programming', isPrivate: true, memberCount: 1 },
      { name: 'Python Beginners', courseCode: 'CS101', courseName: 'Introduction to Programming', isPrivate: false, memberCount: 1 },
      { name: 'Matrix Mondays', courseCode: 'MATH201', courseName: 'Linear Algebra', isPrivate: false, memberCount: 1 },
    ]);
  });

  test('running the seed again adds nothing and keeps the password working', async () => {
    await seed(db.pool, ACCOUNT);
    await seed(db.pool, ACCOUNT);
    assert.equal(await count('users'), 1);
    assert.equal(await count('courses'), 2);
    assert.equal(await count('study_groups'), 3);
    assert.equal(await count('memberships'), 3);

    const login = await request(app.base, '/api/auth/login', {
      method: 'POST',
      body: { email: 'seed@example.invalid', password: ACCOUNT.password },
    });
    assert.equal(login.status, 200);
  });
});

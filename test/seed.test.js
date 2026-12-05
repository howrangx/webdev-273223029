const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { startApp, request, sessionCookieFrom } = require('./helpers/http');
const { seed, memberEmail } = require('../scripts/seed');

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
    assert.equal(await count('users'), 2);
    assert.equal(await count('courses'), 2);
    assert.equal(await count('study_groups'), 3);
    assert.equal(await count('memberships'), 4);
    assert.equal(await count('study_sessions'), 3);

    const login = await request(app.base, '/api/auth/login', {
      method: 'POST',
      body: { email: 'seed@example.invalid', password: ACCOUNT.password },
    });
    assert.equal(login.status, 200);
  });

  test('the member account signs in with the same password and has a pending request to the private group', async () => {
    await seed(db.pool, ACCOUNT);
    assert.equal(memberEmail('seed@example.invalid'), 'seed+member@example.invalid');

    const login = await request(app.base, '/api/auth/login', {
      method: 'POST',
      body: { email: 'seed+member@example.invalid', password: ACCOUNT.password },
    });
    assert.equal(login.status, 200);
    const cookie = sessionCookieFrom(login);

    const { rows } = await db.pool.query(
      `SELECT g.name, m.status FROM memberships m
       JOIN users u ON u.id = m.user_id JOIN study_groups g ON g.id = m.group_id
       WHERE u.email = 'seed+member@example.invalid'`,
    );
    assert.deepEqual(rows, [{ name: 'Exam Prep Crew', status: 'pending' }]);

    const upcoming = await request(app.base, '/api/sessions/upcoming', { cookie });
    assert.deepEqual((await upcoming.json()).sessions, []);
  });

  test('the seed gives "Python Beginners" two future sessions and one past one, and the owner sees the future two in order', async () => {
    await seed(db.pool, ACCOUNT);
    const { rows } = await db.pool.query(
      `SELECT s.title, s.starts_at > now() AS future FROM study_sessions s
       JOIN study_groups g ON g.id = s.group_id
       WHERE g.name = 'Python Beginners' ORDER BY s.starts_at`,
    );
    assert.deepEqual(rows, [
      { title: 'Getting started with Python', future: false },
      { title: 'Loops and lists', future: true },
      { title: 'Functions practice', future: true },
    ]);

    const login = await request(app.base, '/api/auth/login', {
      method: 'POST',
      body: { email: 'seed@example.invalid', password: ACCOUNT.password },
    });
    const upcoming = await request(app.base, '/api/sessions/upcoming', { cookie: sessionCookieFrom(login) });
    assert.deepEqual((await upcoming.json()).sessions.map((s) => s.title), ['Loops and lists', 'Functions practice']);
  });
});

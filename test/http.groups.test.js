const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { startApp, request, sessionCookieFrom } = require('./helpers/http');

describe('groups over HTTP', { skip: skipDb }, () => {
  let db;
  let app;
  let cookie;

  before(async () => {
    db = await createTestDb();
    app = await startApp({ pool: db.pool, publicBaseUrl: 'http://localhost:3000' });
    const res = await request(app.base, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'reader@example.invalid', password: 'correct horse battery' },
    });
    cookie = sessionCookieFrom(res);
  });

  after(async () => {
    if (app) await app.close();
    if (db) await db.drop();
  });

  test('AC-13 /groups without a session redirects to /login and GET /api/groups answers 401', async () => {
    const page = await request(app.base, '/groups');
    assert.equal(page.status, 302);
    assert.equal(page.headers.get('location'), '/login');

    const api = await request(app.base, '/api/groups');
    assert.equal(api.status, 401);
    assert.deepEqual(await api.json(), { error: 'Sign in to continue.' });

    const expired = await request(app.base, '/api/groups', { cookie: 'sid=not-a-real-session' });
    assert.equal(expired.status, 401);

    for (const pathname of ['/groups.html', '/login.html']) {
      assert.equal((await request(app.base, pathname)).status, 404, pathname);
    }
  });

  test('GET /api/groups answers an empty list when there are no groups', async () => {
    const res = await request(app.base, '/api/groups', { cookie });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { groups: [] });
  });

  test('AC-15 deleting a group row removes that group from the groups list on the next load', async () => {
    const owner = (await db.pool.query('SELECT id FROM users LIMIT 1')).rows[0].id;
    const course = (await db.pool.query("INSERT INTO courses (code, name) VALUES ('CS1', 'Programming') RETURNING id")).rows[0].id;
    const inserted = await db.pool.query(
      "INSERT INTO study_groups (course_id, owner_id, name) VALUES ($1, $2, 'Keep me'), ($1, $2, 'Delete me') RETURNING id, name",
      [course, owner],
    );

    const names = async () => {
      const res = await request(app.base, '/api/groups', { cookie });
      assert.equal(res.status, 200);
      return (await res.json()).groups.map((group) => group.name);
    };
    assert.deepEqual(await names(), ['Delete me', 'Keep me']);

    const doomed = inserted.rows.find((row) => row.name === 'Delete me').id;
    await db.pool.query('DELETE FROM study_groups WHERE id = $1', [doomed]);
    assert.deepEqual(await names(), ['Keep me']);
  });
});

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { startApp, request, sessionCookieFrom } = require('./helpers/http');
const { parseCookies } = require('../src/routes/session');

const PASSWORD = 'correct horse battery';

describe('auth over HTTP', { skip: skipDb }, () => {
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

  test('AC-1 a visitor signs up, signs out and signs in again with the same password; users holds a bcrypt hash', async () => {
    const signup = await request(app.base, '/api/auth/signup', { method: 'POST', body: { email: 'Ada@Example.Invalid', password: PASSWORD } });
    assert.equal(signup.status, 201);
    const { user } = await signup.json();
    assert.equal(user.email, 'ada@example.invalid');
    const first = sessionCookieFrom(signup);
    assert.ok(first);

    const me = await request(app.base, '/api/me', { cookie: first });
    assert.deepEqual(await me.json(), { user });

    const logout = await request(app.base, '/api/auth/logout', { method: 'POST', cookie: first });
    assert.equal(logout.status, 204);
    assert.match(logout.headers.get('set-cookie'), /^sid=; .*Max-Age=0/);
    assert.equal((await request(app.base, '/api/me', { cookie: first })).status, 401);

    const login = await request(app.base, '/api/auth/login', { method: 'POST', body: { email: 'ada@example.invalid', password: PASSWORD } });
    assert.equal(login.status, 200);
    assert.deepEqual(await login.json(), { user });
    const second = sessionCookieFrom(login);
    assert.notEqual(second, first);
    assert.equal((await request(app.base, '/api/me', { cookie: second })).status, 200);

    const { rows } = await db.pool.query('SELECT password_hash FROM users WHERE email = $1', ['ada@example.invalid']);
    assert.equal(rows.length, 1);
    assert.match(rows[0].password_hash, /^\$2b\$12\$/);
    assert.notEqual(rows[0].password_hash, PASSWORD);
    assert.ok(await bcrypt.compare(PASSWORD, rows[0].password_hash));
  });

  test('AC-16 a wrong password shows "Wrong e-mail or password" and sets no cookie', async () => {
    await request(app.base, '/api/auth/signup', { method: 'POST', body: { email: 'bob@example.invalid', password: PASSWORD } });
    for (const body of [
      { email: 'bob@example.invalid', password: 'wrong password' },
      { email: 'nobody@example.invalid', password: PASSWORD },
    ]) {
      const res = await request(app.base, '/api/auth/login', { method: 'POST', body });
      assert.equal(res.status, 401);
      assert.deepEqual(await res.json(), { error: 'Wrong e-mail or password' });
      assert.equal(res.headers.get('set-cookie'), null);
    }
  });

  test('the session cookie is HttpOnly, SameSite=Lax, Path=/, lasts 7 days, and is not Secure on http', async () => {
    const res = await request(app.base, '/api/auth/signup', { method: 'POST', body: { email: 'cy@example.invalid', password: PASSWORD } });
    const cookie = res.headers.get('set-cookie');
    assert.match(cookie, /^sid=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=604800$/);
  });

  test('a refused sign-up answers with its status and sentence and sets no cookie', async () => {
    const bad = await request(app.base, '/api/auth/signup', { method: 'POST', body: { email: 'nope', password: PASSWORD } });
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), { error: 'Enter a valid e-mail address.' });
    assert.equal(bad.headers.get('set-cookie'), null);

    const taken = await request(app.base, '/api/auth/signup', { method: 'POST', body: { email: 'cy@example.invalid', password: PASSWORD } });
    assert.equal(taken.status, 409);
    assert.deepEqual(await taken.json(), { error: 'An account with this e-mail already exists.' });
  });

  test('login without a JSON body answers 400 with a sentence', async () => {
    const empty = await request(app.base, '/api/auth/login', { method: 'POST' });
    assert.equal(empty.status, 400);
    assert.deepEqual(await empty.json(), { error: 'Enter your e-mail and password.' });
  });

  test('a body that is not JSON answers 400 with a sentence', async () => {
    const res = await fetch(`${app.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'The request body is not valid JSON.' });
  });

  test('a body that is too large answers 413 with a sentence', async () => {
    const res = await request(app.base, '/api/auth/login', { method: 'POST', body: { email: 'x'.repeat(200_000) } });
    assert.equal(res.status, 413);
    assert.deepEqual(await res.json(), { error: 'The request could not be read.' });
  });

  test('logout without a session still answers 204 and clears the cookie', async () => {
    const res = await request(app.base, '/api/auth/logout', { method: 'POST' });
    assert.equal(res.status, 204);
    assert.match(res.headers.get('set-cookie'), /Max-Age=0/);
  });

  test('GET /api/me without a session answers 401 with { error }', async () => {
    const res = await request(app.base, '/api/me');
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'Sign in to continue.' });
  });

  test('an unknown /api path answers 404 with { error }', async () => {
    const res = await request(app.base, '/api/nothing-here');
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: 'Not found.' });
  });

  test('/ and /login send a signed-in visitor to /groups, and / sends a visitor to /login', async () => {
    const res = await request(app.base, '/api/auth/login', { method: 'POST', body: { email: 'cy@example.invalid', password: PASSWORD } });
    const cookie = sessionCookieFrom(res);
    for (const pathname of ['/', '/login']) {
      const signedIn = await request(app.base, pathname, { cookie });
      assert.equal(signedIn.status, 302);
      assert.equal(signedIn.headers.get('location'), '/groups');
    }
    const visitor = await request(app.base, '/');
    assert.equal(visitor.headers.get('location'), '/login');
  });
});

describe('the app without a database', () => {
  test('GET /health answers 200 { ok: true }', async () => {
    const app = await startApp({ pool: {}, publicBaseUrl: 'http://localhost' });
    try {
      const res = await request(app.base, '/health');
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true });
    } finally {
      await app.close();
    }
  });

  test('the session cookie is Secure when PUBLIC_BASE_URL starts with https', async (t) => {
    const auth = require('../src/services/auth');
    t.mock.method(auth, 'signIn', async () => ({ user: { id: 1, email: 'a@example.invalid' }, token: 'tok' }));
    const app = await startApp({ pool: {}, publicBaseUrl: 'https://groups.example.invalid' });
    try {
      const res = await request(app.base, '/api/auth/login', { method: 'POST', body: { email: 'a@example.invalid', password: 'x' } });
      assert.equal(res.headers.get('set-cookie'), 'sid=tok; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800; Secure');
    } finally {
      await app.close();
    }
  });

  test('an unexpected error answers 500 with a generic sentence and logs only the stack', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const pool = { query: async () => { throw new Error('database is down'); } };
    const app = await startApp({ pool });
    try {
      const res = await request(app.base, '/api/groups', { cookie: 'sid=some-token' });
      assert.equal(res.status, 500);
      assert.deepEqual(await res.json(), { error: 'Something went wrong. Please try again.' });
      assert.equal(logged.mock.callCount(), 1);
      assert.match(logged.mock.calls[0].arguments[0], /database is down/);
    } finally {
      await app.close();
    }
  });

  test('parseCookies reads several cookies, skips parts without "=", and keeps a value that does not decode', () => {
    assert.deepEqual(parseCookies(undefined), {});
    assert.deepEqual(parseCookies('a=1; junk; sid=x%20y; bad=%E0%A4%A'), { a: '1', sid: 'x y', bad: '%E0%A4%A' });
  });
});

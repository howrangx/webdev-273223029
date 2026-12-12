const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { startApp, request } = require('./helpers/http');

describe('health over HTTP', { skip: skipDb }, () => {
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

  test('GET /health answers 200 { ok: true, database: "up" } when the database answers', async () => {
    const res = await request(app.base, '/health');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, database: 'up' });
  });
});

describe('health and unknown paths without a database', () => {
  let app;

  before(async () => {
    const pool = { query: async () => { throw new Error('connect ECONNREFUSED 10.0.0.1:5432'); } };
    app = await startApp({ pool, publicBaseUrl: 'http://localhost:3000' });
  });

  after(async () => {
    if (app) await app.close();
  });

  test.skip('GET /health answers 503 with a sentence when the query fails, and logs the stack without sending it', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const res = await request(app.base, '/health');
    assert.equal(res.status, 503);
    const text = await res.text();
    assert.deepEqual(JSON.parse(text), { ok: false, error: 'The database is not reachable.' });
    assert.doesNotMatch(text, /ECONNREFUSED/);
    assert.equal(logged.mock.callCount(), 1);
    assert.match(logged.mock.calls[0].arguments[0], /^Error: connect ECONNREFUSED[\s\S]*\n\s+at /);
  });

  test('an unknown page answers 404 with an HTML page that links to /groups', async () => {
    const res = await request(app.base, '/no-such-page');
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assert.match(html, /Page not found\./);
    assert.match(html, /<a href="\/groups">/);
  });

  test('an unknown /api path still answers 404 with JSON { error }', async () => {
    const res = await request(app.base, '/api/no-such-thing');
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await res.json(), { error: 'Not found.' });
  });

  test('a page request with a session cookie answers 500 with an HTML page that has the sentence, a title and a link to /groups, and no stack', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const res = await request(app.base, '/groups', { cookie: 'sid=anything' });
    assert.equal(res.status, 500);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assert.match(html, /<html lang="en">/);
    assert.match(html, /<title>Something went wrong · Study Groups<\/title>/);
    assert.ok(html.includes('Something went wrong. Please try again.'));
    assert.match(html, /<a href="\/groups">/);
    assert.doesNotMatch(html, /ECONNREFUSED|\n\s+at /);
    assert.equal(logged.mock.callCount(), 1);
    assert.match(logged.mock.calls[0].arguments[0], /^Error: connect ECONNREFUSED[\s\S]*\n\s+at /);
  });

  test('an /api request with a session cookie and an unreachable database still answers 500 JSON { error }', async (t) => {
    t.mock.method(console, 'error', () => {});
    const res = await request(app.base, '/api/groups', { cookie: 'sid=anything' });
    assert.equal(res.status, 500);
    assert.match(res.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await res.json(), { error: 'Something went wrong. Please try again.' });
  });
});

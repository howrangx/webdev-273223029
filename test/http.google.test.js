const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { startApp, request, sessionCookieFrom, signUp } = require('./helpers/http');
const { createGoogleClient } = require('../src/clients/google');
const googleAuth = require('../src/services/googleAuth');

const CLIENT_ID = 'client-id.apps.googleusercontent.com';
const REDIRECT = 'http://localhost:3000/api/auth/google/callback';
const STATE_COOKIE = /^oauth_state=([A-Za-z0-9_-]{43}); HttpOnly; SameSite=Lax; Path=\/api\/auth\/google; Max-Age=600$/;
const CLEARED_STATE = 'oauth_state=; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=0';

// Returns an unsigned id_token for this Google account, as the token endpoint sends it.
function idToken({ sub, email, emailVerified }) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = { iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 3600, sub, email, email_verified: emailVerified };
  return `${part({ alg: 'RS256' })}.${part(claims)}.signature`;
}

// Builds the real Google client on a fake fetch whose token endpoint answers with the account in google.account.
function fakeGoogle() {
  const google = { account: null, calls: [] };
  const fetchImpl = async (url, options) => {
    google.calls.push({ url, body: Object.fromEntries(new URLSearchParams(options.body)) });
    return { status: 200, ok: true, json: async () => ({ id_token: idToken(google.account) }) };
  };
  google.client = createGoogleClient({ clientId: CLIENT_ID, clientSecret: 'test-secret-not-real', redirectUri: REDIRECT, fetchImpl });
  return google;
}

// Returns the Set-Cookie values of a response that start with name=.
function cookiesNamed(res, name) {
  return res.headers.getSetCookie().filter((value) => value.startsWith(`${name}=`));
}

describe('Sign in with Google over HTTP', { skip: skipDb }, () => {
  let db;
  let app;
  let google;

  before(async () => {
    db = await createTestDb();
    google = fakeGoogle();
    app = await startApp({ pool: db.pool, googleClient: google.client, publicBaseUrl: 'http://localhost:3000' });
  });

  after(async () => {
    if (app) await app.close();
    if (db) await db.drop();
  });

  // Returns every users row, ordered by id, to compare before and after.
  async function usersTable() {
    const { rows } = await db.pool.query('SELECT * FROM users ORDER BY id');
    return rows;
  }

  // Opens GET /api/auth/google and returns the response, the state and the cookie to send back.
  async function start() {
    const res = await request(app.base, '/api/auth/google');
    const [cookie] = cookiesNamed(res, 'oauth_state');
    const state = cookie.match(STATE_COOKIE)[1];
    return { res, state, cookie: `oauth_state=${state}` };
  }

  // Signs in with Google as this account, from the first redirect to the callback; returns the callback's response.
  async function signInWithGoogle(account) {
    google.account = account;
    const { state, cookie } = await start();
    return request(app.base, `/api/auth/google/callback?state=${state}&code=the-code`, { cookie });
  }

  test('GET /api/auth/google answers 302 to Google with the state, the S256 challenge of the stored verifier, and a 10-minute HttpOnly state cookie', async () => {
    const { res, state } = await start();
    assert.equal(res.status, 302);
    assert.equal(cookiesNamed(res, 'oauth_state').length, 1);
    assert.equal(cookiesNamed(res, 'sid').length, 0);

    const url = new URL(res.headers.get('location'));
    assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(url.searchParams.get('state'), state);
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('scope'), 'openid email');
    assert.equal(url.searchParams.get('redirect_uri'), REDIRECT);
    assert.ok(!url.href.includes('test-secret-not-real'));

    const { rows } = await db.pool.query('SELECT code_verifier FROM oauth_states WHERE state = $1', [state]);
    assert.equal(rows.length, 1);
    assert.equal(url.searchParams.get('code_challenge'), crypto.createHash('sha256').update(rows[0].code_verifier).digest('base64url'));
  });

  test('AC-2 signing in with Google with the verified address of a password account opens that same account and adds no users row', async () => {
    const account = await signUp(app.base, 'ada@example.invalid');
    const before = (await usersTable()).length;

    google.account = { sub: 'sub-ada', email: 'ada@example.invalid', emailVerified: true };
    const { state, cookie } = await start();
    const { rows: [stored] } = await db.pool.query('SELECT code_verifier FROM oauth_states WHERE state = $1', [state]);
    const res = await request(app.base, `/api/auth/google/callback?state=${state}&code=the-code`, { cookie });

    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/groups');
    assert.deepEqual(cookiesNamed(res, 'oauth_state'), [CLEARED_STATE]);
    const sid = sessionCookieFrom(res);
    assert.match(cookiesNamed(res, 'sid')[0], /^sid=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=604800$/);

    const me = await request(app.base, '/api/me', { cookie: sid });
    assert.deepEqual(await me.json(), { user: { id: account.id, email: 'ada@example.invalid' } });
    assert.equal((await usersTable()).length, before);

    // The token request carried this callback's code and the verifier stored for its state.
    const last = google.calls.at(-1);
    assert.equal(last.body.code, 'the-code');
    assert.equal(last.body.code_verifier, stored.code_verifier);
  });

  test('AC-17 signing in with Google with an unverified address lands on /login with the unverified error, sets no session cookie, and changes no users row', async () => {
    await signUp(app.base, 'bea@example.invalid');
    const table = await usersTable();

    for (const email of ['bea@example.invalid', 'new-unverified@example.invalid']) {
      const res = await signInWithGoogle({ sub: `sub-${email}`, email, emailVerified: false });
      assert.equal(res.status, 302);
      assert.equal(res.headers.get('location'), '/login?error=google-unverified');
      assert.equal(sessionCookieFrom(res), null);
      assert.deepEqual(cookiesNamed(res, 'oauth_state'), [CLEARED_STATE]);
    }
    assert.deepEqual(await usersTable(), table);
  });

  test('a state that does not match the cookie lands on /login with the expired error and no session cookie', async () => {
    google.account = { sub: 'sub-cy', email: 'cy@example.invalid', emailVerified: true };
    const { state, cookie } = await start();
    const calls = google.calls.length;
    for (const query of [`state=wrong&code=c`, `code=c`, `state=${state}`]) {
      const res = await request(app.base, `/api/auth/google/callback?${query}`, { cookie });
      assert.equal(res.headers.get('location'), '/login?error=google-expired');
      assert.equal(sessionCookieFrom(res), null);
    }
    const noCookie = await request(app.base, `/api/auth/google/callback?state=${state}&code=c`);
    assert.equal(noCookie.headers.get('location'), '/login?error=google-expired');
    assert.equal(sessionCookieFrom(noCookie), null);
    assert.equal(google.calls.length, calls);
  });

  test('a callback used a second time lands on /login with the expired error', async () => {
    google.account = { sub: 'sub-dee', email: 'dee@example.invalid', emailVerified: true };
    const { state, cookie } = await start();
    const first = await request(app.base, `/api/auth/google/callback?state=${state}&code=c`, { cookie });
    assert.equal(first.headers.get('location'), '/groups');
    const second = await request(app.base, `/api/auth/google/callback?state=${state}&code=c`, { cookie });
    assert.equal(second.headers.get('location'), '/login?error=google-expired');
    assert.equal(sessionCookieFrom(second), null);
  });

  test('a new verified address creates an account and lands on /groups signed in', async () => {
    const res = await signInWithGoogle({ sub: 'sub-eve', email: 'eve@example.invalid', emailVerified: true });
    assert.equal(res.headers.get('location'), '/groups');
    const me = await request(app.base, '/api/me', { cookie: sessionCookieFrom(res) });
    assert.equal((await me.json()).user.email, 'eve@example.invalid');
  });

  test('cancelling at Google lands on /login with the cancelled error, clears the state cookie and exchanges nothing', async () => {
    const { state, cookie } = await start();
    const calls = google.calls.length;
    const res = await request(app.base, `/api/auth/google/callback?error=access_denied&state=${state}`, { cookie });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/login?error=google-cancelled');
    assert.deepEqual(cookiesNamed(res, 'oauth_state'), [CLEARED_STATE]);
    assert.equal(sessionCookieFrom(res), null);
    assert.equal(google.calls.length, calls);
  });

  test('an unexpected error in the callback is logged by its stack and lands on /login with the failed error', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    t.mock.method(googleAuth, 'finishGoogleSignIn', async () => {
      throw new Error('database is down');
    });
    const { state, cookie } = await start();
    const res = await request(app.base, `/api/auth/google/callback?state=${state}&code=secret-code`, { cookie });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/login?error=google-failed');
    assert.equal(sessionCookieFrom(res), null);
    assert.deepEqual(cookiesNamed(res, 'oauth_state'), [CLEARED_STATE]);
    assert.equal(logged.mock.callCount(), 1);
    assert.match(logged.mock.calls[0].arguments[0], /database is down/);
    assert.ok(!logged.mock.calls[0].arguments[0].includes('secret-code'));
  });
});

describe('Sign in with Google without a database', () => {
  test('without a Google client both routes land on /login with the unavailable error', async () => {
    const app = await startApp({ pool: {}, publicBaseUrl: 'http://localhost' });
    try {
      for (const pathname of ['/api/auth/google', '/api/auth/google/callback?state=s&code=c']) {
        const res = await request(app.base, pathname, { cookie: 'oauth_state=s' });
        assert.equal(res.status, 302);
        assert.equal(res.headers.get('location'), '/login?error=google-unavailable');
        assert.equal(sessionCookieFrom(res), null);
      }
    } finally {
      await app.close();
    }
  });

  test('on https every cookie of the flow is Secure', async (t) => {
    t.mock.method(googleAuth, 'startGoogleSignIn', async () => ({ url: 'https://accounts.google.com/o/oauth2/v2/auth?state=st', state: 'st' }));
    t.mock.method(googleAuth, 'finishGoogleSignIn', async () => ({ user: { id: 1, email: 'a@example.invalid' }, token: 'tok' }));
    const app = await startApp({ pool: {}, googleClient: {}, publicBaseUrl: 'https://groups.example.invalid' });
    try {
      const startRes = await request(app.base, '/api/auth/google');
      assert.deepEqual(startRes.headers.getSetCookie(), ['oauth_state=st; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=600; Secure']);

      const done = await request(app.base, '/api/auth/google/callback?state=st&code=c', { cookie: 'oauth_state=st' });
      assert.equal(done.headers.get('location'), '/groups');
      assert.deepEqual(done.headers.getSetCookie(), [
        'oauth_state=; HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=0; Secure',
        'sid=tok; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800; Secure',
      ]);
    } finally {
      await app.close();
    }
  });

  test('an unexpected error while starting is logged by its stack and lands on /login with the failed error', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    t.mock.method(googleAuth, 'startGoogleSignIn', async () => {
      throw new Error('database is down');
    });
    const app = await startApp({ pool: {}, googleClient: {}, publicBaseUrl: 'http://localhost' });
    try {
      const res = await request(app.base, '/api/auth/google');
      assert.equal(res.headers.get('location'), '/login?error=google-failed');
      assert.equal(res.headers.getSetCookie().length, 0);
      assert.equal(logged.mock.callCount(), 1);
      assert.match(logged.mock.calls[0].arguments[0], /database is down/);
    } finally {
      await app.close();
    }
  });
});

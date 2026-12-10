const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { createGoogleClient, googleClientFromEnv } = require('../src/clients/google');

const CLIENT_ID = 'client-id.apps.googleusercontent.com';
const SECRET = 'test-secret-not-real';
const REDIRECT = 'http://localhost:3000/api/auth/google/callback';
const CODE = 'test-code-not-real';
const VERIFIER = 'test-verifier-not-real';

// Returns an unsigned id_token whose payload is the given claims.
function idToken(claims) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'RS256' })}.${part(claims)}.signature`;
}

// Returns the claims of a valid id_token, with any of them replaced.
function claims(overrides = {}) {
  return {
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
    sub: '1234567890',
    email: 'ada@example.invalid',
    email_verified: true,
    ...overrides,
  };
}

// Returns a Response-like object with a status and a JSON body.
function reply(status, body) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

// Returns a fake fetch that records its calls and answers with the given function.
function fakeFetch(answer) {
  const calls = [];
  const impl = async (url, options) => {
    calls.push({ url, options });
    return answer(url, options);
  };
  return { impl, calls };
}

// Builds a client on a fake fetch that answers 200 with an id_token holding these claims.
function clientWith(tokenClaims, options = {}) {
  const fetch = fakeFetch(() => reply(200, { id_token: idToken(tokenClaims), access_token: 'test-access-not-real' }));
  const client = createGoogleClient({ clientId: CLIENT_ID, clientSecret: SECRET, redirectUri: REDIRECT, fetchImpl: fetch.impl, ...options });
  return { client, fetch };
}

// Asserts that a call rejects with a plain Error whose message repeats neither the secret, the code nor the verifier.
async function rejectsQuietly(promise, message) {
  await assert.rejects(promise, (err) => {
    assert.equal(err.constructor, Error);
    assert.match(err.message, message);
    for (const secret of [SECRET, CODE, VERIFIER]) {
      assert.ok(!err.message.includes(secret));
    }
    return true;
  });
}

describe('Google client', () => {
  test('authUrl asks Google for the code flow with scope "openid email", the state and the S256 challenge', () => {
    const { client } = clientWith(claims());
    const url = new URL(client.authUrl({ state: 'the-state', codeChallenge: 'the-challenge' }));
    assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT,
      response_type: 'code',
      scope: 'openid email',
      state: 'the-state',
      code_challenge: 'the-challenge',
      code_challenge_method: 'S256',
    });
    assert.ok(!url.href.includes(SECRET));
  });

  test('exchangeCode posts the code, verifier, secret, redirect_uri and grant_type as a form and returns the account', async () => {
    const { client, fetch } = clientWith(claims());
    assert.deepEqual(await client.exchangeCode({ code: CODE, codeVerifier: VERIFIER }),
      { sub: '1234567890', email: 'ada@example.invalid', emailVerified: true });

    assert.equal(fetch.calls.length, 1);
    const { url, options } = fetch.calls[0];
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['content-type'], 'application/x-www-form-urlencoded');
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(Object.fromEntries(new URLSearchParams(options.body)), {
      code: CODE,
      client_id: CLIENT_ID,
      client_secret: SECRET,
      redirect_uri: REDIRECT,
      grant_type: 'authorization_code',
      code_verifier: VERIFIER,
    });
  });

  test('accepts the issuer without https too', async () => {
    const { client } = clientWith(claims({ iss: 'accounts.google.com' }));
    assert.equal((await client.exchangeCode({ code: CODE, codeVerifier: VERIFIER })).sub, '1234567890');
  });

  test('emailVerified is true only when Google sends email_verified: true', async () => {
    for (const value of [false, 'true', undefined]) {
      const { client } = clientWith(claims({ email_verified: value }));
      assert.equal((await client.exchangeCode({ code: CODE, codeVerifier: VERIFIER })).emailVerified, false);
    }
  });

  test('each failed claim check throws: issuer, audience, expiry, sub and e-mail', async () => {
    const now = Math.floor(Date.now() / 1000);
    const cases = [
      [{ iss: 'https://evil.example.invalid' }, /wrong issuer/],
      [{ iss: undefined }, /wrong issuer/],
      [{ aud: 'another-client' }, /another client/],
      [{ aud: [CLIENT_ID] }, /another client/],
      [{ exp: now - 1 }, /expired/],
      [{ exp: String(now + 3600) }, /expired/],
      [{ exp: undefined }, /expired/],
      [{ sub: undefined }, /no account id/],
      [{ sub: '' }, /no account id/],
      [{ sub: 42 }, /no account id/],
      [{ email: undefined }, /no e-mail address/],
      [{ email: '' }, /no e-mail address/],
    ];
    for (const [overrides, message] of cases) {
      const { client } = clientWith(claims(overrides));
      await rejectsQuietly(client.exchangeCode({ code: CODE, codeVerifier: VERIFIER }), message);
    }
  });

  test('a missing or malformed id_token throws', async () => {
    const payload = (text) => `x.${Buffer.from(text).toString('base64url')}.y`;
    for (const token of [undefined, 42, 'only.two', 'a.b.c.d', payload('not json'), payload('null'), payload('"text"')]) {
      const fetch = fakeFetch(() => reply(200, { id_token: token }));
      const client = createGoogleClient({ clientId: CLIENT_ID, clientSecret: SECRET, redirectUri: REDIRECT, fetchImpl: fetch.impl });
      await rejectsQuietly(client.exchangeCode({ code: CODE, codeVerifier: VERIFIER }), /no readable id_token/);
    }
  });

  test('a non-200 answer throws with the status', async () => {
    for (const status of [400, 401, 500, 201]) {
      const fetch = fakeFetch(() => reply(status, { error: 'invalid_grant' }));
      const client = createGoogleClient({ clientId: CLIENT_ID, clientSecret: SECRET, redirectUri: REDIRECT, fetchImpl: fetch.impl });
      await rejectsQuietly(client.exchangeCode({ code: CODE, codeVerifier: VERIFIER }), new RegExp(`status ${status}`));
    }
  });

  test('a 200 whose body is not JSON throws', async () => {
    const impl = async () => ({ status: 200, ok: true, json: async () => { throw new SyntaxError('Unexpected token'); } });
    const client = createGoogleClient({ clientId: CLIENT_ID, clientSecret: SECRET, redirectUri: REDIRECT, fetchImpl: impl });
    await rejectsQuietly(client.exchangeCode({ code: CODE, codeVerifier: VERIFIER }), /not JSON/);
  });

  test('waits 10 seconds by default and uses timeoutMs when one is given', async (t) => {
    const timeout = t.mock.method(AbortSignal, 'timeout');
    await clientWith(claims()).client.exchangeCode({ code: CODE, codeVerifier: VERIFIER });
    await clientWith(claims(), { timeoutMs: 1234 }).client.exchangeCode({ code: CODE, codeVerifier: VERIFIER });
    assert.deepEqual(timeout.mock.calls.map((call) => call.arguments), [[10000], [1234]]);
  });

  test('a token endpoint slower than timeoutMs is cut off with a timeout error', async () => {
    // A fake fetch that never answers and only rejects when its signal aborts, as the real fetch does.
    const impl = (url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason));
    });
    const client = createGoogleClient({ clientId: CLIENT_ID, clientSecret: SECRET, redirectUri: REDIRECT, fetchImpl: impl, timeoutMs: 20 });
    // AbortSignal.timeout does not hold the event loop open; this timer keeps the test alive until it fires.
    const keepAlive = setTimeout(() => {}, 2000);
    try {
      await rejectsQuietly(client.exchangeCode({ code: CODE, codeVerifier: VERIFIER }), /did not answer in time/);
    } finally {
      clearTimeout(keepAlive);
    }
  });

  test('an AbortError is a timeout, and any other fetch failure is a could-not-reach error', async () => {
    const aborted = async () => {
      throw new DOMException('This operation was aborted', 'AbortError');
    };
    const offline = async () => {
      throw new TypeError('fetch failed');
    };
    const options = { clientId: CLIENT_ID, clientSecret: SECRET, redirectUri: REDIRECT };
    await rejectsQuietly(createGoogleClient({ ...options, fetchImpl: aborted }).exchangeCode({ code: CODE, codeVerifier: VERIFIER }),
      /did not answer in time/);
    await rejectsQuietly(createGoogleClient({ ...options, fetchImpl: offline }).exchangeCode({ code: CODE, codeVerifier: VERIFIER }),
      /could not be reached/);
  });

  test('googleClientFromEnv gives no client unless the client id, the secret and the public URL are all set', () => {
    const env = { GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: SECRET, PUBLIC_BASE_URL: 'http://localhost:3000' };
    for (const name of Object.keys(env)) {
      assert.equal(googleClientFromEnv({ ...env, [name]: undefined }), null);
      assert.equal(googleClientFromEnv({ ...env, [name]: '' }), null);
    }
    assert.equal(googleClientFromEnv({}), null);
  });

  test('googleClientFromEnv builds the redirect URI from PUBLIC_BASE_URL, with or without a trailing slash', () => {
    for (const base of ['https://groups.example.invalid', 'https://groups.example.invalid/']) {
      const client = googleClientFromEnv({ GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: SECRET, PUBLIC_BASE_URL: base });
      const url = new URL(client.authUrl({ state: 's', codeChallenge: 'c' }));
      assert.equal(url.searchParams.get('redirect_uri'), 'https://groups.example.invalid/api/auth/google/callback');
      assert.equal(url.searchParams.get('client_id'), CLIENT_ID);
    }
  });
});

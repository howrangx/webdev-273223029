const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createTestDb, skipDb } = require('./helpers/testDb');
const google = require('../src/services/googleAuth');
const auth = require('../src/services/auth');
const users = require('../src/data/users');
const oauthStates = require('../src/data/oauthStates');
const { AppError } = require('../src/services/errors');

const PASSWORD = 'correct horse battery';

// Asserts that a promise rejects with an AppError of this status, message and code.
async function rejectsWith(promise, status, message, code) {
  await assert.rejects(promise, (err) => {
    assert.ok(err instanceof AppError);
    assert.equal(err.status, status);
    assert.equal(err.message, message);
    assert.equal(err.code, code);
    return true;
  });
}

// Returns a fake Google client that answers exchangeCode with the given identity, or throws when given an Error.
function fakeClient(answer) {
  const calls = [];
  return {
    calls,
    authUrl: ({ state, codeChallenge }) => `https://google.example.invalid/auth?state=${state}&code_challenge=${codeChallenge}`,
    exchangeCode: async (args) => {
      calls.push(args);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

describe('Google sign-in service', { skip: skipDb }, () => {
  let db;

  before(async () => {
    db = await createTestDb();
  });

  after(async () => {
    if (db) await db.drop();
  });

  // Returns every users row, ordered by id, to compare before and after.
  async function usersTable() {
    const { rows } = await db.pool.query('SELECT * FROM users ORDER BY id');
    return rows;
  }

  // Counts the rows of a table in the test schema.
  async function count(table) {
    const { rows } = await db.pool.query(`SELECT count(*)::int AS n FROM ${table}`);
    return rows[0].n;
  }

  // Starts a sign-in with this client and finishes it with the state as both query and cookie.
  async function signInWith(client) {
    const { state } = await google.startGoogleSignIn(db.pool, client);
    return google.finishGoogleSignIn(db.pool, client, { state, cookieState: state, code: 'the-code' });
  }

  // Returns the google_sub stored for an e-mail.
  async function subOf(email) {
    const { rows } = await db.pool.query('SELECT google_sub FROM users WHERE email = $1', [email]);
    return rows[0].google_sub;
  }

  test('AC-2 a verified Google address of a password account that has signed in opens that same account and adds no users row', async () => {
    const { user } = await auth.signUp(db.pool, { email: 'ada@example.invalid', password: PASSWORD });
    const rows = await count('users');

    const client = fakeClient({ sub: 'sub-ada', email: 'Ada@Example.Invalid', emailVerified: true });
    const result = await signInWith(client);
    assert.deepEqual(result.user, user);
    assert.deepEqual(await auth.userForToken(db.pool, result.token), user);
    assert.equal(await count('users'), rows);
    assert.equal(await subOf('ada@example.invalid'), 'sub-ada');
  });

  test('AC-17 an unverified Google address is refused with "Google has not verified this e-mail address." and no users row is created or changed', async (t) => {
    await auth.signUp(db.pool, { email: 'bea@example.invalid', password: PASSWORD });
    const table = await usersTable();
    const sessions = await count('auth_sessions');
    const bySub = t.mock.method(users, 'findUserByGoogleSub');
    const byEmail = t.mock.method(users, 'findUserByEmail');

    for (const email of ['bea@example.invalid', 'new-unverified@example.invalid']) {
      const client = fakeClient({ sub: `sub-${email}`, email, emailVerified: false });
      await rejectsWith(signInWith(client), 403, 'Google has not verified this e-mail address.', 'google-unverified');
    }
    assert.equal(bySub.mock.callCount(), 0);
    assert.equal(byEmail.mock.callCount(), 0);
    assert.deepEqual(await usersTable(), table);
    assert.equal(await count('auth_sessions'), sessions);
  });

  test('an unverified address is refused even for a returning Google account', async () => {
    await users.insertGoogleUser(db.pool, { email: 'cal@example.invalid', sub: 'sub-cal' });
    const client = fakeClient({ sub: 'sub-cal', email: 'cal@example.invalid', emailVerified: false });
    await rejectsWith(signInWith(client), 403, 'Google has not verified this e-mail address.', 'google-unverified');
  });

  test('a returning Google account signs in by its sub even when its Google e-mail changed', async () => {
    const created = await users.insertGoogleUser(db.pool, { email: 'dot@example.invalid', sub: 'sub-dot' });
    const table = await usersTable();
    const client = fakeClient({ sub: 'sub-dot', email: 'dot-new@example.invalid', emailVerified: true });
    const result = await signInWith(client);
    assert.deepEqual(result.user, created);
    assert.deepEqual(await usersTable(), table);
  });

  test('an account that never signed in with its password is refused with 409 and is not linked', async () => {
    await users.upsertUserPassword(db.pool, { email: 'eli@example.invalid', passwordHash: 'h' });
    const table = await usersTable();
    const client = fakeClient({ sub: 'sub-eli', email: 'eli@example.invalid', emailVerified: true });
    await rejectsWith(signInWith(client), 409,
      'Sign in with your e-mail and password once before using Google for this account.', 'google-link');
    assert.deepEqual(await usersTable(), table);
    assert.equal(await subOf('eli@example.invalid'), null);
  });

  test('an account already linked to another Google account is refused with 409 and keeps its sub', async () => {
    const { user } = await auth.signUp(db.pool, { email: 'fin@example.invalid', password: PASSWORD });
    await users.linkGoogleSub(db.pool, { userId: user.id, sub: 'sub-fin-first' });
    const table = await usersTable();
    const client = fakeClient({ sub: 'sub-fin-second', email: 'fin@example.invalid', emailVerified: true });
    await rejectsWith(signInWith(client), 409, 'This account is already linked to another Google account.', 'google-linked');
    assert.deepEqual(await usersTable(), table);
  });

  test('a link that loses a race to another link is refused with 409', async (t) => {
    await auth.signUp(db.pool, { email: 'gil@example.invalid', password: PASSWORD });
    t.mock.method(users, 'linkGoogleSub', async () => null);
    const client = fakeClient({ sub: 'sub-gil', email: 'gil@example.invalid', emailVerified: true });
    await rejectsWith(signInWith(client), 409, 'This account is already linked to another Google account.', 'google-linked');
  });

  test('a new verified address creates one account with no password, which signs in again by its sub', async () => {
    const rows = await count('users');
    const client = fakeClient({ sub: 'sub-hal', email: ' Hal@Example.Invalid ', emailVerified: true });
    const first = await signInWith(client);
    assert.equal(first.user.email, 'hal@example.invalid');
    assert.equal(await count('users'), rows + 1);
    const { rows: [row] } = await db.pool.query('SELECT password_hash, google_sub FROM users WHERE id = $1', [first.user.id]);
    assert.deepEqual(row, { password_hash: null, google_sub: 'sub-hal' });

    const again = await signInWith(client);
    assert.deepEqual(again.user, first.user);
    assert.equal(await count('users'), rows + 1);
  });

  test('a new account that loses a race to another sign-in is refused with 409 "Google sign-in failed. Try again."', async (t) => {
    t.mock.method(users, 'insertGoogleUser', async () => null);
    const client = fakeClient({ sub: 'sub-ivy', email: 'ivy@example.invalid', emailVerified: true });
    await rejectsWith(signInWith(client), 409, 'Google sign-in failed. Try again.', 'google-failed');
  });

  test('both ways of signing in start the same kind of session through startSession', async (t) => {
    const start = t.mock.method(auth, 'startSession');
    const client = fakeClient({ sub: 'sub-jo', email: 'jo@example.invalid', emailVerified: true });
    const result = await signInWith(client);
    assert.equal(start.mock.callCount(), 1);
    assert.deepEqual(start.mock.calls[0].arguments[1], result.user);
    assert.match(result.token, /^[A-Za-z0-9_-]{43}$/);
  });

  test('a reused state is refused with 400 and the code is not exchanged again', async () => {
    const client = fakeClient({ sub: 'sub-kai', email: 'kai@example.invalid', emailVerified: true });
    const { state } = await google.startGoogleSignIn(db.pool, client);
    await google.finishGoogleSignIn(db.pool, client, { state, cookieState: state, code: 'the-code' });
    await rejectsWith(google.finishGoogleSignIn(db.pool, client, { state, cookieState: state, code: 'the-code' }),
      400, 'This sign-in link has expired. Try again.', 'google-expired');
    assert.equal(client.calls.length, 1);
  });

  test('a mismatched, missing or non-string state, cookie or code is refused with 400 before anything is taken', async () => {
    const client = fakeClient({ sub: 'sub-lu', email: 'lu@example.invalid', emailVerified: true });
    const { state } = await google.startGoogleSignIn(db.pool, client);
    const message = 'This sign-in link has expired. Try again.';
    const bad = [
      { state, cookieState: 'another-state', code: 'c' },
      { state: 'another-state', cookieState: state, code: 'c' },
      { cookieState: state, code: 'c' },
      { state, code: 'c' },
      { state, cookieState: state },
      { state, cookieState: state, code: '' },
      { state: [state], cookieState: state, code: 'c' },
      { state, cookieState: state, code: ['c'] },
    ];
    for (const args of bad) {
      await rejectsWith(google.finishGoogleSignIn(db.pool, client, args), 400, message, 'google-expired');
    }
    await rejectsWith(google.finishGoogleSignIn(db.pool, client), 400, message, 'google-expired');
    assert.equal(client.calls.length, 0);

    // The stored state was left alone, so the real callback still works once.
    const result = await google.finishGoogleSignIn(db.pool, client, { state, cookieState: state, code: 'c' });
    assert.equal(result.user.email, 'lu@example.invalid');
  });

  test('an unknown or expired state is refused with 400', async () => {
    const client = fakeClient({ sub: 'sub-mo', email: 'mo@example.invalid', emailVerified: true });
    await rejectsWith(google.finishGoogleSignIn(db.pool, client, { state: 'unknown', cookieState: 'unknown', code: 'c' }),
      400, 'This sign-in link has expired. Try again.', 'google-expired');

    const { state } = await google.startGoogleSignIn(db.pool, client);
    await db.pool.query("UPDATE oauth_states SET expires_at = now() - interval '1 second' WHERE state = $1", [state]);
    await rejectsWith(google.finishGoogleSignIn(db.pool, client, { state, cookieState: state, code: 'c' }),
      400, 'This sign-in link has expired. Try again.', 'google-expired');
    assert.equal(client.calls.length, 0);
  });

  test('a failed code exchange is refused with 502, uses up the state and changes no users row', async () => {
    const client = fakeClient(new Error('Google did not answer in time.'));
    const table = await usersTable();
    const { state } = await google.startGoogleSignIn(db.pool, client);
    await rejectsWith(google.finishGoogleSignIn(db.pool, client, { state, cookieState: state, code: 'c' }),
      502, 'Google sign-in failed. Try again.', 'google-failed');
    assert.equal(await oauthStates.takeState(db.pool, state), null);
    assert.deepEqual(await usersTable(), table);
  });

  test('without a Google client both steps are refused with 503', async () => {
    const message = 'Google sign-in is not set up on this server.';
    await rejectsWith(google.startGoogleSignIn(db.pool, null), 503, message, 'google-unavailable');
    await rejectsWith(google.finishGoogleSignIn(db.pool, null, { state: 's', cookieState: 's', code: 'c' }), 503, message, 'google-unavailable');
  });

  test('startGoogleSignIn stores a random state and verifier for 10 minutes and puts the verifier\'s S256 challenge in the URL', async () => {
    const client = fakeClient(null);
    const started = Date.now();
    const first = await google.startGoogleSignIn(db.pool, client);
    const second = await google.startGoogleSignIn(db.pool, client);
    assert.match(first.state, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(first.state, second.state);

    const { rows: [row] } = await db.pool.query('SELECT code_verifier, expires_at FROM oauth_states WHERE state = $1', [first.state]);
    assert.match(row.code_verifier, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(row.code_verifier, first.state);
    const challenge = crypto.createHash('sha256').update(row.code_verifier).digest('base64url');
    assert.equal(google.codeChallenge(row.code_verifier), challenge);
    assert.equal(first.url, `https://google.example.invalid/auth?state=${first.state}&code_challenge=${challenge}`);

    const tenMinutes = google.STATE_MINUTES * 60 * 1000;
    assert.equal(google.STATE_MINUTES, 10);
    assert.ok(row.expires_at.getTime() >= started + tenMinutes && row.expires_at.getTime() <= Date.now() + tenMinutes);
  });

  test('the exchange gets the code and the verifier stored for that state', async () => {
    const client = fakeClient({ sub: 'sub-ned', email: 'ned@example.invalid', emailVerified: true });
    const { state } = await google.startGoogleSignIn(db.pool, client);
    const { rows: [row] } = await db.pool.query('SELECT code_verifier FROM oauth_states WHERE state = $1', [state]);
    await google.finishGoogleSignIn(db.pool, client, { state, cookieState: state, code: 'the-code' });
    assert.deepEqual(client.calls, [{ code: 'the-code', codeVerifier: row.code_verifier }]);
  });
});

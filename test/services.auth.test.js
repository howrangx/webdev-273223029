const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { createTestDb, skipDb } = require('./helpers/testDb');
const auth = require('../src/services/auth');
const users = require('../src/data/users');
const { AppError } = require('../src/services/errors');

const PASSWORD = 'correct horse battery';

// Asserts that a promise rejects with an AppError of this status and message.
async function rejectsWith(promise, status, message) {
  await assert.rejects(promise, (err) => {
    assert.ok(err instanceof AppError);
    assert.equal(err.name, 'AppError');
    assert.equal(err.status, status);
    assert.equal(err.message, message);
    return true;
  });
}

describe('auth service', { skip: skipDb }, () => {
  let db;

  before(async () => {
    db = await createTestDb();
  });

  after(async () => {
    if (db) await db.drop();
  });

  // Counts the rows of a table in the test schema.
  async function count(table) {
    const { rows } = await db.pool.query(`SELECT count(*)::int AS n FROM ${table}`);
    return rows[0].n;
  }

  test('AC-1 signUp stores a cost-12 bcrypt hash, never the password, and the same password signs in again', async () => {
    const result = await auth.signUp(db.pool, { email: '  Ada@Example.Invalid ', password: PASSWORD });
    assert.equal(result.user.email, 'ada@example.invalid');

    const { rows } = await db.pool.query('SELECT password_hash FROM users WHERE email = $1', ['ada@example.invalid']);
    assert.match(rows[0].password_hash, /^\$2b\$12\$/);
    assert.notEqual(rows[0].password_hash, PASSWORD);
    assert.ok(await bcrypt.compare(PASSWORD, rows[0].password_hash));

    await auth.signOut(db.pool, result.token);
    assert.equal(await auth.userForToken(db.pool, result.token), null);

    const again = await auth.signIn(db.pool, { email: 'ADA@example.invalid', password: PASSWORD });
    assert.deepEqual(again.user, result.user);
    assert.deepEqual(await auth.userForToken(db.pool, again.token), result.user);
  });

  test('the session id is 32 random bytes in base64url, only its SHA-256 hex is stored, and it lasts 7 days', async () => {
    const before = Date.now();
    const { token, expiresAt, user } = await auth.signUp(db.pool, { email: 'bob@example.invalid', password: PASSWORD });
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(Buffer.from(token, 'base64url').length, 32);

    const { rows } = await db.pool.query('SELECT token_hash, expires_at FROM auth_sessions WHERE user_id = $1', [user.id]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].token_hash, crypto.createHash('sha256').update(token).digest('hex'));
    assert.equal(rows[0].token_hash, auth.hashToken(token));
    assert.notEqual(rows[0].token_hash, token);

    const week = auth.SESSION_DAYS * 24 * 60 * 60 * 1000;
    assert.equal(rows[0].expires_at.getTime(), expiresAt.getTime());
    assert.ok(expiresAt.getTime() >= before + week && expiresAt.getTime() <= Date.now() + week);
  });

  test('signUp refuses an invalid e-mail with 400', async () => {
    await rejectsWith(auth.signUp(db.pool, { email: 'not-an-address', password: PASSWORD }), 400, 'Enter a valid e-mail address.');
    await rejectsWith(auth.signUp(db.pool, { email: 42, password: PASSWORD }), 400, 'Enter a valid e-mail address.');
    await rejectsWith(auth.signUp(db.pool), 400, 'Enter a valid e-mail address.');
  });

  test('signUp refuses a password that is too short, missing or longer than 72 bytes with 400', async () => {
    const email = 'cy@example.invalid';
    await rejectsWith(auth.signUp(db.pool, { email, password: 'short' }), 400, 'Choose a password of at least 8 characters.');
    await rejectsWith(auth.signUp(db.pool, { email, password: 12345678 }), 400, 'Choose a password of at least 8 characters.');
    await rejectsWith(auth.signUp(db.pool, { email, password: 'é'.repeat(37) }), 400, 'Choose a password of at most 72 bytes.');
    const { rows } = await db.pool.query('SELECT count(*)::int AS n FROM users WHERE email = $1', [email]);
    assert.equal(rows[0].n, 0);
  });

  test('signUp refuses an e-mail that already has an account with 409 and adds no row', async () => {
    await auth.signUp(db.pool, { email: 'dee@example.invalid', password: PASSWORD });
    const users = await count('users');
    await rejectsWith(auth.signUp(db.pool, { email: 'DEE@example.invalid', password: 'another password' }), 409,
      'An account with this e-mail already exists.');
    assert.equal(await count('users'), users);
  });

  test('AC-16 a wrong password and an unknown e-mail get the same "Wrong e-mail or password" and start no session', async () => {
    await auth.signUp(db.pool, { email: 'eva@example.invalid', password: PASSWORD });
    const sessions = await count('auth_sessions');
    await rejectsWith(auth.signIn(db.pool, { email: 'eva@example.invalid', password: 'wrong password' }), 401, 'Wrong e-mail or password');
    await rejectsWith(auth.signIn(db.pool, { email: 'nobody@example.invalid', password: PASSWORD }), 401, 'Wrong e-mail or password');
    assert.equal(auth.WRONG_CREDENTIALS, 'Wrong e-mail or password');
    assert.equal(await count('auth_sessions'), sessions);
  });

  test('an account made with Google, which has no password, gets "Wrong e-mail or password" from a password sign-in', async (t) => {
    await users.insertGoogleUser(db.pool, { email: 'gia@example.invalid', sub: 'sub-gia' });
    const sessions = await count('auth_sessions');
    const compare = t.mock.method(bcrypt, 'compare');
    await rejectsWith(auth.signIn(db.pool, { email: 'gia@example.invalid', password: PASSWORD }), 401, 'Wrong e-mail or password');
    // The dummy hash is still compared, so the answer takes as long as for any other wrong password.
    assert.equal(compare.mock.callCount(), 1);
    assert.match(compare.mock.calls[0].arguments[1], /^\$2b\$12\$/);
    assert.equal(await count('auth_sessions'), sessions);
  });

  test('a password sign-in records password_signed_in_at, and a wrong password does not', async () => {
    await users.upsertUserPassword(db.pool, { email: 'hap@example.invalid', passwordHash: await auth.hashPassword(PASSWORD) });
    const signedInAt = async () => (await users.findUserByEmail(db.pool, 'hap@example.invalid')).passwordSignedInAt;

    await rejectsWith(auth.signIn(db.pool, { email: 'hap@example.invalid', password: 'wrong password' }), 401, 'Wrong e-mail or password');
    assert.equal(await signedInAt(), null);
    await auth.signIn(db.pool, { email: 'hap@example.invalid', password: PASSWORD });
    assert.ok(await signedInAt() instanceof Date);
  });

  test('signIn refuses a missing e-mail or password with 400', async () => {
    const message = 'Enter your e-mail and password.';
    await rejectsWith(auth.signIn(db.pool, { email: '   ', password: PASSWORD }), 400, message);
    await rejectsWith(auth.signIn(db.pool, { email: 'eva@example.invalid', password: '' }), 400, message);
    await rejectsWith(auth.signIn(db.pool, { email: 'eva@example.invalid', password: ['x'] }), 400, message);
    await rejectsWith(auth.signIn(db.pool), 400, message);
  });

  test('an expired session is treated as signed out', async () => {
    const { user, token } = await auth.signUp(db.pool, { email: 'fay@example.invalid', password: PASSWORD });
    await db.pool.query("UPDATE auth_sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1", [user.id]);
    assert.equal(await auth.userForToken(db.pool, token), null);
  });

  test('userForToken answers null for a missing, empty, non-string or unknown session id', async () => {
    assert.equal(await auth.userForToken(db.pool, undefined), null);
    assert.equal(await auth.userForToken(db.pool, ''), null);
    assert.equal(await auth.userForToken(db.pool, 123), null);
    assert.equal(await auth.userForToken(db.pool, 'unknown-token'), null);
  });

  test('signOut without a session id does nothing and removes no other session', async () => {
    const { token, user } = await auth.signUp(db.pool, { email: 'gus@example.invalid', password: PASSWORD });
    const sessions = await count('auth_sessions');
    await auth.signOut(db.pool, undefined);
    await auth.signOut(db.pool, '');
    await auth.signOut(db.pool, 'unknown-token');
    assert.equal(await count('auth_sessions'), sessions);
    assert.deepEqual(await auth.userForToken(db.pool, token), user);
  });
});

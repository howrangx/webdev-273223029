const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const users = require('../data/users');
const authSessions = require('../data/authSessions');
const { AppError } = require('./errors');

const BCRYPT_COST = 12;
const SESSION_DAYS = 7;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
const MIN_PASSWORD = 8;
// bcrypt ignores every byte after the 72nd.
const MAX_PASSWORD_BYTES = 72;
const WRONG_CREDENTIALS = 'Wrong e-mail or password';
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// A cost-12 hash of a random string, compared against when the e-mail is unknown so both failures take as long.
const DUMMY_HASH = '$2b$12$P5bg1vSgizXRSLKMDWreh.P97gZABearT3YMVCI6nfyqWVeCfepNy';

// Trims and lower-cases an e-mail; anything that is not a string becomes ''.
function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

// Returns the SHA-256 hex of a session id, the only form stored in auth_sessions.
function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Returns the cost-12 bcrypt hash of a password.
function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_COST);
}

// Starts a session for a user; returns the user, the session id for the cookie, and its expiry.
async function startSession(pool, user) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await authSessions.insertSession(pool, { tokenHash: hashToken(token), userId: user.id, expiresAt });
  return { user, token, expiresAt };
}

// Creates an account with a bcrypt hash of the password and signs it in.
async function signUp(pool, { email, password } = {}) {
  const address = normalizeEmail(email);
  if (!EMAIL_SHAPE.test(address)) {
    throw new AppError(400, 'Enter a valid e-mail address.');
  }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    throw new AppError(400, `Choose a password of at least ${MIN_PASSWORD} characters.`);
  }
  if (Buffer.byteLength(password) > MAX_PASSWORD_BYTES) {
    throw new AppError(400, `Choose a password of at most ${MAX_PASSWORD_BYTES} bytes.`);
  }
  const passwordHash = await hashPassword(password);
  const user = await users.insertUser(pool, { email: address, passwordHash });
  if (!user) {
    throw new AppError(409, 'An account with this e-mail already exists.');
  }
  return startSession(pool, user);
}

// Checks an e-mail and password, records the password sign-in and starts a session; one message for every wrong combination.
async function signIn(pool, { email, password } = {}) {
  const address = normalizeEmail(email);
  if (!address || typeof password !== 'string' || !password) {
    throw new AppError(400, 'Enter your e-mail and password.');
  }
  const found = await users.findUserByEmail(pool, address);
  // An account made with Google has no hash, so it is compared like an unknown e-mail.
  const hash = found && found.passwordHash;
  const matches = await bcrypt.compare(password, hash || DUMMY_HASH);
  if (!hash || !matches) {
    throw new AppError(401, WRONG_CREDENTIALS);
  }
  await users.markPasswordSignIn(pool, found.id);
  return startSession(pool, { id: found.id, email: found.email });
}

// Ends the session with this id; without an id there is nothing to end.
async function signOut(pool, token) {
  if (typeof token !== 'string' || !token) {
    return;
  }
  await authSessions.deleteSession(pool, hashToken(token));
}

// Returns the user of a valid session id, or null when the id is missing, unknown or expired.
async function userForToken(pool, token) {
  if (typeof token !== 'string' || !token) {
    return null;
  }
  return authSessions.findUserBySessionHash(pool, hashToken(token));
}

module.exports = {
  signUp, signIn, signOut, userForToken, startSession, normalizeEmail, hashPassword, hashToken, SESSION_DAYS, WRONG_CREDENTIALS,
};

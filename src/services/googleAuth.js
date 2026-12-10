const crypto = require('node:crypto');
const users = require('../data/users');
const oauthStates = require('../data/oauthStates');
const auth = require('./auth');
const { AppError } = require('./errors');

const STATE_MINUTES = 10;
const STATE_MS = STATE_MINUTES * 60 * 1000;

// Returns 32 random bytes in base64url, the form of the state and the PKCE verifier.
function randomToken() {
  return crypto.randomBytes(32).toString('base64url');
}

// Returns the S256 code challenge of a PKCE verifier: the base64url SHA-256 of it.
function codeChallenge(verifier) {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

// Returns true when value is a string with at least one character.
function filled(value) {
  return typeof value === 'string' && value.length > 0;
}

// Throws the 503 for a server without a Google client.
function requireClient(client) {
  if (!client) {
    throw new AppError(503, 'Google sign-in is not set up on this server.', 'google-unavailable');
  }
}

// Stores a new state and verifier for 10 minutes and returns Google's sign-in URL and the state for the cookie.
async function startGoogleSignIn(pool, client) {
  requireClient(client);
  const state = randomToken();
  const codeVerifier = randomToken();
  await oauthStates.insertState(pool, { state, codeVerifier, expiresAt: new Date(Date.now() + STATE_MS) });
  return { url: client.authUrl({ state, codeChallenge: codeChallenge(codeVerifier) }), state };
}

// Finds or links the account for a verified Google identity, or creates one without a password.
async function accountFor(pool, { sub, email }) {
  const returning = await users.findUserByGoogleSub(pool, sub);
  if (returning) return returning;

  const found = await users.findUserByEmail(pool, auth.normalizeEmail(email));
  if (found) {
    if (found.googleSub) {
      throw new AppError(409, 'This account is already linked to another Google account.', 'google-linked');
    }
    if (!found.passwordSignedInAt) {
      throw new AppError(409, 'Sign in with your e-mail and password once before using Google for this account.', 'google-link');
    }
    const linked = await users.linkGoogleSub(pool, { userId: found.id, sub });
    if (!linked) {
      throw new AppError(409, 'This account is already linked to another Google account.', 'google-linked');
    }
    return linked;
  }

  const created = await users.insertGoogleUser(pool, { email: auth.normalizeEmail(email), sub });
  // Null means another sign-in took the e-mail or the account id a moment ago; a retry finds it by sub.
  if (!created) {
    throw new AppError(409, 'Google sign-in failed. Try again.', 'google-failed');
  }
  return created;
}

// Checks the callback's state against the cookie and the stored row, trades the code, and starts a session for the account.
async function finishGoogleSignIn(pool, client, { state, cookieState, code } = {}) {
  requireClient(client);
  const expired = new AppError(400, 'This sign-in link has expired. Try again.', 'google-expired');
  if (!filled(state) || !filled(cookieState) || !filled(code) || state !== cookieState) {
    throw expired;
  }
  const stored = await oauthStates.takeState(pool, state);
  if (!stored) {
    throw expired;
  }

  let identity;
  try {
    identity = await client.exchangeCode({ code, codeVerifier: stored.codeVerifier });
  } catch {
    throw new AppError(502, 'Google sign-in failed. Try again.', 'google-failed');
  }
  if (!identity.emailVerified) {
    throw new AppError(403, 'Google has not verified this e-mail address.', 'google-unverified');
  }

  const user = await accountFor(pool, identity);
  return auth.startSession(pool, user);
}

module.exports = { startGoogleSignIn, finishGoogleSignIn, codeChallenge, STATE_MINUTES };

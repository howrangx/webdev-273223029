const auth = require('../services/auth');

const COOKIE_NAME = 'sid';
const COOKIE_MAX_AGE = auth.SESSION_DAYS * 24 * 60 * 60;

// Parses a Cookie header into a name → value object; a value that does not decode is kept as is.
function parseCookies(header) {
  const cookies = {};
  if (!header) {
    return cookies;
  }
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    const name = part.slice(0, at).trim();
    const raw = part.slice(at + 1).trim();
    try {
      cookies[name] = decodeURIComponent(raw);
    } catch {
      cookies[name] = raw;
    }
  }
  return cookies;
}

// Builds the Set-Cookie value that stores a session id, or clears it when token is empty.
function sessionCookie(token, { secure }) {
  const parts = [`${COOKIE_NAME}=${token}`, 'HttpOnly', 'SameSite=Lax', 'Path=/', `Max-Age=${token ? COOKIE_MAX_AGE : 0}`];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

// Middleware that puts the signed-in user on req.user (or null) and the session id on req.sessionToken.
function loadUser(pool) {
  return async (req, res, next) => {
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
    req.sessionToken = token;
    req.user = await auth.userForToken(pool, token);
    next();
  };
}

// Middleware that answers 401 with { error } unless someone is signed in.
function requireUser(req, res, next) {
  if (!req.user) {
    res.status(401).json({ error: 'Sign in to continue.' });
    return;
  }
  next();
}

module.exports = { parseCookies, sessionCookie, loadUser, requireUser, COOKIE_NAME };

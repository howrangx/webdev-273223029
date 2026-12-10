const express = require('express');
const auth = require('../services/auth');
const googleAuth = require('../services/googleAuth');
const { AppError } = require('../services/errors');
const { sessionCookie, requireUser, parseCookies } = require('./session');

const OAUTH_COOKIE = 'oauth_state';
const OAUTH_PATH = '/api/auth/google';
const OAUTH_MAX_AGE = googleAuth.STATE_MINUTES * 60;

// Builds the Set-Cookie value that holds a Google sign-in's state, or clears it when state is empty.
function oauthStateCookie(state, { secure }) {
  const parts = [`${OAUTH_COOKIE}=${state}`, 'HttpOnly', 'SameSite=Lax', `Path=${OAUTH_PATH}`, `Max-Age=${state ? OAUTH_MAX_AGE : 0}`];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

// Sends the browser to the sign-in page with the error's code; an unexpected error is logged by its stack and shown as google-failed.
function redirectToLogin(res, err) {
  if (!(err instanceof AppError)) {
    // Only the stack is logged, never the query, which holds the code.
    console.error(err.stack);
  }
  const code = err instanceof AppError && err.code ? err.code : 'google-failed';
  res.redirect(`/login?error=${encodeURIComponent(code)}`);
}

// Routes for signing up, signing in with a password or with Google, signing out, and reading the signed-in user.
function authRoutes({ pool, secureCookie, googleClient = null }) {
  const router = express.Router();

  router.post('/api/auth/signup', async (req, res) => {
    const { user, token } = await auth.signUp(pool, req.body || {});
    res.set('Set-Cookie', sessionCookie(token, { secure: secureCookie }));
    res.status(201).json({ user });
  });

  router.post('/api/auth/login', async (req, res) => {
    const { user, token } = await auth.signIn(pool, req.body || {});
    res.set('Set-Cookie', sessionCookie(token, { secure: secureCookie }));
    res.json({ user });
  });

  router.post('/api/auth/logout', async (req, res) => {
    await auth.signOut(pool, req.sessionToken);
    res.set('Set-Cookie', sessionCookie('', { secure: secureCookie }));
    res.status(204).end();
  });

  router.get('/api/me', requireUser, (req, res) => {
    res.json({ user: req.user });
  });

  router.get(OAUTH_PATH, async (req, res) => {
    try {
      const { url, state } = await googleAuth.startGoogleSignIn(pool, googleClient);
      res.append('Set-Cookie', oauthStateCookie(state, { secure: secureCookie }));
      res.redirect(url);
    } catch (err) {
      redirectToLogin(res, err);
    }
  });

  router.get(`${OAUTH_PATH}/callback`, async (req, res) => {
    // The state cookie is used up whatever happens next.
    res.append('Set-Cookie', oauthStateCookie('', { secure: secureCookie }));
    if (req.query.error !== undefined) {
      res.redirect('/login?error=google-cancelled');
      return;
    }
    try {
      const { token } = await googleAuth.finishGoogleSignIn(pool, googleClient, {
        state: req.query.state,
        cookieState: parseCookies(req.headers.cookie)[OAUTH_COOKIE],
        code: req.query.code,
      });
      res.append('Set-Cookie', sessionCookie(token, { secure: secureCookie }));
      res.redirect('/groups');
    } catch (err) {
      redirectToLogin(res, err);
    }
  });

  return router;
}

module.exports = { authRoutes, oauthStateCookie, OAUTH_COOKIE };

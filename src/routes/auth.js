const express = require('express');
const auth = require('../services/auth');
const { sessionCookie, requireUser } = require('./session');

// Routes for signing up, signing in, signing out, and reading the signed-in user.
function authRoutes({ pool, secureCookie }) {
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

  return router;
}

module.exports = { authRoutes };

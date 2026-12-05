const express = require('express');
const sessions = require('../services/sessions');
const { requireUser } = require('./session');

// Routes for the signed-in user's upcoming sessions and for editing or deleting one session.
function sessionRoutes({ pool }) {
  const router = express.Router();
  router.use('/api/sessions', requireUser);

  router.get('/api/sessions/upcoming', async (req, res) => {
    res.json({ sessions: await sessions.upcomingSessions(pool, req.user.id) });
  });

  router.patch('/api/sessions/:id', async (req, res) => {
    res.json({ session: await sessions.updateSession(pool, req.user.id, req.params.id, req.body || {}) });
  });

  router.delete('/api/sessions/:id', async (req, res) => {
    await sessions.deleteSession(pool, req.user.id, req.params.id);
    res.status(204).end();
  });

  return router;
}

module.exports = { sessionRoutes };

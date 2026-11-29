const express = require('express');
const groups = require('../services/groups');
const { requireUser } = require('./session');

// Routes for the study groups list.
function groupRoutes({ pool }) {
  const router = express.Router();

  router.get('/api/groups', requireUser, async (req, res) => {
    res.json({ groups: await groups.listGroups(pool) });
  });

  return router;
}

module.exports = { groupRoutes };

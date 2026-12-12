const express = require('express');
const { checkHealth } = require('../services/health');

// The route a host probes to see whether the app and its database are up.
function healthRoutes({ pool }) {
  const router = express.Router();

  router.get('/health', async (req, res) => {
    try {
      res.json(await checkHealth(pool));
    } catch (err) {
      // Answered here because the shared error handler would leave out ok: false.
      res.status(err.status).json({ ok: false, error: err.message });
    }
  });

  return router;
}

module.exports = { healthRoutes };

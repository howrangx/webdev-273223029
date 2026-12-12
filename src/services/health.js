const { ping } = require('../data/db');
const { AppError } = require('./errors');

const DATABASE_DOWN = 'The database is not reachable.';

// Reports whether the app can reach its database; a failure is logged by its stack and becomes a 503.
async function checkHealth(pool) {
  try {
    await ping(pool);
  } catch (err) {
    console.error(err.stack);
    throw new AppError(503, DATABASE_DOWN);
  }
  return { ok: true, database: 'up' };
}

module.exports = { checkHealth, DATABASE_DOWN };

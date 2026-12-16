const { Pool } = require('pg');

// Matches a plain lower-case schema name, the only kind createPool accepts.
const SCHEMA_NAME = /^[a-z_][a-z0-9_]*$/;

// How long a new connection may take before it fails, so an unreachable host gives an error instead of a hang.
const CONNECTION_TIMEOUT_MS = 10000;

// Builds a connection pool; with a schema, every connection starts with it as its search_path.
function createPool({ connectionString, schema }) {
  if (!connectionString) {
    throw new Error('No database connection string was given.');
  }
  if (schema !== undefined && !SCHEMA_NAME.test(schema)) {
    throw new Error(`"${schema}" is not a valid schema name.`);
  }
  // The server applies the option when the connection opens, before any query runs.
  const options = schema ? `-c search_path=${schema}` : undefined;
  const pool = new Pool({ connectionString, options, connectionTimeoutMillis: CONNECTION_TIMEOUT_MS });
  // Logs a dropped idle connection to stderr; the pool has already removed it, and the process keeps running.
  pool.on('error', (err) => console.error(`Idle database connection lost: ${err.message}`));
  return pool;
}

// Runs fn with one client inside BEGIN/COMMIT; any error rolls everything back and is rethrown.
async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Runs one trivial query; it rejects when the database cannot be reached.
async function ping(pool) {
  await pool.query('SELECT 1');
}

module.exports = { createPool, withTransaction, ping, SCHEMA_NAME, CONNECTION_TIMEOUT_MS };

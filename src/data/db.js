const { Pool } = require('pg');

// Matches a plain lower-case schema name, the only kind createPool accepts.
const SCHEMA_NAME = /^[a-z_][a-z0-9_]*$/;

// Builds a connection pool; with a schema, every connection uses it as its search_path.
function createPool({ connectionString, schema }) {
  if (!connectionString) {
    throw new Error('No database connection string was given.');
  }
  if (schema !== undefined && !SCHEMA_NAME.test(schema)) {
    throw new Error(`"${schema}" is not a valid schema name.`);
  }
  const pool = new Pool({ connectionString });
  if (schema) {
    pool.on('connect', (client) => client.query(`SET search_path TO ${schema}`));
  }
  return pool;
}

module.exports = { createPool, SCHEMA_NAME };

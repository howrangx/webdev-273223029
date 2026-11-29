const { Pool } = require('pg');

// Matches a plain lower-case schema name, the only kind createPool accepts.
const SCHEMA_NAME = /^[a-z_][a-z0-9_]*$/;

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
  return new Pool({ connectionString, options });
}

module.exports = { createPool, SCHEMA_NAME };

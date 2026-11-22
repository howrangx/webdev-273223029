const crypto = require('node:crypto');
const { Pool } = require('pg');
const { createPool } = require('../../src/data/db');
const { migrate } = require('../../src/data/migrate');

const url = process.env.TEST_DATABASE_URL;

// The skip reason for database tests: skipped locally without a URL, never skipped in CI.
const skipDb = !url && !process.env.CI ? 'TEST_DATABASE_URL not set' : false;

// Creates a schema with a random name on TEST_DATABASE_URL, migrates it, and returns its pool and a drop function.
async function createTestDb() {
  if (!url) {
    throw new Error('TEST_DATABASE_URL is not set in CI.');
  }
  const schema = `test_${crypto.randomBytes(6).toString('hex')}`;
  const admin = new Pool({ connectionString: url, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = createPool({ connectionString: url, schema });

  // Closes the pool and removes the schema with everything in it.
  async function drop() {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }

  try {
    await migrate(pool);
  } catch (err) {
    // A failed migration still leaves no schema or open pool behind.
    await drop();
    throw err;
  }

  return { pool, schema, drop };
}

module.exports = { createTestDb, skipDb };

// Turns a users row into the camelCase shape the services use.
function toUser(row) {
  return { id: Number(row.id), email: row.email };
}

// Inserts a user; returns { id, email }, or null when the e-mail is already taken.
async function insertUser(pool, { email, passwordHash }) {
  const { rows } = await pool.query(
    'INSERT INTO users (email, password_hash) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING RETURNING id, email',
    [email, passwordHash],
  );
  return rows.length ? toUser(rows[0]) : null;
}

// Finds a user by e-mail, including the password hash; returns null when there is none.
async function findUserByEmail(pool, email) {
  const { rows } = await pool.query('SELECT id, email, password_hash FROM users WHERE email = $1', [email]);
  return rows.length ? { ...toUser(rows[0]), passwordHash: rows[0].password_hash } : null;
}

// Inserts a user or replaces the password hash of the existing one; returns { id, email }.
async function upsertUserPassword(pool, { email, passwordHash }) {
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash) VALUES ($1, $2)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
     RETURNING id, email`,
    [email, passwordHash],
  );
  return toUser(rows[0]);
}

module.exports = { insertUser, findUserByEmail, upsertUserPassword };

// Turns a users row into the camelCase shape the services use.
function toUser(row) {
  return { id: Number(row.id), email: row.email };
}

// Inserts a user that has just signed up with a password; returns { id, email }, or null when the e-mail is already taken.
async function insertUser(pool, { email, passwordHash }) {
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, password_signed_in_at) VALUES ($1, $2, now())
     ON CONFLICT (email) DO NOTHING RETURNING id, email`,
    [email, passwordHash],
  );
  return rows.length ? toUser(rows[0]) : null;
}

// Finds a user by e-mail, with the password hash, Google id and last password sign-in; returns null when there is none.
async function findUserByEmail(pool, email) {
  const { rows } = await pool.query(
    'SELECT id, email, password_hash, google_sub, password_signed_in_at FROM users WHERE email = $1',
    [email],
  );
  if (!rows.length) return null;
  const row = rows[0];
  return { ...toUser(row), passwordHash: row.password_hash, googleSub: row.google_sub, passwordSignedInAt: row.password_signed_in_at };
}

// Finds the user linked to a Google account id; returns { id, email } or null.
async function findUserByGoogleSub(pool, sub) {
  const { rows } = await pool.query('SELECT id, email FROM users WHERE google_sub = $1', [sub]);
  return rows.length ? toUser(rows[0]) : null;
}

// Links a Google account id to a user that has none yet; returns { id, email }, or null when the user is already linked or missing.
async function linkGoogleSub(pool, { userId, sub }) {
  const { rows } = await pool.query(
    'UPDATE users SET google_sub = $2 WHERE id = $1 AND google_sub IS NULL RETURNING id, email',
    [userId, sub],
  );
  return rows.length ? toUser(rows[0]) : null;
}

// Inserts a user with a Google account id and no password; returns { id, email }, or null when the e-mail or id is taken.
async function insertGoogleUser(pool, { email, sub }) {
  const { rows } = await pool.query(
    'INSERT INTO users (email, google_sub) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id, email',
    [email, sub],
  );
  return rows.length ? toUser(rows[0]) : null;
}

// Records that a user has just signed in with their password.
async function markPasswordSignIn(pool, userId) {
  await pool.query('UPDATE users SET password_signed_in_at = now() WHERE id = $1', [userId]);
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

module.exports = {
  insertUser, findUserByEmail, findUserByGoogleSub, linkGoogleSub, insertGoogleUser, markPasswordSignIn, upsertUserPassword,
};

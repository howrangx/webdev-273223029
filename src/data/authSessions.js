// Stores a sign-in session under the SHA-256 hex of its id.
async function insertSession(pool, { tokenHash, userId, expiresAt }) {
  await pool.query(
    'INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
    [tokenHash, userId, expiresAt],
  );
}

// Finds the user of a session that has not expired; returns { id, email } or null.
async function findUserBySessionHash(pool, tokenHash) {
  const { rows } = await pool.query(
    `SELECT u.id, u.email FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [tokenHash],
  );
  return rows.length ? { id: Number(rows[0].id), email: rows[0].email } : null;
}

// Removes a session; removing one that does not exist does nothing.
async function deleteSession(pool, tokenHash) {
  await pool.query('DELETE FROM auth_sessions WHERE token_hash = $1', [tokenHash]);
}

module.exports = { insertSession, findUserBySessionHash, deleteSession };

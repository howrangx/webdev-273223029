// Stores the state and PKCE verifier of a Google sign-in in progress, after removing expired ones.
async function insertState(pool, { state, codeVerifier, expiresAt }) {
  await pool.query('DELETE FROM oauth_states WHERE expires_at <= now()');
  await pool.query(
    'INSERT INTO oauth_states (state, code_verifier, expires_at) VALUES ($1, $2, $3)',
    [state, codeVerifier, expiresAt],
  );
}

// Deletes a state and returns { codeVerifier } when it had not expired; returns null when it is unknown or expired.
async function takeState(pool, state) {
  const { rows } = await pool.query(
    'DELETE FROM oauth_states WHERE state = $1 RETURNING code_verifier, expires_at > now() AS live',
    [state],
  );
  return rows.length && rows[0].live ? { codeVerifier: rows[0].code_verifier } : null;
}

module.exports = { insertState, takeState };

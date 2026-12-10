-- Sign in with Google: accounts without a password, the linked Google account id, and the one-time state of a sign-in.

ALTER TABLE users
  ALTER COLUMN password_hash DROP NOT NULL,
  ADD COLUMN google_sub text UNIQUE,
  ADD COLUMN password_signed_in_at timestamptz;

-- One row per Google sign-in in progress; deleted when its callback uses it.
CREATE TABLE oauth_states (
  state text PRIMARY KEY,
  code_verifier text NOT NULL,
  expires_at timestamptz NOT NULL
);

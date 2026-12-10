// The only file that talks to Google's sign-in endpoints: the authorization URL and the code exchange, on the built-in fetch.

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const CALLBACK_PATH = '/api/auth/google/callback';
const DEFAULT_TIMEOUT_MS = 10000;

// Returns the claims in the payload of an id_token, or null when it is not a three-part token with a JSON payload.
function decodePayload(idToken) {
  if (typeof idToken !== 'string') return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return claims && typeof claims === 'object' ? claims : null;
  } catch {
    return null;
  }
}

// Returns true when value is a string with at least one character.
function filled(value) {
  return typeof value === 'string' && value.length > 0;
}

// Builds a client whose exchangeCode returns { sub, email, emailVerified } or throws a plain Error.
function createGoogleClient({ clientId, clientSecret, redirectUri, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  // Returns the Google URL that asks the user to sign in, carrying the state and the S256 code challenge.
  function authUrl({ state, codeChallenge }) {
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    return `${AUTH_URL}?${params}`;
  }

  // Trades a code for an id_token and checks its claims; error messages never include the code, tokens, verifier, secret or body.
  async function exchangeCode({ code, codeVerifier }) {
    let res;
    try {
      res = await fetchImpl(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          code_verifier: codeVerifier,
        }).toString(),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (err.name === 'TimeoutError' || err.name === 'AbortError') {
        throw new Error('Google did not answer in time.');
      }
      throw new Error('Google could not be reached.');
    }
    if (res.status !== 200) {
      throw new Error(`Google's token endpoint answered with status ${res.status}.`);
    }
    let data;
    try {
      data = await res.json();
    } catch {
      throw new Error("Google's token endpoint sent an answer that is not JSON.");
    }
    // The token comes straight from Google over TLS, so its claims are checked instead of its signature.
    const claims = decodePayload(data?.id_token);
    if (!claims) {
      throw new Error('Google sent no readable id_token.');
    }
    if (!ISSUERS.includes(claims.iss)) {
      throw new Error('The id_token has the wrong issuer.');
    }
    if (claims.aud !== clientId) {
      throw new Error('The id_token is for another client.');
    }
    if (typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) {
      throw new Error('The id_token has expired.');
    }
    if (!filled(claims.sub)) {
      throw new Error('The id_token has no account id.');
    }
    if (!filled(claims.email)) {
      throw new Error('The id_token has no e-mail address.');
    }
    return { sub: claims.sub, email: claims.email, emailVerified: claims.email_verified === true };
  }

  return { authUrl, exchangeCode };
}

// Builds the Google client when GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and PUBLIC_BASE_URL are set; null otherwise.
function googleClientFromEnv(env = process.env) {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, PUBLIC_BASE_URL: baseUrl } = env;
  if (!clientId || !clientSecret || !baseUrl) return null;
  return createGoogleClient({ clientId, clientSecret, redirectUri: baseUrl.replace(/\/+$/, '') + CALLBACK_PATH });
}

module.exports = { createGoogleClient, googleClientFromEnv, CALLBACK_PATH };

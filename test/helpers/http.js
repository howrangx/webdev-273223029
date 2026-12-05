const { createApp } = require('../../src/app');

// Starts the app on a free port; returns its base URL and a close function.
async function startApp(options) {
  const server = createApp(options).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const close = () => new Promise((resolve) => server.close(resolve));
  return { base, close };
}

// Sends a JSON body with an optional cookie and never follows redirects.
function request(base, pathname, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  return fetch(base + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
}

// Returns the name=value part of the session cookie a response sets, or null.
function sessionCookieFrom(res) {
  const header = res.headers.getSetCookie().find((value) => value.startsWith('sid='));
  return header ? header.split(';')[0] : null;
}

// Signs up a new account and returns its id and session cookie.
async function signUp(base, email) {
  const res = await request(base, '/api/auth/signup', { method: 'POST', body: { email, password: 'correct horse battery' } });
  if (res.status !== 201) {
    throw new Error(`Sign-up for ${email} answered ${res.status}.`);
  }
  const { user } = await res.json();
  return { id: user.id, cookie: sessionCookieFrom(res) };
}

module.exports = { startApp, request, sessionCookieFrom, signUp };

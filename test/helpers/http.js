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

module.exports = { startApp, request, sessionCookieFrom };

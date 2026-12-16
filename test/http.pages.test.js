const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { startApp, request, sessionCookieFrom } = require('./helpers/http');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// Asserts a page has lang, a real title, and a label for every input and select.
function assertPageBasics(html, title) {
  assert.match(html, /<html lang="en">/);
  assert.match(html, new RegExp(`<title>${title}</title>`));
  const inputs = [...html.matchAll(/<(?:input|select)[^>]*\sid="([^"]+)"/g)].map((match) => match[1]);
  for (const id of inputs) {
    assert.match(html, new RegExp(`<label for="${id}">`), `#${id} has a label`);
  }
  assert.equal((html.match(/<(input|select)\b/g) || []).length, inputs.length, 'every input and select has an id');
}

// Asserts the shared header: links to Groups and My sessions, the current one marked, and Sign out.
function assertHeader(html, current) {
  assert.match(html, /<nav class="topnav" aria-label="Main">/);
  for (const href of ['/groups', '/sessions']) {
    const marked = href === current ? ' aria-current="page"' : '';
    assert.match(html, new RegExp(`<a href="${href}"${marked}>`), href);
  }
  assert.match(html, /id="sign-out"/);
}

describe('pages over HTTP', { skip: skipDb }, () => {
  let db;
  let app;
  let cookie;

  before(async () => {
    db = await createTestDb();
    app = await startApp({ pool: db.pool, publicBaseUrl: 'http://localhost:3000' });
  });

  after(async () => {
    if (app) await app.close();
    if (db) await db.drop();
  });

  test('GET /login serves the sign-in page with labelled inputs, lang and title', async () => {
    const res = await request(app.base, '/login');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assertPageBasics(html, 'Sign in · Study Groups');
    assert.match(html, /id="signin-form"/);
    assert.match(html, /id="signup-form"/);
  });

  test('GET /login offers "Sign in with Google" as a real link to /api/auth/google, and serves the page with an ?error= query', async () => {
    const res = await request(app.base, '/login?error=google-unverified');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<a class="button[^"]*" id="google-signin" href="\/api\/auth\/google">Sign in with Google<\/a>/);
  });

  test('R8 GET /login hides X-Powered-By and sends the security headers', async () => {
    const res = await request(app.base, '/login');
    assert.equal(res.status, 200);
    const csp = res.headers.get('content-security-policy') ?? '';
    // One comparison, so a failure reports every wrong header at once.
    assert.deepEqual({
      'x-powered-by': res.headers.get('x-powered-by'),
      "csp has default-src 'self'": csp.includes("default-src 'self'"),
      "csp has frame-ancestors 'none'": csp.includes("frame-ancestors 'none'"),
      'x-content-type-options': res.headers.get('x-content-type-options'),
    }, {
      'x-powered-by': null,
      "csp has default-src 'self'": true,
      "csp has frame-ancestors 'none'": true,
      'x-content-type-options': 'nosniff',
    });
  });

  test('GET /groups with a session serves the groups page with its four states', async () => {
    const signup = await request(app.base, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'viewer@example.invalid', password: 'correct horse battery' },
    });
    cookie = sessionCookieFrom(signup);
    const res = await request(app.base, '/groups', { cookie });
    assert.equal(res.status, 200);
    const html = await res.text();
    assertPageBasics(html, 'Study groups · Study Groups');
    for (const id of ['loading', 'empty', 'error', 'groups']) {
      assert.match(html, new RegExp(`id="${id}"`));
    }
  });

  test('the groups page has the shared header, a course filter and a create-group form', async () => {
    const html = await (await request(app.base, '/groups', { cookie })).text();
    assertHeader(html, '/groups');
    for (const id of ['course-filter', 'create-form', 'create-course', 'create-name', 'create-private']) {
      assert.match(html, new RegExp(`id="${id}"`), id);
    }
  });

  test('GET /groups/:id serves the group page with its states, owner tools and the shared header', async () => {
    const res = await request(app.base, '/groups/1', { cookie });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assertPageBasics(html, 'Group · Study Groups');
    assertHeader(html, null);
    for (const id of ['loading', 'error', 'group', 'sessions-empty', 'sessions', 'edit-form', 'delete-group', 'requests', 'schedule-form', 'leave']) {
      assert.match(html, new RegExp(`id="${id}"`), id);
    }
  });

  test('AC-19 the group page has the owner-only members panel', async () => {
    const html = await (await request(app.base, '/groups/1', { cookie })).text();
    assert.match(html, /<section class="panel" id="members-panel"[^>]*\shidden>/);
    for (const id of ['members-title', 'members-message', 'members']) {
      assert.match(html, new RegExp(`id="${id}"`), id);
    }
  });

  test('GET /sessions serves the upcoming sessions page with its four states and the shared header', async () => {
    const res = await request(app.base, '/sessions', { cookie });
    assert.equal(res.status, 200);
    const html = await res.text();
    assertPageBasics(html, 'My sessions · Study Groups');
    assertHeader(html, '/sessions');
    for (const id of ['loading', 'empty', 'error', 'sessions']) {
      assert.match(html, new RegExp(`id="${id}"`), id);
    }
  });

  test('the stylesheets and scripts are served from /css and /js', async () => {
    for (const pathname of ['/css/tokens.css', '/css/app.css', '/js/api.js', '/js/common.js', '/js/login.js', '/js/groups.js', '/js/group.js', '/js/sessions.js']) {
      assert.equal((await request(app.base, pathname)).status, 200, pathname);
    }
  });
});

describe('stylesheets', () => {
  test('app.css takes every colour and size from tokens: no hex, rgb or px values outside media queries', () => {
    const css = fs.readFileSync(path.join(PUBLIC_DIR, 'css', 'app.css'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@media[^{]*\{/g, '{');
    assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i);
    assert.doesNotMatch(css, /rgba?\(/i);
    // The visually-hidden pattern needs its 1px box.
    assert.doesNotMatch(css.replace(/\b1px\b/g, ''), /\d+(\.\d+)?(px|rem|em)\b/);
  });

  test('tokens.css defines colour, spacing, type and radius custom properties', () => {
    const css = fs.readFileSync(path.join(PUBLIC_DIR, 'css', 'tokens.css'), 'utf8');
    for (const prefix of ['--color-', '--space-', '--text-', '--radius-']) {
      assert.ok(css.includes(prefix), prefix);
    }
  });
});

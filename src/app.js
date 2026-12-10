const path = require('node:path');
const express = require('express');
const { AppError } = require('./services/errors');
const { loadUser } = require('./routes/session');
const { authRoutes } = require('./routes/auth');
const { groupRoutes } = require('./routes/groups');
const { sessionRoutes } = require('./routes/sessions');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const GENERIC_ERROR = 'Something went wrong. Please try again.';

// Turns any error into a status and a sentence a person can read.
function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  // Errors from express.json() about the request itself, such as a body that is not JSON.
  if (err.expose && err.status >= 400 && err.status < 500) {
    const message = err.type === 'entity.parse.failed' ? 'The request body is not valid JSON.' : 'The request could not be read.';
    res.status(err.status).json({ error: message });
    return;
  }
  // Only the stack is logged, never the request body, which can hold a password.
  console.error(err.stack);
  res.status(500).json({ error: GENERIC_ERROR });
}

// Serves a page from public/ to a signed-in user and sends anyone else to the sign-in screen.
function page(file) {
  return (req, res) => {
    if (!req.user) {
      res.redirect('/login');
      return;
    }
    res.sendFile(path.join(PUBLIC_DIR, file));
  };
}

// Builds the Express app on a database pool and optional model and Google clients; the cookies are Secure when the public URL is https.
function createApp({ pool, modelClient = null, googleClient = null, publicBaseUrl = process.env.PUBLIC_BASE_URL }) {
  const secureCookie = typeof publicBaseUrl === 'string' && publicBaseUrl.startsWith('https');
  const app = express();

  app.get('/health', (req, res) => {
    res.json({ ok: true });
  });

  // Only the asset folders are static, so the pages are reachable only through their routes below.
  app.use('/css', express.static(path.join(PUBLIC_DIR, 'css')));
  app.use('/js', express.static(path.join(PUBLIC_DIR, 'js')));

  app.use(express.json());
  app.use(loadUser(pool));

  app.use(authRoutes({ pool, secureCookie, googleClient }));
  app.use(groupRoutes({ pool }));
  app.use(sessionRoutes({ pool, modelClient }));

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  app.get('/', (req, res) => {
    res.redirect(req.user ? '/groups' : '/login');
  });

  app.get('/login', (req, res) => {
    if (req.user) {
      res.redirect('/groups');
      return;
    }
    res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
  });

  app.get('/groups', page('groups.html'));
  app.get('/groups/:id', page('group.html'));
  app.get('/sessions', page('sessions.html'));

  app.use(errorHandler);
  return app;
}

module.exports = { createApp };

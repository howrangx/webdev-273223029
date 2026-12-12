const { missingVariables } = require('./config');

// Stops before anything else runs when a required variable is missing, naming each one.
const missing = missingVariables(process.env);
if (missing.length) {
  for (const name of missing) {
    console.error(`Missing environment variable: ${name}`);
  }
  process.exit(1);
}

const { createPool } = require('./data/db');
const { migrate } = require('./data/migrate');
const { createApp } = require('./app');
const { modelClientFromEnv } = require('./clients/gemini');
const { googleClientFromEnv } = require('./clients/google');

// Connects to DATABASE_URL, applies pending migrations, then serves the app on PORT.
async function main() {
  const pool = createPool({ connectionString: process.env.DATABASE_URL });
  const applied = await migrate(pool);
  if (applied.length) {
    console.log(`Applied migrations: ${applied.join(', ')}`);
  }
  const modelClient = modelClientFromEnv();
  console.log(modelClient ? 'Model summaries are on.' : 'Model summaries are off: no model key is set.');
  const googleClient = googleClientFromEnv();
  console.log(googleClient ? 'Sign in with Google is on.' : 'Sign in with Google is off: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET or PUBLIC_BASE_URL is not set.');
  const port = Number(process.env.PORT) || 3000;
  createApp({ pool, modelClient, googleClient }).listen(port, () => {
    console.log(`Listening on http://localhost:${port}`);
  });
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});

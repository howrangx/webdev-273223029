const { createPool } = require('./data/db');
const { migrate } = require('./data/migrate');
const { createApp } = require('./app');
const { modelClientFromEnv } = require('./clients/gemini');

// Connects to DATABASE_URL, applies pending migrations, then serves the app on PORT.
async function main() {
  const pool = createPool({ connectionString: process.env.DATABASE_URL });
  const applied = await migrate(pool);
  if (applied.length) {
    console.log(`Applied migrations: ${applied.join(', ')}`);
  }
  const modelClient = modelClientFromEnv();
  console.log(modelClient ? 'Model summaries are on.' : 'Model summaries are off: no model key is set.');
  const port = Number(process.env.PORT) || 3000;
  createApp({ pool, modelClient }).listen(port, () => {
    console.log(`Listening on http://localhost:${port}`);
  });
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});

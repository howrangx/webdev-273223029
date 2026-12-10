# Instructions for the agent

Read this file at the start of every session. Keep it short and correct; update it when the project changes.

## Project
Study Groups: students create study groups for their courses, join open groups or ask to join private ones, and see the upcoming sessions of all their groups; owners schedule sessions and paste notes that a model summarises.
See `SPEC.md` for goals, non-goals and acceptance criteria.

## Commands
- Install: `npm install`
- Run: `npm start` (serves http://localhost:3000 and runs pending migrations at boot)
- Test: `npm test`
- Coverage: `npm run coverage`
- Tests and coverage need `TEST_DATABASE_URL` locally too, set as a Codespaces secret: without it the database tests are skipped and the 80% overall gate fails. In CI (`CI` set) a missing URL fails the tests instead of skipping them.
- MCP server: `npm run --silent mcp` (acts as the user whose session id is in `MCP_TOKEN`)
- `TEST_DATABASE_URL` must be Neon's unpooled endpoint (no `-pooler` in the host): test schemas are set with a connection option that the pooler rejects.

## Conventions
- Node 22, Express, CommonJS (`require`), PostgreSQL through `DATABASE_URL`.
- Folders: `src/routes/`, `src/services/`, `src/data/`, `src/clients/`, `public/` for the UI, `migrations/` for numbered SQL files, `test/` for tests.
- Business rules and ownership checks live only in `src/services/`. SQL lives only in `src/data/`.
- A service throws an error carrying an HTTP status and a readable sentence; a route turns it into that status with `{ "error": "<sentence>" }`, and an MCP tool turns it into a result with `isError: true` and the same sentence.
- Database names are snake_case; JavaScript names are camelCase.
- Formatting: two-space indentation, single quotes, semicolons, matching `mcp-server/server.js`.
- Comments are brief and describe what the code is and does: one line above each function and above any line that is not obvious. No comments that give instructions or list alternatives.

## Layers
Requests arrive two ways and both end in the same place:

- HTTP route handler (`src/routes/`) → service (`src/services/`) → data access (`src/data/`) → database
- MCP tool (`mcp-server/server.js`) → **the same service** → data access → database

A route handler reads the request and turns a result into a status code. A service holds the
rules and knows nothing about HTTP or about MCP. Only the data layer writes SQL. An MCP tool
that talks to the database directly is a second, unguarded way into your data: never add one.

## The model feature
- The provider is named in exactly one file: `src/clients/gemini.js`. `src/services/summary.js` receives the client as a parameter.
- `src/clients/google.js` is the Sign in with Google client, not the model provider; `src/services/googleAuth.js` receives it as a parameter.
- The key comes from an environment variable and is never committed or logged.
- Every call has a timeout and a deterministic fallback, so the app still works when the provider is down or rate-limited.
- The model's output is re-checked against real data before anything is saved or shown.
- Tests never call the provider: they pass in a fake client.

## The MCP server
- Lives in `mcp-server/`, grew out of Exercise 1.
- Every tool calls a service function; none touches the data layer or the database directly.
- It carries a user, and enforces exactly the same authorization rules as the HTTP API.
- Adding a tool means adding a row to the table in `SPEC.md` too.
- The Exercise 1 tools `find_lecture` and `search_lectures` stay: CI's conformance check calls `find_lecture`.

## Tests and coverage
- Every acceptance criterion in `SPEC.md` has an id like `AC-3`, and a test whose title contains that id.
- The coverage gate runs in CI: 100% of the service layer, 80% overall.
- Tests that need a database use `TEST_DATABASE_URL`, a separate Neon branch, never the demo data.
- A test is evidence. Changing a test so the code passes destroys the evidence.

## Always ask before
- deleting files or folders
- editing a migration that has already run
- installing or removing dependencies
- pushing, tagging or changing CI
- anything that touches secrets or `.env`
- changing an authentication or authorization rule
- adding, renaming or removing an MCP tool
- changing a coverage threshold
- sending user data to a third-party model

## Never
- commit secrets, passwords, API keys or an OAuth client secret
- weaken or delete a test to make it pass
- lower a coverage threshold or switch off a CI job to make the build green
- add an MCP tool that reaches past the service layer
- log a prompt that contains somebody's personal data
# Agent log

One entry per agent session, newest at the bottom. Be honest: what went wrong is the useful part.

<!-- Copy this block for each session:

## YYYY-MM-DD · <short title>
- Goal:
- Delegated:
- Checkpoints:
- Went wrong:
- Changed by hand:

-->

## 2026-10-20 · Connect the MCP server to Gemini CLI
- Goal: connect my MCP server to Gemini CLI and check that the model picks one of my tools without being told which.
- Delegated: asked Gemini (gemini-3-flash-preview) "Which lecture talks about security?" without naming a tool. It called `find_lecture(number: 8)` on my server and answered from the tool result.
- Checkpoints: `node mcp-server/check.mjs -- node mcp-server/server.js` at 12/12 before connecting; `/mcp` showing `my-project` as Ready with 2 tools; I approved each tool call before it ran.
- Went wrong: `/mcp` first showed `my-project` as Disconnected, because Gemini does not start project MCP servers in an untrusted folder; fixed with `/permissions trust`. "Auto" model selection hung for about 2 minutes (7 requests to gemini-3.8-flash with 0 tokens), so I switched to gemini-3-flash-preview.
- Changed by hand: nothing in the code.

## 2026-10-20 · Description experiment
- Goal: see whether the tool description changes which tool the model chooses.
- Delegated: asked Gemini the same question in a new session, with the same model, after changing the `find_lecture` description to "Lecture helper.".
- Checkpoints: same model as the first session; checked which tool was called; `check.mjs` back at 12/12 after restoring the description.
- Went wrong: nothing. The model ignored `find_lecture` and called `search_lectures(keyword: security)` once.
- Changed by hand: the `find_lecture` description, then restored the original.

## 2026-11-03 · Switch to Claude Code and harden the MCP server
- Goal: start the course project (Study groups) with Claude Code as the agent, check that Exercise 1 is complete, and keep my Anthropic account out of the repository.
- Delegated: asked Claude (Claude Opus 5.5, claude.ai chat) to compare my repository with the Exercise 1 page and the project page. It found that `server.js` crashed on a `tools/call` request with no `params` and supplied the fix: `-32602` for a call without `params.name`, a fallback `protocolVersion` in `initialize`, and a `try/catch` that answers `-32603 Internal error` and keeps the details on stderr. I typed the changes in myself.
- Checkpoints: `git check-ignore -v` confirmed the new `.gitignore` lines; `git status` before each commit; reproduced the crash with `echo '{"jsonrpc":"2.0","id":7,"method":"tools/call"}' | node mcp-server/server.js`, and the same request answered with `-32602` after the fix; `node mcp-server/check.mjs -- npm run --silent mcp` at 12/12 after the fix.
- Went wrong: the server crashed with a `TypeError` on a request without `params`, because `msg.params.name` read a property of `undefined` and nothing caught it, so one bad message would stop the server for every later one. `claude mcp list` showed about twenty servers from my claude.ai account and installed plugins that the agent could use in this codespace, and `desktop-commander` timed out after 30 s on every start.
- Changed by hand: added `.claude/settings.local.json` and `CLAUDE.local.md` to `.gitignore`, so Claude Code's local settings are never committed; typed the three hardening edits into `mcp-server/server.js`.

## 2026-11-12 · Register the MCP server with Claude Code
- Goal: make my MCP server appear in Claude Code, and give it a name that fits the whole project.
- Delegated: asked Claude (Claude Opus 5.5, claude.ai chat) why `/mcp` did not list my server and how to register it.
- Checkpoints: `python3 -m json.tool` on each config file; `node mcp-server/check.mjs -- npm run --silent mcp` at 12/12 before connecting; `claude mcp list`; `/mcp` in Claude Code showing the server connected with 2 tools, first as `my-project`, then as `fip-project`.
- Went wrong: `/mcp` did not show my server because `.mcp.json` did not exist. Claude Code does not read `.gemini/settings.json` or `.vscode/mcp.json`, so it needs its own file. At the approval prompt I chose "Use this MCP server" instead of the default "Use this and all future MCP servers in this project", so a server added to `.mcp.json` later is not trusted without asking me.
- Changed by hand: created `.mcp.json` with an empty default for `MCP_TOKEN`; renamed the server from `my-project` to `fip-project` in `.mcp.json`, `.gemini/settings.json` and `.vscode/mcp.json`. The name is not required anywhere in the course; `my-project` was only the template default.

## 2026-11-29 · Slice 1: sign-in and the groups list
- Goal: build the rest of slice 1 (AC-1, AC-13 to AC-16) on top of the existing migration, pool and migration runner, in five layers: data, services, routes, UI, seed.
- Delegated: gave Claude Code (Opus 5.5) a plan-mode prompt listing the files, the session and cookie rules and the test rules, then let it build one layer at a time while I approved each edit.
- Checkpoints: read the plan before approving; `npm test` after every layer and `npm run coverage` from the services layer on (100% of `src/services/`, 80% overall); `git status` and `git diff --staged` before each commit; `node checks/ex2.mjs` after editing SPEC.md; checked by hand in the browser that `/groups` redirects to `/login` when signed out, that the seeded account sees three groups, and that a wrong password shows "Wrong e-mail or password".
- Went wrong: two layer commits left files out (`test/helpers/http.js` and `test/http.pages.test.js` from layers 3 and 4, the `hashPassword` export in `src/services/auth.js` from layer 5), so CI fails on those commits; later commits added them. The pg driver warned that `SET search_path` in `pool.on('connect')` runs a query while another is in progress; moving it to the connection option `-c search_path=...` was refused by Neon's pooled endpoint (code 08P01), so I switched `TEST_DATABASE_URL` to the unpooled endpoint in the Codespaces secrets. The pooled endpoint also shares connections between clients, so the old session-level `SET` could leak into another test.
- Changed by hand: before approving the plan I asked for the pages to be served only through the `/login` and `/groups` routes, so `/groups.html` cannot skip the sign-in redirect, and for the agent to fill in the traceability rows for AC-1 and AC-13 to AC-16. Updated both `TEST_DATABASE_URL` secrets; wrote the spec vs result note and the `AGENTS.md` line about the unpooled endpoint.

## 2026-12-05 · Slice 2: groups, memberships and sessions
- Goal: build creating a group, joining open groups, requests to private groups, approve and decline, leave, scheduling sessions and the upcoming sessions page (AC-3 to AC-8, AC-12), in five layers: migration and data, services, routes, UI, seed.
- Delegated: gave Claude Code (Opus 5.5) a plan-mode prompt with the services named after the MCP tools they will serve, the status codes and the test rules, then approved each edit layer by layer.
- Checkpoints: checked in the plan that a double join is refused by the unique constraint and not by a lookup first, that the transaction lives in the data layer, and that every ownership check is in `src/services/`; `npm test` after every layer and `npm run coverage` from the services layer on; `git status` before and after each commit; by hand, signed in as the owner to approve the pending request and schedule a session, and as the member account to see "Request sent", the 409 on a second join, and Leave.
- Went wrong: nothing.
- Changed by hand: nothing in the code. The agent updated the expected values in `test/migrate.test.js` and `test/seed.test.js` because migration 002 and the new seed data change them; I checked that neither test checks less than before.

## 2026-12-05 · Slice 3: session notes summary
- Goal: let the owner paste session notes and get a two-line summary and three tags from a fixed list with gemini-4-hydrogen, keep the notes when the model fails, and let members filter sessions by tag (AC-9, AC-10).
- Delegated: gave Claude Code (Opus 5.5) a plan-mode prompt with the client, service, validation, fallback and test rules, then approved each edit layer by layer.
- Checkpoints: checked in the plan that only `src/clients/gemini.js` names the provider, that the key goes in a header and never in the URL, that nothing logs the prompt or the answer, and that the notes are saved before the model is called; `npm test` after every layer and `npm run coverage` from the services layer on; by hand, a real summary with the key, "Summary unavailable" with `GEMINI_API_KEY= npm start`, and the tag filter as the member account.
- Went wrong: every live call fell back to "Summary unavailable". I measured the model with curl: 8.3 s for a one-word answer, so real summaries passed the 10-second timeout. With `thinkingLevel: "low"` the same request took 1.6 s; I added that, raised the timeout to 20 s and skipped thinking parts in the answer. Before that, I tested as a member by mistake: the seed keeps a group's first owner, and I had seeded with a new e-mail. That test showed the owner's panels and the loading cards were still visible to a member, because CSS overrode the `hidden` attribute; the server refused the actions with 403, and the UI was fixed in a separate commit.
- Changed by hand: switched the model to gemini-4-hydrogen in SPEC.md and the `MODEL_NAME` secret, and the timeout sentence in SPEC.md; approved two test expectation changes (the migration list and the AC-4 session shape) because the schema changed.

## 2026-12-10 · Step 4: the project's MCP server
- Goal: grow the Exercise 1 server into the project's MCP server with six tools that act as one ordinary user through `MCP_TOKEN` and call the same service functions as the HTTP routes (requirements 17 to 20, AC-11).
- Delegated: gave Claude Code (Opus 5.5) a plan-mode prompt with the token, error, logging and no-SQL rules, then approved each edit layer by layer.
- Plan: layer 1 `GET /api/me/groups`; layer 2 `modelClientFromEnv()` moved into `src/clients/gemini.js`; layer 3 `mcp-server/tools.js` with six tools and `callTool()`, which resolves the token on every call, returns an `AppError` as a tool error and rethrows anything else, while `server.js` keeps the protocol loop and creates the pool on the first project call; layer 4 `test/mcp.test.js` through the JSON-RPC handler; layer 5 the SPEC.md tables.
- Changed in review: asked for the startsAt description to give the ISO 8601 format with an example, and for title and place to state their limits, so an agent can call schedule_session without guessing; accepted the agent's suggestion to log only the method and id, not the message, because the notes are personal data.
- Checkpoints: checked in the plan that the token is resolved inside `callTool()` and not at startup, that no tool takes a user id, and that `tools.js` requires only `src/services/`; `npm test` after every layer and `npm run coverage` from layer 2 on; `node mcp-server/check.mjs -- npm run --silent mcp` at 12/12 and the grep for SQL words empty before the layer 3 commit; `node checks/ex3.mjs` at 16/18, then 17/18 with the architecture note (AC-2 comes with Google sign-in). Live in Claude Code as the member: `/mcp` showed 8 tools, `list_groups` listed three groups, `join_group` joined Matrix Mondays at once, a second request to Exam Prep Crew got "You are already in this group or have already asked to join it.", `schedule_session` in a group I do not own was refused with the owner-only sentence, and a wrong token got the sign-in sentence.
- Went wrong: the first live `join_group` on Exam Prep Crew answered 409 instead of "Request sent", because the seed already gives the member a pending request there, so the request the owner saw was the seed's. I declined it as the owner, joined again through MCP, got "Request sent", and the owner's page showed the new request.
- Changed by hand: nothing in the code.

## 2026-12-10 · Step 5: Sign in with Google
- Goal: let a student sign in with Google next to the password, end both ways in the same session, and link a Google sign-in to an existing account only when Google has verified the address and the account has signed in with its password (requirements 8 and 9, AC-2, AC-17).
- Delegated: wrote the Auth rules and AC-17 in SPEC.md myself, then gave Claude Code (Opus 5.5) a plan-mode prompt with the flow, the claim checks, the linking rules and the test rules, and approved each edit layer by layer.
- Plan: layer 1 migration 004 (nullable `password_hash`, `google_sub`, `password_signed_in_at`, `oauth_states`) and data functions; layer 2 `src/clients/google.js` for the auth URL and the code exchange, checking `iss`, `aud` and `exp` of the `id_token`; layer 3 `src/services/googleAuth.js` with state, PKCE S256 and the linking rules, and `startSession` shared with the password sign-in; layer 4 the start and callback routes with an `oauth_state` cookie; layer 5 the Google button and the error sentences on the sign-in page; layer 6 traceability and `.env.example`.
- Changed in review: the race on a new account now answers "Google sign-in failed. Try again." instead of the password-first message, which was not true for that case; an unexpected error in the callback now logs the stack and redirects to the sign-in page with a readable sentence, instead of showing the browser a JSON 500. Accepted the agent's extra 409 for an account already linked to another Google account, and its AGENTS.md line about the sign-in client.
- Checkpoints: checked in the plan that the state row is deleted when used, that an unverified e-mail is refused before any lookup, that linking needs `password_signed_in_at`, and that nothing is added to `package.json`; `npm test` after every layer and `npm run coverage` from layer 3 on; `node checks/ex3.mjs` at 18/18. Live in the codespace: the start request answered 302 to Google with `state`, `code_challenge` and `code_challenge_method=S256`, and an `oauth_state` cookie with `HttpOnly`, `SameSite=Lax`, `Path=/api/auth/google`, `Max-Age=600` and `Secure`; the callback answered 302 to `/groups` with the `sid` cookie; a password account then a Google sign-in with the same Gmail address left one `users` row with a password and a `google_sub`; a second Google sign-in opened the same account; a hand-made callback with `state=wrong` showed "This sign-in link has expired. Try again."; `error=access_denied` showed the cancelled message.
- Went wrong: my first live test was in the wrong order. Google first created a Google-only account with no password, and signing up with a password afterwards was refused with "An account with this e-mail already exists.", which is correct but did not test AC-2. I deleted that row in the development database and repeated the test as password first, Google second. Google's account chooser had no Cancel button, so I tested the cancel path by opening the callback with `error=access_denied`, which is what Google sends.
- Changed by hand: the Auth section and AC-17 in SPEC.md; the OAuth client and its redirect URI in the Google Cloud Console, in Testing mode with my address as the only test user; the `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` Codespaces secrets; deleted one test row in the development database.

## 2026-12-12 · Step 6: deploy and readiness (Exercise 4)
- Goal: deploy the app to Render with a Neon database, make it fail safely, and write READINESS.md and docs/UI.md from measurements on the live site.
- Delegated: two Claude Code (Opus 5.5) sessions in plan mode, approved layer by layer: step 6a (`/health` with a database check, an HTML 404 page, the startup check of required variables, the Dockerfile and `.dockerignore`), and a fix that the database-down test found (an HTML error page for page requests). The deploy, the measurements and the documents I did myself.
- Plan: layer 1 `ping()` in the data layer, `checkHealth()` in a new service and `GET /health` answering 200 or 503, plus an HTML 404 for unknown pages; layer 2 `src/config.js` with `missingVariables()`, called first in `src/server.js`, and a rewritten `.env.example`; layer 3 a `node:22-alpine` Dockerfile with a comment on every line and a `.dockerignore`; the fix: `errorHandler` answers page requests with HTML and `/api` requests with JSON.
- Changed in review: added a 10-second connection timeout to the pool, so /health answers 503 instead of hanging when the database cannot be reached; changed the docker test commands to pass DATABASE_URL from the environment, because my values are Codespaces secrets and there is no .env file. Accepted the agent's extra startup test, its .dockerignore additions, and its removal of the old /health test that the 503 test replaces.
- Checkpoints: `npm test` and `npm run coverage` after every layer; `docker build` and `docker run` in the codespace with `/health` answering 200 from the container, and `docker run` with no variables naming `DATABASE_URL` and `PUBLIC_BASE_URL`; `DATABASE_URL= npm start` naming `DATABASE_URL`. Live: `/health` 200, password and Google sign-in, a group surviving a redeploy, and `node checks/ex4.mjs`. Then the failure tests (database down, rollback, garbage input), the four states of My sessions, the request waterfall, the security checks with curl, the secrets search by hand and by the agent, contrast with WebAIM, the three widths, the keyboard-only flow, and the coverage gate turning CI red with Render skipping that commit. All results are in READINESS.md and docs/UI.md.
- Went wrong: the database-down test showed the raw JSON `{"error":"Something went wrong. Please try again."}` on a page reload, because every page request looks up the session and the error handler only answered JSON; the fix (`c5c2c2a`) passed the same test again. My first try at turning CI red skipped an AC-6 test, but coverage stayed at 100% because other tests take the same branch, so CI stayed green and Render deployed it; the second try skipped the only test of the `/health` 503 branch and worked. A rollback on Render switched Auto-Deploy to "Off" without saying so, and I set "After CI Checks Pass" again by hand.
- Changed by hand: the `studygroups_prod` database in Neon; the Render service with its environment variables, the `/health` health check and the Auto-Deploy setting; the Render callback in the Google Cloud Console; `liveUrl` in `course.json`; the seed of the live database; `sslmode=verify-full` in every connection string; two throwaway `breaktest` databases for the failure test, both deleted.
- False agent claim: the agent's docker test commands used `--env-file .env`, as if this codespace had a `.env` file. It has none, because the values are Codespaces secrets, so the command would have failed; I changed it to `-e DATABASE_URL`.

## 2026-12-13 · UI improvements: my groups and the owner's members list
- Goal: split /groups into "My groups" (with Owner, Member and Pending badges and Cancel request) and "Other groups" (AC-18), and let the group owner see the approved members with their e-mails and remove a member (AC-19, AC-20).
- Delegated: gave Claude Code (Opus 5.5) one plan-mode prompt per feature, with the spec and the failing tests first, then approved the code after seeing the red run.
- Decisions: only the owner sees members' e-mails. Anyone can join an open group at once, so if members could see the list, anyone could collect every member's address. Members still see the member count and the owner's e-mail. No MCP tool was added for members.
- Changed in review: the agent asked to add `courseId` and `memberCount` to `GET /api/me/groups`; in the plan it dropped `courseId`, because course codes are unique and the page maps the filter to a code. I asked to keep `.card h2` next to `.card h3` in `app.css`, because the sessions page still renders an `h2` inside `.card`. I asked to drop `joinedAt`, because `memberships.created_at` is the request time for a private group, not the approval time.
- Checkpoints: AC-18, AC-19 and AC-20 failed first for the expected reasons; then all 237 tests passed with 100% of `src/services/` and 98.45% overall. I approved two expected-value changes (`memberCount: 2` in `test/data.test.js`, `members: null` in the AC-4 test); both check more than before, not less. CI green and Render live on both commits. By hand on the live app: every item in the two new sections of `docs/UI.md`, including `members: null` in the Network tab as the member and two-tab checks for the failure sentences.
- Went wrong: at 380 px, the "is now a member." message with a long e-mail ran past its box, because `.message` could not break a word without spaces. The bug was older than this change (it came with approve in slice 2) and the 12 December responsive check missed it, because no seeded e-mail is that long. Fixed with `overflow-wrap: anywhere` on `.message` in its own commit and checked again.
- Changed by hand: the `.message` fix in `public/css/app.css`; ticked `docs/UI.md` after the browser checks.

## 2026-12-16 · Exercise 5 pass A: Gemini CLI on RezaTu/webdev-273223032
- Goal: a skeptical security review of my partner's repository at commit 63e7759, run in a codespace on their repo with no secrets.
- Delegated: reading the code and listing findings numbered A1, A2, ... with file and line, abuse, how to verify, and evidence or suspicion.
- Checkpoints: the prompt said not to change files; I approved only its 12 file-reading tool calls and no shell commands.
- Went wrong: the free API quota ran out after 23 requests, before it gave any findings, so the pass produced nothing to triage.
- Changed by hand: nothing; recorded as a pass with no findings in REVIEW.md.

## 2026-12-16 · Exercise 5 pass B: Copilot Chat (Ask mode) on RezaTu/webdev-273223032
- Goal: an attacker's walk through every HTTP route and MCP tool, saying who may call each and whether ownership or membership is checked.
- Delegated: the route and tool table, and findings numbered B1, B2, ...
- Checkpoints: Ask mode, so it could not change files; I checked its one finding against `src/routes/health.js` and the Dockerfile health check.
- Went wrong: B1 (public /health) was a false positive, and its table missed two real problems in rows it described correctly: open groups let anyone become a member and read e-mails, and logout only clears the cookie.
- Changed by hand: triage of B1 as a false positive.

## 2026-12-16 · Exercise 5 cross-check and triage with Claude in chat
- Goal: a third check of the same commit, and help with triage after both passes missed the ownership and session problems.
- Delegated: reading the code and running the app with `DATABASE_URL=pglite:memory` to propose findings with file and line.
- Checkpoints: I re-ran the requests for R1, R2 and R3 on my own local copy and read every cited line for R4 and R5 before marking a finding confirmed.
- Went wrong: nothing.
- Changed by hand: the Source column marks R1 to R5 as found in this chat, not by the two passes.

## 2026-12-17 · Exercise 5 fixes: R4, R12, R8 and R14 from my partner's review
- Goal: fix the findings from RezaTu's review of my project that were confirmed and quick to fix before the defence: R4 (a dropped idle connection crashed the server), R12 (model failures left no log), R8 (no security headers, X-Powered-By sent) and R14 (card title and brand links under 44 px).
- Delegated: Claude Code (Opus 5.5) for R4, R12 and R8, two prompts per finding: first only the failing test with the finding id in its title, then the smallest fix. R14 I made by hand from a test and a CSS rule drafted with Claude.
- Checkpoints: after each test I ran npm test and saw only the new test fail, for the reason in the finding, before committing test(Rn); then fix(Rn), with npm test and npm run coverage passing. In the Actions tab each test(Rn) commit ran red and each fix(Rn) commit green. After R8 deployed, I clicked through sign-in, a group page and My sessions on the live site with the console open: no Content Security Policy errors. After R14 deployed, I measured 44 px for a card title link and the brand link at 380 px. node checks/ex5.mjs: 16 of 16.
- Decisions: R1, R2 and R3 were already gaps 2, 1 and 8 in READINESS.md; each needs a design choice (e-mail verification, rate-limit storage, a blocked-users table), so I did not rush them the night before the defence. Low findings are accepted and listed in REVIEW.md with a next step. I agreed with my partner's three false positives.
- Went wrong: the review showed that my docs/UI.md had ticked the 44 px touch-target item wrongly, because I counted standalone links as inline text. Fixed with R14 and the item rewritten.
- Changed by hand: the R14 test and CSS rule, the replies in REVIEW.md, the three READINESS.md notes and the docs/UI.md touch-target item.

## What the agent did that I did not ask for
- Step 4: added a `makeToken()` helper to `test/helpers/fixtures.js`, because the fixture users cannot sign in; it also makes expired sessions for the tests.
- Step 4: tested a signed-out session and a made-up `sid` cookie, not only a missing token.
- Step 4: put the `tools/list` test in its own block that runs without a database, so CI checks it even when the database tests skip.
- Step 4: closes the pool when the client disconnects.
- Step 4: proposed logging only the method and id instead of the whole message, because the notes are personal data; I accepted it.
- Step 4: proposed an extra test comparing `list_groups`, `my_groups` and `upcoming_sessions` with the service output; I accepted it.
- Step 4: with the wrong token it told me how to get a new session id and said it would not change the secret itself.
- Slice 3: changed two test expectations (the migration list and the AC-4 session shape); I checked that neither test checks less than before.
- Slice 2: updated the expected values in `test/migrate.test.js` and `test/seed.test.js` for migration 002 and the new seed data.
- Step 5: added a 409 for an account already linked to another Google account, and made `linkGoogleSub` change only a row whose `google_sub` is empty, so an existing link is never overwritten.
- Step 5: a callback without a code gets the same "expired" answer as a bad state, instead of a failed exchange.
- Step 5: `insertState` deletes expired rows first, so abandoned sign-ins do not pile up.
- Step 5: the start route got the same handling for unexpected errors as the callback.
- Step 5: the HTTP tests use the real Google client with a fake `fetch`, and check that the `code_challenge` in the URL is the SHA-256 of the verifier stored on the server.
- Step 5: the sign-in page removes `?error=` from the address after showing the message, so a reload does not show it again.
- Step 5: changed the expected values in `test/migrate.test.js` and `test/data.test.js` for migration 004 and the two new user fields; I checked that neither test checks less than before.
- Step 5: added a line to AGENTS.md saying `src/clients/google.js` is the sign-in client, not the model provider; I accepted it.
- Step 6: put `/health` in its own route file, mounted before `express.json()` and `loadUser`, so Render's health check never parses a body or looks up a session.
- Step 6: removed the old `/health` test that expected `{ ok: true }` with an empty pool, and flagged it in the plan; the 503 test replaces it.
- Step 6: added a test that starts the real `src/server.js` with no variables and checks exit code 1.
- Step 6: pointed out that the pool had no connection timeout, and suggested keeping `.vscode`, `.gemini`, `.claude` and `.mcp.json` out of the image; I accepted both.
- Step 6: unknown `/css` and `/js` files also get the HTML 404, not only unknown pages.

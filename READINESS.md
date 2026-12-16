# Readiness report: Study Groups

Checked on 12 December 2026 against the live deployment. Every claim has a "How I checked" note. Screenshots are in `docs/ui/`.

## 1. Live URL and verification

- Live URL: https://webdev-273223029.onrender.com (Render, Frankfurt, free instance, Docker). The database is Neon, database `studygroups_prod`, on its own, separate from development and tests.
- `GET /health` answers `200 {"ok":true,"database":"up"}`; it runs a real query, so it also proves the database connection.
- Sign-in works on the live URL with a password and with Google.
- Data survives a redeploy: the data lives in Neon, not in the container.
- Deploys: Auto-Deploy is set to "After CI Checks Pass", so a commit with a failing CI job is not deployed.

How I checked: `curl -i https://webdev-273223029.onrender.com/health` returned 200 and the JSON above; `node checks/ex4.mjs` passes the live URL, https, `/health` and page title checks. I signed in with the seed account in one private window and with Google in another. I created a group called "Persistence test", ran Manual Deploy, "Deploy latest commit" on Render, reloaded after it went live and the group was still there, then deleted it. For the deploy gate, see the coverage test in section 6.

Confirmed in my partner's review as R2.

## 2. Environment variables

| Name | Purpose | Where the value comes from | Secret | Set on Render |
|---|---|---|---|---|
| `DATABASE_URL` | the app's database | Neon dashboard, Connect, database `studygroups_prod` | yes (holds the password) | yes |
| `PUBLIC_BASE_URL` | the public https address; makes cookies `Secure` and builds Google's redirect URI | the Render service URL | no | yes |
| `GOOGLE_CLIENT_ID` | Sign in with Google | Google Cloud Console, OAuth client | no (it is visible in every sign-in link) | yes |
| `GOOGLE_CLIENT_SECRET` | Sign in with Google, server-to-server code exchange | Google Cloud Console, OAuth client | yes | yes |
| `GEMINI_API_KEY` | the notes summary | Google AI Studio, a key only for the live app | yes | yes |
| `MODEL_NAME` | which Gemini model to call | my choice, `gemini-4-hydrogen` | no | yes |
| `PORT` | the port the app listens on | set by Render; 3000 locally | no | no (Render sets it) |
| `NODE_ENV` | `production` makes `PUBLIC_BASE_URL` required | set in the Dockerfile | no | no |
| `TEST_DATABASE_URL` | the tests' database, a separate Neon branch, unpooled endpoint | Neon dashboard | yes | no (Codespaces and Actions secrets only) |
| `MCP_TOKEN` | the session id the local MCP server acts as | the `sid` cookie of a signed-in session | yes | no (local only) |
| `SEED_EMAIL`, `SEED_PASSWORD` | the demo accounts for `npm run seed` | my choice | the password is | no (used once from the codespace) |

How I checked: Claude Code listed every `process.env` read in `src/`, `scripts/` and `mcp-server/`, and I compared that list with `.env.example`, which now has every variable with a harmless placeholder and no real value. `SESSION_SECRET` was removed because no code reads it. Starting with `DATABASE_URL=` empty prints "Missing environment variable: DATABASE_URL" and exits; `docker run --rm study-groups` with no variables names both `DATABASE_URL` and `PUBLIC_BASE_URL`.

Confirmed in my partner's review as R1: they reproduced it with a sign-up followed by a Google sign-in for the same address.

## 3. What happens when things fail

**The database goes down while the app is running.**
- `/health` answers `503 {"ok":false,"error":"The database is not reachable."}` in about 0.1 s; the pool has a 10-second connection timeout, so it never hangs.
- The first test found a bug: reloading a page showed the raw JSON `{"error":"Something went wrong. Please try again."}`, because every page request looks up the session in the database and the error handler only answered JSON. I fixed the error handler (commit `c5c2c2a`) to answer page requests with a short HTML page; API requests still get JSON. Now a reload shows the heading "Something went wrong. Please try again." and a "Go to your groups" link.
- How I checked: I created an empty Neon database `breaktest`, started the app on it in the codespace, signed up, then deleted `breaktest` in Neon. `time curl -i localhost:3000/health` gave the 503 above in 0.115 s, and the page reload showed the JSON ([db-down-before.png](docs/ui/db-down-before.png)). After the fix I repeated the whole test with a new `breaktest` database: `/health` gave the same 503 in 0.092 s, and the reload showed the readable page ([db-down-after.png](docs/ui/db-down-after.png)). The fix also has automated tests: a page request with a failing database gets HTML with the sentence and no stack, and an `/api` request still gets JSON.

**A bad deploy.**
- Render keeps the last good deploy, and Rollback brings an earlier one back. A rollback took about 15 seconds from the click to "Live", and deploying the latest commit again took about 25 seconds.
- Rollback switched Auto-Deploy to "Off" without saying so; I had to set "After CI Checks Pass" again by hand. That step is now on my checklist (gap 6).
- How I checked: Render, Events, Rollback on the previous deploy, timed with the clock and the event times; then Manual Deploy, "Deploy latest commit"; then Settings, Auto-Deploy.

**Garbage input.**
- A body that is not JSON gets `400 {"error":"The request body is not valid JSON."}`; an unknown page gets a 404 HTML page "Page not found." with a link to the groups; an unknown `/api` path gets `404 {"error":"Not found."}`. No stack trace reaches a response; only the stack is logged on the server.
- How I checked: `curl -i -X POST $LIVE/api/groups -H 'content-type: application/json' --data '{bad json'`, `curl -i $LIVE/no-such-page` and `curl -i $LIVE/api/no-such-thing` against the live URL.

## 4. Four states of one screen

The screen is My sessions (`/sessions`).

| State | What the user sees | Screenshot |
|---|---|---|
| Loading | two grey skeleton cards from the HTML, before any data | [sessions-loading.png](docs/ui/sessions-loading.png) |
| Content | the upcoming sessions, soonest first, with date, title, group, course and place | [sessions-content.png](docs/ui/sessions-content.png) |
| Empty | "No upcoming sessions", what the page is for, and a "Browse study groups" button | [sessions-empty.png](docs/ui/sessions-empty.png) |
| Error | "Your sessions could not be loaded. Could not reach the server. Check your connection and try again." with Try again | [sessions-error.png](docs/ui/sessions-error.png) |

How I checked: loading with DevTools throttling at 3G; content as the seed owner; empty as a new account `empty@example.com`; error by blocking the `/api/sessions/upcoming` request in DevTools and reloading.

## 5. Request waterfall

Opening `/groups` signed in, with the cache disabled:

- 9 requests in three steps: the HTML document; then `tokens.css`, `app.css`, `api.js`, `common.js` and `groups.js` in parallel, started by the HTML; then three API calls in parallel started by `api.js`: `/api/me`, `/api/courses` and `/api/groups`.
- 11.5 kB transferred (38.6 kB uncompressed), DOMContentLoaded at 245 ms, everything finished at 352 ms. The slowest request was `/api/groups` at about 100 ms.
- No third-party requests: no fonts, analytics or CDNs.
- A free instance that has been asleep adds about a minute to the first request (gap 5).

How I checked: DevTools, Network, "Disable cache", reload, on the live site after it was awake; the request order is the Initiator column. [waterfall.png](docs/ui/waterfall.png). (The two 304 rows at the top belong to the previous page, because "Keep log" was on.)

## 6. Security

- **Secrets.** No secret is in the repository or its history. How I checked: by hand, `git log -p --all` searched for Google API keys (`AIza...`), OAuth client secrets (`GOCSPX-`), Neon passwords (`npg_`) and `postgres://user:password@` URLs; the only match was the pattern itself in the course's own scanner, `checks/lib.mjs`. Claude Code then searched all 54 commits, 7 dangling commits and the working tree for keys, secrets, passwords and session ids and found none ([secrets-agent-run.png](docs/ui/secrets-agent-run.png), [secrets-agent-scope.png](docs/ui/secrets-agent-scope.png), [secrets-agent-findings.png](docs/ui/secrets-agent-findings.png)). `.gitignore` excludes `.env`, and `.dockerignore` keeps `.env*` and `.git` out of the image.
- **HTTPS.** The site is https only. How I checked: `curl -sI http://webdev-273223029.onrender.com` answers `301 Moved Permanently` to https, and the browser shows no warning.
- **Signed-out writes are refused.** How I checked: `curl -i -X POST $LIVE/api/groups ... --data '{"name":"x","courseId":1}'` with no cookie answered `401 {"error":"Sign in to continue."}`.
- **Non-owners are refused.** How I checked: signed in as the member account, I sent `DELETE /api/groups/1` with its session cookie; it answered `403 {"error":"Only the group owner can delete this group."}` and Python Beginners still exists. The check is in the service layer, so the MCP tools get the same answer.
- **Session cookie.** `sid=...; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800; Secure`. `HttpOnly`: page scripts cannot read it, so an injected script cannot steal the session. `Secure`: it is only sent over https. `SameSite=Lax`: other sites cannot make the browser send it with their form posts or fetches, which blocks most CSRF. `Max-Age`: the browser drops it after 7 days, and the server row expires at the same time. The cookie holds only a random id; the server stores its SHA-256 hash, and signing out deletes the row. How I checked: the `set-cookie` header of the live sign-in request in DevTools, Network.
- **Google sign-in** uses `state` and PKCE S256. How I checked: the 302 to Google carries `state`, `code_challenge` and `code_challenge_method=S256`, and a hand-made callback with a wrong state lands on the sign-in page with "This sign-in link has expired. Try again."
- **The coverage gate blocks deploys.** How I checked: I skipped the `/health` 503 test, the only test that reaches the error branch of `checkHealth`. Locally, `npm run coverage` failed with `src/services/health.js` at 82.35% of lines and 66.67% of branches (lines 11 to 13 uncovered). I pushed it as commit `c35f4d7`: CI run #19 turned red ([coverage-red-actions.png](docs/ui/coverage-red-actions.png)), and Render did not deploy it; the live service stayed on `c5c2c2a`, the commit before ([coverage-red-render.png](docs/ui/coverage-red-render.png)). Then I reverted it, and the revert went green and was deployed. A first attempt, skipping an AC-6 test, did not lower coverage, because other tests take the same branch; the gate measures branches, not tests.

## 7. Known gaps, ranked by risk

1. **No rate limit on sign-in and sign-up.** Someone can try passwords as fast as the server answers; bcrypt slows each try, but nothing stops a long run. Next step: a per-address and per-IP limit on `/api/auth/*` with a short lockout.
2. **Account pre-registration.** Sign-up does not verify the e-mail address. Someone who signs up with another person's address and a password counts as a local sign-in, so that person's later Google sign-in would link into an account the other person controls. Next step: verify the address by e-mail before an account counts as signed in locally.
3. **Notes may be used by Google.** The live app uses the free Gemini tier, and Google's pricing page says free-tier data is used to improve its products. The page only says the notes are sent to Gemini. Next step: a paid key (paid-tier data is not used), or say this next to the notes field.
4. **Google sign-in works only for test users.** The OAuth consent screen is in Testing mode, so only addresses on the test-user list can use Google; everyone else can still use a password. Next step: add the reviewer's address as a test user before the defence, or publish the app (it asks only for `openid email`).
5. **Cold starts.** The free Render instance spins down after 15 minutes without traffic and takes about a minute to wake. Next step: a paid instance, or open the site a few minutes before a demo.
6. **Rollback turns Auto-Deploy off.** After a rollback, new commits are not deployed until someone sets "After CI Checks Pass" again. Next step: make it the last step of every rollback.
7. **The MCP token is a whole session.** `MCP_TOKEN` gives an agent every right of that user for up to 7 days. Next step: separate, revocable tokens with a shorter life and only the rights the tools need.
8. **A removed member can rejoin an open group.** Removing deletes the membership row, so the student can press Join again at once, the same as after a declined request. Next step: a blocked-users list per group that `joinGroup` checks before inserting.

## 8. Model feature

- **What leaves the app:** only the text of the notes, inside a fixed prompt, sent to Google Gemini (`gemini-4-hydrogen`) when an owner saves notes. No names, e-mail addresses, group names, session titles or ids are sent. The key goes in the `x-goog-api-key` header, never in a URL, and prompts are never logged. Because the free tier is used, Google may use the notes to improve its products (gap 3).
- **Cost of one call:** one summary used 115 input tokens and 618 output tokens (80 answer tokens plus 538 thinking tokens, which are billed as output). At the paid-tier list price on Google's pricing page on 12 December 2026 ($1.50 per million input tokens, $7.50 per million output tokens including thinking), that is about $0.0048, half a cent per summary, or about $4.80 per 1,000 summaries. The app's real prompt has a few more instruction lines, which adds well under $0.001. On the free tier it costs nothing.
- **Speed:** with the model's default thinking a trivial request took 8.3 s; with `thinkingLevel: "low"` it takes about 1.6 s. The client's timeout is 20 s.
- **When the provider is down, slow or refuses:** a timeout, an error, a 429 rate limit or an invalid answer all end in the same fallback: the notes are saved and the page says "Summary unavailable: the model did not answer, so only the notes are shown." The rest of the page keeps working.
- How I checked: the token counts are the `usageMetadata` of a `curl` to the Gemini API with a typical notes text and the same thinking setting; the price is from Google's pricing page on 12 December 2026; the timings are from `time curl` on 5 December. For the outage I removed `GEMINI_API_KEY` on Render, redeployed and saved notes ([model-failed.png](docs/ui/model-failed.png)), then put the key back and got a summary again ([model-summary.png](docs/ui/model-summary.png)). The fallback paths are also covered by tests with a fake client.

Confirmed in my partner's review as R3.

## 9. MCP

- **Tools:** `find_lecture`, `search_lectures` (from Exercise 1), and the project tools `list_groups`, `my_groups`, `upcoming_sessions`, `join_group`, `schedule_session` and `summarise_notes`. Each project tool calls the same service function as the matching HTTP route.
- **Who may call them:** whoever holds `MCP_TOKEN`, which is an ordinary session id. The server checks it on every call and acts as exactly that user, with that user's rights and no admin mode. A member who calls `schedule_session` on a group they do not own gets the same 403 sentence as the website. Signing out on the website deletes the session, and the next tool call gets "MCP_TOKEN is missing or expired."
- **Not deployed:** the MCP server uses the stdio transport. The agent (Claude Code) starts it as a local process with `npm run mcp`, and it talks to the database directly through the service layer. Nothing about MCP is exposed on Render, so it adds no public endpoint. Deploying it would need the HTTP transport and its own authentication, which this project does not need.
- How I checked: `test/mcp.test.js` covers AC-11, the expired and missing token and the non-owner refusal; on 10 December, live in Claude Code as the member, `join_group` on a private group created a pending request that the owner saw on the website, `schedule_session` was refused with the owner-only sentence, and after I signed out in the browser the next call got the sign-in sentence.

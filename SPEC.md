# Study Groups

<!-- Exercise 2. Write the non-goals first. Every acceptance criterion must be checkable in under a minute.
     Keep these headings exactly as they are: the self-checks look for them by name.
     The full target is on the course site under Resources → The course project. -->

## Project option
<!-- One line: lab booking, study groups, club events, or the own project the lecturer approved. -->
Study groups.

## Goals
- A student signs in with e-mail and password or with Google, and both ways end in the same account.
- A student browses the groups of a course, joins an open group at once, or asks to join a private group and becomes a member when the owner approves.
- A group owner schedules sessions with a date, time and place, and every member sees the upcoming sessions of all their groups on one page.
- After a session, the owner pastes the notes and members see a two-line summary and three tags; the notes are saved even when the model is unavailable.
- An agent can use the app through the project's MCP server, acting as one ordinary user under the same rules as the web app.

## Non-goals
- No chat or comments: members talk in the messenger they already use, and the app holds only the schedule and the notes.
- No email or push notifications: members see upcoming sessions on their page when they open the app.
- No invitations: a student finds a group by browsing its course; an owner never invites a specific person.
- No file uploads: session notes are pasted as plain text, and nothing is stored as a file.
- No calendar sync or export: sessions are shown only inside the app, with no Google Calendar or .ics files.
- No mobile app: one web UI that also works on a phone screen, 380 pixels wide.

## Constraints
- Node 22 with Express, CommonJS modules, so the HTTP routes and the MCP server require the same service functions.
- PostgreSQL, hosted on Neon; every schema change is a numbered migration in `migrations/`.
- Plain HTML, CSS and JavaScript in the UI, served by Express, with no build step; colours, spacing, type and radius are CSS custom properties.
- Three layers: `src/routes/`, `src/services/`, `src/data/`. SQL only in `src/data/`; rules and ownership checks only in `src/services/`.
- Passwords are stored only as a bcrypt hash; the session lives in an httpOnly cookie.
- Secrets come only from environment variables; `.env.example` holds names and placeholders, never real values.
- Tests use the built-in `node:test`; coverage is 100% for `src/services/` and at least 80% overall.
- Deployed on Render's free plan, with the database on Neon's free plan.

## The model feature
<!-- Which model, which modality, and what it does for a user.
     Name three things or the check fails: the input it receives, the output it produces,
     and what happens when the model is slow, rate-limited or wrong. -->
- Model: Gemini 4 Hydrogen through the Gemini API, text only; the model name comes from `MODEL_NAME` (default `gemini-4-hydrogen`).
- Why: it is the fast, low-cost model of the current Gemini family and is on the free tier, the notes are plain text, and the output (two lines and three tags from a fixed list) is easy to validate and to fake in tests.
- Output: a summary of at most two lines and exactly three tags from the fixed list exam-prep, homework, theory, practice, project; anything else is rejected and treated as a failure.
- Call site: `src/services/summary.js`, which receives the client as a parameter; the Gemini client lives only in `src/clients/gemini.js`.
- When it fails: a missing key, a 20-second timeout, a 429 rate limit or an invalid answer all save the notes without a summary, and the session shows "Summary unavailable" while the rest of the page keeps working.
- Data that leaves the app: only the pasted notes text goes to Google; the owner is told this next to the notes field, and prompts and answers are never logged.

## Auth
<!-- Local sign-in plus at least one provider. Say how an account signing in both ways stays one account. -->
- Local: e-mail and password; the password is stored only as a bcrypt hash, and a wrong e-mail or password gets one message that does not say which was wrong.
- Provider: Sign in with Google, the authorization-code flow on the server, with a `state` value checked on the callback.
- Linking: a returning Google user is matched on Google's account id (`sub`), never on e-mail. A first Google sign-in links to an existing account with the same e-mail only when Google marks the address as verified and that account has signed in with its password at least once; otherwise the sign-in is refused and no account changes. An address Google has not verified is always refused.
- Flow: the authorization-code flow on the server with `state` and PKCE (S256). The state and the verifier stay on the server for 10 minutes and work once. The client secret and the code exchange never reach the browser. The `id_token` comes straight from Google's token endpoint over TLS, so the server checks its issuer, audience and expiry instead of its signature.
- Data: Google sends us the account id and the e-mail address; we send Google nothing about the user.
- Session: a random session id in an httpOnly, Secure, SameSite=Lax cookie, the same for both ways of signing in.

## Data
- E-mail addresses: every signed-in user sees the e-mail of a group's owner; only that owner sees the e-mails of the group's approved members and pending requesters. Nobody else gets another user's e-mail from the API or the MCP server.

## MCP tools
<!-- At least three tools your own MCP server exposes over this project's data.
     Each tool calls the same service functions the HTTP API calls, so the same rules apply.
     A description shorter than 20 characters is not a description. -->
| Tool | What it does | Who may call it |
| --- | --- | --- |
| `list_groups` | Lists the study groups, optionally of one course, with course, privacy and number of approved members | the token's user |
| `my_groups` | Lists the groups the token's user belongs to or asked to join, with each group's course, membership status, number of approved members and whether they are the owner | the token's user |
| `upcoming_sessions` | Lists future sessions from the groups where the token's user is an approved member, ordered by date | the token's user |
| `join_group` | Joins an open group at once, or sends a join request to a private group, with the same rules and messages as the Join button | the token's user |
| `schedule_session` | Adds a session with a date, time and place to a group; refused with the API's message unless the token's user owns the group | the group's owner |
| `summarise_notes` | Saves pasted notes for a session and returns the two-line summary and three tags, or the notes alone when the model fails | the group's owner |

Every tool calls the same function in `src/services/` as the matching HTTP route. The Exercise 1 tools `find_lecture` and `search_lectures` stay on the server.

## UI
<!-- Stack, and the three or more screens. The graded checklist lives in docs/UI.md. -->
Plain HTML, CSS and JavaScript served by Express, with design tokens as CSS custom properties. Four screens: sign in; the groups list in two sections, "My groups" with an Owner, Member or Pending badge on each group and Cancel request on a pending one, and "Other groups", filtered by course, with Join on each group; one group, where members see its sessions and the owner edits the group, approves requests, sees and removes members, schedules sessions and pastes notes; and my upcoming sessions across all my groups. The graded checklist is in `docs/UI.md`.

## Architecture
<!-- Exercise 3. One request traced through every layer, naming the file for each one,
     plus one place where your own code does not match this layering. -->

One request traced through every layer: a student presses Join on a private group.

Browser
- View: `public/groups.html` and `groupCard()` in `public/js/groups.js`, which builds each group card with its Join button.
- State: `join()` in `public/js/groups.js` marks the button busy, then shows the server's sentence and turns the button into "Requested"; a 401 sends the student to `/login`.
- REST call: `window.api.post('/api/groups/2/join')` through `callApi()` in `public/js/api.js`, which always returns `{ ok, status, data, error }` with a readable sentence.

Server
- Route: `src/app.js` parses JSON and runs `loadUser` from `src/routes/session.js`, which turns the `sid` cookie into `req.user`; `requireUser` answers 401 without one. `POST /api/groups/:id/join` in `src/routes/groups.js` only calls the service and answers 201.
- Service: `joinGroup()` in `src/services/memberships.js` loads the group (404 when it does not exist), chooses `pending` because the group is private, and turns a refused row into `AppError(409)`.
- Data: `insertMembership()` in `src/data/memberships.js` runs one parameterised insert with `ON CONFLICT (user_id, group_id) DO NOTHING` and returns the new row or null.
- Return shape: 201 with `{ status: 'pending', message: 'Request sent' }`; an `AppError` becomes `{ error }` with its status in `errorHandler()` in `src/app.js`.

MCP
- The `join_group` tool enters at the service layer, not at the route. `mcp-server/server.js` reads the JSON-RPC message, and `callTool()` in `mcp-server/tools.js` resolves `MCP_TOKEN` with `auth.userForToken()`, the same function `loadUser` uses, then calls the same `memberships.joinGroup()`. An `AppError` comes back as a tool result with `isError: true` and the same sentence the API returns.

Mismatch
- The rule "one membership per student per group" is not checked in the service. The unique constraint on `memberships (user_id, group_id)` enforces it in the database, and the service only turns the data layer's null into 409. Reason: checking first and then inserting would let two quick requests both pass the check; the constraint refuses the second insert even when both run at the same moment.

## Acceptance criteria
<!-- Every criterion carries an id. A test proves it by naming that id in its title, for example
     test('AC-3 a booking that overlaps another is refused with 409', ...).
     Say who acts, what they see, and what must be true in the database. -->
- [AC-1] A visitor who signs up with an e-mail and password can sign out and sign in again with the same password, and the `users` row holds a bcrypt hash, never the password itself.
- [AC-2] Signing in with Google using a verified address that already has a password account opens that same account, and no second row appears in `users`.
- [AC-3] A student who presses Join on an open group sees "You joined this group", and one `memberships` row with status `approved` appears.
- [AC-4] A student who presses Join on a private group sees "Request sent", one `memberships` row with status `pending` appears, and the group's sessions stay hidden from them.
- [AC-5] The owner who approves a pending request changes that row to `approved`, and any other user who tries to approve it gets 403 with the row unchanged.
- [AC-6] A student who presses Join on a group they already belong to, or already asked to join, gets 409 and still has exactly one `memberships` row for that group.
- [AC-7] A member who is not the owner gets 403 when editing or deleting the group or one of its sessions, and the rows are unchanged.
- [AC-8] The upcoming sessions page shows only sessions dated in the future, only from groups where the student's membership is `approved`, ordered by date.
- [AC-9] After the owner pastes notes, the session shows a summary of at most two lines and exactly three tags, each one of exam-prep, homework, theory, practice or project.
- [AC-10] With no model key set, or when the model times out, the pasted notes are saved and shown without a summary, with a note saying the summary is unavailable.
- [AC-11] The MCP tool `join_group` on a private group creates a `pending` row exactly as the Join button does, and refuses a second request with the same message the API returns.
- [AC-12] A member who leaves a group no longer sees its sessions on the upcoming sessions page, and their `memberships` row is gone.

### Slice 1: sign-in and the groups list
- [AC-13] A visitor who opens `/groups` without signing in lands on `/login`, and `GET /api/groups` without a session answers 401.
- [AC-14] After signing in with a seeded account, `/groups` shows the seeded groups, each with its name, course and number of approved members.
- [AC-15] Deleting one group row in the database and reloading `/groups` removes that group from the screen.
- [AC-16] Signing in with a wrong password shows "Wrong e-mail or password", and no session cookie is set.

### Slice 4: Google sign-in
- [AC-17] Signing in with Google with an address Google has not verified is refused with "Google has not verified this e-mail address.", no session cookie is set, and no `users` row is created or changed.

### Groups page: my groups and other groups
- [AC-18] On `/groups` a signed-in student sees "My groups", where each group they own, belong to or asked to join has the badge Owner, Member or Pending, and "Other groups" with the remaining groups of the chosen course; `GET /api/me/groups` gives each group its `status`, `isOwner` and member count. Pressing Join moves the card to My groups, and Cancel request on a pending card deletes the `memberships` row and moves the card back to Other groups, both without reloading the page.

### Group members
- [AC-19] On a group page only the group's owner sees "Members", every approved member with their e-mail; `GET /api/groups/:id` gives `members` only to the owner and `members: null` to members, requesters and other users, whose answer holds no e-mail but the owner's. Everyone still sees the member count and the owner's e-mail.
- [AC-20] The owner who removes an approved member, after confirming, deletes that member's `memberships` row and the member no longer sees the group's sessions; any other user who tries gets 403 and the row stays, and the owner cannot remove themselves.

## Traceability
<!-- Filled in from Exercise 3 onward: each AC id, and the test that names it. -->
| Criterion | Test |
| --- | --- |
| AC-1 | `test/http.auth.test.js`: AC-1 a visitor signs up, signs out and signs in again with the same password; users holds a bcrypt hash. `test/services.auth.test.js`: AC-1 signUp stores a cost-12 bcrypt hash, never the password, and the same password signs in again |
| AC-2 | `test/http.google.test.js`: AC-2 signing in with Google with the verified address of a password account opens that same account and adds no users row. `test/services.googleAuth.test.js`: AC-2 a verified Google address of a password account that has signed in opens that same account and adds no users row |
| AC-3 | `test/http.groups.test.js`: AC-3 pressing Join on an open group answers "You joined this group" and adds one approved row. `test/services.memberships.test.js`: AC-3 joining an open group answers "You joined this group" and adds one approved row |
| AC-4 | `test/http.groups.test.js`: AC-4 pressing Join on a private group answers "Request sent", adds one pending row, and the sessions stay hidden. `test/services.memberships.test.js`: AC-4 joining a private group answers "Request sent", adds one pending row, and keeps the sessions hidden. `test/services.groups.test.js`: AC-4 getGroup always shows the details, sessions only to approved members, and requests only to the owner |
| AC-5 | `test/http.groups.test.js`: AC-5 the owner approves a pending request; another user gets 403 and the row is unchanged. `test/services.memberships.test.js`: AC-5 the owner approves a pending request; anyone else gets 403 and the row stays pending |
| AC-6 | `test/http.groups.test.js`: AC-6 pressing Join again, as a member or with a pending request, answers 409 and leaves exactly one row. `test/services.memberships.test.js`: AC-6 joining a group again, as member or with a pending request, gets 409 and leaves exactly one row |
| AC-7 | `test/http.groups.test.js`: AC-7 a member who is not the owner gets 403 when editing or deleting the group, and the row is unchanged. `test/http.sessions.test.js`: AC-7 a member who is not the owner gets 403 when scheduling, editing or deleting a session, and the rows are unchanged. `test/services.groups.test.js` and `test/services.sessions.test.js`: the same two titles at the service layer |
| AC-8 | `test/http.sessions.test.js`: AC-8 the upcoming sessions page shows only future sessions from groups where the student is approved, ordered by date. `test/services.sessions.test.js`: AC-8 upcoming sessions are only future ones, only from groups where the student is approved, ordered by date |
| AC-9 | `test/http.sessions.test.js`: AC-9 after the owner pastes notes, the session shows a summary of at most two lines and exactly three tags from the list. `test/services.sessions.test.js`: the same title at the service layer. `test/services.summary.test.js`: AC-9 a valid answer gives a summary of at most two lines and three tags from the list, with the invalid answers (non-JSON, three lines, too long, two tags, a tag not in the list, duplicate tags) giving no summary |
| AC-10 | `test/http.sessions.test.js`: AC-10 with no model key set, the pasted notes are saved and shown without a summary, marked unavailable. `test/http.sessions.test.js`: AC-10 when the model times out, the pasted notes are saved and shown without a summary, marked unavailable. `test/services.sessions.test.js`: AC-10 with no model key set, the pasted notes are saved and shown without a summary, marked unavailable; AC-10 when the model times out, the pasted notes are saved and shown without a summary, and an old summary is cleared. `test/clients.gemini.test.js`: the timeout, 429, 500 and empty-answer errors the fallback relies on |
| AC-11 | `test/mcp.test.js`: AC-11 the MCP tool join_group on a private group creates one pending row like the Join button, and a second call gets the API's 409 message with still one row |
| AC-12 | `test/http.groups.test.js`: AC-12 a member who leaves gets 204, no longer sees the group's sessions on the upcoming page, and their row is gone. `test/services.memberships.test.js`: AC-12 a member who leaves no longer sees the group's sessions on the upcoming page, and their row is gone |
| AC-13 | `test/http.groups.test.js`: AC-13 /groups without a session redirects to /login and GET /api/groups answers 401 |
| AC-14 | `test/seed.test.js`: AC-14 after signing in with a seeded account, /groups shows the seeded groups with name, course and approved member count |
| AC-15 | `test/http.groups.test.js`: AC-15 deleting a group row removes that group from the groups list on the next load |
| AC-16 | `test/http.auth.test.js`: AC-16 a wrong password shows "Wrong e-mail or password" and sets no cookie. `test/services.auth.test.js`: AC-16 a wrong password and an unknown e-mail get the same "Wrong e-mail or password" and start no session |
| AC-17 | `test/http.google.test.js`: AC-17 signing in with Google with an unverified address lands on /login with the unverified error, sets no session cookie, and changes no users row. `test/services.googleAuth.test.js`: AC-17 an unverified Google address is refused with "Google has not verified this e-mail address." and no users row is created or changed |
| AC-18 | `test/http.groups.test.js`: AC-18 GET /api/me/groups gives each group its status, isOwner and member count, and Cancel request removes the pending one |
| AC-19 | `test/http.groups.test.js`: AC-19 GET /api/groups/:id gives members with e-mails to the owner only; a member, a requester and a stranger get members: null and no other e-mail. `test/services.groups.test.js`: AC-19 getGroup lists the approved members with their e-mails to the owner only; a member, a requester and a stranger get no list. `test/http.pages.test.js`: AC-19 the group page has the owner-only members panel |
| AC-20 | `test/http.groups.test.js`: AC-20 the owner removes a member with 204 and the row is gone; another user gets 403 and the row stays. `test/services.memberships.test.js`: AC-20 the owner removes an approved member and the row is gone; a member, a requester and a stranger get 403 and the row stays |

## Spec vs result
<!-- After the agent builds the slice: which criteria passed, which it missed or reinterpreted, and what you changed in this spec because of it. -->
- Layer 1 (migration, runner, test database helper): built as planned and tested by test/migrate.test.js.
- The first plan stored the course as a text field on the group and named the table `groups`; I rejected it and the schema now has a `courses` table and `study_groups` with `owner_id` from the start.
- The first plan shared one test schema between test files; I changed it to one random schema per test file so tests can run in parallel.
- Slice 1 (AC-1, AC-13 to AC-16): all five pass and are traced in the table above.
- I changed the plan before approving it: the pages are served only through the /login and /groups routes, so /groups.html cannot skip the sign-in redirect.
- The agent added things the spec did not ask for and I kept them: a dummy bcrypt compare for unknown e-mails so the reply time does not reveal which e-mails exist, a 72-byte password limit, and a 400 for a malformed JSON body.
- Two layer commits left files out, so CI fails on those commits; later commits added them.
- Slice 2 (AC-3 to AC-8, AC-12, plus creating a group): all pass and are traced in the table above.
- A double join is refused by the unique constraint (`INSERT ... ON CONFLICT DO NOTHING`), not by a lookup before the insert, so two requests at the same moment still leave one row.
- Creating a group and the owner's membership run in one transaction (`withTransaction` in `src/data/db.js`); a test makes the membership insert fail and checks that no group is left behind.
- A missing group answers 404 before the owner check answers 403, so a 403 tells a caller the group exists; groups are visible in the list anyway, so nothing new is revealed.
- Decline deletes the pending row, so a student may ask again later; Leave also withdraws a pending request; the owner cannot leave their own group.
- Gap: switching a private group to open leaves its pending requests pending until the owner approves them.
- Two existing tests changed their expected values (the migration list and the seed counts) because the schema and the seed changed; they check as strictly as before.
- Slice 3 (AC-9, AC-10): both pass with a fake model client in the tests, and by hand in the live app: real notes got a two-line summary and the tags practice, homework and exam-prep; with no key the notes were saved and the page showed "Summary unavailable".
- The notes are saved before the model is called, and the summary is written only if the notes have not changed since (`WHERE notes = $2`), so a slow answer never lands on newer notes.
- The first live test always fell back: gemini-4-hydrogen thinks before answering, a one-word request took 8.3 s with curl, and a real summary exceeded the 10-second timeout. I set the thinking level to low (1.6 s for the same request) and raised the timeout to 20 seconds; the fallback itself worked as specified.
- Parts the model marks as thinking are skipped before the answer is parsed, so thinking text cannot reach the JSON check.
- A manual check found that the owner's panels and the loading cards stayed visible to a member on the group page; the server still refused the actions with 403, and the UI was fixed.
- Step 4 (MCP tools): built as planned with six project tools next to the two lecture tools; AC-11 is traced to `test/mcp.test.js` and was checked live in Claude Code. I added `GET /api/me/groups` because `my_groups` had no matching HTTP route, and `list_groups` because `join_group` needs the id of a group the user is not in yet.
- Step 5 (Google sign-in): built as planned. AC-2 and AC-17 are traced to `test/services.googleAuth.test.js` and `test/http.google.test.js`, and AC-2 was checked live: a password account and a Google sign-in with the same address stayed one `users` row. AC-17 cannot be checked live, because Google verifies every Gmail address, so only the fake client proves it. In review I changed the answer to a race on a new account and made an unexpected error in the callback land on the sign-in page with a sentence. The agent added a refusal for an account already linked to another Google account. Known limit: someone who signs up with another person's address and a password before that person uses the app counts as a local sign-in, so the owner's later Google sign-in would link into that account; only verifying the e-mail at sign-up would close this, and that is outside this project's scope.
- Groups page in two sections (AC-18): built as planned and traced to `test/http.groups.test.js`; the test failed on the missing member count before the change and passes after it. `GET /api/me/groups` (and so the MCP tool `my_groups`) gained only `memberCount`: a `courseId` turned out unnecessary, because course codes are unique and the page maps the filter's course id to its code to decide whether a cancelled request goes back to Other groups. The expected object in `test/data.test.js` gained `memberCount: 2` and checks as strictly as before.
- Group members (AC-19, AC-20): the spec and the tests came first and failed (9 tests) before any code; now all pass, with `src/services/` at 100%. Only the owner gets `members` from `GET /api/groups/:id`; for everyone else the tests check that the only e-mail anywhere in the answer is the owner's. `DELETE /api/groups/:id/members/:userId` removes only an `approved` row: a pending requester answers 404 (decline them instead), and the owner removing themselves answers 403, like Leave. The owner is listed first with `isOwner: true`, so the list's length matches the member count. I dropped `joinedAt` from the plan: `memberships.created_at` is the time of the request for a private group, not of the approval, so "Joined …" would have been wrong. The expected object of the AC-4 test in `test/services.groups.test.js` gained `members: null` and checks as strictly as before. No MCP tool was added, and no existing tool returns `getGroup`. Gap: a removed member of an open group can join again at once, as after a decline; keeping them out would need a ban, which is outside this change.
- Browser check of AC-18 to AC-20 on the live site: all items pass. It found that a long e-mail in a panel message (approve, remove) ran past its box at 380 px; this came with slice 2 and was not caught then, because the seeded e-mails are short. Fixed by letting `.message` break long words.

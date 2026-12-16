# Review of RezaTu/webdev-273223032

Reviewed commit: 63e7759

I ran it locally in a codespace on their main branch, without their secrets, with `DATABASE_URL=pglite:memory` and the two seeded accounts (`student@example.com`, `student2@example.com`). Nothing was sent to their live site. Severity: high means data exposure or another user's data changed, medium means harm under some conditions, low means a defect with no direct harm.

## Findings

| ID | Title | Severity | Location | Source | Verdict | Evidence |
|---|---|---|---|---|---|---|
| R1 | Any member sees every member's e-mail, and anyone can join an open group at once (authorization) | medium | `src/services/membershipService.js:78-91`, `src/data/groupData.js:58`, join without approval at `src/services/membershipService.js:27-39` | manual | confirmed | As `student2` I joined `student`'s open group with one `POST /api/groups/:id/membership`, and `GET /api/groups/:id` then returned both e-mail addresses. Joining every open group would collect everyone's address. The owner check guards edits, but nothing limits who can read the member list. |
| R2 | Sign out does not end the session (authentication) | medium | `src/services/authService.js:47-64`, `src/routes/auth.js:52-58` | manual | confirmed | The session is a signed token with no server-side record, and `/logout` only clears the cookie. I copied `student2`'s cookie, sent `POST /logout` (303), and the same cookie still got 200 from `GET /api/me`. A copied cookie keeps working for up to 24 hours after sign-out. |
| R3 | The AI agenda is never saved (UI and model feature) | low | `src/public/group-page.js:192` and `207-221`, `src/views/group.html:98-99`, `src/data/sessionData.js:39-42` | manual | confirmed | The model's suggested topics fill the Agenda field, but the form sends only title, startsAt, durationMinutes and place, and the sessions table has no agenda column. I sent a session with an agenda and the response had none. The UI lets the owner edit an agenda that is then silently thrown away. |
| R4 | The model service reads environment variables past `src/config.js` (layering) | low | `src/services/studyPlanSuggest.js:50` and `53`, `src/config.js:1` | manual | confirmed | `config.js` says it holds every environment variable the app reads, but the service reads `GEMINI_API_KEY` and `MODEL_NAME` from `process.env` itself. A missing key is never reported at startup, and the service depends on the process environment instead of the config it could be given. |
| R5 | "Notifications for this group" does nothing (UI) | low | `src/views/group.html:51-52`, `src/services/membershipService.js:48-55` | manual | confirmed | The preference is validated and saved, but no other code reads `muted`, and the app sends no notifications. The control promises something that does not exist. |
| R6 | `GET /health` is public and reports whether the database is up | low | `src/routes/health.js:3-19` | pass B (B1) | false positive | It answers only `{"status":"ok","db":"ok"}` or `{"status":"error","db":"down"}`, with no names, versions or errors. The Dockerfile health check (`Dockerfile:24-25`) and Render need it without a session, and the course asks for this endpoint. |

## The model feature and the MCP server

- Model feature: only the course name, the topic text and the length go to Gemini. The key travels in the `x-goog-api-key` header (`src/services/studyPlanSuggest.js:20`), only the HTTP status and the error message are logged, never the prompt (`src/services/studyPlanSuggest.js:65`, `77`), and a timeout or a bad answer gives the fallback. Beyond R3 and R4 I found nothing wrong. The topic is free text, so an owner could still type personal data into it.
- MCP server: `mcp-server/server.js:5-8` imports only services and the database connection used for migrations. The tools call `joinMembership`, `listOpenGroups` and `getMyUpcomingSessions`, so a tool call follows the same rules as the API. The token cannot be revoked, but their READINESS.md already lists that as gap 5, so it is not a new finding.

## Precision per pass

- Pass A: Gemini CLI (gemini-3.8-flash), the skeptical security reviewer prompt, answering No to any shell command. The free API quota ran out before it gave an answer, so it produced no findings: confirmed 0, false positive 0, unsure 0. Precision cannot be computed.
- Pass B: Copilot Chat on GitHub, Ask mode, the attacker-with-one-account prompt. It returned one finding (B1, here R6) and a table of every route and MCP tool that said no ownership or membership check was missing. Confirmed 0, false positive 1, unsure 0. Precision 0 %.

Precision = confirmed / (confirmed + false positive); unsure findings are left out.

## Confirmed issues no agent found

Neither pass found R1 to R5. Pass B's route table even marked the member list as "returned only to members" and logout as "clears the session cookie", which is true but misses why each is a problem: anyone can become a member of an open group, and clearing the cookie does not end the session. R1 to R5 came from a third check by hand. I reproduced R1, R2 and R3 with requests to my local copy and read every cited line myself before marking a finding confirmed.

## Replies to the review of my project

My partner's review: [RezaTu/webdev-273223032 REVIEW.md](https://github.com/RezaTu/webdev-273223032/blob/main/REVIEW.md), commit 4793984, which reviewed my commit 6dfd3d8. The ids below are theirs, not the ids of my findings above.

| ID | Their verdict | My reply |
|---|---|---|
| R1 | confirmed | Accepted, not fixed yet. Already gap 2 in READINESS.md before the review: sign-up does not verify the e-mail, so the "signed in with a password once" guard does not stop pre-registration. Fixing it needs a design choice (e-mail verification, or never linking Google into a password account), so I left it out of tonight's fixes rather than change the AC-2 rule in a hurry. |
| R2 | confirmed | Accepted, not fixed yet. Already gap 1 in READINESS.md: no rate limit on sign-in and sign-up. |
| R3 | confirmed | Accepted, not fixed yet. Already gap 8 in READINESS.md and in SPEC.md's Spec vs result: a removed member of an open group can rejoin. A fix needs a blocked-users list per group and a migration. |
| R4 | confirmed | Fixed. Test b690336 (`test(R4)`, CI red), fix 48cfd28 (`fix(R4)`, CI green): `createPool` now has an `error` listener that logs the message and keeps the process running. It covers the server, the seed script and the MCP server, which all use `createPool`. |
| R5 | confirmed | Accepted, low. Each notes save calls the model once with no per-user limit. Next step: a cooldown per session or per user on summaries. |
| R6 | false positive | Agreed. Every signed-in user seeing the owner's e-mail and private group names is the documented design (SPEC.md Data section, AC-19). |
| R7 | confirmed | Accepted, low. The 409 on sign-up tells a real user why sign-up failed; hiding it would need a confirmation e-mail, and sending e-mail is a non-goal. Kept as a known trade-off. |
| R8 | confirmed | Fixed. Test e15992b (`test(R8)`, CI red), fix 5e37d65 (`fix(R8)`, CI green): no `X-Powered-By`; every response sends `Content-Security-Policy: default-src 'self'; frame-ancestors 'none'` and `X-Content-Type-Options: nosniff`. |
| R9 | unsure | Agreed with the description. Sign-out deletes the current session, and the 7-day expiry is checked on every lookup, but there is no "sign out everywhere". The MCP token part is already gap 7 in READINESS.md. Accepted as a missing feature, not fixed. |
| R10 | false positive | Agreed: `SameSite=Lax` and JSON-only bodies block cross-site writes, as their `text/plain` test showed. |
| R11 | false positive | Agreed: only the owner can write notes, and the answer is checked before it is saved and shown. |
| R12 | confirmed | Fixed. Test c58cdcd (`test(R12)`, CI red), fix 6e168fa (`fix(R12)`, CI green): a failed model call now logs one line with the error message, never the notes or the prompt, and still returns null. |
| R13 | confirmed | Accepted, low. `getGroup` spreads the data-layer row instead of choosing fields. Next step: build the answer field by field in the service, so the service decides which personal data leaves. |
| R14 | confirmed | Fixed. Test 3e7aabc (`test(R14)`, CI red), fix e03d41e (`fix(R14)`, CI green): the header brand and the group card title links now get `min-height: var(--tap)`, and I measured 44 px for both in Chrome at 380 px. I had wrongly ticked this item in `docs/UI.md`, counting them as inline links. |
| R15 | confirmed | Accepted, low. No skip link yet. Next step: a "Skip to content" link as the first element on every page. |
| R16 | confirmed | Accepted, low. The MCP server ends the pool when stdin closes, so calls still running fail. Next step: wait for running calls before `pool.end()`. |
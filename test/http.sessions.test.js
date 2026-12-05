const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { startApp, request, signUp } = require('./helpers/http');
const { createGeminiClient } = require('../src/clients/gemini');

const HOUR = 60 * 60 * 1000;
const TAGS = ['exam-prep', 'homework', 'theory', 'practice', 'project'];
const SUMMARY = 'Loops and list comprehensions.\nExercise 4 is homework.';
const TAGS_GIVEN = ['practice', 'homework', 'theory'];

// A fake model client that always gives a valid answer.
const validClient = { generate: async () => JSON.stringify({ summary: SUMMARY, tags: TAGS_GIVEN }) };

// The real client on a fake fetch that never answers, so only its timeout ends the call.
const timingOutClient = createGeminiClient({
  apiKey: 'fake',
  timeoutMs: 20,
  fetchImpl: (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason));
  }),
});

// Returns an ISO time hours from now.
function inHours(hours) {
  return new Date(Date.now() + hours * HOUR).toISOString();
}

describe('sessions over HTTP', { skip: skipDb }, () => {
  let db;
  let app;
  let courseId;
  let owner;
  let member;
  let count = 0;
  // The model client the app's fake delegates to; each test sets the one it needs.
  let model = validClient;
  const modelClient = { generate: (prompt) => model.generate(prompt) };

  before(async () => {
    db = await createTestDb();
    app = await startApp({ pool: db.pool, modelClient, publicBaseUrl: 'http://localhost:3000' });
    courseId = (await db.pool.query("INSERT INTO courses (code, name) VALUES ('SES1', 'Sessions') RETURNING id")).rows[0].id;
    owner = await signUp(app.base, 'session-owner@example.invalid');
    member = await signUp(app.base, 'session-member@example.invalid');
  });

  after(async () => {
    if (app) await app.close();
    if (db) await db.drop();
  });

  // Creates a group as the owner, optionally with the member joined; returns its id.
  async function createGroup({ isPrivate = false, join = true } = {}) {
    count += 1;
    const res = await request(app.base, '/api/groups', {
      method: 'POST', cookie: owner.cookie, body: { courseId, name: `Sessions ${count}`, isPrivate },
    });
    const { group } = await res.json();
    if (join) {
      await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: member.cookie });
    }
    return group.id;
  }

  // Schedules a session as the given user; returns the response.
  function schedule(user, groupId, body) {
    return request(app.base, `/api/groups/${groupId}/sessions`, { method: 'POST', cookie: user.cookie, body });
  }

  // Inserts a session directly, for a past start the API refuses; returns its id.
  async function insertSession(groupId, title, hours) {
    const { rows } = await db.pool.query(
      "INSERT INTO study_sessions (group_id, title, starts_at, place) VALUES ($1, $2, $3, 'Room') RETURNING id",
      [groupId, title, new Date(Date.now() + hours * HOUR)],
    );
    return Number(rows[0].id);
  }

  // Reads a study_sessions row as stored.
  async function sessionRow(id) {
    return (await db.pool.query('SELECT title, starts_at, place FROM study_sessions WHERE id = $1', [id])).rows[0];
  }

  test('every session route answers 401 without a session', async () => {
    const routes = [
      ['GET', '/api/sessions/upcoming'], ['PATCH', '/api/sessions/1'], ['DELETE', '/api/sessions/1'],
      ['PUT', '/api/sessions/1/notes'], ['GET', '/api/groups/1/sessions'],
    ];
    for (const [method, pathname] of routes) {
      const res = await request(app.base, pathname, { method, body: method === 'GET' ? undefined : {} });
      assert.equal(res.status, 401, `${method} ${pathname}`);
    }
  });

  test('the owner schedules a session with 201; a past or malformed start or a missing title answers 400', async () => {
    const groupId = await createGroup();
    const startsAt = inHours(24);
    const res = await schedule(owner, groupId, { title: 'Week 1', startsAt, place: 'Library' });
    assert.equal(res.status, 201);
    const { session } = await res.json();
    assert.deepEqual(session, { id: session.id, groupId, title: 'Week 1', startsAt, place: 'Library' });

    const cases = [
      [{ title: 'Late', startsAt: inHours(-1), place: 'X' }, 'Choose a start time in the future.'],
      [{ title: 'Vague', startsAt: 'next week', place: 'X' }, 'Enter the start as a date and time.'],
      [{ startsAt, place: 'X' }, 'Enter a title.'],
    ];
    for (const [body, error] of cases) {
      const bad = await schedule(owner, groupId, body);
      assert.equal(bad.status, 400);
      assert.deepEqual(await bad.json(), { error });
    }
  });

  test('AC-7 a member who is not the owner gets 403 when scheduling, editing or deleting a session, and the rows are unchanged', async () => {
    const groupId = await createGroup();
    const sessionId = await insertSession(groupId, 'Fixed', 5);
    const before = await sessionRow(sessionId);
    const forbidden = { error: 'Only the group owner can schedule, edit or delete sessions.' };

    const add = await schedule(member, groupId, { title: 'Mine', startsAt: inHours(2), place: 'X' });
    assert.equal(add.status, 403);
    assert.deepEqual(await add.json(), forbidden);
    const edit = await request(app.base, `/api/sessions/${sessionId}`, { method: 'PATCH', cookie: member.cookie, body: { title: 'Changed' } });
    assert.equal(edit.status, 403);
    assert.deepEqual(await edit.json(), forbidden);
    const remove = await request(app.base, `/api/sessions/${sessionId}`, { method: 'DELETE', cookie: member.cookie });
    assert.equal(remove.status, 403);
    assert.deepEqual(await remove.json(), forbidden);

    assert.deepEqual(await sessionRow(sessionId), before);
    const total = await db.pool.query('SELECT count(*)::int AS n FROM study_sessions WHERE group_id = $1', [groupId]);
    assert.equal(total.rows[0].n, 1);
  });

  test('the owner edits a session with 200 and 400 for nothing to change, and deletes it with 204', async () => {
    const groupId = await createGroup();
    const sessionId = await insertSession(groupId, 'Draft', 5);

    const edit = await request(app.base, `/api/sessions/${sessionId}`, { method: 'PATCH', cookie: owner.cookie, body: { title: 'Final', place: 'Hall' } });
    assert.equal(edit.status, 200);
    const { session } = await edit.json();
    assert.equal(session.title, 'Final');
    assert.equal(session.place, 'Hall');

    const nothing = await request(app.base, `/api/sessions/${sessionId}`, { method: 'PATCH', cookie: owner.cookie, body: {} });
    assert.equal(nothing.status, 400);
    assert.deepEqual(await nothing.json(), { error: 'Give a new title, start time or place.' });

    const remove = await request(app.base, `/api/sessions/${sessionId}`, { method: 'DELETE', cookie: owner.cookie });
    assert.equal(remove.status, 204);
    assert.equal(await sessionRow(sessionId), undefined);
  });

  test('a missing or non-numeric session id answers 404', async () => {
    for (const id of ['999999', 'abc', 'upcoming1']) {
      for (const method of ['PATCH', 'DELETE']) {
        const res = await request(app.base, `/api/sessions/${id}`, { method, cookie: owner.cookie, body: { title: 'x' } });
        assert.equal(res.status, 404, `${method} ${id}`);
        assert.deepEqual(await res.json(), { error: 'This session does not exist.' });
      }
    }
  });

  test('AC-8 the upcoming sessions page shows only future sessions from groups where the student is approved, ordered by date', async () => {
    const student = await signUp(app.base, 'upcoming@example.invalid');
    const openA = await createGroup({ join: false });
    const openB = await createGroup({ join: false });
    const closed = await createGroup({ isPrivate: true, join: false });
    const outside = await createGroup({ join: false });
    for (const groupId of [openA, openB, closed]) {
      await request(app.base, `/api/groups/${groupId}/join`, { method: 'POST', cookie: student.cookie });
    }

    const later = await insertSession(openA, 'Later', 30);
    const soonest = await insertSession(openB, 'Soonest', 1);
    const middle = await insertSession(openA, 'Middle', 10);
    await insertSession(openA, 'Past', -1);
    await insertSession(closed, 'Pending group', 2);
    await insertSession(outside, 'Not joined', 2);

    const res = await request(app.base, '/api/sessions/upcoming', { cookie: student.cookie });
    assert.equal(res.status, 200);
    const { sessions } = await res.json();
    assert.deepEqual(sessions.map((s) => s.title), ['Soonest', 'Middle', 'Later']);
    assert.deepEqual(sessions.map((s) => s.id), [soonest, middle, later]);
    const nameB = (await db.pool.query('SELECT name FROM study_groups WHERE id = $1', [openB])).rows[0].name;
    assert.equal(sessions[0].groupName, nameB);
    assert.equal(sessions[0].courseCode, 'SES1');
  });

  // Saves notes for a session as the given user; returns the response.
  function putNotes(user, sessionId, body, base = app.base) {
    return request(base, `/api/sessions/${sessionId}/notes`, { method: 'PUT', cookie: user.cookie, body });
  }

  // Returns the group's sessions as the given user sees them on the group page.
  async function groupSessions(user, groupId) {
    return (await (await request(app.base, `/api/groups/${groupId}`, { cookie: user.cookie })).json()).group.sessions;
  }

  // Reads the notes columns of a study_sessions row as stored.
  async function notesRow(id) {
    return (await db.pool.query('SELECT notes, summary, tags FROM study_sessions WHERE id = $1', [id])).rows[0];
  }

  test('AC-9 after the owner pastes notes, the session shows a summary of at most two lines and exactly three tags from the list', async () => {
    model = validClient;
    const groupId = await createGroup();
    const sessionId = await insertSession(groupId, 'Week 2', -3);

    const res = await putNotes(owner, sessionId, { notes: 'Loops, list comprehensions, exercise 4.' });
    assert.equal(res.status, 200);
    const { session } = await res.json();
    assert.equal(session.notes, 'Loops, list comprehensions, exercise 4.');
    assert.equal(session.summaryStatus, 'ok');
    assert.ok(session.summary.split('\n').length <= 2);
    assert.equal(session.tags.length, 3);
    assert.ok(session.tags.every((tag) => TAGS.includes(tag)));
    assert.deepEqual(await notesRow(sessionId), { notes: 'Loops, list comprehensions, exercise 4.', summary: SUMMARY, tags: TAGS_GIVEN });

    const [shown] = await groupSessions(member, groupId);
    assert.deepEqual({ notes: shown.notes, summary: shown.summary, tags: shown.tags },
      { notes: 'Loops, list comprehensions, exercise 4.', summary: SUMMARY, tags: TAGS_GIVEN });

    const filtered = await request(app.base, `/api/groups/${groupId}/sessions?tag=homework`, { cookie: member.cookie });
    assert.equal(filtered.status, 200);
    assert.deepEqual((await filtered.json()).sessions.map((s) => s.id), [sessionId]);
    const none = await request(app.base, `/api/groups/${groupId}/sessions?tag=project`, { cookie: member.cookie });
    assert.deepEqual((await none.json()).sessions, []);
  });

  test('AC-10 with no model key set, the pasted notes are saved and shown without a summary, marked unavailable', async () => {
    const keyless = await startApp({ pool: db.pool, modelClient: null, publicBaseUrl: 'http://localhost:3000' });
    try {
      const groupId = await createGroup();
      const sessionId = await insertSession(groupId, 'No key', -1);
      const res = await putNotes(owner, sessionId, { notes: 'Recursion and the call stack.' }, keyless.base);
      assert.equal(res.status, 200);
      const { session } = await res.json();
      assert.deepEqual({ notes: session.notes, summary: session.summary, tags: session.tags, summaryStatus: session.summaryStatus },
        { notes: 'Recursion and the call stack.', summary: null, tags: null, summaryStatus: 'unavailable' });
      assert.deepEqual(await notesRow(sessionId), { notes: 'Recursion and the call stack.', summary: null, tags: null });
      const [shown] = await groupSessions(member, groupId);
      assert.equal(shown.notes, 'Recursion and the call stack.');
      assert.equal(shown.summary, null);
    } finally {
      await keyless.close();
    }
  });

  test('AC-10 when the model times out, the pasted notes are saved and shown without a summary, marked unavailable', async () => {
    model = timingOutClient;
    const groupId = await createGroup();
    const sessionId = await insertSession(groupId, 'Slow model', -1);
    // AbortSignal.timeout does not hold the event loop open; this timer keeps the test alive until it fires.
    const keepAlive = setTimeout(() => {}, 2000);
    let res;
    try {
      res = await putNotes(owner, sessionId, { notes: 'Sorting algorithms.' });
    } finally {
      clearTimeout(keepAlive);
      model = validClient;
    }
    assert.equal(res.status, 200);
    const { session } = await res.json();
    assert.equal(session.summaryStatus, 'unavailable');
    assert.equal(session.summary, null);
    assert.deepEqual(await notesRow(sessionId), { notes: 'Sorting algorithms.', summary: null, tags: null });
    const [shown] = await groupSessions(member, groupId);
    assert.equal(shown.notes, 'Sorting algorithms.');
  });

  test('saving notes: a member gets 403, blank notes or no body 400, a missing session 404, and the row is unchanged', async () => {
    model = validClient;
    const groupId = await createGroup();
    const sessionId = await insertSession(groupId, 'Guarded', -1);

    const forbidden = await putNotes(member, sessionId, { notes: 'Mine.' });
    assert.equal(forbidden.status, 403);
    assert.deepEqual(await forbidden.json(), { error: 'Only the group owner can schedule, edit or delete sessions.' });
    for (const body of [{ notes: '  ' }, {}, undefined]) {
      const bad = await putNotes(owner, sessionId, body);
      assert.equal(bad.status, 400);
      assert.deepEqual(await bad.json(), { error: 'Paste the notes.' });
    }
    const missing = await putNotes(owner, 999999, { notes: 'x' });
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: 'This session does not exist.' });
    assert.deepEqual(await notesRow(sessionId), { notes: null, summary: null, tags: null });
  });

  test('the group sessions list answers 400 for an unknown tag and 403 to a student who is not an approved member', async () => {
    const groupId = await createGroup({ isPrivate: true, join: false });
    await request(app.base, `/api/groups/${groupId}/join`, { method: 'POST', cookie: member.cookie });

    const bad = await request(app.base, `/api/groups/${groupId}/sessions?tag=gossip`, { cookie: owner.cookie });
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), { error: 'Choose one of the tags: exam-prep, homework, theory, practice, project.' });
    const twice = await request(app.base, `/api/groups/${groupId}/sessions?tag=theory&tag=practice`, { cookie: owner.cookie });
    assert.equal(twice.status, 400);

    const pending = await request(app.base, `/api/groups/${groupId}/sessions`, { cookie: member.cookie });
    assert.equal(pending.status, 403);
    assert.deepEqual(await pending.json(), { error: 'Only approved members see this group\'s sessions.' });
    const all = await request(app.base, `/api/groups/${groupId}/sessions`, { cookie: owner.cookie });
    assert.equal(all.status, 200);
  });
});

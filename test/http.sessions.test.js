const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { startApp, request, signUp } = require('./helpers/http');

const HOUR = 60 * 60 * 1000;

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

  before(async () => {
    db = await createTestDb();
    app = await startApp({ pool: db.pool, publicBaseUrl: 'http://localhost:3000' });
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
    for (const [method, pathname] of [['GET', '/api/sessions/upcoming'], ['PATCH', '/api/sessions/1'], ['DELETE', '/api/sessions/1']]) {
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
});

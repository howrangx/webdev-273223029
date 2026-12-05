const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const {
  scheduleSession, updateSession, deleteSession, upcomingSessions, saveNotes, listGroupSessions,
} = require('../src/services/sessions');
const { getGroup } = require('../src/services/groups');
const { TAGS } = require('../src/services/summary');
const { createGeminiClient } = require('../src/clients/gemini');
const { makeUser, makeCourse, makeGroup, addMember, addSession, inHours } = require('./helpers/fixtures');

const OWNER_ONLY = 'Only the group owner can schedule, edit or delete sessions.';
const SESSION_MISSING = 'This session does not exist.';
const GROUP_MISSING = 'This group does not exist.';
const MEMBERS_ONLY = 'Only approved members see this group\'s sessions.';
const SUMMARY = 'Loops and list comprehensions.\nExercise 4 is homework.';
const TAGS_GIVEN = ['practice', 'homework', 'theory'];

// A fake model client that always gives a valid answer and records its prompts.
function validClient() {
  const prompts = [];
  return { prompts, generate: async (prompt) => { prompts.push(prompt); return JSON.stringify({ summary: SUMMARY, tags: TAGS_GIVEN }); } };
}

// The real client on a fake fetch that never answers, so only its timeout ends the call.
function timingOutClient() {
  const fetchImpl = (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason));
  });
  return createGeminiClient({ apiKey: 'fake', timeoutMs: 20, fetchImpl });
}

describe('sessions service', { skip: skipDb }, () => {
  let db;
  let courseId;

  before(async () => {
    db = await createTestDb();
    courseId = await makeCourse(db.pool, 'Sessions');
  });

  after(async () => {
    if (db) await db.drop();
  });

  // Creates an owner, an approved member and a group; returns their ids.
  async function groupWithMember() {
    const owner = await makeUser(db.pool, 'owner');
    const member = await makeUser(db.pool, 'member');
    const groupId = await makeGroup(db.pool, { ownerId: owner, courseId });
    await addMember(db.pool, member, groupId);
    return { owner, member, groupId };
  }

  // Reads a study_sessions row as stored.
  async function sessionRow(id) {
    return (await db.pool.query('SELECT id, group_id, title, starts_at, place FROM study_sessions WHERE id = $1', [id])).rows[0];
  }

  test('the owner schedules a session with a trimmed title and place and a future start', async () => {
    const { owner, groupId } = await groupWithMember();
    const startsAt = inHours(48);
    const session = await scheduleSession(db.pool, owner, String(groupId), { title: ' Week 3 ', startsAt, place: ' Room 101 ' });
    assert.deepEqual(session, { id: session.id, groupId, title: 'Week 3', startsAt, place: 'Room 101' });
    assert.equal((await sessionRow(session.id)).starts_at.toISOString(), startsAt);

    const offset = await scheduleSession(db.pool, owner, groupId, { title: 'Offset', startsAt: '2999-01-01T10:00+02:00', place: 'Hall' });
    assert.equal(offset.startsAt, '2999-01-01T08:00:00.000Z');
  });

  test('scheduleSession refuses a missing title or place, a long text, and a start that is malformed, without an offset or in the past', async () => {
    const { owner, groupId } = await groupWithMember();
    const good = { title: 'Ok', startsAt: inHours(1), place: 'Here' };
    const cases = [
      [undefined, 'Enter a title.'],
      [{ ...good, title: ' ' }, 'Enter a title.'],
      [{ ...good, title: 'x'.repeat(121) }, 'Keep the title to at most 120 characters.'],
      [{ ...good, place: undefined }, 'Enter a place.'],
      [{ ...good, place: 'x'.repeat(121) }, 'Keep the place to at most 120 characters.'],
      [{ ...good, startsAt: undefined }, 'Enter the start as a date and time.'],
      [{ ...good, startsAt: 12345 }, 'Enter the start as a date and time.'],
      [{ ...good, startsAt: 'tomorrow' }, 'Enter the start as a date and time.'],
      [{ ...good, startsAt: '2999-01-01T10:00' }, 'Enter the start as a date and time.'],
      [{ ...good, startsAt: '2999-13-45T10:00Z' }, 'Enter the start as a date and time.'],
      [{ ...good, startsAt: inHours(-1) }, 'Choose a start time in the future.'],
    ];
    for (const [input, message] of cases) {
      await assert.rejects(scheduleSession(db.pool, owner, groupId, input), { status: 400, message }, JSON.stringify(input));
    }
    const count = await db.pool.query('SELECT count(*)::int AS n FROM study_sessions WHERE group_id = $1', [groupId]);
    assert.equal(count.rows[0].n, 0);
  });

  test('AC-7 a member who is not the owner gets 403 when scheduling, editing or deleting a session, and the rows are unchanged', async () => {
    const { member, groupId } = await groupWithMember();
    const stranger = await makeUser(db.pool, 'stranger');
    const session = await addSession(db.pool, groupId, { title: 'Fixed' });
    const before = await sessionRow(session.id);

    for (const user of [member, stranger]) {
      await assert.rejects(scheduleSession(db.pool, user, groupId, { title: 'New', startsAt: inHours(3), place: 'X' }),
        { status: 403, message: OWNER_ONLY });
      await assert.rejects(updateSession(db.pool, user, session.id, { title: 'Changed' }), { status: 403, message: OWNER_ONLY });
      await assert.rejects(deleteSession(db.pool, user, session.id), { status: 403, message: OWNER_ONLY });
    }
    assert.deepEqual(await sessionRow(session.id), before);
    const count = await db.pool.query('SELECT count(*)::int AS n FROM study_sessions WHERE group_id = $1', [groupId]);
    assert.equal(count.rows[0].n, 1);
  });

  test('schedule, update and delete answer 404 for a missing group or session and a non-numeric id', async () => {
    const owner = await makeUser(db.pool, 'nobody');
    for (const id of [999999, 'abc', '1e3']) {
      await assert.rejects(scheduleSession(db.pool, owner, id, { title: 'x', startsAt: inHours(1), place: 'y' }),
        { status: 404, message: GROUP_MISSING });
      await assert.rejects(updateSession(db.pool, owner, id, { title: 'x' }), { status: 404, message: SESSION_MISSING });
      await assert.rejects(deleteSession(db.pool, owner, id), { status: 404, message: SESSION_MISSING });
    }
  });

  test('the owner changes only the fields given, and gets 400 for nothing to change or bad values', async () => {
    const { owner, groupId } = await groupWithMember();
    const session = await addSession(db.pool, groupId, { title: 'Draft', place: 'Old room' });

    const retitled = await updateSession(db.pool, owner, String(session.id), { title: 'Final' });
    assert.deepEqual(retitled, { ...session, title: 'Final' });
    const startsAt = inHours(72);
    const moved = await updateSession(db.pool, owner, session.id, { startsAt, place: 'New room' });
    assert.deepEqual(moved, { ...session, title: 'Final', startsAt, place: 'New room' });

    await assert.rejects(updateSession(db.pool, owner, session.id), { status: 400, message: 'Give a new title, start time or place.' });
    await assert.rejects(updateSession(db.pool, owner, session.id, {}), { status: 400, message: 'Give a new title, start time or place.' });
    await assert.rejects(updateSession(db.pool, owner, session.id, { title: '' }), { status: 400, message: 'Enter a title.' });
    await assert.rejects(updateSession(db.pool, owner, session.id, { place: '' }), { status: 400, message: 'Enter a place.' });
    await assert.rejects(updateSession(db.pool, owner, session.id, { startsAt: inHours(-2) }),
      { status: 400, message: 'Choose a start time in the future.' });
    assert.equal((await sessionRow(session.id)).title, 'Final');
  });

  test('updateSession answers 404 when the session is deleted between the check and the update', async () => {
    const { owner, groupId } = await groupWithMember();
    const session = await addSession(db.pool, groupId);
    // A pool that deletes the session just before the UPDATE reaches the database.
    const racing = {
      query: async (sql, params) => {
        if (sql.trim().startsWith('UPDATE study_sessions')) {
          await db.pool.query('DELETE FROM study_sessions WHERE id = $1', [session.id]);
        }
        return db.pool.query(sql, params);
      },
    };
    await assert.rejects(updateSession(racing, owner, session.id, { title: 'Too late' }), { status: 404, message: SESSION_MISSING });
  });

  test('the owner deletes a session', async () => {
    const { owner, groupId } = await groupWithMember();
    const session = await addSession(db.pool, groupId);
    await deleteSession(db.pool, owner, String(session.id));
    assert.equal(await sessionRow(session.id), undefined);
  });

  test('AC-8 upcoming sessions are only future ones, only from groups where the student is approved, ordered by date', async () => {
    const student = await makeUser(db.pool, 'student');
    const ownerA = await makeUser(db.pool, 'owner-a');
    const ownerB = await makeUser(db.pool, 'owner-b');
    const ownerC = await makeUser(db.pool, 'owner-c');
    const approvedA = await makeGroup(db.pool, { ownerId: ownerA, courseId, name: 'Approved A' });
    const approvedB = await makeGroup(db.pool, { ownerId: ownerB, courseId, name: 'Approved B' });
    const pending = await makeGroup(db.pool, { ownerId: ownerC, courseId, name: 'Pending', isPrivate: true });
    const outside = await makeGroup(db.pool, { ownerId: ownerC, courseId, name: 'Outside' });
    await addMember(db.pool, student, approvedA, 'approved');
    await addMember(db.pool, student, approvedB, 'approved');
    await addMember(db.pool, student, pending, 'pending');

    const third = await addSession(db.pool, approvedA, { title: 'Third', hours: 30 });
    const first = await addSession(db.pool, approvedB, { title: 'First', hours: 2 });
    const second = await addSession(db.pool, approvedA, { title: 'Second', hours: 10 });
    await addSession(db.pool, approvedA, { title: 'Past', hours: -2 });
    await addSession(db.pool, pending, { title: 'Pending only', hours: 5 });
    await addSession(db.pool, outside, { title: 'Not mine', hours: 5 });

    const upcoming = await upcomingSessions(db.pool, student);
    assert.deepEqual(upcoming.map((s) => s.id), [first.id, second.id, third.id]);
    assert.deepEqual(upcoming[0], { ...first, groupName: 'Approved B', courseCode: upcoming[0].courseCode });
    assert.match(upcoming[0].courseCode, /^C\d+$/);
  });

  // Reads the notes columns of a study_sessions row as stored.
  async function notesRow(id) {
    return (await db.pool.query('SELECT notes, summary, tags FROM study_sessions WHERE id = $1', [id])).rows[0];
  }

  test('AC-9 after the owner pastes notes, the session shows a summary of at most two lines and exactly three tags from the list', async () => {
    const { owner, member, groupId } = await groupWithMember();
    const session = await addSession(db.pool, groupId, { title: 'Week 2', hours: -3 });
    const client = validClient();

    const saved = await saveNotes(db.pool, client, owner, String(session.id), '  Loops, list comprehensions, exercise 4.  ');
    assert.deepEqual(saved, {
      ...session, notes: 'Loops, list comprehensions, exercise 4.', summary: SUMMARY, tags: TAGS_GIVEN, summaryStatus: 'ok',
    });
    assert.ok(saved.summary.split('\n').length <= 2);
    assert.equal(saved.tags.length, 3);
    assert.ok(saved.tags.every((tag) => TAGS.includes(tag)));
    assert.ok(client.prompts[0].includes('Loops, list comprehensions, exercise 4.'));
    assert.deepEqual(await notesRow(session.id), { notes: 'Loops, list comprehensions, exercise 4.', summary: SUMMARY, tags: TAGS_GIVEN });

    const seen = await getGroup(db.pool, member, groupId);
    assert.deepEqual(seen.sessions, [{ ...session, notes: 'Loops, list comprehensions, exercise 4.', summary: SUMMARY, tags: TAGS_GIVEN }]);
  });

  test('AC-10 with no model key set, the pasted notes are saved and shown without a summary, marked unavailable', async () => {
    const { owner, member, groupId } = await groupWithMember();
    const session = await addSession(db.pool, groupId, { hours: -1 });

    const saved = await saveNotes(db.pool, null, owner, session.id, 'Recursion and the call stack.');
    assert.deepEqual(saved, { ...session, notes: 'Recursion and the call stack.', summary: null, tags: null, summaryStatus: 'unavailable' });
    assert.deepEqual(await notesRow(session.id), { notes: 'Recursion and the call stack.', summary: null, tags: null });
    const seen = await getGroup(db.pool, member, groupId);
    assert.equal(seen.sessions[0].notes, 'Recursion and the call stack.');
    assert.equal(seen.sessions[0].summary, null);
  });

  test('AC-10 when the model times out, the pasted notes are saved and shown without a summary, and an old summary is cleared', async () => {
    const { owner, groupId } = await groupWithMember();
    const session = await addSession(db.pool, groupId, { hours: -1 });
    await saveNotes(db.pool, validClient(), owner, session.id, 'First notes.');
    assert.equal((await notesRow(session.id)).summary, SUMMARY);

    // AbortSignal.timeout does not hold the event loop open; this timer keeps the test alive until it fires.
    const keepAlive = setTimeout(() => {}, 2000);
    let saved;
    try {
      saved = await saveNotes(db.pool, timingOutClient(), owner, session.id, 'Second notes.');
    } finally {
      clearTimeout(keepAlive);
    }
    assert.equal(saved.summaryStatus, 'unavailable');
    assert.equal(saved.notes, 'Second notes.');
    assert.deepEqual(await notesRow(session.id), { notes: 'Second notes.', summary: null, tags: null });
  });

  test('saveNotes: a member or stranger gets 403, a missing or malformed id 404, and nothing changes', async () => {
    const { owner, member, groupId } = await groupWithMember();
    const stranger = await makeUser(db.pool, 'stranger');
    const session = await addSession(db.pool, groupId);
    const client = validClient();
    for (const user of [member, stranger]) {
      await assert.rejects(saveNotes(db.pool, client, user, session.id, 'Mine.'), { status: 403, message: OWNER_ONLY });
    }
    for (const id of [999999, 'abc']) {
      await assert.rejects(saveNotes(db.pool, client, owner, id, 'Notes.'), { status: 404, message: SESSION_MISSING });
    }
    assert.equal(client.prompts.length, 0);
    assert.deepEqual(await notesRow(session.id), { notes: null, summary: null, tags: null });
  });

  test('saveNotes refuses missing, blank and over-long notes with 400 and calls no model', async () => {
    const { owner, groupId } = await groupWithMember();
    const session = await addSession(db.pool, groupId);
    const client = validClient();
    const cases = [
      [undefined, 'Paste the notes.'],
      [42, 'Paste the notes.'],
      ['   \n ', 'Paste the notes.'],
      ['x'.repeat(10001), 'Keep the notes to at most 10000 characters.'],
    ];
    for (const [notes, message] of cases) {
      await assert.rejects(saveNotes(db.pool, client, owner, session.id, notes), { status: 400, message });
    }
    assert.equal(client.prompts.length, 0);
    const longest = await saveNotes(db.pool, null, owner, session.id, `  ${'x'.repeat(10000)}  `);
    assert.equal(longest.notes.length, 10000);
  });

  test('saveNotes answers 404 when the session is deleted between the check and the save', async () => {
    const { owner, groupId } = await groupWithMember();
    const session = await addSession(db.pool, groupId);
    const client = validClient();
    // A pool that deletes the session just before the notes UPDATE reaches the database.
    const racing = {
      query: async (sql, params) => {
        if (sql.trim().startsWith('UPDATE study_sessions SET notes')) {
          await db.pool.query('DELETE FROM study_sessions WHERE id = $1', [session.id]);
        }
        return db.pool.query(sql, params);
      },
    };
    await assert.rejects(saveNotes(racing, client, owner, session.id, 'Too late.'), { status: 404, message: SESSION_MISSING });
    assert.equal(client.prompts.length, 0);
  });

  test('a summary is not saved when the notes changed while the model was answering', async () => {
    const { owner, groupId } = await groupWithMember();
    const session = await addSession(db.pool, groupId);
    // A client that lets newer notes be saved before it answers for the older ones.
    const slow = {
      generate: async () => {
        await db.pool.query("UPDATE study_sessions SET notes = 'Newer notes.' WHERE id = $1", [session.id]);
        return JSON.stringify({ summary: SUMMARY, tags: TAGS_GIVEN });
      },
    };
    const saved = await saveNotes(db.pool, slow, owner, session.id, 'Older notes.');
    assert.deepEqual(saved, { ...session, notes: 'Older notes.', summary: null, tags: null, summaryStatus: 'unavailable' });
    assert.deepEqual(await notesRow(session.id), { notes: 'Newer notes.', summary: null, tags: null });
  });

  test('listGroupSessions shows notes to approved members, filters by a tag, and refuses others', async () => {
    const { owner, member, groupId } = await groupWithMember();
    const pending = await makeUser(db.pool, 'pending');
    const stranger = await makeUser(db.pool, 'stranger');
    await addMember(db.pool, pending, groupId, 'pending');
    const tagged = await addSession(db.pool, groupId, { title: 'Tagged', hours: -2 });
    const plain = await addSession(db.pool, groupId, { title: 'Plain', hours: -1 });
    await saveNotes(db.pool, validClient(), owner, tagged.id, 'Loops.');

    const all = await listGroupSessions(db.pool, member, String(groupId));
    assert.deepEqual(all.map((s) => s.id), [tagged.id, plain.id]);
    assert.deepEqual(all[0], { ...tagged, notes: 'Loops.', summary: SUMMARY, tags: TAGS_GIVEN });
    assert.deepEqual((await listGroupSessions(db.pool, owner, groupId, { tag: '' })).map((s) => s.id), [tagged.id, plain.id]);
    assert.deepEqual((await listGroupSessions(db.pool, member, groupId, { tag: 'homework' })).map((s) => s.id), [tagged.id]);
    assert.deepEqual(await listGroupSessions(db.pool, member, groupId, { tag: 'project' }), []);

    const badTag = 'Choose one of the tags: exam-prep, homework, theory, practice, project.';
    for (const tag of ['gossip', 'Homework', ['homework']]) {
      await assert.rejects(listGroupSessions(db.pool, member, groupId, { tag }), { status: 400, message: badTag });
    }
    for (const user of [pending, stranger]) {
      await assert.rejects(listGroupSessions(db.pool, user, groupId), { status: 403, message: MEMBERS_ONLY });
    }
    for (const id of [999999, 'abc']) {
      await assert.rejects(listGroupSessions(db.pool, member, id), { status: 404, message: GROUP_MISSING });
    }
  });
});

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { makeUser, makeCourse, makeGroup, addMember, addSession, inHours, membershipRows, makeToken } = require('./helpers/fixtures');
const { createHandler } = require('../mcp-server/server');
const { SIGN_IN } = require('../mcp-server/tools');
const auth = require('../src/services/auth');
const groups = require('../src/services/groups');
const memberships = require('../src/services/memberships');
const sessions = require('../src/services/sessions');
const studySessions = require('../src/data/studySessions');

const OWNER_ONLY = 'Only the group owner can schedule, edit or delete sessions.';
const SUMMARY = 'Loops and list comprehensions.\nExercise 4 is homework.';
const TAGS_GIVEN = ['practice', 'homework', 'theory'];
let nextId = 0;

// A getPool that fails the test if anything asks it for a database.
function noPool() {
  throw new Error('getPool must not be called here.');
}

// Sends one tools/call message through the handler and returns its result, failing on a protocol error.
async function call(handle, name, args = {}) {
  nextId += 1;
  const reply = await handle({ jsonrpc: '2.0', id: nextId, method: 'tools/call', params: { name, arguments: args } });
  assert.equal(reply.id, nextId);
  assert.equal(reply.error, undefined);
  assert.equal(reply.result.content.length, 1);
  assert.equal(reply.result.content[0].type, 'text');
  return { text: reply.result.content[0].text, isError: reply.result.isError };
}

// Round-trips a value through JSON, as a tool result does.
function asJson(value) {
  return JSON.parse(JSON.stringify(value));
}

describe('MCP server without a database', () => {
  test('tools/list returns 8 tools, each with a description of at least 20 characters', async () => {
    const handle = createHandler({ getPool: noPool, token: undefined });
    const reply = await handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const { tools } = reply.result;
    assert.deepEqual(tools.map((t) => t.name), [
      'find_lecture', 'search_lectures', 'list_groups', 'my_groups', 'upcoming_sessions', 'join_group', 'schedule_session', 'summarise_notes',
    ]);
    for (const tool of tools) {
      assert.ok(tool.description.length >= 20, tool.name);
      assert.equal(tool.inputSchema.type, 'object', tool.name);
      assert.equal(tool.run, undefined, tool.name);
    }
  });
});

describe('MCP server tools', { skip: skipDb }, () => {
  let db;
  let courseId;

  before(async () => {
    db = await createTestDb();
    courseId = await makeCourse(db.pool, 'MCP');
  });

  after(async () => {
    if (db) await db.drop();
  });

  // Builds a handler on the test database acting as the user of this token.
  function handlerFor(token, modelClient = null) {
    return createHandler({ getPool: () => db.pool, modelClient, token });
  }

  test('AC-11 the MCP tool join_group on a private group creates one pending row like the Join button, and a second call gets the API\'s 409 message with still one row', async () => {
    const owner = await makeUser(db.pool, 'owner');
    const student = await makeUser(db.pool, 'student');
    const groupId = await makeGroup(db.pool, { ownerId: owner, courseId, isPrivate: true });
    const handle = handlerFor(await makeToken(db.pool, student));

    const first = await call(handle, 'join_group', { groupId });
    assert.equal(first.isError, false);
    assert.deepEqual(JSON.parse(first.text), { status: 'pending', message: 'Request sent' });
    assert.deepEqual(await membershipRows(db.pool, groupId), [
      { userId: owner, status: 'approved' }, { userId: student, status: 'pending' },
    ]);

    const second = await call(handle, 'join_group', { groupId });
    assert.equal(second.isError, true);
    assert.equal(second.text, memberships.ALREADY_IN);
    assert.equal(second.text, 'You are already in this group or have already asked to join it.');
    assert.deepEqual(await membershipRows(db.pool, groupId), [
      { userId: owner, status: 'approved' }, { userId: student, status: 'pending' },
    ]);
  });

  test('a missing or expired MCP_TOKEN gets the sign-in message and changes nothing', async () => {
    const owner = await makeUser(db.pool, 'owner');
    const student = await makeUser(db.pool, 'student');
    const groupId = await makeGroup(db.pool, { ownerId: owner, courseId });
    const before = await membershipRows(db.pool, groupId);

    const signedOut = await makeToken(db.pool, student);
    await auth.signOut(db.pool, signedOut);
    const handlers = {
      missing: createHandler({ getPool: noPool, token: undefined }),
      empty: createHandler({ getPool: noPool, token: '' }),
      unknown: handlerFor('not-a-real-session'),
      expired: handlerFor(await makeToken(db.pool, student, { hours: -1 })),
      'signed out': handlerFor(signedOut),
    };
    for (const [label, handle] of Object.entries(handlers)) {
      const result = await call(handle, 'join_group', { groupId });
      assert.deepEqual(result, { text: SIGN_IN, isError: true }, label);
    }
    assert.equal(SIGN_IN, 'MCP_TOKEN is missing or expired. Sign in on the website and copy a new session id.');
    assert.deepEqual(await membershipRows(db.pool, groupId), before);
  });

  test('schedule_session as a member who is not the owner gets the API\'s 403 message and adds no session', async () => {
    const owner = await makeUser(db.pool, 'owner');
    const member = await makeUser(db.pool, 'member');
    const groupId = await makeGroup(db.pool, { ownerId: owner, courseId });
    await addMember(db.pool, member, groupId);
    await addSession(db.pool, groupId);
    const before = await studySessions.listGroupSessions(db.pool, groupId);

    const result = await call(handlerFor(await makeToken(db.pool, member)), 'schedule_session', {
      groupId, title: 'Revision', startsAt: inHours(48), place: 'Library',
    });
    assert.deepEqual(result, { text: OWNER_ONLY, isError: true });
    assert.deepEqual(await studySessions.listGroupSessions(db.pool, groupId), before);

    const asOwner = await call(handlerFor(await makeToken(db.pool, owner)), 'schedule_session', {
      groupId, title: 'Revision', startsAt: inHours(48), place: 'Library',
    });
    assert.equal(asOwner.isError, false);
    const { session } = JSON.parse(asOwner.text);
    assert.deepEqual({ groupId: session.groupId, title: session.title, place: session.place }, { groupId, title: 'Revision', place: 'Library' });
    assert.equal((await studySessions.listGroupSessions(db.pool, groupId)).length, before.length + 1);
  });

  test('summarise_notes with a fake client returns the summary and tags; with no client the notes are saved without a summary', async () => {
    const owner = await makeUser(db.pool, 'owner');
    const groupId = await makeGroup(db.pool, { ownerId: owner, courseId });
    const first = await addSession(db.pool, groupId);
    const second = await addSession(db.pool, groupId, { hours: 30 });
    const token = await makeToken(db.pool, owner);
    const fake = { generate: async () => JSON.stringify({ summary: SUMMARY, tags: TAGS_GIVEN }) };

    const summarised = await call(handlerFor(token, fake), 'summarise_notes', { sessionId: first.id, notes: 'We practised loops.' });
    assert.equal(summarised.isError, false);
    const { session } = JSON.parse(summarised.text);
    assert.deepEqual(
      { notes: session.notes, summary: session.summary, tags: session.tags, summaryStatus: session.summaryStatus },
      { notes: 'We practised loops.', summary: SUMMARY, tags: TAGS_GIVEN, summaryStatus: 'ok' },
    );

    const plain = await call(handlerFor(token, null), 'summarise_notes', { sessionId: second.id, notes: 'Only notes.' });
    assert.equal(plain.isError, false);
    const { session: saved } = JSON.parse(plain.text);
    assert.deepEqual(
      { notes: saved.notes, summary: saved.summary, tags: saved.tags, summaryStatus: saved.summaryStatus },
      { notes: 'Only notes.', summary: null, tags: null, summaryStatus: 'unavailable' },
    );
    const stored = (await studySessions.listGroupSessions(db.pool, groupId)).find((s) => s.id === second.id);
    assert.equal(stored.notes, 'Only notes.');
    assert.equal(stored.summary, null);
  });

  test('list_groups, my_groups and upcoming_sessions answer what the matching service returns, in the API\'s shape', async () => {
    const owner = await makeUser(db.pool, 'owner');
    const member = await makeUser(db.pool, 'member');
    const otherCourse = await makeCourse(db.pool, 'Other');
    const groupId = await makeGroup(db.pool, { ownerId: owner, courseId: otherCourse });
    await addMember(db.pool, member, groupId);
    await addSession(db.pool, groupId, { hours: 5 });
    await addSession(db.pool, groupId, { hours: -5 });
    const handle = handlerFor(await makeToken(db.pool, member));

    const all = await call(handle, 'list_groups');
    assert.deepEqual(JSON.parse(all.text), asJson({ groups: await groups.listGroups(db.pool, member) }));

    const filtered = await call(handle, 'list_groups', { courseId: otherCourse });
    const filteredBody = JSON.parse(filtered.text);
    assert.deepEqual(filteredBody, asJson({ groups: await groups.listGroups(db.pool, member, { courseId: otherCourse }) }));
    assert.deepEqual(filteredBody.groups.map((g) => g.id), [groupId]);

    const mine = await call(handle, 'my_groups');
    assert.deepEqual(JSON.parse(mine.text), asJson({ groups: await memberships.myGroups(db.pool, member) }));

    const upcoming = await call(handle, 'upcoming_sessions');
    const upcomingBody = JSON.parse(upcoming.text);
    assert.deepEqual(upcomingBody, asJson({ sessions: await sessions.upcomingSessions(db.pool, member) }));
    assert.equal(upcomingBody.sessions.length, 1);

    for (const result of [all, filtered, mine, upcoming]) {
      assert.equal(result.isError, false);
    }
  });

  test('an error that is not an AppError is rethrown by the handler, for the protocol loop to answer -32603', async () => {
    const student = await makeUser(db.pool, 'student');
    const token = await makeToken(db.pool, student);
    let calls = 0;
    // Hands out the real pool for the token check, then a broken one for the tool itself.
    const getPool = () => {
      calls += 1;
      return calls === 1 ? db.pool : { query: async () => { throw new Error('connection lost'); } };
    };
    const handle = createHandler({ getPool, token });
    await assert.rejects(
      handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'my_groups', arguments: {} } }),
      /connection lost/,
    );
  });
});

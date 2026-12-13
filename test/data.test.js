const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const users = require('../src/data/users');
const authSessions = require('../src/data/authSessions');
const oauthStates = require('../src/data/oauthStates');
const groups = require('../src/data/groups');
const memberships = require('../src/data/memberships');
const studySessions = require('../src/data/studySessions');
const { withTransaction } = require('../src/data/db');

describe('data layer', { skip: skipDb }, () => {
  let db;

  before(async () => {
    db = await createTestDb();
  });

  after(async () => {
    if (db) await db.drop();
  });

  test('users: insert, a duplicate returns null, find by e-mail, upsert replaces the hash', async () => {
    const created = await users.insertUser(db.pool, { email: 'ann@example.invalid', passwordHash: 'h1' });
    assert.equal(typeof created.id, 'number');
    assert.equal(created.email, 'ann@example.invalid');

    assert.equal(await users.insertUser(db.pool, { email: 'ann@example.invalid', passwordHash: 'h2' }), null);
    const found = await users.findUserByEmail(db.pool, 'ann@example.invalid');
    assert.ok(found.passwordSignedInAt instanceof Date);
    assert.deepEqual(found, { ...created, passwordHash: 'h1', googleSub: null, passwordSignedInAt: found.passwordSignedInAt });
    assert.equal(await users.findUserByEmail(db.pool, 'nobody@example.invalid'), null);

    const upserted = await users.upsertUserPassword(db.pool, { email: 'ann@example.invalid', passwordHash: 'h3' });
    assert.deepEqual(upserted, created);
    assert.equal((await users.findUserByEmail(db.pool, 'ann@example.invalid')).passwordHash, 'h3');

    const fresh = await users.upsertUserPassword(db.pool, { email: 'ben@example.invalid', passwordHash: 'h4' });
    assert.notEqual(fresh.id, created.id);
  });

  test('users: insertUser records a password sign-in; markPasswordSignIn sets it on a user without one', async () => {
    const created = await users.insertUser(db.pool, { email: 'pia@example.invalid', passwordHash: 'h' });
    const signedIn = (await users.findUserByEmail(db.pool, 'pia@example.invalid')).passwordSignedInAt;
    // The database clock sets the time, so it is compared loosely with this machine's clock.
    assert.ok(Math.abs(signedIn.getTime() - Date.now()) < 5 * 60_000);

    const seeded = await users.upsertUserPassword(db.pool, { email: 'quin@example.invalid', passwordHash: 'h' });
    assert.equal((await users.findUserByEmail(db.pool, 'quin@example.invalid')).passwordSignedInAt, null);
    await users.markPasswordSignIn(db.pool, seeded.id);
    assert.ok((await users.findUserByEmail(db.pool, 'quin@example.invalid')).passwordSignedInAt instanceof Date);
    assert.notEqual(seeded.id, created.id);
  });

  test('users: a Google user has no password, is found by its sub, and a taken e-mail or sub returns null', async () => {
    const google = await users.insertGoogleUser(db.pool, { email: 'ray@example.invalid', sub: 'sub-ray' });
    assert.equal(typeof google.id, 'number');
    assert.equal(google.email, 'ray@example.invalid');
    assert.deepEqual(await users.findUserByEmail(db.pool, 'ray@example.invalid'),
      { ...google, passwordHash: null, googleSub: 'sub-ray', passwordSignedInAt: null });
    assert.deepEqual(await users.findUserByGoogleSub(db.pool, 'sub-ray'), google);
    assert.equal(await users.findUserByGoogleSub(db.pool, 'sub-nobody'), null);

    assert.equal(await users.insertGoogleUser(db.pool, { email: 'ray@example.invalid', sub: 'sub-other' }), null);
    assert.equal(await users.insertGoogleUser(db.pool, { email: 'other@example.invalid', sub: 'sub-ray' }), null);
    assert.equal(await users.findUserByEmail(db.pool, 'other@example.invalid'), null);
  });

  test('users: linkGoogleSub links a user once and never replaces an existing link', async () => {
    const user = await users.insertUser(db.pool, { email: 'sam@example.invalid', passwordHash: 'h' });
    assert.deepEqual(await users.linkGoogleSub(db.pool, { userId: user.id, sub: 'sub-sam' }), user);
    assert.deepEqual(await users.findUserByGoogleSub(db.pool, 'sub-sam'), user);

    assert.equal(await users.linkGoogleSub(db.pool, { userId: user.id, sub: 'sub-intruder' }), null);
    assert.equal((await users.findUserByEmail(db.pool, 'sam@example.invalid')).googleSub, 'sub-sam');
    assert.equal(await users.findUserByGoogleSub(db.pool, 'sub-intruder'), null);
    assert.equal(await users.linkGoogleSub(db.pool, { userId: 999_999_999, sub: 'sub-ghost' }), null);
  });

  test('oauth states: taken once, an expired one is refused and gone, and inserting removes expired rows', async () => {
    const future = new Date(Date.now() + 60_000);
    const past = new Date(Date.now() - 60_000);
    await oauthStates.insertState(db.pool, { state: 'live', codeVerifier: 'v-live', expiresAt: future });
    await oauthStates.insertState(db.pool, { state: 'old', codeVerifier: 'v-old', expiresAt: past });

    assert.deepEqual(await oauthStates.takeState(db.pool, 'live'), { codeVerifier: 'v-live' });
    assert.equal(await oauthStates.takeState(db.pool, 'live'), null);
    assert.equal(await oauthStates.takeState(db.pool, 'old'), null);
    assert.equal(await oauthStates.takeState(db.pool, 'missing'), null);
    const left = await db.pool.query("SELECT count(*)::int AS n FROM oauth_states WHERE state IN ('live', 'old')");
    assert.equal(left.rows[0].n, 0);

    await oauthStates.insertState(db.pool, { state: 'stale', codeVerifier: 'v', expiresAt: past });
    await oauthStates.insertState(db.pool, { state: 'fresh', codeVerifier: 'v', expiresAt: future });
    const { rows } = await db.pool.query('SELECT state FROM oauth_states ORDER BY state');
    assert.deepEqual(rows.map((row) => row.state), ['fresh']);
  });

  test('auth sessions: found while valid, not found once expired or deleted', async () => {
    const user = await users.insertUser(db.pool, { email: 'cat@example.invalid', passwordHash: 'h' });
    const future = new Date(Date.now() + 60_000);
    const past = new Date(Date.now() - 60_000);
    await authSessions.insertSession(db.pool, { tokenHash: 'live', userId: user.id, expiresAt: future });
    await authSessions.insertSession(db.pool, { tokenHash: 'old', userId: user.id, expiresAt: past });

    assert.deepEqual(await authSessions.findUserBySessionHash(db.pool, 'live'), user);
    assert.equal(await authSessions.findUserBySessionHash(db.pool, 'old'), null);
    assert.equal(await authSessions.findUserBySessionHash(db.pool, 'missing'), null);

    await authSessions.deleteSession(db.pool, 'live');
    assert.equal(await authSessions.findUserBySessionHash(db.pool, 'live'), null);
    await authSessions.deleteSession(db.pool, 'missing');
  });

  test('groups: list counts only approved members; course, group and membership helpers are idempotent', async () => {
    const owner = await users.insertUser(db.pool, { email: 'dan@example.invalid', passwordHash: 'h' });
    const other = await users.insertUser(db.pool, { email: 'eve@example.invalid', passwordHash: 'h' });

    const courseId = await groups.upsertCourse(db.pool, { code: 'X1', name: 'Old name' });
    assert.equal(await groups.upsertCourse(db.pool, { code: 'X1', name: 'New name' }), courseId);

    const groupId = await groups.ensureGroup(db.pool, { courseId, ownerId: owner.id, name: 'Alpha', isPrivate: true });
    assert.equal(await groups.ensureGroup(db.pool, { courseId, ownerId: owner.id, name: 'Alpha', isPrivate: true }), groupId);
    const emptyId = await groups.ensureGroup(db.pool, { courseId, ownerId: owner.id, name: 'Beta', isPrivate: false });

    await groups.ensureMembership(db.pool, { userId: owner.id, groupId, status: 'approved' });
    await groups.ensureMembership(db.pool, { userId: owner.id, groupId, status: 'approved' });
    await groups.ensureMembership(db.pool, { userId: other.id, groupId, status: 'pending' });

    assert.deepEqual(await groups.listGroupsWithCounts(db.pool), [
      { id: groupId, name: 'Alpha', courseCode: 'X1', courseName: 'New name', isPrivate: true, memberCount: 1 },
      { id: emptyId, name: 'Beta', courseCode: 'X1', courseName: 'New name', isPrivate: false, memberCount: 0 },
    ]);
  });

  test('groups: filter by course, list and find courses, find, update and delete a group', async () => {
    const owner = await users.insertUser(db.pool, { email: 'fay@example.invalid', passwordHash: 'h' });
    const courseA = await groups.upsertCourse(db.pool, { code: 'Y1', name: 'Course A' });
    const courseB = await groups.upsertCourse(db.pool, { code: 'Y2', name: 'Course B' });
    const groupA = await groups.insertGroup(db.pool, { courseId: courseA, ownerId: owner.id, name: 'In A', isPrivate: false });
    await groups.insertGroup(db.pool, { courseId: courseB, ownerId: owner.id, name: 'In B', isPrivate: false });
    await groups.ensureMembership(db.pool, { userId: owner.id, groupId: groupA, status: 'approved' });

    assert.deepEqual((await groups.listGroupsWithCounts(db.pool, { courseId: courseA })).map((group) => group.name), ['In A']);
    assert.ok((await groups.listCourses(db.pool)).some((course) => course.id === courseB && course.code === 'Y2'));
    assert.deepEqual(await groups.findCourse(db.pool, courseA), { id: courseA, code: 'Y1', name: 'Course A' });
    assert.equal(await groups.findCourse(db.pool, 999999), null);

    assert.deepEqual(await groups.findGroup(db.pool, groupA), {
      id: groupA, name: 'In A', courseId: courseA, courseCode: 'Y1', courseName: 'Course A', isPrivate: false,
      ownerId: owner.id, ownerEmail: 'fay@example.invalid', memberCount: 1,
    });
    assert.equal(await groups.findGroup(db.pool, 999999), null);

    assert.equal(await groups.updateGroup(db.pool, groupA, { isPrivate: true }), true);
    const updated = await groups.findGroup(db.pool, groupA);
    assert.equal(updated.name, 'In A');
    assert.equal(updated.isPrivate, true);
    assert.equal(await groups.updateGroup(db.pool, 999999, { name: 'x' }), false);

    assert.equal(await groups.deleteGroup(db.pool, groupA), true);
    assert.equal(await groups.deleteGroup(db.pool, groupA), false);
  });

  test('memberships: a second insert returns null, approve and delete act only on pending rows', async () => {
    const owner = await users.insertUser(db.pool, { email: 'gil@example.invalid', passwordHash: 'h' });
    const asker = await users.insertUser(db.pool, { email: 'hal@example.invalid', passwordHash: 'h' });
    const courseId = await groups.upsertCourse(db.pool, { code: 'Z1', name: 'Course Z' });
    const groupId = await groups.insertGroup(db.pool, { courseId, ownerId: owner.id, name: 'Zed', isPrivate: true });

    assert.deepEqual(await memberships.insertMembership(db.pool, { userId: owner.id, groupId, status: 'approved' }),
      { userId: owner.id, groupId, status: 'approved' });
    assert.equal(await memberships.insertMembership(db.pool, { userId: owner.id, groupId, status: 'pending' }), null);
    await memberships.insertMembership(db.pool, { userId: asker.id, groupId, status: 'pending' });

    const requests = await memberships.listPendingRequests(db.pool, groupId);
    assert.deepEqual(requests.map(({ requestedAt, ...rest }) => rest), [{ userId: asker.id, email: 'hal@example.invalid' }]);
    assert.ok(!Number.isNaN(Date.parse(requests[0].requestedAt)));

    assert.equal(await memberships.approvePending(db.pool, { userId: owner.id, groupId }), null);
    assert.equal(await memberships.deletePending(db.pool, { userId: owner.id, groupId }), false);
    assert.deepEqual(await memberships.approvePending(db.pool, { userId: asker.id, groupId }),
      { userId: asker.id, groupId, status: 'approved' });
    assert.equal(await memberships.deletePending(db.pool, { userId: asker.id, groupId }), false);

    assert.deepEqual(await memberships.listGroupsOfUser(db.pool, owner.id), [
      { id: groupId, name: 'Zed', courseCode: 'Z1', courseName: 'Course Z', isPrivate: true, status: 'approved', isOwner: true, memberCount: 2 },
    ]);
    assert.equal((await memberships.listGroupsOfUser(db.pool, asker.id))[0].isOwner, false);

    assert.equal(await memberships.deleteMembership(db.pool, { userId: asker.id, groupId }), true);
    assert.equal(await memberships.deleteMembership(db.pool, { userId: asker.id, groupId }), false);
    assert.equal(await memberships.findMembership(db.pool, { userId: asker.id, groupId }), null);
  });

  test('memberships: listApprovedMembers lists the owner first and leaves out pending rows; deleteApprovedMember removes only an approved row', async () => {
    const member = await users.insertUser(db.pool, { email: 'mia@example.invalid', passwordHash: 'h' });
    const owner = await users.insertUser(db.pool, { email: 'ola@example.invalid', passwordHash: 'h' });
    const asker = await users.insertUser(db.pool, { email: 'rae@example.invalid', passwordHash: 'h' });
    const courseId = await groups.upsertCourse(db.pool, { code: 'M1', name: 'Course M' });
    const groupId = await groups.insertGroup(db.pool, { courseId, ownerId: owner.id, name: 'Em', isPrivate: true });
    await memberships.insertMembership(db.pool, { userId: member.id, groupId, status: 'approved' });
    await memberships.insertMembership(db.pool, { userId: owner.id, groupId, status: 'approved' });
    await memberships.insertMembership(db.pool, { userId: asker.id, groupId, status: 'pending' });

    assert.deepEqual(await memberships.listApprovedMembers(db.pool, groupId), [
      { userId: owner.id, email: 'ola@example.invalid', isOwner: true },
      { userId: member.id, email: 'mia@example.invalid', isOwner: false },
    ]);

    assert.equal(await memberships.deleteApprovedMember(db.pool, { userId: asker.id, groupId }), false);
    assert.equal(await memberships.deleteApprovedMember(db.pool, { userId: member.id, groupId }), true);
    assert.equal(await memberships.deleteApprovedMember(db.pool, { userId: member.id, groupId }), false);
    assert.equal(await memberships.findMembership(db.pool, { userId: member.id, groupId }), null);
    assert.equal((await memberships.findMembership(db.pool, { userId: asker.id, groupId })).status, 'pending');
  });

  test('withTransaction commits on success and rolls back on an error', async () => {
    const owner = await users.insertUser(db.pool, { email: 'ida@example.invalid', passwordHash: 'h' });
    const courseId = await groups.upsertCourse(db.pool, { code: 'T1', name: 'Course T' });
    const countGroups = async () => (await db.pool.query('SELECT count(*)::int AS n FROM study_groups WHERE course_id = $1', [courseId])).rows[0].n;

    const id = await withTransaction(db.pool, (client) => groups.insertGroup(client, { courseId, ownerId: owner.id, name: 'Kept', isPrivate: false }));
    assert.equal(typeof id, 'number');
    assert.equal(await countGroups(), 1);

    await assert.rejects(withTransaction(db.pool, async (client) => {
      await groups.insertGroup(client, { courseId, ownerId: owner.id, name: 'Dropped', isPrivate: false });
      throw new Error('boom');
    }), /boom/);
    assert.equal(await countGroups(), 1);
  });

  test('study sessions: insert, find with owner, partial update, delete, and upcoming only for approved members', async () => {
    const owner = await users.insertUser(db.pool, { email: 'jo@example.invalid', passwordHash: 'h' });
    const pending = await users.insertUser(db.pool, { email: 'kim@example.invalid', passwordHash: 'h' });
    const courseId = await groups.upsertCourse(db.pool, { code: 'S1', name: 'Course S' });
    const groupId = await groups.insertGroup(db.pool, { courseId, ownerId: owner.id, name: 'Sessions', isPrivate: true });
    await memberships.insertMembership(db.pool, { userId: owner.id, groupId, status: 'approved' });
    await memberships.insertMembership(db.pool, { userId: pending.id, groupId, status: 'pending' });

    const hour = 60 * 60 * 1000;
    const later = await studySessions.insertSession(db.pool, { groupId, title: 'Later', startsAt: new Date(Date.now() + 2 * hour), place: 'Room 2' });
    const sooner = await studySessions.insertSession(db.pool, { groupId, title: 'Sooner', startsAt: new Date(Date.now() + hour), place: 'Room 1' });
    const past = await studySessions.insertSession(db.pool, { groupId, title: 'Past', startsAt: new Date(Date.now() - hour), place: 'Room 0' });

    assert.deepEqual(await studySessions.findSessionWithOwner(db.pool, later.id), { ...later, ownerId: owner.id });
    assert.equal(await studySessions.findSessionWithOwner(db.pool, 999999), null);

    const renamed = await studySessions.updateSession(db.pool, later.id, { title: 'Renamed' });
    assert.deepEqual(renamed, { ...later, title: 'Renamed' });
    assert.equal(await studySessions.updateSession(db.pool, 999999, { title: 'x' }), null);

    assert.deepEqual((await studySessions.listGroupSessions(db.pool, groupId)).map((s) => s.id), [past.id, sooner.id, later.id]);
    const upcoming = await studySessions.listUpcomingForUser(db.pool, owner.id);
    assert.deepEqual(upcoming.map((s) => s.id), [sooner.id, later.id]);
    assert.equal(upcoming[0].groupName, 'Sessions');
    assert.equal(upcoming[0].courseCode, 'S1');
    assert.deepEqual(await studySessions.listUpcomingForUser(db.pool, pending.id), []);

    assert.equal(await studySessions.deleteSession(db.pool, past.id), true);
    assert.equal(await studySessions.deleteSession(db.pool, past.id), false);

    const startsAt = new Date(Date.now() + 3 * hour);
    const seeded = await studySessions.ensureSession(db.pool, { groupId, title: 'Seeded', startsAt, place: 'A' });
    assert.equal(await studySessions.ensureSession(db.pool, { groupId, title: 'Seeded', startsAt, place: 'B' }), seeded);
    assert.equal((await studySessions.findSessionWithOwner(db.pool, seeded)).place, 'B');
  });

  test('session notes: save clears the summary, the summary lands only on the same notes, and a tag filters the list', async () => {
    const owner = await users.insertUser(db.pool, { email: 'lee@example.invalid', passwordHash: 'h' });
    const courseId = await groups.upsertCourse(db.pool, { code: 'N1', name: 'Course N' });
    const groupId = await groups.insertGroup(db.pool, { courseId, ownerId: owner.id, name: 'Notes', isPrivate: false });
    const hour = 60 * 60 * 1000;
    const first = await studySessions.insertSession(db.pool, { groupId, title: 'First', startsAt: new Date(Date.now() - 2 * hour), place: 'A' });
    const second = await studySessions.insertSession(db.pool, { groupId, title: 'Second', startsAt: new Date(Date.now() - hour), place: 'B' });

    const listed = await studySessions.listGroupSessions(db.pool, groupId);
    assert.deepEqual(listed[0], { ...first, notes: null, summary: null, tags: null });

    const saved = await studySessions.saveNotes(db.pool, first.id, 'Loops and lists');
    assert.deepEqual(saved, { ...first, notes: 'Loops and lists', summary: null, tags: null });
    assert.equal(await studySessions.saveNotes(db.pool, 999999, 'x'), null);

    const tags = ['practice', 'homework', 'theory'];
    const summarised = await studySessions.saveSummary(db.pool, first.id, { notes: 'Loops and lists', summary: 'We practised loops.', tags });
    assert.deepEqual(summarised, { ...saved, summary: 'We practised loops.', tags });
    assert.equal(await studySessions.saveSummary(db.pool, first.id, { notes: 'Older notes', summary: 'Stale.', tags }), null);
    assert.equal(await studySessions.saveSummary(db.pool, 999999, { notes: 'x', summary: 'y', tags }), null);

    assert.deepEqual((await studySessions.listGroupSessions(db.pool, groupId, { tag: 'theory' })).map((s) => s.id), [first.id]);
    assert.deepEqual((await studySessions.listGroupSessions(db.pool, groupId, { tag: 'project' })).map((s) => s.id), []);
    assert.deepEqual((await studySessions.listGroupSessions(db.pool, groupId, { tag: null })).map((s) => s.id), [first.id, second.id]);

    const resaved = await studySessions.saveNotes(db.pool, first.id, 'New notes');
    assert.equal(resaved.summary, null);
    assert.equal(resaved.tags, null);
  });

  test('the database refuses two tags, an unknown tag, a null tag and a summary without notes', async () => {
    const owner = await users.insertUser(db.pool, { email: 'max@example.invalid', passwordHash: 'h' });
    const courseId = await groups.upsertCourse(db.pool, { code: 'N2', name: 'Course N2' });
    const groupId = await groups.insertGroup(db.pool, { courseId, ownerId: owner.id, name: 'Checks', isPrivate: false });
    const session = await studySessions.insertSession(db.pool, { groupId, title: 'S', startsAt: new Date(), place: 'A' });
    const set = (sql, params) => db.pool.query(`UPDATE study_sessions SET ${sql} WHERE id = $1`, [session.id, ...params]);

    await assert.rejects(set("notes = 'n', tags = $2", [['theory', 'practice']]), { constraint: 'study_sessions_tags_check' });
    await assert.rejects(set("notes = 'n', tags = $2", [['theory', 'practice', 'gossip']]), { constraint: 'study_sessions_tags_check' });
    await assert.rejects(set("notes = 'n', tags = $2", [['theory', 'practice', null]]), { constraint: 'study_sessions_tags_check' });
    await assert.rejects(set("summary = 'S'", []), { constraint: 'study_sessions_summary_needs_notes' });
    await set("notes = 'n', summary = 'S', tags = $2", [['theory', 'practice', 'project']]);
  });
});

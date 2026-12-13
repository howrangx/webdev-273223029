const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { listGroups, listCourses, createGroup, getGroup, updateGroup, deleteGroup } = require('../src/services/groups');
const { makeUser, makeCourse, makeGroup, addMember, addSession, membershipRows } = require('./helpers/fixtures');

describe('groups service', { skip: skipDb }, () => {
  let db;

  before(async () => {
    db = await createTestDb();
  });

  after(async () => {
    if (db) await db.drop();
  });

  test('listGroups is empty when there are no groups', async () => {
    assert.deepEqual(await listGroups(db.pool), []);
  });

  test('listGroups returns each group with its course, privacy and number of approved members', async () => {
    const insertUser = "INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id";
    const owner = (await db.pool.query(insertUser, ['own@example.invalid'])).rows[0].id;
    const asker = (await db.pool.query(insertUser, ['ask@example.invalid'])).rows[0].id;
    const course = (await db.pool.query("INSERT INTO courses (code, name) VALUES ('CS1', 'Programming') RETURNING id")).rows[0].id;
    const group = (await db.pool.query(
      "INSERT INTO study_groups (course_id, owner_id, name, is_private) VALUES ($1, $2, 'Night owls', true) RETURNING id",
      [course, owner],
    )).rows[0].id;
    await db.pool.query("INSERT INTO memberships (user_id, group_id, status) VALUES ($1, $3, 'approved'), ($2, $3, 'pending')",
      [owner, asker, group]);

    assert.deepEqual(await listGroups(db.pool), [
      { id: Number(group), name: 'Night owls', courseCode: 'CS1', courseName: 'Programming', isPrivate: true, memberCount: 1 },
    ]);
  });

  test('listGroups filters by course, ignores an empty filter, and refuses a malformed course id with 400', async () => {
    const owner = await makeUser(db.pool, 'filter');
    const courseA = await makeCourse(db.pool, 'Filter A');
    const courseB = await makeCourse(db.pool, 'Filter B');
    await makeGroup(db.pool, { ownerId: owner, courseId: courseA, name: 'Only A' });
    await makeGroup(db.pool, { ownerId: owner, courseId: courseB, name: 'Only B' });

    assert.deepEqual((await listGroups(db.pool, owner, { courseId: String(courseA) })).map((g) => g.name), ['Only A']);
    assert.deepEqual((await listGroups(db.pool, owner, { courseId: courseB })).map((g) => g.name), ['Only B']);
    const all = (await listGroups(db.pool, owner, { courseId: '' })).map((g) => g.name);
    assert.ok(all.includes('Only A') && all.includes('Only B'));
    assert.equal((await listGroups(db.pool, owner, { courseId: null })).length, all.length);
    for (const courseId of ['abc', '0', '-1', '1.5', '99999999999999999']) {
      await assert.rejects(listGroups(db.pool, owner, { courseId }), { status: 400, message: 'Choose one of the listed courses.' }, courseId);
    }
  });

  test('listCourses returns each course with id, code and name', async () => {
    const user = await makeUser(db.pool, 'courses');
    const courseId = await makeCourse(db.pool, 'Listed');
    const courses = await listCourses(db.pool, user);
    assert.ok(courses.some((course) => course.id === courseId && course.name === 'Listed'));
  });

  test('createGroup makes the creator the owner with one approved membership; a group is open unless asked otherwise', async () => {
    const creator = await makeUser(db.pool, 'creator');
    const courseId = await makeCourse(db.pool, 'Create');

    const open = await createGroup(db.pool, creator, { courseId, name: '  Morning crew  ' });
    assert.equal(open.name, 'Morning crew');
    assert.equal(open.isPrivate, false);
    assert.equal(open.isOwner, true);
    assert.equal(open.myStatus, 'approved');
    assert.equal(open.memberCount, 1);
    assert.deepEqual(open.sessions, []);
    assert.deepEqual(open.requests, []);
    assert.deepEqual(await membershipRows(db.pool, open.id), [{ userId: creator, status: 'approved' }]);
    const row = (await db.pool.query('SELECT owner_id FROM study_groups WHERE id = $1', [open.id])).rows[0];
    assert.equal(Number(row.owner_id), creator);

    const closed = await createGroup(db.pool, creator, { courseId: String(courseId), name: 'Closed', isPrivate: true });
    assert.equal(closed.isPrivate, true);
  });

  test('createGroup refuses a missing or long name, a non-boolean privacy and an unknown course with 400, and adds no row', async () => {
    const creator = await makeUser(db.pool, 'badcreate');
    const courseId = await makeCourse(db.pool, 'Bad');
    const before = await countGroups();
    const cases = [
      [undefined, 'Enter a group name.'],
      [{ courseId }, 'Enter a group name.'],
      [{ courseId, name: '   ' }, 'Enter a group name.'],
      [{ courseId, name: 'x'.repeat(81) }, 'Keep the group name to at most 80 characters.'],
      [{ courseId, name: 'Ok', isPrivate: 'yes' }, 'Say whether the group is private with true or false.'],
      [{ name: 'Ok' }, 'Choose one of the listed courses.'],
      [{ courseId: 'abc', name: 'Ok' }, 'Choose one of the listed courses.'],
      [{ courseId: 999999, name: 'Ok' }, 'Choose one of the listed courses.'],
    ];
    for (const [input, message] of cases) {
      await assert.rejects(createGroup(db.pool, creator, input), { status: 400, message }, JSON.stringify(input));
    }
    assert.equal(await countGroups(), before);
  });

  test('createGroup rolls back the group when the membership insert fails', async () => {
    const creator = await makeUser(db.pool, 'rollback');
    const courseId = await makeCourse(db.pool, 'Rollback');
    const before = await countGroups();
    await db.pool.query(`CREATE FUNCTION fail_membership() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'membership insert refused by test'; END $$`);
    await db.pool.query('CREATE TRIGGER fail_membership BEFORE INSERT ON memberships FOR EACH ROW EXECUTE FUNCTION fail_membership()');
    try {
      await assert.rejects(createGroup(db.pool, creator, { courseId, name: 'Never saved' }), /membership insert refused by test/);
    } finally {
      await db.pool.query('DROP TRIGGER fail_membership ON memberships');
      await db.pool.query('DROP FUNCTION fail_membership()');
    }
    assert.equal(await countGroups(), before);
    const named = await db.pool.query("SELECT count(*)::int AS n FROM study_groups WHERE name = 'Never saved'");
    assert.equal(named.rows[0].n, 0);
  });

  test('AC-4 getGroup always shows the details, sessions only to approved members, and requests only to the owner', async () => {
    const owner = await makeUser(db.pool, 'gowner');
    const member = await makeUser(db.pool, 'gmember');
    const asker = await makeUser(db.pool, 'gasker');
    const stranger = await makeUser(db.pool, 'gstranger');
    const courseId = await makeCourse(db.pool, 'Visibility');
    const groupId = await makeGroup(db.pool, { ownerId: owner, courseId, name: 'Hidden', isPrivate: true });
    await addMember(db.pool, member, groupId, 'approved');
    await addMember(db.pool, asker, groupId, 'pending');
    const session = await addSession(db.pool, groupId, { title: 'Week 1' });

    const asOwner = await getGroup(db.pool, owner, groupId);
    assert.equal(asOwner.isOwner, true);
    assert.deepEqual(asOwner.sessions, [{ ...session, notes: null, summary: null, tags: null }]);
    assert.deepEqual(asOwner.requests.map((request) => request.userId), [asker]);
    assert.equal(asOwner.ownerId, undefined);

    const asMember = await getGroup(db.pool, member, String(groupId));
    assert.equal(asMember.myStatus, 'approved');
    assert.equal(asMember.isOwner, false);
    assert.deepEqual(asMember.sessions, [{ ...session, notes: null, summary: null, tags: null }]);
    assert.equal(asMember.requests, null);

    const asAsker = await getGroup(db.pool, asker, groupId);
    assert.equal(asAsker.myStatus, 'pending');
    assert.equal(asAsker.sessions, null);
    assert.equal(asAsker.requests, null);

    const asStranger = await getGroup(db.pool, stranger, groupId);
    assert.deepEqual(
      { ...asStranger, ownerEmail: undefined },
      {
        id: groupId, name: 'Hidden', courseId, courseCode: asOwner.courseCode, courseName: 'Visibility', isPrivate: true,
        ownerEmail: undefined, memberCount: 2, myStatus: null, isOwner: false, sessions: null, requests: null, members: null,
      },
    );
    assert.match(asStranger.ownerEmail, /^gowner-/);
  });

  test('AC-19 getGroup lists the approved members with their e-mails to the owner only; a member, a requester and a stranger get no list', async () => {
    const owner = await makeUser(db.pool, 'mowner');
    const first = await makeUser(db.pool, 'mfirst');
    const second = await makeUser(db.pool, 'msecond');
    const asker = await makeUser(db.pool, 'masker');
    const stranger = await makeUser(db.pool, 'mstranger');
    const courseId = await makeCourse(db.pool, 'Members');
    const groupId = await makeGroup(db.pool, { ownerId: owner, courseId, name: 'Roll call', isPrivate: true });
    await addMember(db.pool, first, groupId, 'approved');
    await addMember(db.pool, asker, groupId, 'pending');
    await addMember(db.pool, second, groupId, 'approved');
    const emailOf = async (id) => (await db.pool.query('SELECT email FROM users WHERE id = $1', [id])).rows[0].email;

    const asOwner = await getGroup(db.pool, owner, groupId);
    assert.deepEqual(asOwner.members, [
      { userId: owner, email: await emailOf(owner), isOwner: true },
      { userId: first, email: await emailOf(first), isOwner: false },
      { userId: second, email: await emailOf(second), isOwner: false },
    ]);
    assert.equal(asOwner.members.length, asOwner.memberCount);

    for (const viewer of [first, asker, stranger]) {
      const seen = await getGroup(db.pool, viewer, groupId);
      assert.equal(seen.members, null, `viewer ${viewer}`);
      assert.equal(seen.memberCount, 3);
      assert.equal(seen.ownerEmail, await emailOf(owner));
      const emails = JSON.stringify(seen).match(/[^\s"@]+@[^\s"@]+/g);
      assert.deepEqual(emails, [seen.ownerEmail], `viewer ${viewer} sees no e-mail but the owner's`);
    }
  });

  test('getGroup answers 404 for a missing group and a non-numeric id', async () => {
    const user = await makeUser(db.pool, 'g404');
    for (const id of [999999, 'abc', '12abc', '']) {
      await assert.rejects(getGroup(db.pool, user, id), { status: 404, message: 'This group does not exist.' }, String(id));
    }
  });

  test('AC-7 a member who is not the owner gets 403 when editing or deleting the group, and the row is unchanged', async () => {
    const owner = await makeUser(db.pool, 'ac7owner');
    const member = await makeUser(db.pool, 'ac7member');
    const stranger = await makeUser(db.pool, 'ac7stranger');
    const courseId = await makeCourse(db.pool, 'AC-7');
    const groupId = await makeGroup(db.pool, { ownerId: owner, courseId, name: 'Guarded' });
    await addMember(db.pool, member, groupId);
    const before = await groupRow(groupId);

    for (const user of [member, stranger]) {
      await assert.rejects(updateGroup(db.pool, user, groupId, { name: 'Taken over', isPrivate: true }),
        { status: 403, message: 'Only the group owner can edit this group.' });
      await assert.rejects(deleteGroup(db.pool, user, groupId),
        { status: 403, message: 'Only the group owner can delete this group.' });
    }
    assert.deepEqual(await groupRow(groupId), before);
    assert.deepEqual(await membershipRows(db.pool, groupId), [{ userId: owner, status: 'approved' }, { userId: member, status: 'approved' }]);
  });

  test('updateGroup and deleteGroup answer 404 for a missing group and a non-numeric id', async () => {
    const user = await makeUser(db.pool, 'ud404');
    for (const id of [999999, 'abc']) {
      await assert.rejects(updateGroup(db.pool, user, id, { name: 'x' }), { status: 404, message: 'This group does not exist.' });
      await assert.rejects(deleteGroup(db.pool, user, id), { status: 404, message: 'This group does not exist.' });
    }
  });

  test('the owner renames a group, changes its privacy, and gets 400 for nothing to change or bad values', async () => {
    const owner = await makeUser(db.pool, 'editor');
    const courseId = await makeCourse(db.pool, 'Edit');
    const groupId = await makeGroup(db.pool, { ownerId: owner, courseId, name: 'Before' });

    const renamed = await updateGroup(db.pool, owner, groupId, { name: ' After ' });
    assert.equal(renamed.name, 'After');
    assert.equal(renamed.isPrivate, false);
    const closed = await updateGroup(db.pool, owner, groupId, { isPrivate: true });
    assert.equal(closed.name, 'After');
    assert.equal(closed.isPrivate, true);

    await assert.rejects(updateGroup(db.pool, owner, groupId), { status: 400, message: 'Give a new name or privacy setting.' });
    await assert.rejects(updateGroup(db.pool, owner, groupId, {}), { status: 400, message: 'Give a new name or privacy setting.' });
    await assert.rejects(updateGroup(db.pool, owner, groupId, { name: '' }), { status: 400, message: 'Enter a group name.' });
    await assert.rejects(updateGroup(db.pool, owner, groupId, { isPrivate: 'no' }),
      { status: 400, message: 'Say whether the group is private with true or false.' });
    assert.equal((await groupRow(groupId)).name, 'After');
  });

  test('the owner deletes a group, and its memberships and sessions go with it', async () => {
    const owner = await makeUser(db.pool, 'deleter');
    const courseId = await makeCourse(db.pool, 'Delete');
    const groupId = await makeGroup(db.pool, { ownerId: owner, courseId, name: 'Doomed' });
    await addSession(db.pool, groupId);

    await deleteGroup(db.pool, owner, groupId);
    assert.equal(await groupRow(groupId), undefined);
    assert.deepEqual(await membershipRows(db.pool, groupId), []);
    const sessions = await db.pool.query('SELECT count(*)::int AS n FROM study_sessions WHERE group_id = $1', [groupId]);
    assert.equal(sessions.rows[0].n, 0);
  });

  // Counts the study_groups rows.
  async function countGroups() {
    return (await db.pool.query('SELECT count(*)::int AS n FROM study_groups')).rows[0].n;
  }

  // Reads a study_groups row as stored.
  async function groupRow(id) {
    return (await db.pool.query('SELECT id, name, is_private, owner_id, course_id FROM study_groups WHERE id = $1', [id])).rows[0];
  }
});

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { joinGroup, approveRequest, declineRequest, leaveGroup, myGroups, removeMember } = require('../src/services/memberships');
const { getGroup } = require('../src/services/groups');
const { upcomingSessions } = require('../src/services/sessions');
const { makeUser, makeCourse, makeGroup, addMember, addSession, membershipRows } = require('./helpers/fixtures');

const ALREADY_IN = 'You are already in this group or have already asked to join it.';
const OWNER_ONLY = 'Only the group owner can approve or decline requests.';
const NO_REQUEST = 'There is no pending request from this student.';
const GROUP_MISSING = 'This group does not exist.';
const REMOVE_OWNER_ONLY = 'Only the group owner can remove members.';
const NOT_MEMBER = 'This student is not a member of this group.';

describe('memberships service', { skip: skipDb }, () => {
  let db;
  let courseId;

  before(async () => {
    db = await createTestDb();
    courseId = await makeCourse(db.pool, 'Memberships');
  });

  after(async () => {
    if (db) await db.drop();
  });

  // Creates an owner and a group of theirs; returns both ids.
  async function ownedGroup(isPrivate) {
    const owner = await makeUser(db.pool, 'owner');
    const groupId = await makeGroup(db.pool, { ownerId: owner, courseId, isPrivate });
    return { owner, groupId };
  }

  test('AC-3 joining an open group answers "You joined this group" and adds one approved row', async () => {
    const { owner, groupId } = await ownedGroup(false);
    const student = await makeUser(db.pool, 'joiner');

    assert.deepEqual(await joinGroup(db.pool, student, String(groupId)), { status: 'approved', message: 'You joined this group' });
    assert.deepEqual(await membershipRows(db.pool, groupId), [
      { userId: owner, status: 'approved' },
      { userId: student, status: 'approved' },
    ]);
  });

  test('AC-4 joining a private group answers "Request sent", adds one pending row, and keeps the sessions hidden', async () => {
    const { owner, groupId } = await ownedGroup(true);
    await addSession(db.pool, groupId, { title: 'Secret' });
    const student = await makeUser(db.pool, 'asker');

    assert.deepEqual(await joinGroup(db.pool, student, groupId), { status: 'pending', message: 'Request sent' });
    assert.deepEqual(await membershipRows(db.pool, groupId), [
      { userId: owner, status: 'approved' },
      { userId: student, status: 'pending' },
    ]);
    assert.equal((await getGroup(db.pool, student, groupId)).sessions, null);
    assert.deepEqual(await upcomingSessions(db.pool, student), []);
  });

  test('AC-6 joining a group again, as member or with a pending request, gets 409 and leaves exactly one row', async () => {
    const open = await ownedGroup(false);
    const closed = await ownedGroup(true);
    const student = await makeUser(db.pool, 'twice');
    await joinGroup(db.pool, student, open.groupId);
    await joinGroup(db.pool, student, closed.groupId);

    for (const { groupId } of [open, closed]) {
      await assert.rejects(joinGroup(db.pool, student, groupId), { status: 409, message: ALREADY_IN });
      const rows = (await membershipRows(db.pool, groupId)).filter((row) => row.userId === student);
      assert.equal(rows.length, 1);
    }
    await assert.rejects(joinGroup(db.pool, open.owner, open.groupId), { status: 409, message: ALREADY_IN });
  });

  test('joinGroup answers 404 for a missing group and a non-numeric id', async () => {
    const student = await makeUser(db.pool, 'lost');
    for (const id of [999999, 'abc']) {
      await assert.rejects(joinGroup(db.pool, student, id), { status: 404, message: GROUP_MISSING });
    }
  });

  test('AC-5 the owner approves a pending request; anyone else gets 403 and the row stays pending', async () => {
    const { owner, groupId } = await ownedGroup(true);
    const member = await makeUser(db.pool, 'member');
    const asker = await makeUser(db.pool, 'asker');
    const stranger = await makeUser(db.pool, 'stranger');
    await addMember(db.pool, member, groupId, 'approved');
    await addMember(db.pool, asker, groupId, 'pending');

    for (const user of [member, asker, stranger]) {
      await assert.rejects(approveRequest(db.pool, user, groupId, asker), { status: 403, message: OWNER_ONLY });
    }
    assert.equal((await membershipRows(db.pool, groupId)).find((row) => row.userId === asker).status, 'pending');

    assert.deepEqual(await approveRequest(db.pool, owner, groupId, String(asker)), { userId: asker, groupId, status: 'approved' });
    assert.equal((await membershipRows(db.pool, groupId)).find((row) => row.userId === asker).status, 'approved');
  });

  test('approveRequest answers 404 for a missing group or when there is no pending request', async () => {
    const { owner, groupId } = await ownedGroup(true);
    const member = await makeUser(db.pool, 'already');
    await addMember(db.pool, member, groupId, 'approved');

    await assert.rejects(approveRequest(db.pool, owner, 999999, member), { status: 404, message: GROUP_MISSING });
    await assert.rejects(approveRequest(db.pool, owner, 'abc', member), { status: 404, message: GROUP_MISSING });
    for (const requester of [member, 999999, 'abc']) {
      await assert.rejects(approveRequest(db.pool, owner, groupId, requester), { status: 404, message: NO_REQUEST });
    }
  });

  test('the owner declines a pending request, which removes the row; anyone else gets 403 and the row stays', async () => {
    const { owner, groupId } = await ownedGroup(true);
    const member = await makeUser(db.pool, 'member');
    const asker = await makeUser(db.pool, 'asker');
    await addMember(db.pool, member, groupId, 'approved');
    await addMember(db.pool, asker, groupId, 'pending');

    await assert.rejects(declineRequest(db.pool, member, groupId, asker), { status: 403, message: OWNER_ONLY });
    assert.equal((await membershipRows(db.pool, groupId)).find((row) => row.userId === asker).status, 'pending');

    await declineRequest(db.pool, owner, groupId, asker);
    assert.equal((await membershipRows(db.pool, groupId)).find((row) => row.userId === asker), undefined);

    await assert.rejects(declineRequest(db.pool, owner, groupId, asker), { status: 404, message: NO_REQUEST });
    await assert.rejects(declineRequest(db.pool, owner, groupId, member), { status: 404, message: NO_REQUEST });
    await assert.rejects(declineRequest(db.pool, owner, 999999, asker), { status: 404, message: GROUP_MISSING });
  });

  test('AC-12 a member who leaves no longer sees the group\'s sessions on the upcoming page, and their row is gone', async () => {
    const { groupId } = await ownedGroup(false);
    const student = await makeUser(db.pool, 'leaver');
    await joinGroup(db.pool, student, groupId);
    const session = await addSession(db.pool, groupId, { title: 'Before leaving', hours: 5 });
    assert.deepEqual((await upcomingSessions(db.pool, student)).map((s) => s.id), [session.id]);

    await leaveGroup(db.pool, student, String(groupId));
    assert.deepEqual(await upcomingSessions(db.pool, student), []);
    assert.equal((await membershipRows(db.pool, groupId)).find((row) => row.userId === student), undefined);
  });

  test('leaveGroup withdraws a pending request, refuses the owner with 403, and answers 404 for a non-member or missing group', async () => {
    const { owner, groupId } = await ownedGroup(true);
    const asker = await makeUser(db.pool, 'withdraw');
    await joinGroup(db.pool, asker, groupId);
    await leaveGroup(db.pool, asker, groupId);
    assert.deepEqual(await membershipRows(db.pool, groupId), [{ userId: owner, status: 'approved' }]);

    await assert.rejects(leaveGroup(db.pool, owner, groupId), { status: 403, message: 'The owner cannot leave their own group.' });
    assert.deepEqual(await membershipRows(db.pool, groupId), [{ userId: owner, status: 'approved' }]);
    await assert.rejects(leaveGroup(db.pool, asker, groupId), { status: 404, message: 'You are not a member of this group.' });
    await assert.rejects(leaveGroup(db.pool, asker, 999999), { status: 404, message: GROUP_MISSING });
  });

  test('AC-20 the owner removes an approved member and the row is gone; a member, a requester and a stranger get 403 and the row stays', async () => {
    const { owner, groupId } = await ownedGroup(true);
    const member = await makeUser(db.pool, 'removed');
    const other = await makeUser(db.pool, 'other');
    const asker = await makeUser(db.pool, 'asker');
    const stranger = await makeUser(db.pool, 'stranger');
    await addMember(db.pool, member, groupId, 'approved');
    await addMember(db.pool, other, groupId, 'approved');
    await addMember(db.pool, asker, groupId, 'pending');
    const session = await addSession(db.pool, groupId, { title: 'Before removal', hours: 5 });
    const before = await membershipRows(db.pool, groupId);

    for (const user of [other, member, asker, stranger]) {
      await assert.rejects(removeMember(db.pool, user, groupId, member), { status: 403, message: REMOVE_OWNER_ONLY }, `user ${user}`);
    }
    assert.deepEqual(await membershipRows(db.pool, groupId), before);
    assert.deepEqual((await upcomingSessions(db.pool, member)).map((s) => s.id), [session.id]);

    await removeMember(db.pool, owner, String(groupId), String(member));
    assert.equal((await membershipRows(db.pool, groupId)).find((row) => row.userId === member), undefined);
    assert.deepEqual(await membershipRows(db.pool, groupId), before.filter((row) => row.userId !== member));
    assert.deepEqual(await upcomingSessions(db.pool, member), []);
    assert.equal((await getGroup(db.pool, member, groupId)).sessions, null);
  });

  test('removeMember refuses the owner removing themselves with 403, and answers 404 for a pending requester, a non-member, a malformed id and a missing group', async () => {
    const { owner, groupId } = await ownedGroup(true);
    const asker = await makeUser(db.pool, 'pending');
    const outsider = await makeUser(db.pool, 'outsider');
    await addMember(db.pool, asker, groupId, 'pending');
    const before = await membershipRows(db.pool, groupId);

    await assert.rejects(removeMember(db.pool, owner, groupId, owner),
      { status: 403, message: 'The owner cannot remove themselves from their own group.' });
    for (const memberId of [asker, outsider, 999999, 'abc', '1.5']) {
      await assert.rejects(removeMember(db.pool, owner, groupId, memberId), { status: 404, message: NOT_MEMBER }, String(memberId));
    }
    for (const id of [999999, 'abc']) {
      await assert.rejects(removeMember(db.pool, owner, id, asker), { status: 404, message: GROUP_MISSING }, String(id));
    }
    assert.deepEqual(await membershipRows(db.pool, groupId), before);
  });

  test('myGroups lists the groups the user belongs to or asked to join, with status and ownership', async () => {
    const mine = await ownedGroup(false);
    const theirs = await ownedGroup(true);
    await addMember(db.pool, mine.owner, theirs.groupId, 'pending');

    const groups = await myGroups(db.pool, mine.owner);
    assert.deepEqual(groups.map(({ id, status, isOwner }) => ({ id, status, isOwner })), [
      { id: mine.groupId, status: 'approved', isOwner: true },
      { id: theirs.groupId, status: 'pending', isOwner: false },
    ]);
    assert.deepEqual(await myGroups(db.pool, await makeUser(db.pool, 'nobody')), []);
  });
});

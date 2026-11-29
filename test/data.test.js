const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const users = require('../src/data/users');
const authSessions = require('../src/data/authSessions');
const groups = require('../src/data/groups');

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
    assert.deepEqual(await users.findUserByEmail(db.pool, 'ann@example.invalid'), { ...created, passwordHash: 'h1' });
    assert.equal(await users.findUserByEmail(db.pool, 'nobody@example.invalid'), null);

    const upserted = await users.upsertUserPassword(db.pool, { email: 'ann@example.invalid', passwordHash: 'h3' });
    assert.deepEqual(upserted, created);
    assert.equal((await users.findUserByEmail(db.pool, 'ann@example.invalid')).passwordHash, 'h3');

    const fresh = await users.upsertUserPassword(db.pool, { email: 'ben@example.invalid', passwordHash: 'h4' });
    assert.notEqual(fresh.id, created.id);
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
});

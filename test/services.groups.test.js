const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { listGroups } = require('../src/services/groups');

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
});

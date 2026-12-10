const users = require('../../src/data/users');
const groups = require('../../src/data/groups');
const memberships = require('../../src/data/memberships');
const studySessions = require('../../src/data/studySessions');
const authSessions = require('../../src/data/authSessions');
const { hashToken } = require('../../src/services/auth');

const HOUR = 60 * 60 * 1000;
let counter = 0;

// Inserts a user with a unique e-mail that starts with name; returns its id.
async function makeUser(pool, name) {
  counter += 1;
  const user = await users.insertUser(pool, { email: `${name}-${counter}@example.invalid`, passwordHash: 'x' });
  return user.id;
}

// Inserts a course with a unique code; returns its id.
async function makeCourse(pool, name = 'Course') {
  counter += 1;
  return groups.upsertCourse(pool, { code: `C${counter}`, name });
}

// Inserts a group and its owner's approved membership; returns the group id.
async function makeGroup(pool, { ownerId, courseId, name = 'Group', isPrivate = false }) {
  const groupId = await groups.insertGroup(pool, { courseId, ownerId, name, isPrivate });
  await memberships.insertMembership(pool, { userId: ownerId, groupId, status: 'approved' });
  return groupId;
}

// Adds a membership with the given status.
async function addMember(pool, userId, groupId, status = 'approved') {
  await memberships.insertMembership(pool, { userId, groupId, status });
}

// Inserts a session that starts hours from now, which may be negative for a past one; returns it.
async function addSession(pool, groupId, { title = 'Session', hours = 24, place = 'Library' } = {}) {
  return studySessions.insertSession(pool, { groupId, title, startsAt: new Date(Date.now() + hours * HOUR), place });
}

// Returns an ISO time hours from now.
function inHours(hours) {
  return new Date(Date.now() + hours * HOUR).toISOString();
}

// Returns the memberships rows of a group as { userId, status }, by user id.
async function membershipRows(pool, groupId) {
  const { rows } = await pool.query('SELECT user_id, status FROM memberships WHERE group_id = $1 ORDER BY user_id', [groupId]);
  return rows.map((row) => ({ userId: Number(row.user_id), status: row.status }));
}

// Starts a sign-in session for a user that ends hours from now, negative for an expired one; returns its session id.
async function makeToken(pool, userId, { hours = 24 } = {}) {
  counter += 1;
  const token = `test-token-${counter}-${Date.now()}`;
  await authSessions.insertSession(pool, { tokenHash: hashToken(token), userId, expiresAt: new Date(Date.now() + hours * HOUR) });
  return token;
}

module.exports = { makeUser, makeCourse, makeGroup, addMember, addSession, inHours, membershipRows, makeToken };

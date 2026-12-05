const studySessions = require('../data/studySessions');
const { AppError } = require('./errors');
const { parseId, requiredText, futureTime } = require('./validate');
const { loadOwnedGroup } = require('./groups');

const SESSION_MISSING = 'This session does not exist.';
const OWNER_ONLY = 'Only the group owner can schedule, edit or delete sessions.';
const TEXT_MAX = 120;

// Finds a session of a group the user owns; throws 404 when it is gone and 403 when someone else owns the group.
async function loadOwnedSession(pool, userId, sessionId) {
  const session = await studySessions.findSessionWithOwner(pool, parseId(sessionId, 404, SESSION_MISSING));
  if (!session) {
    throw new AppError(404, SESSION_MISSING);
  }
  if (session.ownerId !== userId) {
    throw new AppError(403, OWNER_ONLY);
  }
  return session;
}

// Adds a session with a title, a future start and a place to a group; only the group owner may.
async function scheduleSession(pool, userId, groupId, { title, startsAt, place } = {}) {
  const group = await loadOwnedGroup(pool, userId, groupId, OWNER_ONLY);
  return studySessions.insertSession(pool, {
    groupId: group.id,
    title: requiredText(title, 'title', TEXT_MAX),
    startsAt: futureTime(startsAt),
    place: requiredText(place, 'place', TEXT_MAX),
  });
}

// Changes the given fields of a session; only the group owner may, and a new start must be in the future.
async function updateSession(pool, userId, sessionId, { title, startsAt, place } = {}) {
  const session = await loadOwnedSession(pool, userId, sessionId);
  if (title === undefined && startsAt === undefined && place === undefined) {
    throw new AppError(400, 'Give a new title, start time or place.');
  }
  const updated = await studySessions.updateSession(pool, session.id, {
    title: title === undefined ? null : requiredText(title, 'title', TEXT_MAX),
    startsAt: startsAt === undefined ? null : futureTime(startsAt),
    place: place === undefined ? null : requiredText(place, 'place', TEXT_MAX),
  });
  // The session can be deleted between the check above and the update.
  if (!updated) {
    throw new AppError(404, SESSION_MISSING);
  }
  return updated;
}

// Deletes a session; only the group owner may.
async function deleteSession(pool, userId, sessionId) {
  const session = await loadOwnedSession(pool, userId, sessionId);
  await studySessions.deleteSession(pool, session.id);
}

// Lists future sessions from the groups where the user is an approved member, soonest first.
async function upcomingSessions(pool, userId) {
  return studySessions.listUpcomingForUser(pool, userId);
}

module.exports = { scheduleSession, updateSession, deleteSession, upcomingSessions };

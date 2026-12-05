const studySessions = require('../data/studySessions');
const memberships = require('../data/memberships');
const { AppError } = require('./errors');
const { parseId, requiredText, futureTime } = require('./validate');
const { loadGroup, loadOwnedGroup } = require('./groups');
const { TAGS, summariseNotes } = require('./summary');

const SESSION_MISSING = 'This session does not exist.';
const OWNER_ONLY = 'Only the group owner can schedule, edit or delete sessions.';
const MEMBERS_ONLY = 'Only approved members see this group\'s sessions.';
const TAG_UNKNOWN = `Choose one of the tags: ${TAGS.join(', ')}.`;
const TEXT_MAX = 120;
const NOTES_MAX = 10000;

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

// Returns the trimmed notes, or throws 400 when they are missing, blank or longer than NOTES_MAX characters.
function notesText(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) {
    throw new AppError(400, 'Paste the notes.');
  }
  if (text.length > NOTES_MAX) {
    throw new AppError(400, `Keep the notes to at most ${NOTES_MAX} characters.`);
  }
  return text;
}

// Saves the owner's notes for a session, then asks the model for a summary and tags; the notes stay saved whatever the model does.
async function saveNotes(pool, modelClient, userId, sessionId, notes) {
  const session = await loadOwnedSession(pool, userId, sessionId);
  const text = notesText(notes);
  const saved = await studySessions.saveNotes(pool, session.id, text);
  // The session can be deleted between the check above and the update.
  if (!saved) {
    throw new AppError(404, SESSION_MISSING);
  }
  const result = await summariseNotes(modelClient, text);
  if (!result) {
    return { ...saved, summaryStatus: 'unavailable' };
  }
  const summarised = await studySessions.saveSummary(pool, session.id, { notes: text, ...result });
  // Null when the notes changed or the session was deleted while the model was answering.
  return summarised ? { ...summarised, summaryStatus: 'ok' } : { ...saved, summaryStatus: 'unavailable' };
}

// Lists a group's sessions with notes, summary and tags to an approved member, optionally only those with one tag.
async function listGroupSessions(pool, userId, groupId, { tag } = {}) {
  const group = await loadGroup(pool, groupId);
  const membership = await memberships.findMembership(pool, { userId, groupId: group.id });
  if (!membership || membership.status !== 'approved') {
    throw new AppError(403, MEMBERS_ONLY);
  }
  const filter = tag === undefined || tag === '' ? null : tag;
  if (filter !== null && !TAGS.includes(filter)) {
    throw new AppError(400, TAG_UNKNOWN);
  }
  return studySessions.listGroupSessions(pool, group.id, { tag: filter });
}

module.exports = { scheduleSession, updateSession, deleteSession, upcomingSessions, saveNotes, listGroupSessions };

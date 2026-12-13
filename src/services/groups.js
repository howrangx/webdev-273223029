const groups = require('../data/groups');
const memberships = require('../data/memberships');
const studySessions = require('../data/studySessions');
const { withTransaction } = require('../data/db');
const { AppError } = require('./errors');
const { parseId, requiredText, requiredBoolean } = require('./validate');

const GROUP_MISSING = 'This group does not exist.';
const COURSE_UNKNOWN = 'Choose one of the listed courses.';
const PRIVACY_INVALID = 'Say whether the group is private with true or false.';
const NAME_MAX = 80;

// Finds a group by an id from a request; throws 404 when the id is malformed or the group is gone.
async function loadGroup(pool, groupId) {
  const group = await groups.findGroup(pool, parseId(groupId, 404, GROUP_MISSING));
  if (!group) {
    throw new AppError(404, GROUP_MISSING);
  }
  return group;
}

// Finds a group the user owns; throws 404 when it is gone and 403 with this sentence when someone else owns it.
async function loadOwnedGroup(pool, userId, groupId, forbidden) {
  const group = await loadGroup(pool, groupId);
  if (group.ownerId !== userId) {
    throw new AppError(403, forbidden);
  }
  return group;
}

// Lists the study groups, optionally of one course, with course, privacy and number of approved members.
async function listGroups(pool, userId, { courseId } = {}) {
  const filter = courseId === undefined || courseId === null || courseId === '' ? null : parseId(courseId, 400, COURSE_UNKNOWN);
  return groups.listGroupsWithCounts(pool, { courseId: filter });
}

// Lists every course a group can belong to.
async function listCourses(pool, userId) {
  return groups.listCourses(pool);
}

// Shows a group to a user: details for everyone, sessions for approved members, pending requests and members with e-mails for the owner.
async function getGroup(pool, userId, groupId) {
  const group = await loadGroup(pool, groupId);
  const membership = await memberships.findMembership(pool, { userId, groupId: group.id });
  const myStatus = membership ? membership.status : null;
  const isOwner = group.ownerId === userId;
  const { ownerId, ...details } = group;
  return {
    ...details,
    myStatus,
    isOwner,
    sessions: myStatus === 'approved' ? await studySessions.listGroupSessions(pool, group.id) : null,
    requests: isOwner ? await memberships.listPendingRequests(pool, group.id) : null,
    members: isOwner ? await memberships.listApprovedMembers(pool, group.id) : null,
  };
}

// Creates a group owned by the user, with the owner's approved membership in the same transaction.
async function createGroup(pool, userId, { courseId, name, isPrivate = false } = {}) {
  const groupName = requiredText(name, 'group name', NAME_MAX);
  const privacy = requiredBoolean(isPrivate, PRIVACY_INVALID);
  const course = await groups.findCourse(pool, parseId(courseId, 400, COURSE_UNKNOWN));
  if (!course) {
    throw new AppError(400, COURSE_UNKNOWN);
  }
  const groupId = await withTransaction(pool, async (client) => {
    const id = await groups.insertGroup(client, { courseId: course.id, ownerId: userId, name: groupName, isPrivate: privacy });
    await memberships.insertMembership(client, { userId, groupId: id, status: 'approved' });
    return id;
  });
  return getGroup(pool, userId, groupId);
}

// Changes the name and/or privacy of a group; only its owner may.
async function updateGroup(pool, userId, groupId, { name, isPrivate } = {}) {
  const group = await loadOwnedGroup(pool, userId, groupId, 'Only the group owner can edit this group.');
  if (name === undefined && isPrivate === undefined) {
    throw new AppError(400, 'Give a new name or privacy setting.');
  }
  const changes = {
    name: name === undefined ? null : requiredText(name, 'group name', NAME_MAX),
    isPrivate: isPrivate === undefined ? null : requiredBoolean(isPrivate, PRIVACY_INVALID),
  };
  await groups.updateGroup(pool, group.id, changes);
  return getGroup(pool, userId, group.id);
}

// Deletes a group with its memberships and sessions; only its owner may.
async function deleteGroup(pool, userId, groupId) {
  const group = await loadOwnedGroup(pool, userId, groupId, 'Only the group owner can delete this group.');
  await groups.deleteGroup(pool, group.id);
}

module.exports = { listGroups, listCourses, getGroup, createGroup, updateGroup, deleteGroup, loadGroup, loadOwnedGroup };

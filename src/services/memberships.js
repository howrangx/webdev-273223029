const memberships = require('../data/memberships');
const { AppError } = require('./errors');
const { parseId } = require('./validate');
const { loadGroup, loadOwnedGroup } = require('./groups');

const ALREADY_IN = 'You are already in this group or have already asked to join it.';
const NO_REQUEST = 'There is no pending request from this student.';
const OWNER_ONLY = 'Only the group owner can approve or decline requests.';
const NOT_MEMBER = 'This student is not a member of this group.';

// Joins an open group at once or asks to join a private one; the unique constraint refuses a second row with 409.
async function joinGroup(pool, userId, groupId) {
  const group = await loadGroup(pool, groupId);
  const status = group.isPrivate ? 'pending' : 'approved';
  const created = await memberships.insertMembership(pool, { userId, groupId: group.id, status });
  if (!created) {
    throw new AppError(409, ALREADY_IN);
  }
  return { status, message: status === 'approved' ? 'You joined this group' : 'Request sent' };
}

// Approves a student's pending request; only the group owner may.
async function approveRequest(pool, userId, groupId, requesterId) {
  const group = await loadOwnedGroup(pool, userId, groupId, OWNER_ONLY);
  const approved = await memberships.approvePending(pool, { userId: parseId(requesterId, 404, NO_REQUEST), groupId: group.id });
  if (!approved) {
    throw new AppError(404, NO_REQUEST);
  }
  return approved;
}

// Declines a student's pending request by removing it, so they may ask again; only the group owner may.
async function declineRequest(pool, userId, groupId, requesterId) {
  const group = await loadOwnedGroup(pool, userId, groupId, OWNER_ONLY);
  const declined = await memberships.deletePending(pool, { userId: parseId(requesterId, 404, NO_REQUEST), groupId: group.id });
  if (!declined) {
    throw new AppError(404, NO_REQUEST);
  }
}

// Removes the user's membership or pending request; the owner cannot leave their own group.
async function leaveGroup(pool, userId, groupId) {
  const group = await loadGroup(pool, groupId);
  if (group.ownerId === userId) {
    throw new AppError(403, 'The owner cannot leave their own group.');
  }
  const left = await memberships.deleteMembership(pool, { userId, groupId: group.id });
  if (!left) {
    throw new AppError(404, 'You are not a member of this group.');
  }
}

// Removes an approved member from a group; only the group owner may, and not themselves.
async function removeMember(pool, userId, groupId, memberId) {
  const group = await loadOwnedGroup(pool, userId, groupId, 'Only the group owner can remove members.');
  const member = parseId(memberId, 404, NOT_MEMBER);
  if (member === group.ownerId) {
    throw new AppError(403, 'The owner cannot remove themselves from their own group.');
  }
  const removed = await memberships.deleteApprovedMember(pool, { userId: member, groupId: group.id });
  if (!removed) {
    throw new AppError(404, NOT_MEMBER);
  }
}

// Lists the groups the user belongs to or asked to join, with the status and whether they own each.
async function myGroups(pool, userId) {
  return memberships.listGroupsOfUser(pool, userId);
}

module.exports = { joinGroup, approveRequest, declineRequest, leaveGroup, removeMember, myGroups, ALREADY_IN };

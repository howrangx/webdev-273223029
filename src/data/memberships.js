// Turns a memberships row into the camelCase shape the services use.
function toMembership(row) {
  return { userId: Number(row.user_id), groupId: Number(row.group_id), status: row.status };
}

// Inserts a membership on a pool or a transaction's client; returns it, or null when the unique (user, group) constraint already holds one.
async function insertMembership(db, { userId, groupId, status }) {
  const { rows } = await db.query(
    `INSERT INTO memberships (user_id, group_id, status) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, group_id) DO NOTHING
     RETURNING user_id, group_id, status`,
    [userId, groupId, status],
  );
  return rows.length ? toMembership(rows[0]) : null;
}

// Finds a user's membership of a group; returns null when there is none.
async function findMembership(pool, { userId, groupId }) {
  const { rows } = await pool.query(
    'SELECT user_id, group_id, status FROM memberships WHERE user_id = $1 AND group_id = $2',
    [userId, groupId],
  );
  return rows.length ? toMembership(rows[0]) : null;
}

// Turns a pending membership into an approved one; returns it, or null when there was no pending row.
async function approvePending(pool, { userId, groupId }) {
  const { rows } = await pool.query(
    `UPDATE memberships SET status = 'approved'
     WHERE user_id = $1 AND group_id = $2 AND status = 'pending'
     RETURNING user_id, group_id, status`,
    [userId, groupId],
  );
  return rows.length ? toMembership(rows[0]) : null;
}

// Deletes a pending membership; returns false when there was no pending row.
async function deletePending(pool, { userId, groupId }) {
  const { rowCount } = await pool.query(
    "DELETE FROM memberships WHERE user_id = $1 AND group_id = $2 AND status = 'pending'",
    [userId, groupId],
  );
  return rowCount > 0;
}

// Deletes a membership whatever its status; returns false when there was none.
async function deleteMembership(pool, { userId, groupId }) {
  const { rowCount } = await pool.query('DELETE FROM memberships WHERE user_id = $1 AND group_id = $2', [userId, groupId]);
  return rowCount > 0;
}

// Lists the pending requests of a group with each student's e-mail, oldest first.
async function listPendingRequests(pool, groupId) {
  const { rows } = await pool.query(
    `SELECT m.user_id, u.email, m.created_at FROM memberships m
     JOIN users u ON u.id = m.user_id
     WHERE m.group_id = $1 AND m.status = 'pending'
     ORDER BY m.created_at, m.id`,
    [groupId],
  );
  return rows.map((row) => ({ userId: Number(row.user_id), email: row.email, requestedAt: row.created_at.toISOString() }));
}

// Lists the approved members of a group with each one's e-mail and whether they own it, the owner first.
async function listApprovedMembers(pool, groupId) {
  const { rows } = await pool.query(
    `SELECT m.user_id, u.email, g.owner_id = m.user_id AS is_owner FROM memberships m
     JOIN users u ON u.id = m.user_id
     JOIN study_groups g ON g.id = m.group_id
     WHERE m.group_id = $1 AND m.status = 'approved'
     ORDER BY is_owner DESC, m.created_at, m.id`,
    [groupId],
  );
  return rows.map((row) => ({ userId: Number(row.user_id), email: row.email, isOwner: row.is_owner }));
}

// Deletes an approved membership; returns false when there was no approved row.
async function deleteApprovedMember(pool, { userId, groupId }) {
  const { rowCount } = await pool.query(
    "DELETE FROM memberships WHERE user_id = $1 AND group_id = $2 AND status = 'approved'",
    [userId, groupId],
  );
  return rowCount > 0;
}

// Lists the groups a user has a membership of, with its status, whether the user owns the group, and its number of approved members.
async function listGroupsOfUser(pool, userId) {
  const { rows } = await pool.query(
    `SELECT g.id, g.name, c.code AS course_code, c.name AS course_name, g.is_private, m.status,
            g.owner_id = m.user_id AS is_owner,
            (SELECT count(*)::int FROM memberships a WHERE a.group_id = g.id AND a.status = 'approved') AS member_count
     FROM memberships m
     JOIN study_groups g ON g.id = m.group_id
     JOIN courses c ON c.id = g.course_id
     WHERE m.user_id = $1
     ORDER BY c.code, g.name, g.id`,
    [userId],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    name: row.name,
    courseCode: row.course_code,
    courseName: row.course_name,
    isPrivate: row.is_private,
    status: row.status,
    isOwner: row.is_owner,
    memberCount: row.member_count,
  }));
}

module.exports = {
  insertMembership,
  findMembership,
  approvePending,
  deletePending,
  deleteMembership,
  listPendingRequests,
  listApprovedMembers,
  deleteApprovedMember,
  listGroupsOfUser,
};

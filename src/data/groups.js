// Lists study groups with their course and number of approved members, by course code and name; optionally one course only.
async function listGroupsWithCounts(pool, { courseId = null } = {}) {
  const { rows } = await pool.query(
    `SELECT g.id, g.name, c.code AS course_code, c.name AS course_name, g.is_private,
            count(m.id) FILTER (WHERE m.status = 'approved')::int AS member_count
     FROM study_groups g
     JOIN courses c ON c.id = g.course_id
     LEFT JOIN memberships m ON m.group_id = g.id
     WHERE $1::bigint IS NULL OR g.course_id = $1
     GROUP BY g.id, c.id
     ORDER BY c.code, g.name, g.id`,
    [courseId],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    name: row.name,
    courseCode: row.course_code,
    courseName: row.course_name,
    isPrivate: row.is_private,
    memberCount: row.member_count,
  }));
}

// Lists every course by code.
async function listCourses(pool) {
  const { rows } = await pool.query('SELECT id, code, name FROM courses ORDER BY code, id');
  return rows.map((row) => ({ id: Number(row.id), code: row.code, name: row.name }));
}

// Finds one course; returns { id, code, name } or null.
async function findCourse(pool, id) {
  const { rows } = await pool.query('SELECT id, code, name FROM courses WHERE id = $1', [id]);
  return rows.length ? { id: Number(rows[0].id), code: rows[0].code, name: rows[0].name } : null;
}

// Finds one group with its course, owner e-mail and number of approved members; returns null when there is none.
async function findGroup(pool, id) {
  const { rows } = await pool.query(
    `SELECT g.id, g.name, g.course_id, c.code AS course_code, c.name AS course_name, g.is_private,
            g.owner_id, u.email AS owner_email,
            (SELECT count(*)::int FROM memberships m WHERE m.group_id = g.id AND m.status = 'approved') AS member_count
     FROM study_groups g
     JOIN courses c ON c.id = g.course_id
     JOIN users u ON u.id = g.owner_id
     WHERE g.id = $1`,
    [id],
  );
  if (!rows.length) {
    return null;
  }
  const row = rows[0];
  return {
    id: Number(row.id),
    name: row.name,
    courseId: Number(row.course_id),
    courseCode: row.course_code,
    courseName: row.course_name,
    isPrivate: row.is_private,
    ownerId: Number(row.owner_id),
    ownerEmail: row.owner_email,
    memberCount: row.member_count,
  };
}

// Inserts a group on a pool or a transaction's client; returns its id.
async function insertGroup(db, { courseId, ownerId, name, isPrivate }) {
  const { rows } = await db.query(
    'INSERT INTO study_groups (course_id, owner_id, name, is_private) VALUES ($1, $2, $3, $4) RETURNING id',
    [courseId, ownerId, name, isPrivate],
  );
  return Number(rows[0].id);
}

// Changes the name and/or privacy of a group, keeping a field given as null; returns false when the group is gone.
async function updateGroup(pool, id, { name = null, isPrivate = null }) {
  const { rowCount } = await pool.query(
    'UPDATE study_groups SET name = COALESCE($2, name), is_private = COALESCE($3, is_private) WHERE id = $1',
    [id, name, isPrivate],
  );
  return rowCount > 0;
}

// Deletes a group with its memberships and sessions; returns false when there was no such group.
async function deleteGroup(pool, id) {
  const { rowCount } = await pool.query('DELETE FROM study_groups WHERE id = $1', [id]);
  return rowCount > 0;
}

// Inserts a course or renames the existing one with the same code; returns its id.
async function upsertCourse(pool, { code, name }) {
  const { rows } = await pool.query(
    'INSERT INTO courses (code, name) VALUES ($1, $2) ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id',
    [code, name],
  );
  return Number(rows[0].id);
}

// Returns the id of the course's group with this name, creating the group when there is none.
async function ensureGroup(pool, { courseId, ownerId, name, isPrivate }) {
  const found = await pool.query('SELECT id FROM study_groups WHERE course_id = $1 AND name = $2 ORDER BY id LIMIT 1', [courseId, name]);
  if (found.rows.length) {
    return Number(found.rows[0].id);
  }
  return insertGroup(pool, { courseId, ownerId, name, isPrivate });
}

// Adds a membership unless the user already has one for this group.
async function ensureMembership(pool, { userId, groupId, status }) {
  await pool.query(
    'INSERT INTO memberships (user_id, group_id, status) VALUES ($1, $2, $3) ON CONFLICT (user_id, group_id) DO NOTHING',
    [userId, groupId, status],
  );
}

module.exports = {
  listGroupsWithCounts,
  listCourses,
  findCourse,
  findGroup,
  insertGroup,
  updateGroup,
  deleteGroup,
  upsertCourse,
  ensureGroup,
  ensureMembership,
};

// Lists every study group with its course and the number of approved members, by course code and name.
async function listGroupsWithCounts(pool) {
  const { rows } = await pool.query(
    `SELECT g.id, g.name, c.code AS course_code, c.name AS course_name, g.is_private,
            count(m.id) FILTER (WHERE m.status = 'approved')::int AS member_count
     FROM study_groups g
     JOIN courses c ON c.id = g.course_id
     LEFT JOIN memberships m ON m.group_id = g.id
     GROUP BY g.id, c.id
     ORDER BY c.code, g.name, g.id`,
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
  const { rows } = await pool.query(
    'INSERT INTO study_groups (course_id, owner_id, name, is_private) VALUES ($1, $2, $3, $4) RETURNING id',
    [courseId, ownerId, name, isPrivate],
  );
  return Number(rows[0].id);
}

// Adds a membership unless the user already has one for this group.
async function ensureMembership(pool, { userId, groupId, status }) {
  await pool.query(
    'INSERT INTO memberships (user_id, group_id, status) VALUES ($1, $2, $3) ON CONFLICT (user_id, group_id) DO NOTHING',
    [userId, groupId, status],
  );
}

module.exports = { listGroupsWithCounts, upsertCourse, ensureGroup, ensureMembership };

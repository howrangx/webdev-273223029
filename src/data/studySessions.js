// Turns a study_sessions row into the camelCase shape the services use, with the start as an ISO string.
function toSession(row) {
  return {
    id: Number(row.id),
    groupId: Number(row.group_id),
    title: row.title,
    startsAt: row.starts_at.toISOString(),
    place: row.place,
  };
}

// Turns a study_sessions row into a session with its notes, summary and tags.
function toSessionWithNotes(row) {
  return { ...toSession(row), notes: row.notes, summary: row.summary, tags: row.tags };
}

const COLUMNS = 'id, group_id, title, starts_at, place';
const NOTES_COLUMNS = `${COLUMNS}, notes, summary, tags`;

// Inserts a session of a group; returns it.
async function insertSession(pool, { groupId, title, startsAt, place }) {
  const { rows } = await pool.query(
    `INSERT INTO study_sessions (group_id, title, starts_at, place) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
    [groupId, title, startsAt, place],
  );
  return toSession(rows[0]);
}

// Finds a session with the owner of its group; returns null when there is none.
async function findSessionWithOwner(pool, id) {
  const { rows } = await pool.query(
    `SELECT s.id, s.group_id, s.title, s.starts_at, s.place, g.owner_id
     FROM study_sessions s JOIN study_groups g ON g.id = s.group_id
     WHERE s.id = $1`,
    [id],
  );
  return rows.length ? { ...toSession(rows[0]), ownerId: Number(rows[0].owner_id) } : null;
}

// Changes the given fields of a session, keeping a field given as null; returns it, or null when it is gone.
async function updateSession(pool, id, { title = null, startsAt = null, place = null }) {
  const { rows } = await pool.query(
    `UPDATE study_sessions
     SET title = COALESCE($2, title), starts_at = COALESCE($3, starts_at), place = COALESCE($4, place)
     WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, title, startsAt, place],
  );
  return rows.length ? toSession(rows[0]) : null;
}

// Deletes a session; returns false when there was no such session.
async function deleteSession(pool, id) {
  const { rowCount } = await pool.query('DELETE FROM study_sessions WHERE id = $1', [id]);
  return rowCount > 0;
}

// Lists every session of a group, past and future, by start time, with notes; a tag keeps only sessions that carry it.
async function listGroupSessions(pool, groupId, { tag = null } = {}) {
  const { rows } = await pool.query(
    `SELECT ${NOTES_COLUMNS} FROM study_sessions
     WHERE group_id = $1 AND ($2::text IS NULL OR $2 = ANY (tags))
     ORDER BY starts_at, id`,
    [groupId, tag],
  );
  return rows.map(toSessionWithNotes);
}

// Saves the notes of a session and clears its summary and tags; returns it, or null when it is gone.
async function saveNotes(pool, id, notes) {
  const { rows } = await pool.query(
    `UPDATE study_sessions SET notes = $2, summary = NULL, tags = NULL WHERE id = $1 RETURNING ${NOTES_COLUMNS}`,
    [id, notes],
  );
  return rows.length ? toSessionWithNotes(rows[0]) : null;
}

// Saves a summary and tags for exactly these notes; returns the session, or null when it is gone or its notes changed.
async function saveSummary(pool, id, { notes, summary, tags }) {
  const { rows } = await pool.query(
    `UPDATE study_sessions SET summary = $3, tags = $4 WHERE id = $1 AND notes = $2 RETURNING ${NOTES_COLUMNS}`,
    [id, notes, summary, tags],
  );
  return rows.length ? toSessionWithNotes(rows[0]) : null;
}

// Lists the future sessions of the groups where the user is approved, by start time, with group and course.
async function listUpcomingForUser(pool, userId) {
  const { rows } = await pool.query(
    `SELECT s.id, s.group_id, s.title, s.starts_at, s.place, g.name AS group_name, c.code AS course_code
     FROM study_sessions s
     JOIN study_groups g ON g.id = s.group_id
     JOIN courses c ON c.id = g.course_id
     JOIN memberships m ON m.group_id = g.id
     WHERE m.user_id = $1 AND m.status = 'approved' AND s.starts_at > now()
     ORDER BY s.starts_at, s.id`,
    [userId],
  );
  return rows.map((row) => ({ ...toSession(row), groupName: row.group_name, courseCode: row.course_code }));
}

// Returns the id of the group's session with this title after setting its time and place, creating it when there is none.
async function ensureSession(pool, { groupId, title, startsAt, place }) {
  const found = await pool.query(
    'UPDATE study_sessions SET starts_at = $3, place = $4 WHERE id = (SELECT id FROM study_sessions WHERE group_id = $1 AND title = $2 ORDER BY id LIMIT 1) RETURNING id',
    [groupId, title, startsAt, place],
  );
  if (found.rows.length) {
    return Number(found.rows[0].id);
  }
  return (await insertSession(pool, { groupId, title, startsAt, place })).id;
}

module.exports = {
  insertSession,
  findSessionWithOwner,
  updateSession,
  deleteSession,
  listGroupSessions,
  saveNotes,
  saveSummary,
  listUpcomingForUser,
  ensureSession,
};

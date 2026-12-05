const { createPool } = require('../src/data/db');
const { migrate } = require('../src/data/migrate');
const users = require('../src/data/users');
const groups = require('../src/data/groups');
const studySessions = require('../src/data/studySessions');
const { hashPassword } = require('../src/services/auth');

const COURSES = [
  { code: 'CS101', name: 'Introduction to Programming' },
  { code: 'MATH201', name: 'Linear Algebra' },
];

const GROUPS = [
  { course: 'CS101', name: 'Python Beginners', isPrivate: false },
  { course: 'CS101', name: 'Exam Prep Crew', isPrivate: true },
  { course: 'MATH201', name: 'Matrix Mondays', isPrivate: false },
];

const DAY = 24 * 60 * 60 * 1000;

// Sessions of "Python Beginners", days from the time the seed runs: two ahead and one behind.
const SESSIONS = [
  { title: 'Getting started with Python', days: -3, place: 'Library, room 2.14' },
  { title: 'Loops and lists', days: 2, place: 'Library, room 2.14' },
  { title: 'Functions practice', days: 7, place: 'Online, link in the group chat' },
];

// Returns the e-mail with "+member" before the @, the address of the second seed account.
function memberEmail(address) {
  const at = address.lastIndexOf('@');
  return `${address.slice(0, at)}+member${address.slice(at)}`;
}

// Creates or refreshes the seed user and a second member account, two courses, three groups the seed user owns,
// a pending request from the member to the private group, and three sessions; safe to run again.
async function seed(pool, { email, password }) {
  const address = email.trim().toLowerCase();
  const passwordHash = await hashPassword(password);
  const user = await users.upsertUserPassword(pool, { email: address, passwordHash });
  const member = await users.upsertUserPassword(pool, { email: memberEmail(address), passwordHash });

  const courseIds = {};
  for (const course of COURSES) {
    courseIds[course.code] = await groups.upsertCourse(pool, course);
  }

  const groupIds = {};
  for (const group of GROUPS) {
    const groupId = await groups.ensureGroup(pool, {
      courseId: courseIds[group.course],
      ownerId: user.id,
      name: group.name,
      isPrivate: group.isPrivate,
    });
    await groups.ensureMembership(pool, { userId: user.id, groupId, status: 'approved' });
    groupIds[group.name] = groupId;
  }

  await groups.ensureMembership(pool, { userId: member.id, groupId: groupIds['Exam Prep Crew'], status: 'pending' });

  for (const session of SESSIONS) {
    await studySessions.ensureSession(pool, {
      groupId: groupIds['Python Beginners'],
      title: session.title,
      startsAt: new Date(Date.now() + session.days * DAY),
      place: session.place,
    });
  }
  return { user, member, courses: COURSES.length, groups: GROUPS.length, sessions: SESSIONS.length };
}

// Seeds DATABASE_URL with the account from SEED_EMAIL and SEED_PASSWORD.
async function main() {
  const { SEED_EMAIL, SEED_PASSWORD, DATABASE_URL } = process.env;
  if (!SEED_EMAIL || !SEED_PASSWORD) {
    throw new Error('Set SEED_EMAIL and SEED_PASSWORD before seeding.');
  }
  const pool = createPool({ connectionString: DATABASE_URL });
  try {
    await migrate(pool);
    const result = await seed(pool, { email: SEED_EMAIL, password: SEED_PASSWORD });
    console.log(`Seeded ${result.courses} courses, ${result.groups} groups and ${result.sessions} sessions for the seed user, and a member account with a pending request.`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { seed, memberEmail, COURSES, GROUPS, SESSIONS };

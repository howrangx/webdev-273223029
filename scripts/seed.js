const { createPool } = require('../src/data/db');
const { migrate } = require('../src/data/migrate');
const users = require('../src/data/users');
const groups = require('../src/data/groups');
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

// Creates or refreshes the seed user, two courses and three groups the user owns; safe to run again.
async function seed(pool, { email, password }) {
  const address = email.trim().toLowerCase();
  const user = await users.upsertUserPassword(pool, { email: address, passwordHash: await hashPassword(password) });

  const courseIds = {};
  for (const course of COURSES) {
    courseIds[course.code] = await groups.upsertCourse(pool, course);
  }

  for (const group of GROUPS) {
    const groupId = await groups.ensureGroup(pool, {
      courseId: courseIds[group.course],
      ownerId: user.id,
      name: group.name,
      isPrivate: group.isPrivate,
    });
    await groups.ensureMembership(pool, { userId: user.id, groupId, status: 'approved' });
  }
  return { user, courses: COURSES.length, groups: GROUPS.length };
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
    console.log(`Seeded ${result.courses} courses and ${result.groups} groups for the seed user.`);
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

module.exports = { seed, COURSES, GROUPS };

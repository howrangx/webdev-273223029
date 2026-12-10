const auth = require('../src/services/auth');
const groups = require('../src/services/groups');
const memberships = require('../src/services/memberships');
const sessions = require('../src/services/sessions');
const { AppError } = require('../src/services/errors');

const SIGN_IN = 'MCP_TOKEN is missing or expired. Sign in on the website and copy a new session id.';

// The project tools: each one calls the same service function as the matching HTTP route.
const projectTools = [
  {
    name: 'list_groups',
    description: 'List the study groups, optionally of one course, with course, privacy and number of approved members. Use it to find a group to join.',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'integer', description: 'Id of a course, to list only its groups; leave out for all groups' },
      },
    },
    run: async (pool, user, args) => ({ groups: await groups.listGroups(pool, user.id, { courseId: args.courseId }) }),
  },
  {
    name: 'my_groups',
    description: 'List the groups the signed-in user belongs to or asked to join, with the membership status and whether they own each. Use it when asked which groups I am in.',
    inputSchema: { type: 'object', properties: {} },
    run: async (pool, user) => ({ groups: await memberships.myGroups(pool, user.id) }),
  },
  {
    name: 'upcoming_sessions',
    description: 'List the future study sessions from every group where the signed-in user is an approved member, soonest first. Use it when asked what sessions are coming up.',
    inputSchema: { type: 'object', properties: {} },
    run: async (pool, user) => ({ sessions: await sessions.upcomingSessions(pool, user.id) }),
  },
  {
    name: 'join_group',
    description: 'Join an open study group at once, or send a join request to a private group that its owner must approve. Use it when asked to join a group.',
    inputSchema: {
      type: 'object',
      properties: {
        groupId: { type: 'integer', description: 'Id of the group to join, as list_groups returns it' },
      },
      required: ['groupId'],
    },
    run: async (pool, user, args) => memberships.joinGroup(pool, user.id, args.groupId),
  },
  {
    name: 'schedule_session',
    description: 'Schedule a study session with a title, a start time and a place in a group the signed-in user owns. Use it when an owner asks to plan a session.',
    inputSchema: {
      type: 'object',
      properties: {
        groupId: { type: 'integer', description: 'Id of a group the signed-in user owns' },
        title: { type: 'string', description: 'What the session is about, for example "Exam revision"; required, at most 120 characters.' },
        startsAt: { type: 'string', description: 'Start date and time in ISO 8601 with a time zone, for example 2026-12-12T18:00:00+02:00; it must be in the future.' },
        place: { type: 'string', description: 'Where the session takes place, for example a room or a video link; required, at most 120 characters.' },
      },
      required: ['groupId', 'title', 'startsAt', 'place'],
    },
    run: async (pool, user, args) => ({
      session: await sessions.scheduleSession(pool, user.id, args.groupId, { title: args.title, startsAt: args.startsAt, place: args.place }),
    }),
  },
  {
    name: 'summarise_notes',
    description: 'Save pasted notes for a session of a group the signed-in user owns and return a two-line summary and three tags; the notes are saved even when no summary can be made. Use it after a session.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'integer', description: 'Id of the session the notes belong to' },
        notes: { type: 'string', description: 'The notes as plain text, at most 10000 characters' },
      },
      required: ['sessionId', 'notes'],
    },
    run: async (pool, user, args, modelClient) => ({
      session: await sessions.saveNotes(pool, modelClient, user.id, args.sessionId, args.notes),
    }),
  },
];

// Runs a project tool as the token's user; returns { text, isError } and rethrows anything that is not an AppError.
async function callTool(name, args, { getPool, modelClient = null, token }) {
  const tool = projectTools.find((t) => t.name === name);
  const user = token ? await auth.userForToken(getPool(), token) : null;
  if (!user) {
    return { text: SIGN_IN, isError: true };
  }
  try {
    const result = await tool.run(getPool(), user, args, modelClient);
    return { text: JSON.stringify(result), isError: false };
  } catch (err) {
    if (err instanceof AppError) {
      return { text: err.message, isError: true };
    }
    throw err;
  }
}

// The tool definitions as tools/list shows them, without the run functions.
function projectToolList() {
  return projectTools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

// Whether a name belongs to one of the project tools.
function isProjectTool(name) {
  return projectTools.some((t) => t.name === name);
}

module.exports = { projectToolList, isProjectTool, callTool, SIGN_IN };

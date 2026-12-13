const express = require('express');
const groups = require('../services/groups');
const memberships = require('../services/memberships');
const sessions = require('../services/sessions');
const { requireUser } = require('./session');

// Routes for courses, study groups, the user's own groups, joining and leaving, join requests, removing members, and scheduling a group's sessions.
function groupRoutes({ pool }) {
  const router = express.Router();
  router.use(['/api/courses', '/api/groups', '/api/me'], requireUser);

  router.get('/api/me/groups', async (req, res) => {
    res.json({ groups: await memberships.myGroups(pool, req.user.id) });
  });

  router.get('/api/courses', async (req, res) => {
    res.json({ courses: await groups.listCourses(pool, req.user.id) });
  });

  router.get('/api/groups', async (req, res) => {
    res.json({ groups: await groups.listGroups(pool, req.user.id, { courseId: req.query.courseId }) });
  });

  router.post('/api/groups', async (req, res) => {
    res.status(201).json({ group: await groups.createGroup(pool, req.user.id, req.body || {}) });
  });

  router.get('/api/groups/:id', async (req, res) => {
    res.json({ group: await groups.getGroup(pool, req.user.id, req.params.id) });
  });

  router.patch('/api/groups/:id', async (req, res) => {
    res.json({ group: await groups.updateGroup(pool, req.user.id, req.params.id, req.body || {}) });
  });

  router.delete('/api/groups/:id', async (req, res) => {
    await groups.deleteGroup(pool, req.user.id, req.params.id);
    res.status(204).end();
  });

  router.post('/api/groups/:id/join', async (req, res) => {
    res.status(201).json(await memberships.joinGroup(pool, req.user.id, req.params.id));
  });

  router.delete('/api/groups/:id/membership', async (req, res) => {
    await memberships.leaveGroup(pool, req.user.id, req.params.id);
    res.status(204).end();
  });

  router.post('/api/groups/:id/requests/:userId/approve', async (req, res) => {
    res.json({ membership: await memberships.approveRequest(pool, req.user.id, req.params.id, req.params.userId) });
  });

  router.post('/api/groups/:id/requests/:userId/decline', async (req, res) => {
    await memberships.declineRequest(pool, req.user.id, req.params.id, req.params.userId);
    res.status(204).end();
  });

  router.delete('/api/groups/:id/members/:userId', async (req, res) => {
    await memberships.removeMember(pool, req.user.id, req.params.id, req.params.userId);
    res.status(204).end();
  });

  router.get('/api/groups/:id/sessions', async (req, res) => {
    res.json({ sessions: await sessions.listGroupSessions(pool, req.user.id, req.params.id, { tag: req.query.tag }) });
  });

  router.post('/api/groups/:id/sessions', async (req, res) => {
    res.status(201).json({ session: await sessions.scheduleSession(pool, req.user.id, req.params.id, req.body || {}) });
  });

  return router;
}

module.exports = { groupRoutes };

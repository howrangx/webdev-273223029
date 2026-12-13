const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb, skipDb } = require('./helpers/testDb');
const { startApp, request, sessionCookieFrom, signUp } = require('./helpers/http');

describe('groups over HTTP', { skip: skipDb }, () => {
  let db;
  let app;
  let cookie;

  before(async () => {
    db = await createTestDb();
    app = await startApp({ pool: db.pool, publicBaseUrl: 'http://localhost:3000' });
    const res = await request(app.base, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'reader@example.invalid', password: 'correct horse battery' },
    });
    cookie = sessionCookieFrom(res);
  });

  after(async () => {
    if (app) await app.close();
    if (db) await db.drop();
  });

  test('AC-13 /groups without a session redirects to /login and GET /api/groups answers 401', async () => {
    const page = await request(app.base, '/groups');
    assert.equal(page.status, 302);
    assert.equal(page.headers.get('location'), '/login');

    const api = await request(app.base, '/api/groups');
    assert.equal(api.status, 401);
    assert.deepEqual(await api.json(), { error: 'Sign in to continue.' });

    const expired = await request(app.base, '/api/groups', { cookie: 'sid=not-a-real-session' });
    assert.equal(expired.status, 401);

    for (const pathname of ['/groups.html', '/login.html', '/group.html', '/sessions.html']) {
      assert.equal((await request(app.base, pathname)).status, 404, pathname);
    }
  });

  test('GET /api/groups answers an empty list when there are no groups', async () => {
    const res = await request(app.base, '/api/groups', { cookie });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { groups: [] });
  });

  test('AC-15 deleting a group row removes that group from the groups list on the next load', async () => {
    const owner = (await db.pool.query('SELECT id FROM users LIMIT 1')).rows[0].id;
    const course = (await db.pool.query("INSERT INTO courses (code, name) VALUES ('CS1', 'Programming') RETURNING id")).rows[0].id;
    const inserted = await db.pool.query(
      "INSERT INTO study_groups (course_id, owner_id, name) VALUES ($1, $2, 'Keep me'), ($1, $2, 'Delete me') RETURNING id, name",
      [course, owner],
    );

    const names = async () => {
      const res = await request(app.base, '/api/groups', { cookie });
      assert.equal(res.status, 200);
      return (await res.json()).groups.map((group) => group.name);
    };
    assert.deepEqual(await names(), ['Delete me', 'Keep me']);

    const doomed = inserted.rows.find((row) => row.name === 'Delete me').id;
    await db.pool.query('DELETE FROM study_groups WHERE id = $1', [doomed]);
    assert.deepEqual(await names(), ['Keep me']);
  });

  describe('slice 2', () => {
    let courseId;
    let owner;
    let student;
    let stranger;
    let count = 0;

    before(async () => {
      courseId = (await db.pool.query("INSERT INTO courses (code, name) VALUES ('HTTP2', 'Slice two') RETURNING id")).rows[0].id;
      owner = await signUp(app.base, 'owner@example.invalid');
      student = await signUp(app.base, 'student@example.invalid');
      stranger = await signUp(app.base, 'stranger@example.invalid');
    });

    // Creates a group as the owner over HTTP; returns the group from the 201 answer.
    async function createGroup(isPrivate) {
      count += 1;
      const res = await request(app.base, '/api/groups', {
        method: 'POST', cookie: owner.cookie, body: { courseId, name: `Group ${count}`, isPrivate },
      });
      assert.equal(res.status, 201);
      return (await res.json()).group;
    }

    // Returns the memberships rows of a group as { userId, status }, by user id.
    async function rows(groupId) {
      const result = await db.pool.query('SELECT user_id, status FROM memberships WHERE group_id = $1 ORDER BY user_id', [groupId]);
      return result.rows.map((row) => ({ userId: Number(row.user_id), status: row.status }));
    }

    test('every slice 2 group route answers 401 without a session', async () => {
      const routes = [
        ['GET', '/api/courses'], ['POST', '/api/groups'], ['GET', '/api/groups/1'], ['PATCH', '/api/groups/1'],
        ['DELETE', '/api/groups/1'], ['POST', '/api/groups/1/join'], ['DELETE', '/api/groups/1/membership'],
        ['POST', '/api/groups/1/requests/1/approve'], ['POST', '/api/groups/1/requests/1/decline'],
        ['POST', '/api/groups/1/sessions'],
      ];
      for (const [method, pathname] of routes) {
        const res = await request(app.base, pathname, { method, body: method === 'GET' ? undefined : {} });
        assert.equal(res.status, 401, `${method} ${pathname}`);
      }
      for (const pathname of ['/groups/1', '/sessions']) {
        const page = await request(app.base, pathname);
        assert.equal(page.status, 302, pathname);
        assert.equal(page.headers.get('location'), '/login');
      }
    });

    test('GET /api/courses lists the courses and GET /api/groups?courseId= filters by one, 400 for a malformed id', async () => {
      const courses = await request(app.base, '/api/courses', { cookie: student.cookie });
      assert.equal(courses.status, 200);
      assert.ok((await courses.json()).courses.some((course) => course.code === 'HTTP2'));

      const group = await createGroup(false);
      const filtered = await request(app.base, `/api/groups?courseId=${courseId}`, { cookie: student.cookie });
      assert.equal(filtered.status, 200);
      const names = (await filtered.json()).groups.map((g) => g.name);
      assert.ok(names.includes(group.name));
      assert.ok(!names.includes('Keep me'));

      const bad = await request(app.base, '/api/groups?courseId=abc', { cookie: student.cookie });
      assert.equal(bad.status, 400);
      assert.deepEqual(await bad.json(), { error: 'Choose one of the listed courses.' });
    });

    test('POST /api/groups answers 201 with the owner\'s group, and 400 with a sentence for bad input', async () => {
      const group = await createGroup(true);
      assert.equal(group.isOwner, true);
      assert.equal(group.myStatus, 'approved');
      assert.deepEqual(await rows(group.id), [{ userId: owner.id, status: 'approved' }]);

      const bad = await request(app.base, '/api/groups', { method: 'POST', cookie: owner.cookie, body: { courseId, name: '' } });
      assert.equal(bad.status, 400);
      assert.deepEqual(await bad.json(), { error: 'Enter a group name.' });
      const empty = await request(app.base, '/api/groups', { method: 'POST', cookie: owner.cookie });
      assert.equal(empty.status, 400);
    });

    test('AC-3 pressing Join on an open group answers "You joined this group" and adds one approved row', async () => {
      const group = await createGroup(false);
      const res = await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: student.cookie });
      assert.equal(res.status, 201);
      assert.deepEqual(await res.json(), { status: 'approved', message: 'You joined this group' });
      assert.deepEqual(await rows(group.id), [{ userId: owner.id, status: 'approved' }, { userId: student.id, status: 'approved' }]);
    });

    test('AC-4 pressing Join on a private group answers "Request sent", adds one pending row, and the sessions stay hidden', async () => {
      const group = await createGroup(true);
      await request(app.base, `/api/groups/${group.id}/sessions`, {
        method: 'POST', cookie: owner.cookie, body: { title: 'Private', startsAt: new Date(Date.now() + 3600000).toISOString(), place: 'Room' },
      });
      const res = await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: student.cookie });
      assert.equal(res.status, 201);
      assert.deepEqual(await res.json(), { status: 'pending', message: 'Request sent' });
      assert.deepEqual(await rows(group.id), [{ userId: owner.id, status: 'approved' }, { userId: student.id, status: 'pending' }]);

      const view = await request(app.base, `/api/groups/${group.id}`, { cookie: student.cookie });
      assert.equal(view.status, 200);
      const { group: seen } = await view.json();
      assert.equal(seen.myStatus, 'pending');
      assert.equal(seen.sessions, null);
      assert.equal(seen.requests, null);
    });

    test('GET /api/me/groups answers 401 without a session or with an unknown one', async () => {
      for (const cookie of [undefined, 'sid=not-a-real-session']) {
        const res = await request(app.base, '/api/me/groups', { cookie });
        assert.equal(res.status, 401);
        assert.deepEqual(await res.json(), { error: 'Sign in to continue.' });
      }
    });

    test('GET /api/me/groups lists the signed-in user\'s groups with status and ownership', async () => {
      const open = await createGroup(false);
      const closed = await createGroup(true);
      for (const group of [open, closed]) {
        await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: student.cookie });
      }

      // Returns the user's entries for the two new groups as { id, status, isOwner }.
      const mine = async (user) => {
        const res = await request(app.base, '/api/me/groups', { cookie: user.cookie });
        assert.equal(res.status, 200);
        const { groups } = await res.json();
        return groups
          .filter((group) => group.id === open.id || group.id === closed.id)
          .map(({ id, status, isOwner }) => ({ id, status, isOwner }));
      };

      assert.deepEqual(await mine(student), [
        { id: open.id, status: 'approved', isOwner: false },
        { id: closed.id, status: 'pending', isOwner: false },
      ]);
      assert.deepEqual(await mine(owner), [
        { id: open.id, status: 'approved', isOwner: true },
        { id: closed.id, status: 'approved', isOwner: true },
      ]);
      assert.deepEqual(await mine(stranger), []);
    });

    test('AC-18 GET /api/me/groups gives each group its status, isOwner and member count, and Cancel request removes the pending one', async () => {
      const open = await createGroup(false);
      const closed = await createGroup(true);
      for (const group of [open, closed]) {
        const joined = await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: student.cookie });
        assert.equal(joined.status, 201);
      }

      // Returns the user's entries for the two new groups as { id, status, isOwner, memberCount }.
      const mine = async (user) => {
        const res = await request(app.base, '/api/me/groups', { cookie: user.cookie });
        assert.equal(res.status, 200);
        const { groups } = await res.json();
        return groups
          .filter((group) => group.id === open.id || group.id === closed.id)
          .map(({ id, status, isOwner, memberCount }) => ({ id, status, isOwner, memberCount }));
      };

      assert.deepEqual(await mine(student), [
        { id: open.id, status: 'approved', isOwner: false, memberCount: 2 },
        { id: closed.id, status: 'pending', isOwner: false, memberCount: 1 },
      ]);
      assert.deepEqual(await mine(owner), [
        { id: open.id, status: 'approved', isOwner: true, memberCount: 2 },
        { id: closed.id, status: 'approved', isOwner: true, memberCount: 1 },
      ]);
      assert.deepEqual(await mine(stranger), []);

      const cancelled = await request(app.base, `/api/groups/${closed.id}/membership`, { method: 'DELETE', cookie: student.cookie });
      assert.equal(cancelled.status, 204);
      assert.deepEqual(await mine(student), [{ id: open.id, status: 'approved', isOwner: false, memberCount: 2 }]);
      assert.deepEqual(await rows(closed.id), [{ userId: owner.id, status: 'approved' }]);

      const all = await request(app.base, '/api/groups', { cookie: student.cookie });
      assert.equal(all.status, 200);
      assert.ok((await all.json()).groups.some((group) => group.id === closed.id));
    });

    test('AC-6 pressing Join again, as a member or with a pending request, answers 409 and leaves exactly one row', async () => {
      for (const isPrivate of [false, true]) {
        const group = await createGroup(isPrivate);
        await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: student.cookie });
        const again = await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: student.cookie });
        assert.equal(again.status, 409);
        assert.deepEqual(await again.json(), { error: 'You are already in this group or have already asked to join it.' });
        assert.equal((await rows(group.id)).filter((row) => row.userId === student.id).length, 1);
      }
    });

    test('AC-5 the owner approves a pending request; another user gets 403 and the row is unchanged', async () => {
      const group = await createGroup(true);
      await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: student.cookie });
      const approve = `/api/groups/${group.id}/requests/${student.id}/approve`;

      for (const user of [stranger, student]) {
        const refused = await request(app.base, approve, { method: 'POST', cookie: user.cookie });
        assert.equal(refused.status, 403);
        assert.deepEqual(await refused.json(), { error: 'Only the group owner can approve or decline requests.' });
      }
      assert.deepEqual((await rows(group.id)).find((row) => row.userId === student.id), { userId: student.id, status: 'pending' });

      const ok = await request(app.base, approve, { method: 'POST', cookie: owner.cookie });
      assert.equal(ok.status, 200);
      assert.deepEqual(await ok.json(), { membership: { userId: student.id, groupId: group.id, status: 'approved' } });
      assert.deepEqual((await rows(group.id)).find((row) => row.userId === student.id), { userId: student.id, status: 'approved' });

      const twice = await request(app.base, approve, { method: 'POST', cookie: owner.cookie });
      assert.equal(twice.status, 404);
    });

    test('the owner declines a request with 204 and the row is gone; another user gets 403', async () => {
      const group = await createGroup(true);
      await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: student.cookie });
      const decline = `/api/groups/${group.id}/requests/${student.id}/decline`;

      const refused = await request(app.base, decline, { method: 'POST', cookie: stranger.cookie });
      assert.equal(refused.status, 403);
      assert.equal((await rows(group.id)).length, 2);

      const ok = await request(app.base, decline, { method: 'POST', cookie: owner.cookie });
      assert.equal(ok.status, 204);
      assert.deepEqual(await rows(group.id), [{ userId: owner.id, status: 'approved' }]);
    });

    test('AC-7 a member who is not the owner gets 403 when editing or deleting the group, and the row is unchanged', async () => {
      const group = await createGroup(false);
      await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: student.cookie });

      const edit = await request(app.base, `/api/groups/${group.id}`, { method: 'PATCH', cookie: student.cookie, body: { name: 'Mine now' } });
      assert.equal(edit.status, 403);
      assert.deepEqual(await edit.json(), { error: 'Only the group owner can edit this group.' });
      const remove = await request(app.base, `/api/groups/${group.id}`, { method: 'DELETE', cookie: student.cookie });
      assert.equal(remove.status, 403);
      assert.deepEqual(await remove.json(), { error: 'Only the group owner can delete this group.' });

      const stored = await db.pool.query('SELECT name FROM study_groups WHERE id = $1', [group.id]);
      assert.equal(stored.rows[0].name, group.name);
    });

    test('the owner edits a group with 200, gets 400 for nothing to change, and deletes it with 204', async () => {
      const group = await createGroup(false);
      const edit = await request(app.base, `/api/groups/${group.id}`, { method: 'PATCH', cookie: owner.cookie, body: { name: 'Renamed', isPrivate: true } });
      assert.equal(edit.status, 200);
      const { group: changed } = await edit.json();
      assert.equal(changed.name, 'Renamed');
      assert.equal(changed.isPrivate, true);

      const nothing = await request(app.base, `/api/groups/${group.id}`, { method: 'PATCH', cookie: owner.cookie, body: {} });
      assert.equal(nothing.status, 400);

      const remove = await request(app.base, `/api/groups/${group.id}`, { method: 'DELETE', cookie: owner.cookie });
      assert.equal(remove.status, 204);
      const gone = await request(app.base, `/api/groups/${group.id}`, { cookie: owner.cookie });
      assert.equal(gone.status, 404);
      assert.deepEqual(await gone.json(), { error: 'This group does not exist.' });
    });

    test('a missing or non-numeric group id answers 404 on every group route', async () => {
      for (const id of ['999999', 'abc', '1.5']) {
        const routes = [
          ['GET', `/api/groups/${id}`], ['PATCH', `/api/groups/${id}`], ['DELETE', `/api/groups/${id}`],
          ['POST', `/api/groups/${id}/join`], ['DELETE', `/api/groups/${id}/membership`],
          ['POST', `/api/groups/${id}/requests/1/approve`], ['POST', `/api/groups/${id}/requests/1/decline`],
          ['POST', `/api/groups/${id}/sessions`],
        ];
        for (const [method, pathname] of routes) {
          const res = await request(app.base, pathname, { method, cookie: owner.cookie, body: method === 'GET' ? undefined : { name: 'x' } });
          assert.equal(res.status, 404, `${method} ${pathname}`);
          assert.deepEqual(await res.json(), { error: 'This group does not exist.' });
        }
      }
      const group = await createGroup(true);
      const res = await request(app.base, `/api/groups/${group.id}/requests/abc/approve`, { method: 'POST', cookie: owner.cookie });
      assert.equal(res.status, 404);
      assert.deepEqual(await res.json(), { error: 'There is no pending request from this student.' });
    });

    test('AC-12 a member who leaves gets 204, no longer sees the group\'s sessions on the upcoming page, and their row is gone', async () => {
      const group = await createGroup(false);
      await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: student.cookie });
      const scheduled = await request(app.base, `/api/groups/${group.id}/sessions`, {
        method: 'POST', cookie: owner.cookie, body: { title: 'Soon', startsAt: new Date(Date.now() + 3600000).toISOString(), place: 'Room' },
      });
      const { session } = await scheduled.json();
      const upcomingIds = async () => (await (await request(app.base, '/api/sessions/upcoming', { cookie: student.cookie })).json())
        .sessions.map((s) => s.id);
      assert.ok((await upcomingIds()).includes(session.id));

      const leave = await request(app.base, `/api/groups/${group.id}/membership`, { method: 'DELETE', cookie: student.cookie });
      assert.equal(leave.status, 204);
      assert.ok(!(await upcomingIds()).includes(session.id));
      assert.equal((await rows(group.id)).find((row) => row.userId === student.id), undefined);

      const ownerLeave = await request(app.base, `/api/groups/${group.id}/membership`, { method: 'DELETE', cookie: owner.cookie });
      assert.equal(ownerLeave.status, 403);
      assert.deepEqual(await ownerLeave.json(), { error: 'The owner cannot leave their own group.' });
    });

    test('AC-19 GET /api/groups/:id gives members with e-mails to the owner only; a member, a requester and a stranger get members: null and no other e-mail', async () => {
      const group = await createGroup(true);
      const asker = await signUp(app.base, 'asker19@example.invalid');
      await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: student.cookie });
      await request(app.base, `/api/groups/${group.id}/requests/${student.id}/approve`, { method: 'POST', cookie: owner.cookie });
      await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: asker.cookie });

      const asOwner = await request(app.base, `/api/groups/${group.id}`, { cookie: owner.cookie });
      assert.equal(asOwner.status, 200);
      const { group: ownerView } = await asOwner.json();
      assert.deepEqual(ownerView.members, [
        { userId: owner.id, email: 'owner@example.invalid', isOwner: true },
        { userId: student.id, email: 'student@example.invalid', isOwner: false },
      ]);
      assert.equal(ownerView.memberCount, 2);

      for (const viewer of [student, asker, stranger]) {
        const res = await request(app.base, `/api/groups/${group.id}`, { cookie: viewer.cookie });
        assert.equal(res.status, 200);
        const text = await res.text();
        const { group: seen } = JSON.parse(text);
        assert.equal(seen.members, null, `viewer ${viewer.id}`);
        assert.equal(seen.memberCount, 2);
        assert.equal(seen.ownerEmail, 'owner@example.invalid');
        assert.deepEqual(text.match(/[^\s"@]+@[^\s"@]+/g), ['owner@example.invalid'], `viewer ${viewer.id} sees no e-mail but the owner's`);
      }
    });

    test('AC-20 the owner removes a member with 204 and the row is gone; another user gets 403 and the row stays', async () => {
      const group = await createGroup(false);
      const other = await signUp(app.base, 'member20@example.invalid');
      await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: student.cookie });
      await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: other.cookie });
      const scheduled = await request(app.base, `/api/groups/${group.id}/sessions`, {
        method: 'POST', cookie: owner.cookie, body: { title: 'Members only', startsAt: new Date(Date.now() + 3600000).toISOString(), place: 'Room' },
      });
      const { session } = await scheduled.json();
      const upcomingIds = async () => (await (await request(app.base, '/api/sessions/upcoming', { cookie: student.cookie })).json())
        .sessions.map((s) => s.id);
      const remove = `/api/groups/${group.id}/members/${student.id}`;
      const before = await rows(group.id);

      for (const user of [other, student, stranger]) {
        const refused = await request(app.base, remove, { method: 'DELETE', cookie: user.cookie });
        assert.equal(refused.status, 403, `user ${user.id}`);
        assert.deepEqual(await refused.json(), { error: 'Only the group owner can remove members.' });
      }
      assert.deepEqual(await rows(group.id), before);
      assert.ok((await upcomingIds()).includes(session.id));

      const ok = await request(app.base, remove, { method: 'DELETE', cookie: owner.cookie });
      assert.equal(ok.status, 204);
      assert.deepEqual(await rows(group.id), before.filter((row) => row.userId !== student.id));
      assert.ok(!(await upcomingIds()).includes(session.id));
      const { group: seen } = await (await request(app.base, `/api/groups/${group.id}`, { cookie: student.cookie })).json();
      assert.equal(seen.myStatus, null);
      assert.equal(seen.sessions, null);
    });

    test('DELETE /api/groups/:id/members/:userId answers 401 without a session, 404 for a missing group or a non-member, and 403 when the owner removes themselves', async () => {
      const group = await createGroup(true);
      await request(app.base, `/api/groups/${group.id}/join`, { method: 'POST', cookie: student.cookie });
      const before = await rows(group.id);

      const anonymous = await request(app.base, `/api/groups/${group.id}/members/${student.id}`, { method: 'DELETE' });
      assert.equal(anonymous.status, 401);

      for (const id of ['999999', 'abc']) {
        const res = await request(app.base, `/api/groups/${id}/members/${student.id}`, { method: 'DELETE', cookie: owner.cookie });
        assert.equal(res.status, 404, id);
        assert.deepEqual(await res.json(), { error: 'This group does not exist.' });
      }
      for (const memberId of [student.id, stranger.id, 'abc']) {
        const res = await request(app.base, `/api/groups/${group.id}/members/${memberId}`, { method: 'DELETE', cookie: owner.cookie });
        assert.equal(res.status, 404, String(memberId));
        assert.deepEqual(await res.json(), { error: 'This student is not a member of this group.' });
      }

      const self = await request(app.base, `/api/groups/${group.id}/members/${owner.id}`, { method: 'DELETE', cookie: owner.cookie });
      assert.equal(self.status, 403);
      assert.deepEqual(await self.json(), { error: 'The owner cannot remove themselves from their own group.' });
      assert.deepEqual(await rows(group.id), before);
    });
  });
});

const { element, setBusy, say, toLogin } = window.ui;

const show = window.ui.stateSwitcher({
  loading: document.getElementById('loading'),
  empty: document.getElementById('empty'),
  error: document.getElementById('error'),
  groups: document.getElementById('groups'),
});
const list = document.getElementById('groups');
const listStatus = document.getElementById('list-status');
const errorText = document.getElementById('error-text');
const emptyText = document.getElementById('empty-text');
const filter = document.getElementById('course-filter');
const createForm = document.getElementById('create-form');
const createCourse = document.getElementById('create-course');
const createMessage = document.getElementById('create-message');
let coursesLoaded = false;

// Returns "1 member" or "n members".
function membersText(count) {
  return count === 1 ? '1 member' : `${count} members`;
}

// Asks to join a group and shows the server's sentence in the card.
async function join(group, button, message, members) {
  say(message, '');
  setBusy(button, true);
  const result = await window.api.post(`/api/groups/${group.id}/join`);
  if (result.status === 401) {
    toLogin();
    return;
  }
  if (result.ok) {
    say(message, result.data.message, 'success');
    button.dataset.idleLabel = result.data.status === 'approved' ? 'Joined' : 'Requested';
    setBusy(button, false);
    button.disabled = true;
    if (result.data.status === 'approved') {
      group.memberCount += 1;
      members.textContent = membersText(group.memberCount);
    }
    return;
  }
  setBusy(button, false);
  say(message, result.error, 'error');
}

// Builds the card of one group, with a link to it and a Join button.
function groupCard(group) {
  const card = element('li', 'card');
  const head = element('div', 'card-head');
  const title = element('h2');
  const link = element('a', '', group.name);
  link.href = `/groups/${group.id}`;
  title.append(link);
  head.append(title, element('span', 'badge', group.isPrivate ? 'Private' : 'Open'));

  const members = element('p', 'members', membersText(group.memberCount));
  const message = element('p', 'message');
  message.setAttribute('role', 'status');
  const button = element('button', 'button', group.isPrivate ? 'Ask to join' : 'Join');
  button.type = 'button';
  button.dataset.busyLabel = 'Joining…';
  button.setAttribute('aria-label', `${button.textContent}: ${group.name}`);
  button.addEventListener('click', () => join(group, button, message, members));

  const actions = element('div', 'actions');
  actions.append(button);
  card.append(head, element('p', 'course', `${group.courseCode} · ${group.courseName}`), members, message, actions);
  return card;
}

// Fills the course filter and the create form's course list once.
function fillCourses(courses) {
  if (coursesLoaded) return;
  createCourse.replaceChildren(element('option', '', 'Choose a course'));
  createCourse.firstChild.value = '';
  for (const course of courses) {
    const label = `${course.code} · ${course.name}`;
    const forFilter = element('option', '', label);
    forFilter.value = String(course.id);
    filter.append(forFilter);
    const forCreate = element('option', '', label);
    forCreate.value = String(course.id);
    createCourse.append(forCreate);
  }
  coursesLoaded = true;
}

// Loads the courses and the groups of the chosen course, then shows the matching state.
async function load() {
  show('loading');
  listStatus.textContent = 'Loading study groups…';
  const query = filter.value ? `?courseId=${encodeURIComponent(filter.value)}` : '';
  const [courses, result] = await Promise.all([
    coursesLoaded ? Promise.resolve(null) : window.api.get('/api/courses'),
    window.api.get(`/api/groups${query}`),
  ]);
  if (result.status === 401 || (courses && courses.status === 401)) {
    toLogin();
    return;
  }
  const failed = !result.ok ? result : courses && !courses.ok ? courses : null;
  if (failed) {
    errorText.textContent = failed.error;
    listStatus.textContent = '';
    show('error');
    return;
  }
  if (courses) fillCourses(courses.data.courses);

  const { groups } = result.data;
  if (groups.length === 0) {
    emptyText.textContent = filter.value
      ? 'This course has no study groups yet. Start the first one with "Create a group" above.'
      : 'Groups show up here as soon as someone creates one. Start the first one with "Create a group" above.';
    listStatus.textContent = 'There are no study groups to show.';
    show('empty');
    return;
  }
  list.replaceChildren(...groups.map(groupCard));
  listStatus.textContent = groups.length === 1 ? 'Showing 1 study group.' : `Showing ${groups.length} study groups.`;
  show('groups');
}

// Creates a group and opens its page, or shows why it could not.
async function createGroup(event) {
  event.preventDefault();
  const button = createForm.querySelector('button[type="submit"]');
  say(createMessage, '');
  setBusy(button, true);
  const result = await window.api.post('/api/groups', {
    courseId: createForm.elements.courseId.value,
    name: createForm.elements.name.value,
    isPrivate: createForm.elements.isPrivate.checked,
  });
  if (result.status === 401) {
    toLogin();
    return;
  }
  if (result.ok) {
    say(createMessage, 'Group created. Opening it…', 'success');
    window.location.assign(`/groups/${result.data.group.id}`);
    return;
  }
  setBusy(button, false);
  say(createMessage, result.error, 'error');
}

document.getElementById('retry').addEventListener('click', load);
filter.addEventListener('change', load);
createForm.addEventListener('submit', createGroup);
window.ui.initHeader();
load();

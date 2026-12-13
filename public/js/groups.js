const { element, setBusy, say, toLogin } = window.ui;

const showMine = window.ui.stateSwitcher({
  loading: document.getElementById('mine-loading'),
  empty: document.getElementById('mine-empty'),
  groups: document.getElementById('mine'),
});
const showOthers = window.ui.stateSwitcher({
  loading: document.getElementById('loading'),
  empty: document.getElementById('empty'),
  groups: document.getElementById('groups'),
});
const sections = [document.getElementById('mine-section'), document.getElementById('others-section')];
const mineList = document.getElementById('mine');
const mineTitle = document.getElementById('mine-title');
const mineMessage = document.getElementById('mine-message');
const othersList = document.getElementById('groups');
const listStatus = document.getElementById('list-status');
const errorBox = document.getElementById('error');
const errorText = document.getElementById('error-text');
const emptyText = document.getElementById('empty-text');
const filter = document.getElementById('course-filter');
const createForm = document.getElementById('create-form');
const createCourse = document.getElementById('create-course');
const createMessage = document.getElementById('create-message');
const courseCodes = new Map();
let coursesLoaded = false;
let myGroups = [];
let otherGroups = [];

// Returns "1 member" or "n members".
function membersText(count) {
  return count === 1 ? '1 member' : `${count} members`;
}

// Returns "1 group" or "n groups".
function groupsText(count) {
  return count === 1 ? '1 group' : `${count} groups`;
}

// Returns the badge of a group in My groups: Owner, Member or Pending.
function roleText(group) {
  if (group.isOwner) return 'Owner';
  return group.status === 'approved' ? 'Member' : 'Pending';
}

// Orders groups as the server does: by course code, then name, then id.
function byCourseAndName(a, b) {
  return a.courseCode.localeCompare(b.courseCode) || a.name.localeCompare(b.name) || a.id - b.id;
}

// Tells whether a group belongs to the course chosen in the filter; "All courses" matches every group.
function matchesFilter(group) {
  return !filter.value || courseCodes.get(filter.value) === group.courseCode;
}

// Returns the query string for the chosen course, or '' for all courses.
function courseQuery() {
  return filter.value ? `?courseId=${encodeURIComponent(filter.value)}` : '';
}

// Builds the parts every group card shares: the title link, a badge, the course, the member count and a message box.
function cardBase(group, badgeText) {
  const card = element('li', 'card');
  const head = element('div', 'card-head');
  const title = element('h3');
  const link = element('a', '', group.name);
  link.href = `/groups/${group.id}`;
  title.append(link);
  head.append(title, element('span', 'badge', badgeText));

  const message = element('p', 'message');
  message.setAttribute('role', 'status');
  card.append(head, element('p', 'course', `${group.courseCode} · ${group.courseName}`),
    element('p', 'members', membersText(group.memberCount)), message);
  return { card, message };
}

// Builds a card in My groups: owners and members get only the link, a pending request gets Cancel request.
function myGroupCard(group) {
  const { card, message } = cardBase(group, roleText(group));
  if (roleText(group) !== 'Pending') return card;

  const button = element('button', 'button button-quiet', 'Cancel request');
  button.type = 'button';
  button.dataset.busyLabel = 'Cancelling…';
  button.setAttribute('aria-label', `Cancel request: ${group.name}`);
  button.addEventListener('click', () => cancel(group, button, message));
  const actions = element('div', 'actions');
  actions.append(button);
  card.append(actions);
  return card;
}

// Builds a card in Other groups, with a Join or Ask to join button.
function otherGroupCard(group) {
  const { card, message } = cardBase(group, group.isPrivate ? 'Private' : 'Open');
  const button = element('button', 'button', group.isPrivate ? 'Ask to join' : 'Join');
  button.type = 'button';
  button.dataset.busyLabel = 'Joining…';
  button.setAttribute('aria-label', `${button.textContent}: ${group.name}`);
  button.addEventListener('click', () => join(group, button, message));
  const actions = element('div', 'actions');
  actions.append(button);
  card.append(actions);
  return card;
}

// Adds a group to a section's list in the server's order and puts its card at the same place.
function addCard(groups, list, group, card) {
  groups.push(group);
  groups.sort(byCourseAndName);
  list.insertBefore(card, list.children[groups.indexOf(group)] || null);
}

// Removes a group and its card from a section's list, found by id because a reload may have replaced the object.
function removeCard(groups, list, group) {
  const index = groups.findIndex((item) => item.id === group.id);
  if (index === -1) return;
  groups.splice(index, 1);
  list.children[index].remove();
}

// Shows each section's list or its own empty state, and says how many groups each one holds.
function updateSections() {
  errorBox.hidden = true;
  for (const section of sections) section.hidden = false;
  showMine(myGroups.length ? 'groups' : 'empty');
  emptyText.textContent = filter.value
    ? 'This course has no other study groups. Start one with "Create a group" above.'
    : 'Groups you are not in show up here as soon as someone creates one. Start one with "Create a group" above.';
  showOthers(otherGroups.length ? 'groups' : 'empty');
  listStatus.textContent = `My groups shows ${groupsText(myGroups.length)}, Other groups shows ${groupsText(otherGroups.length)}.`;
}

// Shows the sentence in a card that has just moved, reads it out, and moves the focus to the card's button or link.
function announce(card, sentence) {
  say(card.querySelector('.message'), sentence, 'success');
  listStatus.textContent = sentence;
  (card.querySelector('button') || card.querySelector('a')).focus();
}

// Replaces both sections with the shared error state and its sentence.
function showError(sentence) {
  errorText.textContent = sentence;
  listStatus.textContent = '';
  for (const section of sections) section.hidden = true;
  errorBox.hidden = false;
}

// Asks to join a group and, on success, moves its card to My groups with the server's sentence.
async function join(group, button, message) {
  say(message, '');
  say(mineMessage, '');
  setBusy(button, true);
  const result = await window.api.post(`/api/groups/${group.id}/join`);
  if (result.status === 401) {
    toLogin();
    return;
  }
  if (!result.ok) {
    setBusy(button, false);
    say(message, result.error, 'error');
    return;
  }
  const approved = result.data.status === 'approved';
  const joined = { ...group, status: result.data.status, isOwner: false, memberCount: group.memberCount + (approved ? 1 : 0) };
  removeCard(otherGroups, othersList, group);
  const card = myGroupCard(joined);
  addCard(myGroups, mineList, joined, card);
  updateSections();
  announce(card, result.data.message);
}

// Cancels a pending request and moves the card back to Other groups when it belongs to the chosen course.
async function cancel(group, button, message) {
  say(message, '');
  say(mineMessage, '');
  setBusy(button, true);
  const result = await window.api.delete(`/api/groups/${group.id}/membership`);
  if (result.status === 401) {
    toLogin();
    return;
  }
  if (!result.ok) {
    setBusy(button, false);
    say(message, result.error, 'error');
    return;
  }
  removeCard(myGroups, mineList, group);
  const sentence = `Your request to join ${group.name} was cancelled.`;
  if (matchesFilter(group)) {
    const card = otherGroupCard(group);
    addCard(otherGroups, othersList, group, card);
    updateSections();
    announce(card, sentence);
    return;
  }
  updateSections();
  say(mineMessage, `${sentence} It is not listed under Other groups while another course is chosen.`, 'success');
  listStatus.textContent = sentence;
  mineTitle.focus();
}

// Shows the groups of the chosen course that are not in My groups.
function setOthers(groups) {
  const mine = new Set(myGroups.map((group) => group.id));
  otherGroups = groups.filter((group) => !mine.has(group.id));
  othersList.replaceChildren(...otherGroups.map(otherGroupCard));
  updateSections();
}

// Fills the course filter, the create form's course list and the map from course id to code once.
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
    courseCodes.set(String(course.id), course.code);
  }
  coursesLoaded = true;
}

// Loads the courses, the user's own groups and the groups of the chosen course, then shows both sections.
async function load() {
  errorBox.hidden = true;
  for (const section of sections) section.hidden = false;
  say(mineMessage, '');
  showMine('loading');
  showOthers('loading');
  listStatus.textContent = 'Loading study groups…';
  const [courses, mine, result] = await Promise.all([
    coursesLoaded ? Promise.resolve(null) : window.api.get('/api/courses'),
    window.api.get('/api/me/groups'),
    window.api.get(`/api/groups${courseQuery()}`),
  ]);
  const answers = [courses, mine, result].filter(Boolean);
  if (answers.some((answer) => answer.status === 401)) {
    toLogin();
    return;
  }
  const failed = answers.find((answer) => !answer.ok);
  if (failed) {
    showError(failed.error);
    return;
  }
  if (courses) fillCourses(courses.data.courses);
  myGroups = mine.data.groups;
  mineList.replaceChildren(...myGroups.map(myGroupCard));
  setOthers(result.data.groups);
}

// Reloads Other groups for the chosen course; My groups stays as it is.
async function loadOthers() {
  say(mineMessage, '');
  showOthers('loading');
  listStatus.textContent = 'Loading study groups…';
  const result = await window.api.get(`/api/groups${courseQuery()}`);
  if (result.status === 401) {
    toLogin();
    return;
  }
  if (!result.ok) {
    showError(result.error);
    return;
  }
  setOthers(result.data.groups);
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
filter.addEventListener('change', loadOthers);
createForm.addEventListener('submit', createGroup);
window.ui.initHeader();
load();

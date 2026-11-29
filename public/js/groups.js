const views = {
  loading: document.getElementById('loading'),
  empty: document.getElementById('empty'),
  error: document.getElementById('error'),
  groups: document.getElementById('groups'),
};
const listStatus = document.getElementById('list-status');
const errorText = document.getElementById('error-text');
const signOutButton = document.getElementById('sign-out');
const signOutError = document.getElementById('signout-error');

// Shows exactly one of the loading, empty, error and success views.
function show(name) {
  for (const [key, element] of Object.entries(views)) {
    element.hidden = key !== name;
  }
}

// Sends a visitor whose session ended back to the sign-in screen.
function toLogin() {
  window.location.assign('/login');
}

// Builds one element with a class and text; text is never parsed as HTML.
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Builds the card of one group.
function groupCard(group) {
  const card = element('li', 'card');
  const head = element('div', 'card-head');
  head.append(element('h2', '', group.name), element('span', 'badge', group.isPrivate ? 'Private' : 'Open'));
  const members = group.memberCount === 1 ? '1 member' : `${group.memberCount} members`;
  card.append(
    head,
    element('p', 'course', `${group.courseCode} · ${group.courseName}`),
    element('p', 'members', members),
  );
  return card;
}

// Loads the signed-in user and the groups, then shows the matching state.
async function load() {
  show('loading');
  listStatus.textContent = 'Loading study groups…';

  const [me, result] = await Promise.all([window.api.get('/api/me'), window.api.get('/api/groups')]);
  if (me.status === 401 || result.status === 401) {
    toLogin();
    return;
  }
  if (me.ok) {
    document.getElementById('user-email').textContent = me.data.user.email;
  }
  if (!result.ok) {
    errorText.textContent = result.error;
    listStatus.textContent = '';
    show('error');
    return;
  }

  const { groups } = result.data;
  if (groups.length === 0) {
    listStatus.textContent = 'There are no study groups yet.';
    show('empty');
    return;
  }
  views.groups.replaceChildren(...groups.map(groupCard));
  listStatus.textContent = groups.length === 1 ? 'Showing 1 study group.' : `Showing ${groups.length} study groups.`;
  show('groups');
}

// Signs out and returns to the sign-in screen, or says why it could not.
async function signOut() {
  signOutError.textContent = '';
  signOutButton.disabled = true;
  signOutButton.textContent = signOutButton.dataset.busyLabel;
  const result = await window.api.post('/api/auth/logout');
  if (result.ok) {
    toLogin();
    return;
  }
  signOutButton.disabled = false;
  signOutButton.textContent = 'Sign out';
  signOutError.textContent = result.error;
}

document.getElementById('retry').addEventListener('click', load);
signOutButton.addEventListener('click', signOut);
load();

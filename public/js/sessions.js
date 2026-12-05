const { element, toLogin, formatTime } = window.ui;

const show = window.ui.stateSwitcher({
  loading: document.getElementById('loading'),
  empty: document.getElementById('empty'),
  error: document.getElementById('error'),
  sessions: document.getElementById('sessions'),
});
const list = document.getElementById('sessions');
const listStatus = document.getElementById('list-status');

// Builds the card of one upcoming session, linking to its group.
function sessionCard(session) {
  const card = element('li', 'card');
  const time = element('time', 'item-title', formatTime(session.startsAt));
  time.dateTime = session.startsAt;
  const when = element('p');
  when.append(time);
  const group = element('a', '', session.groupName);
  group.href = `/groups/${session.groupId}`;
  const where = element('p', 'course');
  where.append(group, ` · ${session.courseCode}`);
  card.append(when, element('h2', '', session.title), where, element('p', 'members', session.place));
  return card;
}

// Loads the upcoming sessions and shows the matching state.
async function load() {
  show('loading');
  listStatus.textContent = 'Loading your sessions…';
  const result = await window.api.get('/api/sessions/upcoming');
  if (result.status === 401) {
    toLogin();
    return;
  }
  if (!result.ok) {
    document.getElementById('error-text').textContent = result.error;
    listStatus.textContent = '';
    show('error');
    return;
  }
  const { sessions } = result.data;
  if (sessions.length === 0) {
    listStatus.textContent = 'You have no upcoming sessions.';
    show('empty');
    return;
  }
  list.replaceChildren(...sessions.map(sessionCard));
  listStatus.textContent = sessions.length === 1 ? 'Showing 1 upcoming session.' : `Showing ${sessions.length} upcoming sessions.`;
  show('sessions');
}

document.getElementById('retry').addEventListener('click', load);
window.ui.initHeader();
load();

const { element, setBusy, say, toLogin, formatTime, toLocalInput, fromLocalInput } = window.ui;

const groupId = window.location.pathname.split('/')[2];
const apiBase = `/api/groups/${encodeURIComponent(groupId)}`;
const show = window.ui.stateSwitcher({
  loading: document.getElementById('loading'),
  error: document.getElementById('error'),
  group: document.getElementById('group'),
});
const byId = (id) => document.getElementById(id);
const pageStatus = byId('page-status');
const editForm = byId('edit-form');
const scheduleForm = byId('schedule-form');
const leaveButton = byId('leave');
const tagFilter = byId('tag-filter');
let current = null;
// Counts filter requests, so only the answer to the latest choice is shown.
let filterRequest = 0;

// Sends the visitor to sign in when a call answered 401; returns true when it did.
function signedOut(result) {
  if (result.status === 401) {
    toLogin();
    return true;
  }
  return false;
}

// Builds a button with a label, a busy label and an accessible name.
function actionButton(label, busyLabel, name, className = 'button button-quiet') {
  const button = element('button', className, label);
  button.type = 'button';
  button.dataset.busyLabel = busyLabel;
  button.setAttribute('aria-label', name);
  return button;
}

// Builds a labelled input for a form made in script.
function field(id, label, input) {
  const wrap = element('div', 'field');
  const labelNode = element('label', '', label);
  labelNode.htmlFor = id;
  input.id = id;
  wrap.append(labelNode, input);
  return wrap;
}

// Shows who the user is in this group and offers Leave, Withdraw request, or the way back to the list.
function renderMembership(group) {
  const texts = {
    owner: 'You own this group. Owners stay in their group; delete it below if it is no longer needed.',
    approved: 'You are a member of this group.',
    pending: 'Your request to join is waiting for the owner to approve it.',
    none: 'You are not a member of this group. Join it from the groups list.',
  };
  const role = group.isOwner ? 'owner' : group.myStatus || 'none';
  byId('membership-text').textContent = texts[role];
  leaveButton.hidden = role !== 'approved' && role !== 'pending';
  const label = role === 'pending' ? 'Withdraw request' : 'Leave group';
  leaveButton.dataset.idleLabel = label;
  leaveButton.textContent = label;
  leaveButton.disabled = false;
  byId('to-groups').hidden = role !== 'none';
}

// Fills the owner's edit form with the group as saved.
function renderOwner(group) {
  byId('owner-panel').hidden = !group.isOwner;
  if (!group.isOwner) return;
  editForm.elements.name.value = group.name;
  editForm.elements.isPrivate.checked = group.isPrivate;
}

// Lists the pending requests with Approve and Decline, for the owner only.
function renderRequests(group) {
  byId('requests-panel').hidden = !group.isOwner;
  if (!group.isOwner) return;
  const list = byId('requests');
  byId('requests-empty').hidden = group.requests.length > 0;
  list.replaceChildren(...group.requests.map((request) => {
    const item = element('li', 'item');
    const approve = actionButton('Approve', 'Approving…', `Approve ${request.email}`, 'button');
    const decline = actionButton('Decline', 'Declining…', `Decline ${request.email}`);
    approve.addEventListener('click', () => decide(request, 'approve', approve, `${request.email} is now a member.`));
    decline.addEventListener('click', () => decide(request, 'decline', decline, `The request from ${request.email} was declined.`));
    const actions = element('div', 'actions');
    actions.append(approve, decline);
    item.append(element('p', 'item-title', request.email), element('p', 'hint', `Asked ${formatTime(request.requestedAt)}`), actions);
    return item;
  }));
}

// Lists the approved members with their e-mails, the owner with a badge and everyone else with Remove, for the owner only.
function renderMembers(group) {
  byId('members-panel').hidden = !group.isOwner;
  if (!group.isOwner) return;
  byId('members').replaceChildren(...group.members.map((member) => {
    const item = element('li', 'item');
    const head = element('div', 'item-head');
    head.append(element('p', 'item-title', member.email));
    if (member.isOwner) {
      head.append(element('span', 'badge', 'Owner'));
    } else {
      const remove = actionButton('Remove', 'Removing…', `Remove ${member.email}`);
      remove.addEventListener('click', () => removeMember(member, remove));
      head.append(remove);
    }
    item.append(head);
    return item;
  }));
}

// Builds the model's summary and tags, labelled as a suggestion, or "Summary unavailable" when notes have none.
function summaryBlock(session) {
  if (!session.summary) {
    return element('p', 'hint', 'Summary unavailable');
  }
  const block = element('section', 'summary');
  const labelId = `session-summary-${session.id}`;
  block.setAttribute('aria-labelledby', labelId);
  const label = element('p', 'label-text', 'Summary suggested by the model');
  label.id = labelId;
  const tags = element('ul', 'tag-list');
  tags.setAttribute('aria-label', 'Tags');
  tags.append(...session.tags.map((tag) => element('li', 'badge', tag)));
  block.append(label, element('p', 'summary-text', session.summary), tags);
  return block;
}

// Builds the saved notes as plain text for members who do not own the group.
function notesBlock(session) {
  const block = element('div', 'notes-block');
  block.append(element('p', 'label-text', 'Notes'), element('p', 'notes', session.notes));
  return block;
}

// Builds the owner's form to paste the notes of a session, with the note on what is sent to the model.
function notesForm(session) {
  const form = element('form', 'form notes-form');
  const textarea = element('textarea');
  textarea.name = 'notes';
  textarea.rows = 5;
  textarea.maxLength = 10000;
  textarea.required = true;
  textarea.value = session.notes || '';
  const hintId = `session-notes-hint-${session.id}`;
  textarea.setAttribute('aria-describedby', hintId);
  const wrap = field(`session-notes-${session.id}`, `Notes for ${session.title}`, textarea);
  const hint = element('p', 'hint', 'Only these notes are sent to Google Gemini to write a summary.');
  hint.id = hintId;
  wrap.append(hint);
  const message = element('p', 'message');
  message.setAttribute('role', 'status');
  const save = element('button', 'button', 'Save notes');
  save.type = 'submit';
  save.dataset.busyLabel = 'Summarising...';
  form.append(wrap, message, save);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    saveNotes(session, textarea, save, message);
  });
  return form;
}

// Builds one session row, with notes and summary, and Edit, Delete and the notes form for the owner.
function sessionItem(session, isOwner) {
  const item = element('li', 'item');
  const head = element('div', 'item-head');
  head.append(element('h3', '', session.title));
  if (new Date(session.startsAt) <= new Date()) {
    head.append(element('span', 'badge', 'Past'));
  }
  const time = element('time', '', formatTime(session.startsAt));
  time.dateTime = session.startsAt;
  const when = element('p');
  when.append(time);
  item.append(head, when, element('p', 'hint', session.place));
  if (isOwner) {
    item.append(notesForm(session));
  } else if (session.notes) {
    item.append(notesBlock(session));
  }
  if (session.notes) {
    item.append(summaryBlock(session));
  }
  if (isOwner) {
    const edit = actionButton('Edit', 'Opening…', `Edit ${session.title}`);
    const remove = actionButton('Delete', 'Deleting…', `Delete ${session.title}`, 'button button-danger');
    edit.addEventListener('click', () => openSessionEditor(item, session));
    remove.addEventListener('click', () => deleteSession(session, remove));
    const actions = element('div', 'actions');
    actions.append(edit, remove);
    item.append(actions);
  }
  return item;
}

// Shows the sessions to approved members, an empty state when there are none, and the schedule form to the owner.
function renderSessions(group) {
  const list = byId('sessions');
  const empty = byId('sessions-empty');
  byId('sessions-hidden').hidden = group.sessions !== null;
  byId('tag-filter-field').hidden = group.sessions === null;
  scheduleForm.hidden = !group.isOwner;
  scheduleForm.elements.startsAt.min = toLocalInput(new Date().toISOString());
  if (group.sessions === null) {
    empty.hidden = true;
    list.replaceChildren();
    return;
  }
  if (tagFilter.value) {
    applyFilter();
    return;
  }
  drawSessions(group.sessions, group.isOwner, '');
}

// Puts a list of sessions on the page, with an empty state that fits the chosen tag.
function drawSessions(sessions, isOwner, tag) {
  byId('sessions-empty').hidden = sessions.length > 0;
  byId('sessions-empty-title').textContent = tag ? `No sessions tagged ${tag}` : 'No sessions scheduled yet';
  let text = 'The owner has not scheduled any sessions yet. They show up here and on My sessions.';
  if (tag) {
    text = 'Choose "All sessions" above to see every session of this group.';
  } else if (isOwner) {
    text = 'Add the first one with the form above: a title, a date and time, and a place.';
  }
  byId('sessions-empty-text').textContent = text;
  byId('sessions').replaceChildren(...sessions.map((session) => sessionItem(session, isOwner)));
}

// Shows only the sessions with the chosen tag, asked from the server, or all of them when no tag is chosen.
async function applyFilter() {
  const tag = tagFilter.value;
  const box = byId('sessions-message');
  filterRequest += 1;
  const request = filterRequest;
  if (!tag) {
    tagFilter.removeAttribute('aria-busy');
    drawSessions(current.sessions, current.isOwner, '');
    return;
  }
  tagFilter.setAttribute('aria-busy', 'true');
  const result = await window.api.get(`${apiBase}/sessions?tag=${encodeURIComponent(tag)}`);
  if (request !== filterRequest) return;
  tagFilter.removeAttribute('aria-busy');
  if (signedOut(result)) return;
  if (!result.ok) {
    say(box, result.error, 'error');
    return;
  }
  drawSessions(result.data.sessions, current.isOwner, tag);
  const count = result.data.sessions.length;
  pageStatus.textContent = `${count} ${count === 1 ? 'session' : 'sessions'} tagged ${tag}.`;
}

// Saves the owner's notes; the model's summary, or "Summary unavailable", shows after the reload.
async function saveNotes(session, textarea, button, box) {
  say(box, '');
  setBusy(button, true);
  const result = await window.api.put(`/api/sessions/${session.id}/notes`, { notes: textarea.value });
  if (signedOut(result)) return;
  setBusy(button, false);
  if (!result.ok) {
    say(box, result.error, 'error');
    return;
  }
  const summarised = result.data.session.summaryStatus === 'ok';
  await load({ quiet: true });
  say(byId('sessions-message'), summarised
    ? `Notes saved for ${session.title}, with a summary suggested by the model.`
    : `Notes saved for ${session.title}. Summary unavailable: the model did not answer, so only the notes are shown.`, 'success');
  const again = byId(`session-notes-${session.id}`);
  if (again) again.focus();
}

// Puts the whole group on the page.
function render(group) {
  document.title = `${group.name} · Study Groups`;
  byId('group-name').textContent = group.name;
  byId('group-course').textContent = `${group.courseCode} · ${group.courseName}`;
  const members = group.memberCount === 1 ? '1 member' : `${group.memberCount} members`;
  byId('group-meta').textContent = [group.isPrivate ? 'Private' : 'Open', members, `Owner: ${group.ownerEmail}`].join(' · ');
  renderMembership(group);
  renderOwner(group);
  renderRequests(group);
  renderMembers(group);
  renderSessions(group);
}

// Loads the group and shows it; quiet keeps the page in place while it refreshes after an action.
async function load({ quiet = false } = {}) {
  if (!quiet) {
    show('loading');
    pageStatus.textContent = 'Loading the group…';
  }
  const result = await window.api.get(apiBase);
  if (signedOut(result)) return;
  if (!result.ok) {
    byId('error-text').textContent = result.error;
    pageStatus.textContent = '';
    show('error');
    return;
  }
  current = result.data.group;
  render(current);
  pageStatus.textContent = quiet ? '' : `Showing ${current.name}.`;
  show('group');
}

// Runs one API call from a button: busy while it runs, then reloads and shows the success or error sentence.
async function act(button, box, call, success) {
  say(box, '');
  setBusy(button, true);
  const result = await call();
  if (signedOut(result)) return false;
  setBusy(button, false);
  if (!result.ok) {
    say(box, result.error, 'error');
    return false;
  }
  await load({ quiet: true });
  say(box, success, 'success');
  return true;
}

// Approves or declines one join request.
function decide(request, action, button, success) {
  act(button, byId('requests-message'), () => window.api.post(`${apiBase}/requests/${request.userId}/${action}`), success);
}

// Removes one member after a confirmation.
function removeMember(member, button) {
  const comeBack = current.isPrivate ? ' They would need your approval to come back.' : '';
  if (!window.confirm(`Remove ${member.email} from ${current.name}? They lose access to its sessions.${comeBack}`)) return;
  act(button, byId('members-message'), () => window.api.delete(`${apiBase}/members/${member.userId}`), `${member.email} was removed.`);
}

// Leaves the group or withdraws the pending request.
function leave() {
  const pending = current.myStatus === 'pending';
  if (!pending && !window.confirm(`Leave ${current.name}? ${current.isPrivate ? 'You would need the owner\'s approval to come back.' : ''}`)) return;
  act(leaveButton, byId('membership-message'), () => window.api.delete(`${apiBase}/membership`),
    pending ? 'Your request was withdrawn.' : 'You left this group.');
}

// Saves the owner's changes to the name and privacy.
function saveGroup(event) {
  event.preventDefault();
  const button = editForm.querySelector('button[type="submit"]');
  act(button, byId('edit-message'), () => window.api.patch(apiBase, {
    name: editForm.elements.name.value,
    isPrivate: editForm.elements.isPrivate.checked,
  }), 'Changes saved.');
}

// Deletes the group after a confirmation and returns to the groups list.
async function deleteGroup() {
  if (!window.confirm(`Delete ${current.name} with all its sessions and members? This cannot be undone.`)) return;
  const button = byId('delete-group');
  const box = byId('edit-message');
  say(box, '');
  setBusy(button, true);
  const result = await window.api.delete(apiBase);
  if (signedOut(result)) return;
  if (result.ok) {
    say(box, 'Group deleted. Opening the groups list…', 'success');
    window.location.assign('/groups');
    return;
  }
  setBusy(button, false);
  say(box, result.error, 'error');
}

// Schedules a session from the owner's form.
async function schedule(event) {
  event.preventDefault();
  const button = scheduleForm.querySelector('button[type="submit"]');
  const done = await act(button, byId('schedule-message'), () => window.api.post(`${apiBase}/sessions`, {
    title: scheduleForm.elements.title.value,
    startsAt: fromLocalInput(scheduleForm.elements.startsAt.value),
    place: scheduleForm.elements.place.value,
  }), 'Session scheduled.');
  if (done) scheduleForm.reset();
}

// Replaces a session row with a form to change its title, time and place.
function openSessionEditor(item, session) {
  const form = element('form', 'form');
  const title = element('input');
  title.name = 'title';
  title.required = true;
  title.maxLength = 120;
  title.value = session.title;
  const startsAt = element('input');
  startsAt.type = 'datetime-local';
  startsAt.name = 'startsAt';
  startsAt.required = true;
  const original = toLocalInput(session.startsAt);
  startsAt.value = original;
  const place = element('input');
  place.name = 'place';
  place.required = true;
  place.maxLength = 120;
  place.value = session.place;
  const message = element('p', 'message');
  message.setAttribute('role', 'status');
  const save = element('button', 'button', 'Save session');
  save.type = 'submit';
  save.dataset.busyLabel = 'Saving…';
  const cancel = actionButton('Cancel', 'Cancel', `Stop editing ${session.title}`);
  cancel.addEventListener('click', () => render(current));
  const actions = element('div', 'actions');
  actions.append(save, cancel);
  form.append(
    field(`session-title-${session.id}`, 'Title', title),
    field(`session-starts-${session.id}`, 'Date and time', startsAt),
    field(`session-place-${session.id}`, 'Place', place),
    message,
    actions,
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const body = { title: title.value, place: place.value };
    // An unchanged start is left out, so a past session can still be renamed.
    if (startsAt.value !== original) body.startsAt = fromLocalInput(startsAt.value);
    act(save, message, () => window.api.patch(`/api/sessions/${session.id}`, body), 'Session updated.')
      .then((done) => { if (done) say(byId('sessions-message'), 'Session updated.', 'success'); });
  });
  item.replaceChildren(form);
  title.focus();
}

// Deletes one session after a confirmation.
function deleteSession(session, button) {
  if (!window.confirm(`Delete the session "${session.title}"?`)) return;
  act(button, byId('sessions-message'), () => window.api.delete(`/api/sessions/${session.id}`), 'Session deleted.');
}

byId('retry').addEventListener('click', () => load());
leaveButton.addEventListener('click', leave);
editForm.addEventListener('submit', saveGroup);
byId('delete-group').addEventListener('click', deleteGroup);
scheduleForm.addEventListener('submit', schedule);
tagFilter.addEventListener('change', () => {
  say(byId('sessions-message'), '');
  applyFilter();
});
window.ui.initHeader();
load();

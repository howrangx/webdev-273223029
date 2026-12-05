// Helpers every page shares, published as window.ui; the closure keeps their names out of the global scope.
(() => {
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

  // Returns a function that shows exactly one of the given views and hides the others.
  function stateSwitcher(views) {
    return (name) => {
      for (const [key, view] of Object.entries(views)) {
        view.hidden = key !== name;
      }
    };
  }

  // Puts a button into its busy state with its data-busy-label and aria-busy, or back to its idle label.
  function setBusy(button, busy) {
    if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent;
    button.disabled = busy;
    button.setAttribute('aria-busy', String(busy));
    button.textContent = busy ? button.dataset.busyLabel || 'Working…' : button.dataset.idleLabel;
  }

  // Shows a sentence in a message box with the success or error style; an empty sentence hides the box.
  function say(box, text, kind) {
    box.classList.toggle('message-success', kind === 'success');
    box.classList.toggle('message-error', kind === 'error');
    box.textContent = text;
  }

  // Formats an ISO time as a readable local date and time.
  function formatTime(iso) {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' }).format(new Date(iso));
  }

  // Returns an ISO time as the local "YYYY-MM-DDTHH:MM" value a datetime-local input takes.
  function toLocalInput(iso) {
    const date = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  // Turns a datetime-local value, read as local time, into an ISO time with an offset; '' stays ''.
  function fromLocalInput(value) {
    return value ? new Date(value).toISOString() : '';
  }

  // Fills in the header's e-mail, wires Sign out, and sends a signed-out visitor to the sign-in screen.
  async function initHeader() {
    const signOutButton = document.getElementById('sign-out');
    const signOutError = document.getElementById('signout-error');
    signOutButton.addEventListener('click', async () => {
      say(signOutError, '');
      setBusy(signOutButton, true);
      const result = await window.api.post('/api/auth/logout');
      if (result.ok) {
        toLogin();
        return;
      }
      setBusy(signOutButton, false);
      say(signOutError, result.error, 'error');
    });

    const me = await window.api.get('/api/me');
    if (me.status === 401) {
      toLogin();
      return;
    }
    if (me.ok) {
      document.getElementById('user-email').textContent = me.data.user.email;
    }
  }

  window.ui = { toLogin, element, stateSwitcher, setBusy, say, formatTime, toLocalInput, fromLocalInput, initHeader };
})();

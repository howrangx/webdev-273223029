const errorBox = document.getElementById('auth-error');
const successBox = document.getElementById('auth-success');
const modes = {
  signin: { toggle: document.getElementById('show-signin'), form: document.getElementById('signin-form'), url: '/api/auth/login', done: 'Signed in. Opening your groups…' },
  signup: { toggle: document.getElementById('show-signup'), form: document.getElementById('signup-form'), url: '/api/auth/signup', done: 'Account created. Opening your groups…' },
};

// Shows one form, hides the other, and clears any old message.
function showMode(name) {
  for (const [key, mode] of Object.entries(modes)) {
    const active = key === name;
    mode.toggle.setAttribute('aria-pressed', String(active));
    mode.form.hidden = !active;
  }
  errorBox.textContent = '';
  successBox.textContent = '';
  modes[name].form.querySelector('input').focus();
}

// Puts a form into its loading state or takes it out again.
function setBusy(form, busy) {
  const button = form.querySelector('button[type="submit"]');
  if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent;
  button.disabled = busy;
  button.textContent = busy ? button.dataset.busyLabel : button.dataset.idleLabel;
  form.setAttribute('aria-busy', String(busy));
}

// Sends a form to its API route and shows the error or success state.
async function submit(mode, event) {
  event.preventDefault();
  const { form } = mode;
  errorBox.textContent = '';
  successBox.textContent = '';
  setBusy(form, true);

  const result = await window.api.post(mode.url, {
    email: form.elements.email.value,
    password: form.elements.password.value,
  });

  if (result.ok) {
    successBox.textContent = mode.done;
    window.location.assign('/groups');
    return;
  }
  setBusy(form, false);
  errorBox.textContent = result.error;
  form.elements.password.value = '';
  form.elements.password.focus();
}

// The sentence for each error code a Google sign-in can come back with.
const GOOGLE_ERRORS = {
  'google-cancelled': 'Google sign-in was cancelled.',
  'google-expired': 'This sign-in link has expired. Try again.',
  'google-failed': 'Google sign-in failed. Try again.',
  'google-unverified': 'Google has not verified this e-mail address.',
  'google-link': 'Sign in with your e-mail and password once before using Google for this account.',
  'google-linked': 'This account is already linked to another Google account.',
  'google-unavailable': 'Google sign-in is not set up on this server.',
};

// Shows the sentence for a known ?error= code, ignores any other value, and drops the query so a reload does not repeat it.
function showGoogleError() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('error')) return;
  const code = params.get('error');
  if (Object.hasOwn(GOOGLE_ERRORS, code)) {
    errorBox.textContent = GOOGLE_ERRORS[code];
  }
  window.history.replaceState(null, '', window.location.pathname);
}

for (const [name, mode] of Object.entries(modes)) {
  mode.toggle.addEventListener('click', () => showMode(name));
  mode.form.addEventListener('submit', (event) => submit(mode, event));
}

showGoogleError();

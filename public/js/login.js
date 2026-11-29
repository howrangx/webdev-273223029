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

for (const [name, mode] of Object.entries(modes)) {
  mode.toggle.addEventListener('click', () => showMode(name));
  mode.form.addEventListener('submit', (event) => submit(mode, event));
}

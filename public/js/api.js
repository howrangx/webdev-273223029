// Calls the JSON API and always answers { ok, status, data, error } with a sentence a person can read.
async function callApi(method, url, body) {
  const options = { method, headers: { accept: 'application/json' }, credentials: 'same-origin' };
  if (body !== undefined) {
    options.headers['content-type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(url, options);
  } catch {
    return { ok: false, status: 0, data: null, error: 'Could not reach the server. Check your connection and try again.' };
  }

  if (res.status === 204) {
    return { ok: res.ok, status: res.status, data: null, error: null };
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    // A body that is not JSON keeps data null; the sentence below explains it.
  }

  if (res.ok && data !== null) {
    return { ok: true, status: res.status, data, error: null };
  }
  const error = data && typeof data.error === 'string'
    ? data.error
    : 'The server sent an answer the app could not read. Please try again.';
  return { ok: false, status: res.status, data, error };
}

window.api = {
  get: (url) => callApi('GET', url),
  post: (url, body) => callApi('POST', url, body),
  put: (url, body) => callApi('PUT', url, body),
  patch: (url, body) => callApi('PATCH', url, body),
  delete: (url) => callApi('DELETE', url),
};

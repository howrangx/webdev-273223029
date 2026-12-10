const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { createGeminiClient, modelClientFromEnv, DEFAULT_MODEL } = require('../src/clients/gemini');

const KEY = 'test-key-not-real';
const PROMPT = 'Summarise these private notes about loops.';
const ANSWER = '{"summary":"Loops.","tags":["theory","practice","homework"]}';

// Returns a Response-like object with a status and a JSON body.
function reply(status, body) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

// Returns a body in the shape generateContent answers with.
function answerBody(...texts) {
  return { candidates: [{ content: { parts: texts.map((text) => ({ text })) } }] };
}

// Returns a fake fetch that records its calls and answers with the given function.
function fakeFetch(answer) {
  const calls = [];
  const impl = async (url, options) => {
    calls.push({ url, options });
    return answer(url, options);
  };
  return { impl, calls };
}

// Asserts that a call rejects with a plain Error that does not repeat the prompt or the key.
async function rejectsQuietly(promise, message) {
  await assert.rejects(promise, (err) => {
    assert.equal(err.constructor, Error);
    assert.match(err.message, message);
    assert.ok(!err.message.includes(PROMPT));
    assert.ok(!err.message.includes(KEY));
    return true;
  });
}

describe('Gemini client', () => {
  test('posts the prompt to the model URL with the key in a header, never in the URL, and returns the answer text', async () => {
    const fetch = fakeFetch(() => reply(200, answerBody(ANSWER)));
    const client = createGeminiClient({ apiKey: KEY, model: 'test-model', fetchImpl: fetch.impl });
    assert.equal(await client.generate(PROMPT), ANSWER);

    assert.equal(fetch.calls.length, 1);
    const { url, options } = fetch.calls[0];
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/test-model:generateContent');
    assert.ok(!url.includes(KEY));
    assert.ok(!url.includes('key='));
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['x-goog-api-key'], KEY);
    assert.equal(options.headers['content-type'], 'application/json');
    assert.ok(options.signal instanceof AbortSignal);

    const body = JSON.parse(options.body);
    assert.deepEqual(body.contents, [{ role: 'user', parts: [{ text: PROMPT }] }]);
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.deepEqual(body.generationConfig.responseSchema, {
      type: 'OBJECT',
      properties: { summary: { type: 'STRING' }, tags: { type: 'ARRAY', items: { type: 'STRING' } } },
      required: ['summary', 'tags'],
    });
    assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: 'low' });
  });

  test('waits 20 seconds by default and uses timeoutMs when one is given', async (t) => {
    const timeout = t.mock.method(AbortSignal, 'timeout');
    const fetch = fakeFetch(() => reply(200, answerBody(ANSWER)));
    await createGeminiClient({ apiKey: KEY, fetchImpl: fetch.impl }).generate(PROMPT);
    await createGeminiClient({ apiKey: KEY, timeoutMs: 1234, fetchImpl: fetch.impl }).generate(PROMPT);
    assert.deepEqual(timeout.mock.calls.map((call) => call.arguments), [[20000], [1234]]);
  });

  test('leaves out thought parts and joins only the answer text', async () => {
    const body = {
      candidates: [{
        content: {
          parts: [
            { text: 'Thinking: the notes are about loops {"summary":"draft"}', thought: true },
            { text: '{"summary":' },
            { text: '"x"}', thought: false },
          ],
        },
      }],
    };
    const client = createGeminiClient({ apiKey: KEY, fetchImpl: fakeFetch(() => reply(200, body)).impl });
    assert.equal(await client.generate(PROMPT), '{"summary":"x"}');
  });

  test('an answer made only of thought parts throws an empty-answer error', async () => {
    const body = { candidates: [{ content: { parts: [{ text: '{"summary":"draft","tags":[]}', thought: true }] } }] };
    const client = createGeminiClient({ apiKey: KEY, fetchImpl: fakeFetch(() => reply(200, body)).impl });
    await rejectsQuietly(client.generate(PROMPT), /empty answer/);
  });

  test('uses the default model when none is given and joins the text of every part', async () => {
    const fetch = fakeFetch(() => reply(200, answerBody('{"summary":', '"x"}')));
    const client = createGeminiClient({ apiKey: KEY, fetchImpl: fetch.impl });
    assert.equal(await client.generate(PROMPT), '{"summary":"x"}');
    assert.equal(DEFAULT_MODEL, 'gemini-4-hydrogen');
    assert.ok(fetch.calls[0].url.endsWith(`/models/${DEFAULT_MODEL}:generateContent`));
  });

  test('a 429 throws a rate-limit error', async () => {
    const client = createGeminiClient({ apiKey: KEY, fetchImpl: fakeFetch(() => reply(429, { error: PROMPT })).impl });
    await rejectsQuietly(client.generate(PROMPT), /rate-limited/);
  });

  test('a 500 or any other non-2xx throws with the status', async () => {
    for (const status of [500, 400, 403]) {
      const client = createGeminiClient({ apiKey: KEY, fetchImpl: fakeFetch(() => reply(status, { error: PROMPT })).impl });
      await rejectsQuietly(client.generate(PROMPT), new RegExp(String(status)));
    }
  });

  test('a fetch that rejects with an AbortError throws a timeout error', async () => {
    const impl = async () => {
      throw new DOMException('This operation was aborted', 'AbortError');
    };
    const client = createGeminiClient({ apiKey: KEY, fetchImpl: impl });
    await rejectsQuietly(client.generate(PROMPT), /did not answer in time/);
  });

  test('a model slower than timeoutMs is cut off by the timeout signal', async () => {
    // A fake fetch that never answers and only rejects when its signal aborts, as the real fetch does.
    const impl = (url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason));
    });
    const client = createGeminiClient({ apiKey: KEY, timeoutMs: 20, fetchImpl: impl });
    // AbortSignal.timeout does not hold the event loop open; this timer keeps the test alive until it fires.
    const keepAlive = setTimeout(() => {}, 2000);
    const started = Date.now();
    try {
      await rejectsQuietly(client.generate(PROMPT), /did not answer in time/);
    } finally {
      clearTimeout(keepAlive);
    }
    assert.ok(Date.now() - started < 2000);
  });

  test('a network failure throws a could-not-reach error', async () => {
    const impl = async () => {
      throw new TypeError('fetch failed');
    };
    const client = createGeminiClient({ apiKey: KEY, fetchImpl: impl });
    await rejectsQuietly(client.generate(PROMPT), /could not be reached/);
  });

  test('an empty answer throws, whether there are no candidates, no parts or only blank text', async () => {
    const bodies = [{}, null, { candidates: [] }, { candidates: [{ content: {} }] }, answerBody('  \n'), { candidates: [{ content: { parts: [{}] } }] }];
    for (const body of bodies) {
      const client = createGeminiClient({ apiKey: KEY, fetchImpl: fakeFetch(() => reply(200, body)).impl });
      await rejectsQuietly(client.generate(PROMPT), /empty answer/);
    }
  });

  test('a 200 whose body is not JSON throws', async () => {
    const impl = async () => ({ status: 200, ok: true, json: async () => { throw new SyntaxError('Unexpected token'); } });
    const client = createGeminiClient({ apiKey: KEY, fetchImpl: impl });
    await rejectsQuietly(client.generate(PROMPT), /not JSON/);
  });
});

describe('modelClientFromEnv', () => {
  test('gives no client without GEMINI_API_KEY or with an empty one', () => {
    assert.equal(modelClientFromEnv({}), null);
    assert.equal(modelClientFromEnv({ GEMINI_API_KEY: '', MODEL_NAME: 'test-model' }), null);
  });

  test('with a key, builds a client that sends the key in a header and uses MODEL_NAME or the default model', async (t) => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => reply(200, answerBody(ANSWER)));

    const named = modelClientFromEnv({ GEMINI_API_KEY: KEY, MODEL_NAME: 'test-model' });
    assert.equal(await named.generate(PROMPT), ANSWER);
    const [url, options] = fetch.mock.calls[0].arguments;
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/test-model:generateContent');
    assert.equal(options.headers['x-goog-api-key'], KEY);
    assert.ok(!url.includes(KEY));

    for (const env of [{ GEMINI_API_KEY: KEY }, { GEMINI_API_KEY: KEY, MODEL_NAME: '' }]) {
      await modelClientFromEnv(env).generate(PROMPT);
    }
    for (const call of fetch.mock.calls.slice(1)) {
      assert.ok(call.arguments[0].endsWith(`/models/${DEFAULT_MODEL}:generateContent`));
    }
    assert.equal(fetch.mock.calls.length, 3);
  });
});

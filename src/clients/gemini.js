// The only file that knows the model provider: a small client for the Gemini REST API on the built-in fetch.

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_MODEL = 'gemini-4-hydrogen';
const DEFAULT_TIMEOUT_MS = 20000;

// The JSON shape the model is asked to answer in.
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    tags: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['summary', 'tags'],
};

// Builds a client whose generate(prompt) returns the model's JSON answer as text, or throws a plain Error.
function createGeminiClient({ apiKey, model = DEFAULT_MODEL, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch }) {
  const url = `${BASE_URL}/${encodeURIComponent(model)}:generateContent`;

  // Sends one prompt; error messages never include the prompt, the answer, the key or the response body.
  async function generate(prompt) {
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: RESPONSE_SCHEMA,
            thinkingConfig: { thinkingLevel: 'low' },
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (err.name === 'TimeoutError' || err.name === 'AbortError') {
        throw new Error('The model did not answer in time.');
      }
      throw new Error('The model could not be reached.');
    }
    if (res.status === 429) {
      throw new Error('The model is rate-limited.');
    }
    if (!res.ok) {
      throw new Error(`The model answered with status ${res.status}.`);
    }
    let data;
    try {
      data = await res.json();
    } catch {
      throw new Error('The model sent an answer that is not JSON.');
    }
    const parts = data?.candidates?.[0]?.content?.parts;
    // Joins the answer text, leaving out thought parts so thinking never reaches the parsed JSON.
    const text = Array.isArray(parts)
      ? parts.map((part) => (part?.thought !== true && typeof part?.text === 'string' ? part.text : '')).join('')
      : '';
    if (!text.trim()) {
      throw new Error('The model gave an empty answer.');
    }
    return text;
  }

  return { generate };
}

// Builds the model client when GEMINI_API_KEY is set, with MODEL_NAME or the default model; null otherwise.
function modelClientFromEnv(env = process.env) {
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return createGeminiClient({ apiKey, model: env.MODEL_NAME || undefined });
}

module.exports = { createGeminiClient, modelClientFromEnv, DEFAULT_MODEL };

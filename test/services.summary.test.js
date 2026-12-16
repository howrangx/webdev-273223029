const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { format } = require('node:util');
const { TAGS, summariseNotes } = require('../src/services/summary');

const NOTES = 'We went through for loops and list comprehensions, then did exercise 4.';

// Returns a fake model client that answers every prompt with this text and records the prompts.
function answering(text) {
  const prompts = [];
  return { prompts, generate: async (prompt) => { prompts.push(prompt); return text; } };
}

// Returns the JSON text of an answer with these fields.
function json(fields) {
  return JSON.stringify({ summary: 'Loops and lists.\nExercise 4 for homework.', tags: ['practice', 'homework', 'theory'], ...fields });
}

describe('summary service', () => {
  test('TAGS is the fixed list from the spec', () => {
    assert.deepEqual(TAGS, ['exam-prep', 'homework', 'theory', 'practice', 'project']);
  });

  test('AC-9 a valid answer gives a summary of at most two lines and three tags from the list', async () => {
    const client = answering(json({ summary: '  Loops and lists.\nExercise 4 for homework.  ' }));
    const result = await summariseNotes(client, NOTES);
    assert.deepEqual(result, { summary: 'Loops and lists.\nExercise 4 for homework.', tags: ['practice', 'homework', 'theory'] });
    assert.ok(result.summary.split('\n').length <= 2);
    assert.ok(result.tags.every((tag) => TAGS.includes(tag)));
  });

  test('the prompt carries the notes and the rules, and nothing else from the app', async () => {
    const client = answering(json({}));
    await summariseNotes(client, NOTES);
    assert.equal(client.prompts.length, 1);
    const [prompt] = client.prompts;
    assert.ok(prompt.includes(NOTES));
    for (const tag of TAGS) assert.ok(prompt.includes(tag));
    assert.ok(!/@|owner|group id|user id/i.test(prompt));
  });

  test('a null client (no key) gives null without a call', async () => {
    assert.equal(await summariseNotes(null, NOTES), null);
  });

  test('a client that throws, as on a timeout or a 429, gives null', async () => {
    const client = { generate: async () => { throw new Error('The model did not answer in time.'); } };
    assert.equal(await summariseNotes(client, NOTES), null);
  });

  test('R12: a model failure is logged once with its message and without the notes', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    const client = { generate: async () => { throw new Error('The model answered with status 429.'); } };
    assert.equal(await summariseNotes(client, NOTES), null);
    assert.equal(logged.mock.callCount(), 1);
    // The whole logged line, with every argument formatted as console.error prints it.
    const text = format(...logged.mock.calls[0].arguments);
    assert.ok(text.includes('The model answered with status 429.'));
    assert.ok(!text.includes(NOTES));
  });

  const invalid = [
    ['non-JSON', 'Here is your summary: loops.'],
    ['three lines', json({ summary: 'One.\nTwo.\nThree.' })],
    ['three lines with CRLF', json({ summary: 'One.\r\nTwo.\r\nThree.' })],
    ['too long', json({ summary: 'x'.repeat(301) })],
    ['two tags', json({ tags: ['practice', 'theory'] })],
    ['four tags', json({ tags: ['practice', 'theory', 'homework', 'project'] })],
    ['a tag not in the list', json({ tags: ['practice', 'theory', 'gossip'] })],
    ['duplicate tags', json({ tags: ['practice', 'practice', 'theory'] })],
    ['a tag that is not a string', json({ tags: ['practice', 'theory', 3] })],
    ['a blank summary', json({ summary: '   ' })],
    ['a summary that is not a string', json({ summary: 42 })],
    ['tags that are not an array', json({ tags: 'practice, theory, homework' })],
    ['JSON null', 'null'],
    ['a JSON string', '"Loops."'],
    ['an answer that is not text', { summary: 'x', tags: ['practice', 'theory', 'homework'] }],
  ];
  for (const [name, answer] of invalid) {
    test(`an answer with ${name} gives null`, async () => {
      assert.equal(await summariseNotes(answering(answer), NOTES), null);
    });
  }

  test('a summary of exactly 300 characters on two lines is accepted', async () => {
    const summary = `${'a'.repeat(150)}\n${'b'.repeat(149)}`;
    assert.equal((await summariseNotes(answering(json({ summary })), NOTES)).summary, summary);
  });
});

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CSS_FILE = path.join(__dirname, '..', 'public', 'css', 'app.css');

// Returns the innermost rules of a stylesheet as { selector, body }, in file order, without comments.
function rules(css) {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selector: match[1].trim(),
    body: match[2],
  }));
}

describe('app.css', () => {
  test('an element with the hidden attribute is never shown, whatever display its classes set', () => {
    const all = rules(fs.readFileSync(CSS_FILE, 'utf8'));
    const hidden = all.filter((rule) => rule.selector.split(',').map((part) => part.trim()).includes('[hidden]'));
    assert.equal(hidden.length, 1, 'one [hidden] rule');
    // Without !important, any class rule with display that comes later, or is more specific, shows a hidden element.
    assert.match(hidden[0].body, /display:\s*none\s*!important/);

    const rivals = all.filter((rule) => rule !== hidden[0] && /display:[^;]*!important/.test(rule.body));
    assert.deepEqual(rivals.map((rule) => rule.selector), [], 'no other rule sets display with !important');
  });
    test('R14 the header brand and the group card title links are at least --tap high', () => {
    const all = rules(fs.readFileSync(CSS_FILE, 'utf8'));
    for (const selector of ['.brand', '.card h3 a']) {
      const matching = all.filter((rule) => rule.selector.split(',').map((part) => part.trim()).includes(selector));
      assert.ok(matching.some((rule) => /min-height:\s*var\(--tap\)/.test(rule.body)), `${selector} has min-height: var(--tap)`);
    }
  });
});

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { missingVariables } = require('../src/config');

const DB = 'postgres://user:password@host/dbname';
const BASE = 'https://groups.example.invalid';
const SERVER = path.join(__dirname, '..', 'src', 'server.js');

describe('missingVariables', () => {
  test('outside production, DATABASE_URL is enough', () => {
    assert.deepEqual(missingVariables({ DATABASE_URL: DB }), []);
    assert.deepEqual(missingVariables({ NODE_ENV: 'development', DATABASE_URL: DB }), []);
  });

  test('outside production, a missing DATABASE_URL is named', () => {
    assert.deepEqual(missingVariables({ NODE_ENV: 'development', PUBLIC_BASE_URL: BASE }), ['DATABASE_URL']);
  });

  test('outside production, PUBLIC_BASE_URL is not required', () => {
    assert.deepEqual(missingVariables({ NODE_ENV: 'test', DATABASE_URL: DB }), []);
  });

  test('in production, DATABASE_URL and PUBLIC_BASE_URL together are enough', () => {
    assert.deepEqual(missingVariables({ NODE_ENV: 'production', DATABASE_URL: DB, PUBLIC_BASE_URL: BASE }), []);
  });

  test('in production, a missing PUBLIC_BASE_URL is named', () => {
    assert.deepEqual(missingVariables({ NODE_ENV: 'production', DATABASE_URL: DB }), ['PUBLIC_BASE_URL']);
  });

  test('in production with neither, both are named in order', () => {
    assert.deepEqual(missingVariables({ NODE_ENV: 'production' }), ['DATABASE_URL', 'PUBLIC_BASE_URL']);
  });

  test('an empty value counts as missing', () => {
    assert.deepEqual(missingVariables({ NODE_ENV: 'production', DATABASE_URL: '', PUBLIC_BASE_URL: '' }), ['DATABASE_URL', 'PUBLIC_BASE_URL']);
  });
});

describe('server startup', () => {
  test('exits with code 1 and one line naming each missing variable', () => {
    const result = spawnSync(process.execPath, [SERVER], {
      env: { PATH: process.env.PATH, NODE_ENV: 'production' },
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.equal(result.status, 1);
    assert.deepEqual(result.stderr.trim().split('\n'), [
      'Missing environment variable: DATABASE_URL',
      'Missing environment variable: PUBLIC_BASE_URL',
    ]);
  });
});

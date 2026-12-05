'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readJsonObject } = require('../json-store');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tch-json-store-'));
  return { dir, file: path.join(dir, 'servers.json'), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('returns an empty object only when the database file does not exist', () => {
  const f = fixture();
  try { assert.deepEqual(readJsonObject(f.file), {}); }
  finally { f.cleanup(); }
});

test('loads a valid object without changing its data', () => {
  const f = fixture();
  try {
    fs.writeFileSync(f.file, JSON.stringify({ serverA: { ownerId: 'user-a' } }));
    assert.deepEqual(readJsonObject(f.file), { serverA: { ownerId: 'user-a' } });
  } finally { f.cleanup(); }
});

test('fails closed on malformed JSON instead of silently returning an empty database', () => {
  const f = fixture();
  try {
    fs.writeFileSync(f.file, '{"serverA":');
    assert.throws(() => readJsonObject(f.file), { name: 'SyntaxError', message: /refusing to reset persisted data/ });
  } finally { f.cleanup(); }
});

test('rejects valid JSON values that are not database objects', () => {
  const f = fixture();
  try {
    for (const contents of ['null', '[]', '"servers"', '42', 'true']) {
      fs.writeFileSync(f.file, contents);
      assert.throws(() => readJsonObject(f.file), { name: 'TypeError', message: /Expected a JSON object/ });
    }
  } finally { f.cleanup(); }
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAuthStore } = require('../auth-store');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tch-auth-store-'));
}

test('missing auth files initialize as empty stores', () => {
  const dir = tempDir();
  try {
    assert.doesNotThrow(() => createAuthStore(dir));
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('malformed users store fails closed without replacing the file', () => {
  const dir = tempDir();
  const file = path.join(dir, 'users.json');
  fs.writeFileSync(file, '{"partial":');
  try {
    assert.throws(() => createAuthStore(dir), /corrupted auth store users\.json/);
    assert.equal(fs.readFileSync(file, 'utf8'), '{"partial":');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('array or scalar auth stores are rejected', () => {
  for (const content of ['[]', 'null', '42', '"users"']) {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'sessions.json'), content);
    try {
      assert.throws(() => createAuthStore(dir), /expected a JSON object/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('valid object stores load and sessions remain private on disk', async () => {
  const dir = tempDir();
  try {
    const store = createAuthStore(dir, { now: () => 1000 });
    const session = await store.register({ name: 'Titan', email: 'titan@example.com', password: 'correct-horse-123' });
    assert.equal(store.resolve(session.token).email, 'titan@example.com');
    const sessions = JSON.parse(fs.readFileSync(path.join(dir, 'sessions.json'), 'utf8'));
    assert.equal(Object.keys(sessions).length, 1);
    assert.equal(Object.values(sessions)[0].userId, session.user.id);
    assert.equal(fs.statSync(path.join(dir, 'users.json')).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.join(dir, 'sessions.json')).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

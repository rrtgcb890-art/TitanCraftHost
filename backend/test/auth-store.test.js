'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAuthStore } = require('../auth-store');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tch-auth-'));
  let now = 1_800_000_000_000;
  return { dir, store: createAuthStore(dir, { now: () => now }), advance: ms => { now += ms; } };
}

test('registers users with normalized unique email and returns a random session', async () => {
  const f = fixture();
  const result = await f.store.register({ name: 'Player One', email: 'PLAYER@example.com', password: 'a-strong-password' });
  assert.equal(result.user.email, 'player@example.com');
  assert.equal(result.user.name, 'Player One');
  assert.equal(f.store.resolve(result.token).id, result.user.id);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.dir, 'users.json')))[result.user.id].password, undefined);
  await assert.rejects(f.store.register({ name: 'Player Two', email: 'player@example.com', password: 'another-password' }), { status: 409 });
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('login verifies password and logout revokes the session', async () => {
  const f = fixture();
  await f.store.register({ name: 'Player', email: 'p@example.com', password: 'correct-horse' });
  const login = await f.store.login({ email: 'P@example.com', password: 'correct-horse' });
  assert.equal(f.store.resolve(login.token).email, 'p@example.com');
  await assert.rejects(f.store.login({ email: 'p@example.com', password: 'wrong-password' }), { status: 401 });
  f.store.revoke(login.token);
  assert.equal(f.store.resolve(login.token), null);
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('expires sessions after seven days', async () => {
  const f = fixture();
  const result = await f.store.register({ name: 'Player', email: 'p@example.com', password: 'correct-horse' });
  f.advance(7 * 24 * 60 * 60 * 1000 + 1);
  assert.equal(f.store.resolve(result.token), null);
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('rejects invalid registration fields', async () => {
  const f = fixture();
  await assert.rejects(f.store.register({ name: 'x', email: 'bad', password: '123' }), { status: 400 });
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('persists users and only a hash of session tokens across restarts', async () => {
  const f = fixture();
  const result = await f.store.register({ name: 'Player', email: 'persist@example.com', password: 'correct-horse' });
  const reopened = createAuthStore(f.dir, { now: () => 1_800_000_000_000 });
  assert.equal(reopened.resolve(result.token).id, result.user.id);
  const stored = fs.readFileSync(path.join(f.dir, 'sessions.json'), 'utf8');
  assert.equal(stored.includes(result.token), false);
  fs.rmSync(f.dir, { recursive: true, force: true });
});

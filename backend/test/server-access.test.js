'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { canAccessRecord, visibleRecords } = require('../server-access');

const records = {
  one: { id: 'one', ownerId: 'user-a' },
  two: { id: 'two', ownerId: 'user-b' },
  legacy: { id: 'legacy' }
};

test('a user sees only records with their exact owner ID', () => {
  assert.deepEqual(visibleRecords(records, { kind: 'user', userId: 'user-a' }).map(r => r.id), ['one']);
  assert.equal(canAccessRecord(records.two, { kind: 'user', userId: 'user-a' }), false);
});

test('unknown and legacy unowned records are hidden from users', () => {
  assert.deepEqual(visibleRecords(records, { kind: 'user', userId: 'new-user' }), []);
  assert.equal(canAccessRecord(records.legacy, { kind: 'user', userId: 'user-a' }), false);
});

test('trusted internal service can inspect all records for scheduler and gateway', () => {
  assert.deepEqual(visibleRecords(records, { kind: 'service' }).map(r => r.id), ['one', 'two', 'legacy']);
});

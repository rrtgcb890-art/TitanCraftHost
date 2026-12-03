'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { allocationError } = require('../resource-limits');
const limits = { maxServers: 10, maxServersPerUser: 2, maxTotalMemoryMb: 4096, maxMemoryPerUserMb: 2048 };
const records = {
  a: { ownerId: 'alice', memoryMb: 1024 },
  b: { ownerId: 'bob', memoryMb: 1024 }
};

test('enforces per-user server count and RAM reservations', () => {
  assert.match(allocationError({ ...records, c: { ownerId: 'alice', memoryMb: 512 } }, { kind: 'user', userId: 'alice' }, 512, limits), /server limit/);
  assert.match(allocationError({ a: { ownerId: 'alice', memoryMb: 2048 } }, { kind: 'user', userId: 'alice' }, 512, limits), /memory allocation/);
});

test('enforces host-wide server and RAM limits', () => {
  const full = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String(i), { ownerId: 'other', memoryMb: 128 }]));
  assert.match(allocationError(full, { kind: 'user', userId: 'alice' }, 512, limits), /server limit/);
  assert.match(allocationError({ a: { ownerId: 'other', memoryMb: 4096 } }, { kind: 'user', userId: 'alice' }, 512, limits), /Host memory/);
});

test("does not apply a customer quota to trusted internal service calls", () => {
  assert.equal(allocationError(records, { kind: 'service' }, 512, limits), null);
});

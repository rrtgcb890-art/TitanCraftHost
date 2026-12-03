'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { allocatePublicPort, parsePortRange } = require('../port-allocation');

test('uses a dedicated default public port range', () => {
  assert.deepEqual(parsePortRange(), { start: 25566, end: 25765 });
});

test('allocates the first free port and skips persisted and pending reservations', () => {
  const records = { one: { publicPort: 25566 }, two: { publicPort: 25568 } };
  const pending = new Map([['pending-a', { publicPort: 25567 }]]);
  assert.equal(allocatePublicPort(records, pending, 25566, 25570), 25569);
  assert.throws(() => allocatePublicPort(records, pending, 25566, 25568), error => error.code === 'PORT_RANGE_EXHAUSTED');
});

test('fails closed when the configured range is exhausted', () => {
  assert.throws(() => allocatePublicPort({ a: { publicPort: 25566 } }, new Map(), 25566, 25566), error => error.code === 'PORT_RANGE_EXHAUSTED');
});

test('rejects invalid or privileged port ranges', () => {
  assert.throws(() => parsePortRange('80', '90'), /1024 to 65535/);
  assert.throws(() => parsePortRange('3000', '2999'), /1024 to 65535/);
  assert.throws(() => parsePortRange('abc', '4000'), /1024 to 65535/);
});

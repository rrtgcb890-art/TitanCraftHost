'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseConfig, createRestartScheduler } = require('../restart-scheduler');

const token = 'test-only-secret-that-is-long-enough-123456';

test('defaults automatic restart interval to 12 hours', () => {
  const config = parseConfig({ API_TOKEN: token });
  assert.equal(config.restartAfterMs, 12 * 60 * 60 * 1000);
  assert.equal(config.intervalMs, 60000);
});

test('accepts a configured whole-hour interval', () => {
  assert.equal(parseConfig({ API_TOKEN: token, AUTO_RESTART_HOURS: '6' }).restartAfterMs, 6 * 60 * 60 * 1000);
});

test('rejects invalid restart intervals and weak tokens', () => {
  assert.throws(() => parseConfig({ API_TOKEN: token, AUTO_RESTART_HOURS: '0' }), /AUTO_RESTART_HOURS/);
  assert.throws(() => parseConfig({ API_TOKEN: token, AUTO_RESTART_HOURS: '12.5' }), /AUTO_RESTART_HOURS/);
  assert.throws(() => parseConfig({ API_TOKEN: 'short' }), /API_TOKEN/);
});

test('schedules active servers and restarts them after the interval', async () => {
  let current = 1000;
  const calls = [];
  const fakeFetch = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET' });
    return { ok: true, json: async () => ({ servers: [{ id: '0123456789ab', running: true }] }) };
  };
  const config = { apiBase: 'http://127.0.0.1:3000', token, intervalMs: 60000, restartAfterMs: 1000, retryMs: 300 };
  const scheduler = createRestartScheduler(config, { fetchImpl: fakeFetch, now: () => current, logger: { log() {}, error() {} } });
  await scheduler.tick();
  assert.equal(scheduler.nextRestart.get('0123456789ab'), 2000);
  current = 2001;
  await scheduler.tick();
  assert.deepEqual(calls.slice(2).map(call => call.method), ['POST', 'POST']);
  assert.equal(scheduler.nextRestart.get('0123456789ab'), 3001);
});

test('does not restart stopped servers', async () => {
  const calls = [];
  const fakeFetch = async (url, options = {}) => {
    calls.push(options.method || 'GET');
    return { ok: true, json: async () => ({ servers: [{ id: '0123456789ab', running: false }] }) };
  };
  const scheduler = createRestartScheduler({ apiBase: 'http://localhost', token, restartAfterMs: 1000, retryMs: 100 }, { fetchImpl: fakeFetch, logger: { log() {}, error() {} } });
  await scheduler.tick();
  assert.deepEqual(calls, ['GET']);
  assert.equal(scheduler.nextRestart.size, 0);
});

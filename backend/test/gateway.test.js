'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseConfig, readyPattern, validId } = require('../gateway');

const token = 'test-only-secret-that-is-long-enough-123456';

test('accepts valid configured Java and Bedrock server IDs', () => {
  const config = parseConfig({
    API_TOKEN: token,
    JAVA_DEFAULT_SERVER_ID: '0123456789ab',
    BEDROCK_DEFAULT_SERVER_ID: 'abcdef012345'
  });
  assert.equal(config.javaId, '0123456789ab');
  assert.equal(config.bedrockId, 'abcdef012345');
  assert.equal(config.javaPort, 25565);
  assert.equal(config.bedrockPort, 19132);
});

test('rejects missing or weak API secrets', () => {
  assert.throws(() => parseConfig({ JAVA_DEFAULT_SERVER_ID: '0123456789ab' }), /API_TOKEN/);
  assert.throws(() => parseConfig({ API_TOKEN: 'short', JAVA_DEFAULT_SERVER_ID: '0123456789ab' }), /API_TOKEN/);
});

test('requires at least one configured default server', () => {
  assert.throws(() => parseConfig({ API_TOKEN: token }), /JAVA_DEFAULT_SERVER_ID/);
});

test('validates server IDs and custom ports', () => {
  assert.equal(validId.test('0123456789ab'), true);
  assert.equal(validId.test('not-a-server'), false);
  assert.throws(() => parseConfig({
    API_TOKEN: token,
    JAVA_DEFAULT_SERVER_ID: '0123456789ab',
    JAVA_GATEWAY_PORT: '70000'
  }), /valid TCP\/UDP port/);
});

test('uses edition-specific readiness markers', () => {
  assert.equal(readyPattern('Java').test('Done (12.345s)! For help, type "help"'), true);
  assert.equal(readyPattern('Bedrock').test('Server started.'), true);
  assert.equal(readyPattern('Bedrock').test('Starting server...'), false);
});
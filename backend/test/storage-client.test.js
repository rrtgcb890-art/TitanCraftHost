import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { provisionWorld } = require('../storage-client');

async function withStorageAgent(t, statusCode, responseBody) {
  const root = await mkdtemp(path.join(tmpdir(), 'tch-storage-client-'));
  const socketPath = path.join(root, 'storage.sock');
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      res.writeHead(statusCode, { 'content-type': 'application/json' });
      res.end(JSON.stringify(responseBody));
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });
  const previous = process.env.STORAGE_AGENT_SOCKET;
  process.env.STORAGE_AGENT_SOCKET = socketPath;
  t.after(async () => {
    if (previous === undefined) delete process.env.STORAGE_AGENT_SOCKET;
    else process.env.STORAGE_AGENT_SOCKET = previous;
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
}

test('exports provisionWorld and sends quota requests to the storage agent', async t => {
  await withStorageAgent(t, 201, { path: '/srv/titancrafthost/worlds/0123456789ab' });
  const result = await provisionWorld('0123456789ab', 5);
  assert.equal(result.path, '/srv/titancrafthost/worlds/0123456789ab');
});

test('rejects storage-agent failures instead of silently provisioning without a quota', async t => {
  await withStorageAgent(t, 503, { error: 'quota service unavailable' });
  await assert.rejects(provisionWorld('0123456789ab', 5), /quota service unavailable/);
});

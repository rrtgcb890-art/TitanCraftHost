'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const dgram = require('node:dgram');
const http = require('node:http');
const { parseConfig, readyPattern, routeForServer, validId, createGateway } = require('../gateway');
const token = 'test-only-secret-that-is-long-enough-123456';
function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.removeListener('error', reject); resolve(server.address().port); });
  });
}
function closeServer(server) {
  return new Promise(resolve => { if (!server || !server.listening) return resolve(); server.close(resolve); });
}
async function freeTcpPort() { const s = net.createServer(); const p = await listen(s); await closeServer(s); return p; }
function freeUdpPort() {
  return new Promise((resolve, reject) => {
    const s = dgram.createSocket('udp4'); s.once('error', reject);
    s.bind(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function sendTcp(port, value) {
  return new Promise((resolve, reject) => {
    const c = net.createConnection({ host: '127.0.0.1', port });
    const timer = setTimeout(() => { c.destroy(); reject(new Error('TCP response timeout')); }, 8000);
    c.once('error', e => { clearTimeout(timer); reject(e); });
    c.once('connect', () => c.write(value));
    c.once('data', data => { clearTimeout(timer); c.end(); resolve(data.toString()); });
  });
}
function sendUdp(port, value) {
  return new Promise((resolve, reject) => {
    const c = dgram.createSocket('udp4');
    const timer = setTimeout(() => { c.close(); reject(new Error('UDP response timeout')); }, 8000);
    c.once('error', e => { clearTimeout(timer); try { c.close(); } catch {} reject(e); });
    c.once('message', data => { clearTimeout(timer); c.close(); resolve(data.toString()); });
    c.send(Buffer.from(value), port, '127.0.0.1');
  });
}
test('accepts dynamic per-server gateway configuration', () => {
  const c = parseConfig({ API_TOKEN: token });
  assert.equal(c.publicPortStart, 25566); assert.equal(c.publicPortEnd, 25765); assert.equal(c.bindIp, '0.0.0.0'); assert.equal(c.refreshMs, 5000);
});
test('rejects missing or weak secrets and invalid public ranges', () => {
  assert.throws(() => parseConfig({}), /API_TOKEN/);
  assert.throws(() => parseConfig({ API_TOKEN: 'short' }), /API_TOKEN/);
  assert.throws(() => parseConfig({ API_TOKEN: token, PUBLIC_PORT_RANGE_START: '27000', PUBLIC_PORT_RANGE_END: '26000' }), /range|port/i);
});
test('keeps API and health ports outside the allocated game range', () => {
  assert.throws(() => parseConfig({ API_TOKEN: token, PUBLIC_PORT_RANGE_START: '3000', PUBLIC_PORT_RANGE_END: '3100' }), /API host port 3000/);
  assert.throws(() => parseConfig({ API_TOKEN: token, PUBLIC_PORT_RANGE_START: '3002', PUBLIC_PORT_RANGE_END: '3100', GATEWAY_HEALTH_PORT: '3050' }), /outside the public game port range/);
});
test('rejects non-IPv4 public bind addresses', () => {
  assert.throws(() => parseConfig({ API_TOKEN: token, PUBLIC_PORT_BIND_IP: 'not-an-ip' }), /valid IPv4 address/);
  assert.throws(() => parseConfig({ API_TOKEN: token, PUBLIC_PORT_BIND_IP: '::1' }), /valid IPv4 address/);
});
test('validates IDs and edition readiness markers', () => {
  assert.equal(validId.test('0123456789ab'), true); assert.equal(validId.test('bad'), false);
  assert.equal(readyPattern('Java').test('Done (12.3s)!'), true);
  assert.equal(readyPattern('Bedrock').test('Server started.'), true);
  assert.equal(readyPattern('Bedrock').test('Starting server...'), false);
});
test('only routes valid records within configured range', () => {
  const c = parseConfig({ API_TOKEN: token });
  assert.deepEqual(routeForServer({ id: '0123456789ab', edition: 'Java', connectAddress: { port: 25566 } }, c), { id: '0123456789ab', edition: 'Java', port: 25566 });
  assert.equal(routeForServer({ id: 'bad', edition: 'Java', publicPort: 25566 }, c), null);
  assert.equal(routeForServer({ id: '0123456789ab', edition: 'Bedrock', publicPort: 25565 }, c), null);
});
test('wakes and forwards Java TCP and Bedrock UDP traffic on per-server ports', async t => {
  const jp = await freeTcpPort();
  let bp = await freeUdpPort(); while (bp === jp) bp = await freeUdpPort();
  const low = Math.min(jp, bp), high = Math.max(jp, bp);
  let hp = await freeTcpPort(); while (hp >= low && hp <= high) hp = await freeTcpPort();
  const javaBackend = net.createServer(s => s.pipe(s)), jBackendPort = await listen(javaBackend);
  const bedrockBackend = dgram.createSocket('udp4');
  bedrockBackend.on('message', (packet, remote) => bedrockBackend.send(packet, remote.port, remote.address));
  const bBackendPort = await new Promise((resolve, reject) => {
    bedrockBackend.once('error', reject); bedrockBackend.bind(0, '127.0.0.1', () => resolve(bedrockBackend.address().port));
  });
  const servers = [
    { id: '0123456789ab', edition: 'Java', connectAddress: { port: jp }, running: false, address: null },
    { id: 'abcdef012345', edition: 'Bedrock', connectAddress: { port: bp }, running: false, address: null }
  ];
  const starts = new Map();
  const apiServer = http.createServer((req, res) => {
    const id = req.url.split('/')[3];
    if (req.method === 'GET' && req.url === '/api/servers') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ servers }));
    if (req.method === 'POST' && req.url.endsWith('/start')) {
      const s = servers.find(x => x.id === id); if (!s) return res.writeHead(404).end();
      s.running = true; s.address = { host: '127.0.0.1', port: s.edition === 'Java' ? jBackendPort : bBackendPort };
      starts.set(id, (starts.get(id) || 0) + 1); return res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    }
    if (req.method === 'GET' && req.url.endsWith('/logs')) {
      const s = servers.find(x => x.id === id);
      return res.writeHead(200, { 'content-type': 'text/plain' }).end(s?.edition === 'Java' ? 'Done (1.0s)!' : 'Server started.');
    }
    res.writeHead(404).end();
  });
  const apiPort = await listen(apiServer);
  const config = parseConfig({
    API_TOKEN: token, API_BASE_URL: 'http://127.0.0.1:' + apiPort,
    PUBLIC_PORT_RANGE_START: String(low), PUBLIC_PORT_RANGE_END: String(high),
    GATEWAY_HEALTH_PORT: String(hp), GATEWAY_REFRESH_MS: '60000', WAKE_POLL_MS: '20', WAKE_TIMEOUT_MS: '3000'
  });
  const gateway = createGateway(config, { internalPorts: { Java: jBackendPort, Bedrock: bBackendPort } });
  t.after(async () => { await gateway.stop(); await closeServer(apiServer); await closeServer(javaBackend); try { bedrockBackend.close(); } catch {} });
  await gateway.start();
  const [jr1, jr2, br] = await Promise.all([sendTcp(jp, 'java-packet'), sendTcp(jp, 'java-packet-2'), sendUdp(bp, 'bedrock-packet')]);
  assert.equal(jr1, 'java-packet'); assert.equal(jr2, 'java-packet-2'); assert.equal(br, 'bedrock-packet');
  assert.equal(starts.get('0123456789ab'), 1); assert.equal(starts.get('abcdef012345'), 1);
});

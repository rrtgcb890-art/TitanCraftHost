'use strict';
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const Docker = require('dockerode');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { createAuthStore } = require('./auth-store');
const { canAccessRecord, visibleRecords } = require('./server-access');
const { allocationError } = require('./resource-limits');
const { allocatePublicPort, parsePortRange } = require('./port-allocation');
const { provisionWorld } = require('./storage-client');

const app = express();
const docker = new Docker({ socketPath: '/var/run/docker.sock' });
const PORT = Number(process.env.PORT || 3000);
const TOKEN = process.env.API_TOKEN || '';
const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
const DB = path.join(DATA_DIR, 'servers.json');
const MAX_SERVERS = Math.max(1, Math.min(100, Number(process.env.MAX_SERVERS || 20)));
const MAX_SERVERS_PER_USER = Math.max(1, Math.min(10, Number(process.env.MAX_SERVERS_PER_USER || 2)));
const MAX_TOTAL_MEMORY_MB = Math.max(512, Math.min(65536, Number(process.env.MAX_TOTAL_MEMORY_MB || 2048)));
const MAX_MEMORY_PER_USER_MB = Math.max(512, Math.min(32768, Number(process.env.MAX_MEMORY_PER_USER_MB || 2048)));
const authStore = createAuthStore(DATA_DIR);
const MAX_MEMORY_MB = Math.max(512, Math.min(8192, Number(process.env.MAX_MEMORY_MB || 2048)));
const MAX_SERVER_DISK_GB = Math.max(1, Math.min(100, Number(process.env.MAX_SERVER_DISK_GB || 32)));
const DEFAULT_SERVER_DISK_GB = Math.max(1, Math.min(MAX_SERVER_DISK_GB, Number(process.env.DEFAULT_SERVER_DISK_GB || 5)));
const PUBLIC_PORT_RANGE = parsePortRange(process.env.PUBLIC_PORT_RANGE_START, process.env.PUBLIC_PORT_RANGE_END);
const PUBLIC_GAME_HOST = (process.env.PUBLIC_GAME_HOST || '').trim();
const WORLD_ROOT = process.env.WORLD_ROOT || '/srv/titancrafthost/worlds';
const ORIGINS = (process.env.CORS_ORIGIN || '').split(',').map(x => x.trim()).filter(Boolean);

if (TOKEN.length < 32 || TOKEN.includes('REPLACE_WITH')) {
  console.error('Set API_TOKEN to a random secret of at least 32 characters. Refusing to start.');
  process.exit(1);
}
fs.mkdirSync(DATA_DIR, { recursive: true });
function readDb() {
  try { return JSON.parse(fs.readFileSync(DB, 'utf8')); }
  catch { return {}; }
}
let records = readDb();
const pendingReservations = new Map();
function writeDb() {
  const tmp = DB + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(records, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, DB);
}
const safeId = /^[a-f0-9]{12}$/;
const validName = /^[a-zA-Z0-9][a-zA-Z0-9 _-]{1,23}$/;
const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin(origin, cb) {
  if (!origin || ORIGINS.includes(origin)) return cb(null, true);
  return cb(new Error('Origin not allowed'));
}}));
app.use(express.json({ limit: '16kb' }));
app.use(rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false }));
app.get('/health', (req, res) => res.json({ ok: true, service: 'TitanCraftHost API', mode: 'multi-user-beta' }));
app.get('/api/limits', (req, res) => res.json({ minMemoryMb: 512, maxMemoryMb: MAX_MEMORY_MB, minDiskGb: 1, maxDiskGb: MAX_SERVER_DISK_GB }));
const MIN_FREE_DISK_GB = Math.max(1, Number(process.env.MIN_FREE_DISK_GB || 5));
app.get('/health/ready', asyncRoute(async (req, res) => {
  let dockerReady = false;
  let dataDiskReady = false;
  try { await docker.ping(); dockerReady = true; } catch (_) {}
  try {
    const stats = fs.statfsSync(DATA_DIR);
    dataDiskReady = (stats.bavail * stats.bsize) >= MIN_FREE_DISK_GB * 1024 ** 3;
  } catch (_) {}
  const ready = dockerReady && dataDiskReady;
  res.status(ready ? 200 : 503).json({ ok: ready, checks: { docker: dockerReady, dataDisk: dataDiskReady } });
}));
const authRateLimit = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false });
function bearer(req) { return (req.get('authorization') || '').match(/^Bearer\s+(.+)$/i)?.[1] || ''; }
function safeEqual(a, b) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
app.post('/api/auth/register', authRateLimit, asyncRoute(async (req, res) => {
  if (process.env.ALLOW_REGISTRATION !== 'true') return res.status(403).json({ error: 'Account registration is disabled on this host.' });
  try { res.status(201).json(await authStore.register(req.body || {})); }
  catch (error) { res.status(error.status || 400).json({ error: error.message }); }
}));
app.post('/api/auth/login', authRateLimit, asyncRoute(async (req, res) => {
  try { res.json(await authStore.login(req.body || {})); }
  catch (error) { res.status(error.status || 401).json({ error: error.message }); }
}));
app.use((req, res, next) => {
  const supplied = bearer(req);
  if (safeEqual(supplied, TOKEN)) { req.auth = { kind: 'service' }; return next(); }
  const user = authStore.resolve(supplied);
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  req.auth = { kind: 'user', userId: user.id, user };
  next();
});
app.get('/api/auth/me', (req, res) => {
  if (req.auth.kind !== 'user') return res.status(401).json({ error: 'User session required.' });
  res.json({ user: req.auth.user });
});
app.post('/api/auth/logout', (req, res) => {
  if (req.auth.kind === 'user') authStore.revoke(bearer(req));
  res.json({ ok: true });
});

function publicRecord(r, inspect, includeInternalAddress = false) {
  return {
    id: r.id, name: r.name, edition: r.edition, version: r.version,
    software: r.software, memoryMb: r.memoryMb || null, diskGb: r.diskGb || null, createdAt: r.createdAt,
    status: inspect?.State?.Status || 'unknown',
    running: Boolean(inspect?.State?.Running),
    address: includeInternalAddress && inspect?.NetworkSettings ? portsFor(r, inspect.NetworkSettings) : null,
    connectAddress: Number.isInteger(r.publicPort) ? { host: PUBLIC_GAME_HOST || null, port: r.publicPort, protocol: r.edition === 'Bedrock' ? 'UDP' : 'TCP' } : null
  };
}
function portsFor(r, networkSettings) {
  const expectedPort = r.edition === 'Bedrock' ? 19132 : 25565;
  const protocol = r.edition === 'Bedrock' ? 'UDP' : 'TCP';
  const networks = Object.values(networkSettings?.Networks || {});
  const network = networks.find(item => item && net.isIPv4(String(item.IPAddress || '')));
  const host = network?.IPAddress || networkSettings?.IPAddress || '';
  return net.isIPv4(String(host)) ? { host, port: expectedPort, protocol } : null;
}
async function inspectRecord(r) {
  try { return await docker.getContainer(r.containerId).inspect(); }
  catch (e) { if (e.statusCode === 404) return null; throw e; }
}
async function getRecord(id, req) {
  if (!safeId.test(id) || !records[id]) return null;
  const record = records[id];
  if (!canAccessRecord(record, req.auth)) return null;
  return record;
}
app.get('/api/servers', asyncRoute(async (req, res) => {
  const out = [];
  for (const r of visibleRecords(records, req.auth)) out.push(publicRecord(r, await inspectRecord(r), req.auth.kind === 'service'));
  res.json({ servers: out });
}));
app.post('/api/servers', asyncRoute(async (req, res) => {
  const { name, edition, version, software, memoryMb } = req.body || {};
  const diskGb = Number(req.body?.diskGb || DEFAULT_SERVER_DISK_GB);
  if (!Number.isInteger(diskGb) || diskGb < 1 || diskGb > MAX_SERVER_DISK_GB) return res.status(400).json({ error: 'Disk quota must be 1–' + MAX_SERVER_DISK_GB + ' GB on this host.' });
  if (!validName.test(String(name || ''))) return res.status(400).json({ error: 'Name must be 2–24 letters, numbers, spaces, _ or -.' });
  if (!['Java', 'Bedrock'].includes(edition)) return res.status(400).json({ error: 'Edition must be Java or Bedrock.' });
  if (!/^(latest|[0-9]+\.[0-9]+(?:\.[0-9]+)?)$/.test(String(version || ''))) return res.status(400).json({ error: 'Invalid version format.' });
  if (edition === 'Bedrock' && software && software !== 'Vanilla') return res.status(400).json({ error: 'Bedrock currently supports Vanilla only.' });
  if (edition === 'Java' && !['Vanilla','Paper','Purpur','Fabric','Forge'].includes(software || 'Paper')) return res.status(400).json({ error: 'Unsupported Java software.' });
  const ram = Number(memoryMb || 1024);
  if (!Number.isInteger(ram) || ram < 512 || ram > MAX_MEMORY_MB) return res.status(400).json({ error: 'RAM must be 512–' + MAX_MEMORY_MB + ' MB on this host.' });
  const allocationRecords = Object.assign({}, records, Object.fromEntries(pendingReservations));
  const limitError = allocationError(allocationRecords, req.auth, ram, {
    maxServers: MAX_SERVERS,
    maxServersPerUser: MAX_SERVERS_PER_USER,
    maxTotalMemoryMb: MAX_TOTAL_MEMORY_MB,
    maxMemoryPerUserMb: MAX_MEMORY_PER_USER_MB
  });
  if (limitError) return res.status(429).json({ error: limitError });
  let publicPort;
  try { publicPort = allocatePublicPort(records, pendingReservations, PUBLIC_PORT_RANGE.start, PUBLIC_PORT_RANGE.end); }
  catch (error) { return res.status(503).json({ error: 'No public game ports are available on this host. Please contact the host administrator.' }); }
  const reservationId = 'pending-' + crypto.randomBytes(6).toString('hex');
  pendingReservations.set(reservationId, { ownerId: req.auth.kind === 'user' ? req.auth.userId : null, memoryMb: ram, publicPort });
  try {
    const id = crypto.randomBytes(6).toString('hex');
    const image = edition === 'Bedrock' ? 'itzg/minecraft-bedrock-server:latest' : 'itzg/minecraft-server:latest';
    const containerName = 'tch-' + id;
    const portKey = edition === 'Bedrock' ? '19132/udp' : '25565/tcp';
    const env = edition === 'Bedrock'
      ? ['EULA=TRUE', 'VERSION=' + version, 'SERVER_NAME=' + name]
      : ['EULA=TRUE', 'VERSION=' + version, 'TYPE=' + (software || 'PAPER'), 'MEMORY=' + Math.max(512, ram - 256) + 'M', 'ENABLE_RCON=true', 'RCON_PASSWORD=' + crypto.randomBytes(24).toString('hex')];
    let world;
    try { world = await provisionWorld(id, diskGb); }
    catch (error) { pendingReservations.delete(reservationId); return res.status(503).json({ error: 'This host cannot safely provision a disk quota. No server was created.' }); }
    const container = await docker.createContainer({
      Image: image, name: containerName, Env: env,
      ExposedPorts: { [portKey]: {} },
      HostConfig: {
        Memory: ram * 1024 * 1024,
        MemorySwap: ram * 1024 * 1024,
        NanoCpus: 1_000_000_000,
        PidsLimit: 256,
        RestartPolicy: { Name: 'unless-stopped' },
        Binds: [world.path + ':/data'],
        SecurityOpt: ['no-new-privileges:true'],
        CapDrop: ['ALL']
      },
      Labels: { 'app.titancrafthost.managed': 'true', 'app.titancrafthost.id': id }
    });
    const record = { id, ownerId: req.auth.kind === 'user' ? req.auth.userId : null, name, edition, version, software: software || (edition === 'Java' ? 'Paper' : 'Vanilla'), memoryMb: ram, diskGb, publicPort, worldPath: world.path, containerId: container.id, createdAt: new Date().toISOString() };
    records[id] = record;
    writeDb();
    pendingReservations.delete(reservationId);
    await container.start();
    const inspect = await container.inspect();
    res.status(201).json({ server: publicRecord(record, inspect, req.auth.kind === 'service'), note: 'First startup downloads the selected server software; allow a few minutes.' });
  } catch (error) {
    pendingReservations.delete(reservationId);
    throw error;
  }
}));
app.post('/api/servers/:id/start', asyncRoute(async (req, res) => {
  const r = await getRecord(req.params.id, req); if (!r) return res.sendStatus(404);
  const c = docker.getContainer(r.containerId);
  try { await c.start(); } catch (e) { if (e.statusCode !== 304) throw e; }
  res.json({ server: publicRecord(r, await c.inspect(), req.auth.kind === 'service') });
}));
app.post('/api/servers/:id/stop', asyncRoute(async (req, res) => {
  const r = await getRecord(req.params.id, req); if (!r) return res.sendStatus(404);
  const c = docker.getContainer(r.containerId);
  try { await c.stop({ t: 20 }); } catch (e) { if (e.statusCode !== 304) throw e; }
  res.json({ server: publicRecord(r, await c.inspect(), req.auth.kind === 'service') });
}));
app.get('/api/servers/:id/logs', asyncRoute(async (req, res) => {
  const r = await getRecord(req.params.id, req); if (!r) return res.sendStatus(404);
  const c = docker.getContainer(r.containerId);
  const logs = await c.logs({ stdout: true, stderr: true, tail: 150, timestamps: true });
  res.type('text/plain').send(logs.toString('utf8').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').slice(-30000));
}));
app.post('/api/servers/:id/command', asyncRoute(async (req, res) => {
  const r = await getRecord(req.params.id, req);
  if (!r) return res.sendStatus(404);
  if (r.edition !== 'Java') return res.status(400).json({ error: 'RCON commands are currently Java-only.' });
  const command = String(req.body?.command || '').trim();
  if (!command || command.length > 160 || /[\r\n\x00]/.test(command) || /^(stop|op\s|deop\s|whitelist\s+off)/i.test(command)) return res.status(400).json({ error: 'Command is empty, too long, or restricted.' });
  const c = docker.getContainer(r.containerId);
  const exec = await c.exec({ Cmd: ['rcon-cli', command], AttachStdout: true, AttachStderr: true, Tty: false });
  const stream = await exec.start({ hijack: true, stdin: false });
  let output = '';
  stream.on('data', chunk => { output += chunk.toString('utf8'); });
  await new Promise((resolve, reject) => { stream.on('end', resolve); stream.on('error', reject); setTimeout(resolve, 5000); });
  res.json({ output: output.slice(0, 5000) });
}));
app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(500).json({ error: 'Backend operation failed. Check host logs.' });
});
app.listen(PORT, '0.0.0.0', () => console.log('TitanCraftHost API listening on ' + PORT));
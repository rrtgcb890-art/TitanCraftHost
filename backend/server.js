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

const app = express();
const docker = new Docker({ socketPath: '/var/run/docker.sock' });
const PORT = Number(process.env.PORT || 3000);
const TOKEN = process.env.API_TOKEN || '';
const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
const DB = path.join(DATA_DIR, 'servers.json');
const MAX_SERVERS = Math.max(1, Math.min(10, Number(process.env.MAX_SERVERS || 2)));
const MAX_MEMORY_MB = Math.max(512, Math.min(8192, Number(process.env.MAX_MEMORY_MB || 2048)));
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
app.get('/health', (req, res) => res.json({ ok: true, service: 'TitanCraftHost API', mode: 'single-owner-beta' }));
app.use((req, res, next) => {
  const supplied = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(supplied), b = Buffer.from(TOKEN);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Unauthorized' });
  next();
});

function publicRecord(r, inspect) {
  return {
    id: r.id, name: r.name, edition: r.edition, version: r.version,
    software: r.software, createdAt: r.createdAt,
    status: inspect?.State?.Status || 'unknown',
    running: Boolean(inspect?.State?.Running),
    address: inspect?.NetworkSettings?.Ports ? portsFor(r, inspect.NetworkSettings.Ports) : null
  };
}
function portsFor(r, ports) {
  const key = r.edition === 'Bedrock' ? '19132/udp' : '25565/tcp';
  const binding = ports[key]?.[0];
  if (!binding) return null;
  return { host: '127.0.0.1', port: Number(binding.HostPort), protocol: r.edition === 'Bedrock' ? 'UDP' : 'TCP' };
}
async function inspectRecord(r) {
  try { return await docker.getContainer(r.containerId).inspect(); }
  catch (e) { if (e.statusCode === 404) return null; throw e; }
}
async function getRecord(id) {
  if (!safeId.test(id) || !records[id]) return null;
  return records[id];
}
app.get('/api/servers', asyncRoute(async (req, res) => {
  const out = [];
  for (const r of Object.values(records)) out.push(publicRecord(r, await inspectRecord(r)));
  res.json({ servers: out });
}));
app.post('/api/servers', asyncRoute(async (req, res) => {
  const { name, edition, version, software, memoryMb } = req.body || {};
  if (!validName.test(String(name || ''))) return res.status(400).json({ error: 'Name must be 2–24 letters, numbers, spaces, _ or -.' });
  if (!['Java', 'Bedrock'].includes(edition)) return res.status(400).json({ error: 'Edition must be Java or Bedrock.' });
  if (!/^(latest|[0-9]+\.[0-9]+(?:\.[0-9]+)?)$/.test(String(version || ''))) return res.status(400).json({ error: 'Invalid version format.' });
  if (edition === 'Bedrock' && software && software !== 'Vanilla') return res.status(400).json({ error: 'Bedrock currently supports Vanilla only.' });
  if (edition === 'Java' && !['Vanilla','Paper','Purpur','Fabric','Forge'].includes(software || 'Paper')) return res.status(400).json({ error: 'Unsupported Java software.' });
  if (Object.keys(records).length >= MAX_SERVERS) return res.status(429).json({ error: 'Host server limit reached.' });
  const ram = Number(memoryMb || 1024);
  if (!Number.isInteger(ram) || ram < 512 || ram > MAX_MEMORY_MB) return res.status(400).json({ error: 'RAM must be 512–' + MAX_MEMORY_MB + ' MB on this host.' });
  const id = crypto.randomBytes(6).toString('hex');
  const image = edition === 'Bedrock' ? 'itzg/minecraft-bedrock-server:latest' : 'itzg/minecraft-server:latest';
  const containerName = 'tch-' + id;
  const portKey = edition === 'Bedrock' ? '19132/udp' : '25565/tcp';
  const env = edition === 'Bedrock'
    ? ['EULA=TRUE', 'VERSION=' + version, 'SERVER_NAME=' + name]
    : ['EULA=TRUE', 'VERSION=' + version, 'TYPE=' + (software || 'PAPER'), 'MEMORY=' + Math.max(512, ram - 256) + 'M', 'ENABLE_RCON=true', 'RCON_PASSWORD=' + crypto.randomBytes(24).toString('hex')];
  const binds = [{ HostIp: '127.0.0.1', HostPort: '0' }];
  const container = await docker.createContainer({
    Image: image, name: containerName, Env: env,
    ExposedPorts: { [portKey]: {} },
    HostConfig: {
      PortBindings: { [portKey]: binds },
      Memory: ram * 1024 * 1024,
      NanoCpus: 1_000_000_000,
      RestartPolicy: { Name: 'unless-stopped' },
      Binds: ['titancrafthost-world-' + id + ':/data'],
      SecurityOpt: ['no-new-privileges:true'],
      CapDrop: ['ALL']
    },
    Labels: { 'app.titancrafthost.managed': 'true', 'app.titancrafthost.id': id }
  });
  const record = { id, name, edition, version, software: software || (edition === 'Java' ? 'Paper' : 'Vanilla'), memoryMb: ram, containerId: container.id, createdAt: new Date().toISOString() };
  records[id] = record;
  writeDb();
  await container.start();
  const inspect = await container.inspect();
  res.status(201).json({ server: publicRecord(record, inspect), note: 'First startup downloads the selected server software; allow a few minutes.' });
}));
app.post('/api/servers/:id/start', asyncRoute(async (req, res) => {
  const r = await getRecord(req.params.id); if (!r) return res.sendStatus(404);
  const c = docker.getContainer(r.containerId);
  try { await c.start(); } catch (e) { if (e.statusCode !== 304) throw e; }
  res.json({ server: publicRecord(r, await c.inspect()) });
}));
app.post('/api/servers/:id/stop', asyncRoute(async (req, res) => {
  const r = await getRecord(req.params.id); if (!r) return res.sendStatus(404);
  const c = docker.getContainer(r.containerId);
  try { await c.stop({ t: 20 }); } catch (e) { if (e.statusCode !== 304) throw e; }
  res.json({ server: publicRecord(r, await c.inspect()) });
}));
app.get('/api/servers/:id/logs', asyncRoute(async (req, res) => {
  const r = await getRecord(req.params.id); if (!r) return res.sendStatus(404);
  const c = docker.getContainer(r.containerId);
  const logs = await c.logs({ stdout: true, stderr: true, tail: 150, timestamps: true });
  res.type('text/plain').send(logs.toString('utf8').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').slice(-30000));
}));
app.post('/api/servers/:id/command', asyncRoute(async (req, res) => {
  const r = await getRecord(req.params.id);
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
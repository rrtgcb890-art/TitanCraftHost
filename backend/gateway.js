'use strict';
const net = require('node:net');
const dgram = require('node:dgram');
const http = require('node:http');
const { parsePortRange } = require('./port-allocation');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const validId = /^[a-f0-9]{12}$/;

function positive(value, fallback, name, max = 3600000) {
  const n = Number(value || fallback);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(name + ' must be a positive integer no greater than ' + max + '.');
  return n;
}
function parseConfig(env = process.env) {
  const token = env.API_TOKEN || '';
  if (token.length < 32 || token.includes('REPLACE_WITH')) throw new Error('Gateway requires the same private API_TOKEN as the backend.');
  const range = parsePortRange(env.PUBLIC_PORT_RANGE_START, env.PUBLIC_PORT_RANGE_END);
  const bindIp = env.PUBLIC_PORT_BIND_IP || '0.0.0.0';
  if (!net.isIPv4(bindIp)) throw new Error('PUBLIC_PORT_BIND_IP must be a valid IPv4 address.');
  if (3000 >= range.start && 3000 <= range.end) throw new Error('The public game port range must not include the API host port 3000.');
  const healthPort = positive(env.GATEWAY_HEALTH_PORT, 3001, 'GATEWAY_HEALTH_PORT', 65535);
  if (healthPort >= range.start && healthPort <= range.end) throw new Error('GATEWAY_HEALTH_PORT must be outside the public game port range.');
  return {
    apiBase: (env.API_BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, ''), token,
    publicPortStart: range.start, publicPortEnd: range.end, bindIp, healthPort,
    refreshMs: positive(env.GATEWAY_REFRESH_MS, 5000, 'GATEWAY_REFRESH_MS', 60000),
    readyTimeoutMs: positive(env.WAKE_TIMEOUT_MS, 180000, 'WAKE_TIMEOUT_MS', 600000),
    wakeCooldownMs: positive(env.WAKE_COOLDOWN_MS, 30000, 'WAKE_COOLDOWN_MS', 600000),
    pollMs: positive(env.WAKE_POLL_MS, 2500, 'WAKE_POLL_MS', 30000),
    tcpClientLimit: positive(env.MAX_PENDING_JAVA_CLIENTS, 128, 'MAX_PENDING_JAVA_CLIENTS', 4096),
    udpClientLimit: positive(env.MAX_BEDROCK_CLIENTS, 2048, 'MAX_BEDROCK_CLIENTS', 10000),
    udpIdleMs: positive(env.BEDROCK_SESSION_IDLE_MS, 300000, 'BEDROCK_SESSION_IDLE_MS'),
    maxQueuedPackets: positive(env.MAX_QUEUED_BEDROCK_PACKETS, 16, 'MAX_QUEUED_BEDROCK_PACKETS', 64),
    maxWakeJobs: positive(env.MAX_CONCURRENT_WAKE_JOBS, 20, 'MAX_CONCURRENT_WAKE_JOBS', 100)
  };
}
function readyPattern(edition) {
  return edition === 'Java' ? /Done \([\d.]+s\)!/i : /Server started\.|IPv4 supported,\s*port:?\s*19132/i;
}
function routeForServer(server, config) {
  if (!server || !validId.test(String(server.id || '')) || !['Java', 'Bedrock'].includes(server.edition)) return null;
  const port = Number(server.publicPort ?? server.connectAddress?.port);
  if (!Number.isInteger(port) || port < config.publicPortStart || port > config.publicPortEnd) return null;
  return { id: server.id, edition: server.edition, port };
}
function probeTcp(host, port, timeout = 1500) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    const done = value => { socket.destroy(); resolve(value); };
    socket.setTimeout(timeout);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

function createGateway(config, dependencies = {}) {
  const fetchImpl = dependencies.fetch || fetch;
  const internalPorts = dependencies.internalPorts || { Java: 25565, Bedrock: 19132 };
  const routes = new Map(), wakeJobs = new Map(), lastWakeAt = new Map();
  let pendingJava = 0, refreshTimer, healthServer, stopped = false, refreshing = false;

  async function api(path, options = {}) {
    const response = await fetchImpl(config.apiBase + path, {
      ...options,
      headers: { Authorization: 'Bearer ' + config.token, ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error('Backend returned HTTP ' + response.status);
    const type = response.headers.get('content-type') || '';
    return type.includes('application/json') ? response.json() : response.text();
  }
  async function getServer(id, edition) {
    const data = await api('/api/servers');
    const server = (data.servers || []).find(item => item.id === id);
    if (!server || server.edition !== edition) throw new Error('Server route no longer exists or edition changed.');
    return server;
  }
  async function waitUntilReady(id, edition) {
    const deadline = Date.now() + config.readyTimeoutMs, port = internalPorts[edition];
    while (!stopped && Date.now() < deadline) {
      const server = await getServer(id, edition), address = server.address;
      if (server.running && address && net.isIPv4(String(address.host || '')) && Number(address.port) === port) {
        const logs = await api('/api/servers/' + id + '/logs');
        if (readyPattern(edition).test(logs)) {
          if (edition !== 'Java' || await probeTcp(address.host, port)) return { host: address.host, port };
        }
        if (/failed to start|unable to start|crashed/i.test(logs)) throw new Error(edition + ' startup failed.');
      }
      await sleep(config.pollMs);
    }
    throw new Error(edition + ' server did not become ready before the wake timeout.');
  }
  function wake(id, edition) {
    if (wakeJobs.has(id)) return wakeJobs.get(id);
    if (wakeJobs.size >= config.maxWakeJobs) return Promise.reject(new Error('Gateway is at its concurrent wake limit.'));
    const job = (async () => {
      const server = await getServer(id, edition);
      if (!server.running) {
        const elapsed = Date.now() - (lastWakeAt.get(id) || 0);
        if (elapsed < config.wakeCooldownMs) throw new Error('Wake cooldown active; retry in ' + Math.ceil((config.wakeCooldownMs - elapsed) / 1000) + ' seconds.');
        lastWakeAt.set(id, Date.now());
        await api('/api/servers/' + id + '/start', { method: 'POST' });
      }
      return waitUntilReady(id, edition);
    })().finally(() => wakeJobs.delete(id));
    wakeJobs.set(id, job);
    return job;
  }
  function udpCount() {
    let count = 0;
    for (const route of routes.values()) if (route.edition === 'Bedrock') count += route.clients.size;
    return count;
  }
  function removeUdpClient(route, key) {
    const state = route.clients.get(key);
    if (!state) return;
    clearTimeout(state.timer);
    if (state.upstream) { state.upstream.removeAllListeners(); try { state.upstream.close(); } catch {} }
    route.clients.delete(key);
  }
  function touchUdp(route, key, state) {
    clearTimeout(state.timer);
    state.timer = setTimeout(() => removeUdpClient(route, key), config.udpIdleMs);
    state.timer.unref?.();
  }
  function closeRoute(route) {
    if (route.edition === 'Bedrock') {
      for (const key of route.clients.keys()) removeUdpClient(route, key);
    }
    try { route.socket.close(); } catch {}
  }
  async function addRoute(spec) {
    const route = { ...spec, socket: null, clients: new Map() };
    if (spec.edition === 'Java') {
      const server = net.createServer({ pauseOnConnect: true }, client => {
        pendingJava++;
        if (pendingJava > config.tcpClientLimit) { pendingJava--; client.destroy(); return; }
        let active = true;
        const release = () => { if (active) { active = false; pendingJava--; } };
        const timer = setTimeout(() => client.destroy(), config.readyTimeoutMs + 10000);
        client.once('close', () => { clearTimeout(timer); release(); });
        client.once('error', () => { clearTimeout(timer); release(); });
        wake(spec.id, 'Java').then(target => {
          if (client.destroyed) return;
          const upstream = net.createConnection(target);
          upstream.setTimeout(config.readyTimeoutMs);
          upstream.once('connect', () => {
            clearTimeout(timer); upstream.setTimeout(0);
            if (client.destroyed) return upstream.destroy();
            client.pipe(upstream); upstream.pipe(client); client.resume();
          });
          upstream.once('error', () => client.destroy());
          client.once('error', () => upstream.destroy());
        }).catch(error => { console.error('Java wake failed for ' + spec.id + ': ' + error.message); client.destroy(); });
      });
      await new Promise((resolve, reject) => {
        const err = error => { server.removeListener('listening', ready); try { server.close(); } catch {} reject(error); };
        const ready = () => { server.removeListener('error', err); resolve(); };
        server.once('error', err); server.once('listening', ready); server.listen(spec.port, config.bindIp);
      });
      route.socket = server;
      server.on('error', error => console.error('Java route ' + spec.id + ': ' + error.message));
    } else {
      const socket = dgram.createSocket('udp4');
      socket.on('message', (packet, remote) => {
        const key = remote.address + ':' + remote.port;
        let state = route.clients.get(key);
        if (!state) {
          if (udpCount() >= config.udpClientLimit) return;
          state = { queue: [], upstream: null, target: null, waking: false, timer: null, remote };
          route.clients.set(key, state);
        }
        state.remote = remote; touchUdp(route, key, state);
        if (state.upstream) {
          state.upstream.send(packet, state.target.port, state.target.host, error => { if (error) console.error('Bedrock send failed: ' + error.message); });
          return;
        }
        if (state.queue.length >= config.maxQueuedPackets) state.queue.shift();
        state.queue.push(Buffer.from(packet));
        if (state.waking) return;
        state.waking = true;
        wake(spec.id, 'Bedrock').then(target => {
          if (routes.get(spec.id) !== route) return;
          state.target = target; state.upstream = dgram.createSocket('udp4');
          state.upstream.on('message', reply => {
            const current = route.clients.get(key);
            if (current) route.socket.send(reply, current.remote.port, current.remote.address);
          });
          state.upstream.on('error', error => { console.error('Bedrock upstream failed: ' + error.message); removeUdpClient(route, key); });
          for (const queued of state.queue.splice(0)) state.upstream.send(queued, target.port, target.host);
          state.waking = false; touchUdp(route, key, state);
        }).catch(error => { console.error('Bedrock wake failed for ' + spec.id + ': ' + error.message); removeUdpClient(route, key); });
      });
      await new Promise((resolve, reject) => {
        const err = error => { socket.removeListener('listening', ready); try { socket.close(); } catch {} reject(error); };
        const ready = () => { socket.removeListener('error', err); resolve(); };
        socket.once('error', err); socket.once('listening', ready); socket.bind(spec.port, config.bindIp);
      });
      route.socket = socket;
      socket.on('error', error => console.error('Bedrock route ' + spec.id + ': ' + error.message));
    }
    routes.set(spec.id, route);
    console.log(spec.edition + ' route ' + spec.id + ' listening on ' + (spec.edition === 'Java' ? 'TCP ' : 'UDP ') + spec.port);
  }
  async function refreshRoutes() {
    if (refreshing || stopped) return;
    refreshing = true;
    try {
      const data = await api('/api/servers');
      const list = Array.isArray(data.servers) ? data.servers.slice().sort((a, b) => String(a.id).localeCompare(String(b.id))) : [];
      const desired = new Map(), used = new Set();
      for (const server of list) {
        const spec = routeForServer(server, config);
        if (!spec) continue;
        if (used.has(spec.port)) { console.error('Duplicate public port ' + spec.port + '; route skipped for ' + spec.id); continue; }
        used.add(spec.port); desired.set(spec.id, spec);
      }
      for (const [id, current] of routes) {
        const next = desired.get(id);
        if (!next || next.port !== current.port || next.edition !== current.edition) {
          routes.delete(id); closeRoute(current);
        }
      }
      for (const [id, spec] of desired) {
        if (!routes.has(id)) {
          try { await addRoute(spec); }
          catch (error) { console.error('Could not bind route for ' + id + ': ' + error.message); }
        }
      }
    } catch (error) { console.error('Gateway route refresh failed: ' + error.message); }
    finally { refreshing = false; }
  }
  function startHealth() {
    healthServer = http.createServer((req, res) => {
      if (req.url !== '/health') return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        ok: true, service: 'TitanCraftHost Gateway', routes: routes.size,
        javaRoutes: [...routes.values()].filter(r => r.edition === 'Java').length,
        bedrockRoutes: [...routes.values()].filter(r => r.edition === 'Bedrock').length,
        activeBedrockClients: udpCount(), pendingJavaClients: pendingJava, wakeJobs: wakeJobs.size
      }));
    });
    healthServer.on('error', error => console.error('Gateway health error: ' + error.message));
    healthServer.listen(config.healthPort, '127.0.0.1');
  }
  async function start() {
    startHealth();
    await refreshRoutes();
    refreshTimer = setInterval(refreshRoutes, config.refreshMs);
    refreshTimer.unref?.();
  }
  async function stop() {
    stopped = true;
    if (refreshTimer) clearInterval(refreshTimer);
    for (const [id, route] of routes) { routes.delete(id); closeRoute(route); }
    if (healthServer?.listening) await new Promise(resolve => healthServer.close(resolve));
  }
  return { start, stop, refreshRoutes };
}
if (require.main === module) {
  try {
    const gateway = createGateway(parseConfig());
    gateway.start().catch(error => { console.error('Gateway startup failed: ' + error.message); process.exitCode = 1; });
    process.on('SIGTERM', () => gateway.stop().finally(() => process.exit(0)));
    process.on('SIGINT', () => gateway.stop().finally(() => process.exit(0)));
  } catch (error) { console.error('Gateway configuration error: ' + error.message); process.exit(1); }
}
module.exports = { parseConfig, readyPattern, routeForServer, createGateway, validId };

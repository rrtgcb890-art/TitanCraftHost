'use strict';

const net = require('node:net');
const dgram = require('node:dgram');
const http = require('node:http');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const validId = /^[a-f0-9]{12}$/;

function parsePort(value, fallback, name) {
  const port = Number(value || fallback);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(name + ' must be a valid TCP/UDP port.');
  }
  return port;
}

function parsePositive(value, fallback, name, max = 3600000) {
  const number = Number(value || fallback);
  if (!Number.isInteger(number) || number < 1 || number > max) {
    throw new Error(name + ' must be a positive integer no greater than ' + max + '.');
  }
  return number;
}

function parseConfig(env = process.env) {
  const token = env.API_TOKEN || '';
  if (token.length < 32 || token.includes('REPLACE_WITH')) {
    throw new Error('Gateway requires the same private API_TOKEN as the backend.');
  }
  const javaId = env.JAVA_DEFAULT_SERVER_ID || '';
  const bedrockId = env.BEDROCK_DEFAULT_SERVER_ID || '';
  if (javaId && !validId.test(javaId)) throw new Error('JAVA_DEFAULT_SERVER_ID must be a 12-character server ID.');
  if (bedrockId && !validId.test(bedrockId)) throw new Error('BEDROCK_DEFAULT_SERVER_ID must be a 12-character server ID.');
  if (!javaId && !bedrockId) throw new Error('Set JAVA_DEFAULT_SERVER_ID and/or BEDROCK_DEFAULT_SERVER_ID before starting the gateway.');
  return {
    apiBase: (env.API_BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, ''),
    token,
    javaId,
    bedrockId,
    javaPort: parsePort(env.JAVA_GATEWAY_PORT, 25565, 'JAVA_GATEWAY_PORT'),
    bedrockPort: parsePort(env.BEDROCK_GATEWAY_PORT, 19132, 'BEDROCK_GATEWAY_PORT'),
    healthPort: parsePort(env.GATEWAY_HEALTH_PORT, 3001, 'GATEWAY_HEALTH_PORT'),
    readyTimeoutMs: parsePositive(env.WAKE_TIMEOUT_MS, 180000, 'WAKE_TIMEOUT_MS', 600000),
    wakeCooldownMs: parsePositive(env.WAKE_COOLDOWN_MS, 30000, 'WAKE_COOLDOWN_MS', 600000),
    pollMs: parsePositive(env.WAKE_POLL_MS, 2500, 'WAKE_POLL_MS', 30000),
    tcpClientLimit: parsePositive(env.MAX_PENDING_JAVA_CLIENTS, 128, 'MAX_PENDING_JAVA_CLIENTS', 4096),
    udpClientLimit: parsePositive(env.MAX_BEDROCK_CLIENTS, 2048, 'MAX_BEDROCK_CLIENTS', 10000),
    udpIdleMs: parsePositive(env.BEDROCK_SESSION_IDLE_MS, 300000, 'BEDROCK_SESSION_IDLE_MS'),
    maxQueuedPackets: parsePositive(env.MAX_QUEUED_BEDROCK_PACKETS, 16, 'MAX_QUEUED_BEDROCK_PACKETS', 64)
  };
}

function readyPattern(edition) {
  return edition === 'Java'
    ? /Done \([\d.]+s\)!/i
    : /Server started\.|IPv4 supported,\s*port:?\s*19132/i;
}

function probeTcp(host, port, timeoutMs = 1500) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    const finish = value => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function createGateway(config) {
  const wakeJobs = new Map();
  const lastWakeAt = new Map();
  const udpClients = new Map();
  let pendingJava = 0;
  let javaServer;
  let bedrockServer;
  let healthServer;

  async function api(path, options = {}) {
    const response = await fetch(config.apiBase + path, {
      ...options,
      headers: {
        Authorization: 'Bearer ' + config.token,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error('Backend returned HTTP ' + response.status + (body ? ': ' + body.slice(0, 160) : ''));
    }
    const type = response.headers.get('content-type') || '';
    return type.includes('application/json') ? response.json() : response.text();
  }

  async function waitUntilReady(serverId, edition) {
    const deadline = Date.now() + config.readyTimeoutMs;
    while (Date.now() < deadline) {
      const result = await api('/api/servers');
      const server = (result.servers || []).find(item => item.id === serverId);
      if (!server) throw new Error('Configured ' + edition + ' server was not found.');
      if (server.edition !== edition) throw new Error('Configured server ID does not match the ' + edition + ' edition.');
      if (server.running && server.address && Number.isInteger(server.address.port)) {
        const logs = await api('/api/servers/' + serverId + '/logs');
        if (readyPattern(edition).test(logs)) {
          if (edition === 'Java' && !(await probeTcp('127.0.0.1', server.address.port))) {
            await sleep(config.pollMs);
            continue;
          }
          return { host: '127.0.0.1', port: server.address.port };
        }
        if (/failed to start|unable to start|crashed/i.test(logs)) {
          throw new Error(edition + ' server reported a startup failure.');
        }
      }
      await sleep(config.pollMs);
    }
    throw new Error(edition + ' server did not become ready before the wake timeout.');
  }

  function wake(serverId, edition) {
    if (wakeJobs.has(serverId)) return wakeJobs.get(serverId);
    const job = (async () => {
      console.log('Wake requested for ' + edition + ' server ' + serverId + '.');
      const result = await api('/api/servers');
      const server = (result.servers || []).find(item => item.id === serverId);
      if (!server) throw new Error('Configured ' + edition + ' server was not found.');
      if (server.edition !== edition) throw new Error('Configured server ID does not match the ' + edition + ' edition.');
      if (!server.running) {
        const elapsed = Date.now() - (lastWakeAt.get(serverId) || 0);
        if (elapsed < config.wakeCooldownMs) {
          const seconds = Math.ceil((config.wakeCooldownMs - elapsed) / 1000);
          throw new Error('Wake cooldown active; retry in ' + seconds + ' seconds.');
        }
        lastWakeAt.set(serverId, Date.now());
        await api('/api/servers/' + serverId + '/start', { method: 'POST' });
      }
      return waitUntilReady(serverId, edition);
    })().finally(() => wakeJobs.delete(serverId));
    wakeJobs.set(serverId, job);
    return job;
  }

  function startJava() {
    if (!config.javaId) return;
    javaServer = net.createServer({ pauseOnConnect: true }, async client => {
      pendingJava += 1;
      if (pendingJava > config.tcpClientLimit) {
        pendingJava -= 1;
        client.destroy();
        return;
      }
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        pendingJava -= 1;
      };
      const timer = setTimeout(() => client.destroy(), config.readyTimeoutMs + 10000);
      client.once('close', () => { clearTimeout(timer); done(); });
      client.once('error', () => { clearTimeout(timer); done(); });
      try {
        const target = await wake(config.javaId, 'Java');
        if (client.destroyed) return;
        const upstream = net.createConnection(target);
        upstream.setTimeout(config.readyTimeoutMs);
        upstream.once('connect', () => {
          clearTimeout(timer);
          upstream.setTimeout(0);
          if (client.destroyed) return upstream.destroy();
          client.pipe(upstream);
          upstream.pipe(client);
          client.resume();
        });
        upstream.once('error', () => client.destroy());
        client.once('error', () => upstream.destroy());
      } catch (error) {
        console.error('Java wake failed: ' + error.message);
        client.destroy();
      }
    });
    javaServer.on('error', error => console.error('Java gateway error: ' + error.message));
    javaServer.listen(config.javaPort, '0.0.0.0', () => {
      console.log('Java auto-wake gateway listening on TCP ' + config.javaPort + '.');
    });
  }

  function removeUdpClient(key) {
    const state = udpClients.get(key);
    if (!state) return;
    clearTimeout(state.timer);
    if (state.upstream) {
      state.upstream.removeAllListeners();
      try { state.upstream.close(); } catch {}
    }
    udpClients.delete(key);
  }

  function touchUdpClient(key, state) {
    clearTimeout(state.timer);
    state.timer = setTimeout(() => removeUdpClient(key), config.udpIdleMs);
  }

  function startBedrock() {
    if (!config.bedrockId) return;
    bedrockServer = dgram.createSocket('udp4');
    bedrockServer.on('message', (packet, remote) => {
      const key = remote.address + ':' + remote.port;
      let state = udpClients.get(key);
      if (!state) {
        if (udpClients.size >= config.udpClientLimit) return;
        state = { queue: [], upstream: null, waking: false, timer: null, remote };
        udpClients.set(key, state);
      }
      state.remote = remote;
      touchUdpClient(key, state);
      if (state.upstream) {
        state.upstream.send(packet, state.target.port, state.target.host, error => {
          if (error) console.error('Bedrock upstream send failed: ' + error.message);
        });
        return;
      }
      if (state.queue.length >= config.maxQueuedPackets) state.queue.shift();
      state.queue.push(Buffer.from(packet));
      if (state.waking) return;
      state.waking = true;
      wake(config.bedrockId, 'Bedrock').then(target => {
        if (!udpClients.has(key)) return;
        state.target = target;
        state.upstream = dgram.createSocket('udp4');
        state.upstream.on('message', reply => {
          const current = udpClients.get(key);
          if (current) bedrockServer.send(reply, current.remote.port, current.remote.address);
        });
        state.upstream.on('error', error => {
          console.error('Bedrock upstream error: ' + error.message);
          removeUdpClient(key);
        });
        for (const queued of state.queue.splice(0)) {
          state.upstream.send(queued, target.port, target.host);
        }
        state.waking = false;
        touchUdpClient(key, state);
      }).catch(error => {
        console.error('Bedrock wake failed: ' + error.message);
        removeUdpClient(key);
      });
    });
    bedrockServer.on('error', error => console.error('Bedrock gateway error: ' + error.message));
    bedrockServer.bind(config.bedrockPort, '0.0.0.0', () => {
      console.log('Bedrock auto-wake gateway listening on UDP ' + config.bedrockPort + '.');
    });
  }

  function startHealth() {
    healthServer = http.createServer((req, res) => {
      if (req.url !== '/health') {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        service: 'TitanCraftHost Gateway',
        java: Boolean(javaServer),
        bedrock: Boolean(bedrockServer),
        activeBedrockClients: udpClients.size,
        pendingJavaClients: pendingJava
      }));
    });
    healthServer.listen(config.healthPort, '127.0.0.1', () => {
      console.log('Gateway health endpoint listening on 127.0.0.1:' + config.healthPort + '.');
    });
  }

  function start() {
    startJava();
    startBedrock();
    startHealth();
  }

  function stop() {
    if (javaServer) javaServer.close();
    if (bedrockServer) bedrockServer.close();
    if (healthServer) healthServer.close();
    for (const key of udpClients.keys()) removeUdpClient(key);
  }

  return { start, stop };
}

if (require.main === module) {
  try {
    const gateway = createGateway(parseConfig());
    gateway.start();
    process.on('SIGTERM', () => { gateway.stop(); process.exit(0); });
    process.on('SIGINT', () => { gateway.stop(); process.exit(0); });
  } catch (error) {
    console.error('Gateway configuration error: ' + error.message);
    process.exit(1);
  }
}

module.exports = { parseConfig, readyPattern, createGateway, validId };
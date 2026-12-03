'use strict';

function parseConfig(env = process.env) {
  const token = env.API_TOKEN || '';
  if (token.length < 32 || token.includes('REPLACE_WITH')) {
    throw new Error('Restart scheduler requires a private API_TOKEN of at least 32 characters.');
  }
  const hours = Number(env.AUTO_RESTART_HOURS || 12);
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) {
    throw new Error('AUTO_RESTART_HOURS must be a whole number from 1 to 168.');
  }
  return {
    apiBase: (env.API_BASE_URL || 'http://127.0.0.1:3000').replace(/\\/+$/, ''),
    token,
    intervalMs: 60000,
    restartAfterMs: hours * 60 * 60 * 1000,
    retryMs: 5 * 60 * 1000
  };
}

function createRestartScheduler(config, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const logger = options.logger || console;
  const now = options.now || Date.now;
  const nextRestart = new Map();
  let timer = null;
  let running = false;

  async function request(path, method = 'GET') {
    const response = await fetchImpl(config.apiBase + path, {
      method,
      headers: { Authorization: 'Bearer ' + config.token },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error('Backend returned HTTP ' + response.status + ' for ' + path);
    return method === 'GET' ? response.json() : null;
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      const result = await request('/api/servers');
      const servers = Array.isArray(result.servers) ? result.servers : [];
      const activeIds = new Set();
      for (const server of servers) {
        if (!server || typeof server.id !== 'string') continue;
        if (!server.running) {
          nextRestart.delete(server.id);
          continue;
        }
        activeIds.add(server.id);
        if (!nextRestart.has(server.id)) {
          nextRestart.set(server.id, now() + config.restartAfterMs);
          logger.log('Scheduled 12-hour restart for server ' + server.id + '.');
          continue;
        }
        if (now() < nextRestart.get(server.id)) continue;
        try {
          logger.log('Restarting Minecraft server ' + server.id + ' after its configured uptime.');
          await request('/api/servers/' + server.id + '/stop', 'POST');
          await request('/api/servers/' + server.id + '/start', 'POST');
          nextRestart.set(server.id, now() + config.restartAfterMs);
          logger.log('Restart completed for server ' + server.id + '.');
        } catch (error) {
          nextRestart.set(server.id, now() + config.retryMs);
          logger.error('Automatic restart failed for ' + server.id + ': ' + error.message);
        }
      }
      for (const id of nextRestart.keys()) {
        if (!activeIds.has(id)) nextRestart.delete(id);
      }
    } catch (error) {
      logger.error('Restart scheduler check failed: ' + error.message);
    } finally {
      running = false;
    }
  }

  function start() {
    if (timer) return;
    logger.log('12-hour Minecraft restart scheduler started.');
    void tick();
    timer = setInterval(() => void tick(), config.intervalMs);
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { start, stop, tick, nextRestart };
}

if (require.main === module) {
  try {
    const scheduler = createRestartScheduler(parseConfig());
    scheduler.start();
    process.on('SIGTERM', () => { scheduler.stop(); process.exit(0); });
    process.on('SIGINT', () => { scheduler.stop(); process.exit(0); });
  } catch (error) {
    console.error('Restart scheduler configuration error: ' + error.message);
    process.exit(1);
  }
}

module.exports = { parseConfig, createRestartScheduler };

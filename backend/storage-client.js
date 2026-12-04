function provisionWorld(id, quotaGB) {
  return new Promise((resolve, reject) => {
    const req = require('node:http').request({
      socketPath: process.env.STORAGE_AGENT_SOCKET || '/run/titancrafthost-storage/storage.sock',
      path: '/provision', method: 'POST',
      headers: { 'content-type': 'application/json' }
    }, response => {
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => {
        let parsed = {};
        try { parsed = JSON.parse(body || '{}'); } catch (_) {}
        if (response.statusCode !== 201) return reject(new Error(parsed.error || 'Storage quota service unavailable'));
        resolve(parsed);
      });
    });
    req.setTimeout(5000, () => req.destroy(new Error('Storage quota service timed out')));
    req.on('error', reject);
    req.end(JSON.stringify({ id, quotaGB }));
  });
}

module.exports = { provisionWorld };

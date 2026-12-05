#!/usr/bin/env node
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { writeProjectMetadata, removeProjectMetadata } = require('./project-metadata');
const SOCKET = process.env.STORAGE_SOCKET || '/run/titancrafthost-storage/storage.sock';
const MOUNT = path.resolve(process.env.XFS_MOUNTPOINT || '/srv');
const ROOT = path.resolve(process.env.WORLD_ROOT || '/srv/titancrafthost/worlds');
const MAX_GB = Math.max(1, Math.min(100, Number(process.env.MAX_SERVER_DISK_GB || 32)));
const MIN_GB = 1;
const ID_RE = /^[a-f0-9]{12}$/;
function run(file, args) { return execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
function provision(id, quotaGB) {
  if (!ID_RE.test(id)) throw new Error('Invalid server ID');
  if (!Number.isInteger(quotaGB) || quotaGB < MIN_GB || quotaGB > MAX_GB) throw new Error('Disk quota is outside host policy');
  const mountInfo = run('/usr/bin/findmnt', ['-n', '-o', 'FSTYPE,OPTIONS', '--target', MOUNT]).trim().split(/\s+/);
  if (mountInfo[0] !== 'xfs' || !/(^|,)(prjquota|pquota)(,|$)/.test(mountInfo[1] || '')) throw new Error('Quota mount must be XFS with project quotas enabled');
  const rootReal = fs.realpathSync(MOUNT);
  const target = path.join(ROOT, id);
  if (!target.startsWith(rootReal + path.sep)) throw new Error('World path escapes quota mount');
  const projectId = parseInt(id.slice(0, 7), 16) + 1000;
  if (!Number.isSafeInteger(projectId)) throw new Error('Invalid project ID');
  const projects = '/etc/projects', projid = '/etc/projid';
  writeProjectMetadata({ projectsFile: projects, projidFile: projid, id, projectId, target });
  let worldDirectoryCreated = false;
  try {
    fs.mkdirSync(target, { recursive: false, mode: 0o700 });
    worldDirectoryCreated = true;
    run('/usr/sbin/xfs_quota', ['-x', '-c', `project -s -p ${target} ${projectId}`, '-c', `limit -p bhard=${quotaGB}g ${projectId}`, MOUNT]);
  } catch (error) {
    try { removeProjectMetadata({ projectsFile: projects, projidFile: projid, id, projectId, target }); }
    catch (cleanupError) { console.error('Could not roll back XFS project metadata:', cleanupError.message); }
    if (worldDirectoryCreated) {
      try { fs.rmSync(target, { recursive: true, force: true }); }
      catch (cleanupError) { console.error('Could not remove failed world directory:', cleanupError.message); }
    }
    throw error;
  }
  return { path: target, quotaGB, filesystem: 'xfs-project-quota' };
}
const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/provision') { res.writeHead(404).end(); return; }
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > 2048) req.destroy(); });
  req.on('end', () => {
    try {
      const input = JSON.parse(body);
      const result = provision(input.id, input.quotaGB);
      res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify(result));
    } catch (error) {
      console.error('Storage provisioning failed:', error.message);
      res.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Storage quota provisioning failed' }));
    }
  });
});
const dockerGroup = run('/usr/bin/getent', ['group', 'docker']).trim().split(':');
const dockerGid = Number(dockerGroup[2]);
if (!Number.isInteger(dockerGid)) throw new Error('Could not resolve the host docker group');
fs.mkdirSync(path.dirname(SOCKET), { recursive: true, mode: 0o750 });
fs.chownSync(path.dirname(SOCKET), 0, dockerGid);
fs.chmodSync(path.dirname(SOCKET), 0o750);
try { fs.unlinkSync(SOCKET); } catch (error) { if (error.code !== 'ENOENT') throw error; }
server.listen(SOCKET, () => { fs.chownSync(SOCKET, 0, dockerGid); fs.chmodSync(SOCKET, 0o660); console.log('TitanCraftHost quota agent listening on Docker-group-only Unix socket'); });

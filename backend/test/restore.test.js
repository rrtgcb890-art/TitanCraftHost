import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, access, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const script = path.resolve('restore.sh');
async function fixture(t, entries = { 'database/users.json': '{"ok":true}', 'worlds/server-1/level.dat': 'world-data' }) {
  const root = await mkdtemp(path.join(tmpdir(), 'tch-restore-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  await mkdir(source, { recursive: true });
  for (const [name, value] of Object.entries(entries)) {
    const file = path.join(source, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, value);
  }
  const archive = path.join(root, 'backup.tar.gz');
  const made = spawnSync('tar', ['-C', source, '-czf', archive, '.'], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  return { root, archive };
}

test('restores database and world files into a new destination', async t => {
  const { root, archive } = await fixture(t);
  const destination = path.join(root, 'restored');
  const result = spawnSync('bash', [script, archive, destination], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(path.join(destination, 'database/users.json'), 'utf8'), '{"ok":true}');
  assert.equal(await readFile(path.join(destination, 'worlds/server-1/level.dat'), 'utf8'), 'world-data');
});

test('refuses to overwrite an existing destination', async t => {
  const { root, archive } = await fixture(t);
  const destination = path.join(root, 'existing');
  await mkdir(destination);
  await writeFile(path.join(destination, 'keep.txt'), 'untouched');
  const result = spawnSync('bash', [script, archive, destination], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.equal(await readFile(path.join(destination, 'keep.txt'), 'utf8'), 'untouched');
});

test('rejects archive entries outside the backup layout', async t => {
  const { root, archive } = await fixture(t, { 'unexpected.txt': 'nope', 'database/users.json': '{}', 'worlds/w/level.dat': 'x' });
  const destination = path.join(root, 'restored');
  const result = spawnSync('bash', [script, archive, destination], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  await assert.rejects(access(destination));
  await assert.rejects(access(path.join(destination, 'unexpected.txt')));
});


test('rejects symbolic links in backup archives', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'tch-restore-link-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  await mkdir(path.join(source, 'database'), { recursive: true });
  await mkdir(path.join(source, 'worlds'), { recursive: true });
  await writeFile(path.join(source, 'database', 'users.json'), '{}');
  await symlink('/etc/passwd', path.join(source, 'worlds', 'outside-link'));
  const archive = path.join(root, 'backup.tar.gz');
  const made = spawnSync('tar', ['-C', source, '-czf', archive, '.'], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  const destination = path.join(root, 'restored');
  const result = spawnSync('bash', [script, archive, destination], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  await assert.rejects(access(destination));
});

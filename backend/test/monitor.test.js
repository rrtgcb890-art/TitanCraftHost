import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const script = path.resolve('monitor.sh');
async function setup(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'tch-watchdog-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = path.join(root, 'bin');
  await mkdir(bin);
  const docker = path.join(bin, 'docker');
  await writeFile(docker, '#!/bin/sh\ncase "$1" in inspect) echo "${DOCKER_RUNNING:-true}";; start|restart) echo "$1 $2" >> "$DOCKER_ACTIONS";; *) exit 2;; esac\n');
  await chmod(docker, 0o755);
  const curl = path.join(bin, 'curl');
  await writeFile(curl, '#!/bin/sh\n[ "${CURL_FAIL:-0}" = 1 ] && exit 22\nexit 0\n');
  await chmod(curl, 0o755);
  const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH, STATE_DIR: path.join(root, 'state'), DOCKER_ACTIONS: path.join(root, 'actions'), FAIL_THRESHOLD: '3', RESTART_COOLDOWN_SECONDS: '300' };
  return { root, env, actions: path.join(root, 'actions') };
}
function run(env) { return spawnSync('bash', [script], { env, encoding: 'utf8' }); }

test('restarts a platform container only after three failed probes', async t => {
  const { env, actions } = await setup(t);
  env.CURL_FAIL = '1';
  for (let i = 0; i < 2; i++) { const out = run(env); assert.equal(out.status, 0, out.stderr + out.stdout); }
  await assert.rejects(readFile(actions, 'utf8'));
  const finalRun = run(env); assert.equal(finalRun.status, 0, finalRun.stderr + finalRun.stdout);
  const log = await readFile(actions, 'utf8');
  assert.match(log, /restart titancraft-api/);
  assert.match(log, /restart titancraft-gateway/);
});

test('does not restart healthy platform services', async t => {
  const { env, actions } = await setup(t);
  assert.equal(run(env).status, 0);
  await assert.rejects(readFile(actions, 'utf8'));
});


test('starts stopped platform containers without touching customer containers', async t => {
  const { env, actions } = await setup(t);
  env.DOCKER_RUNNING = 'false';
  const result = run(env);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const log = await readFile(actions, 'utf8');
  assert.match(log, /start titancraft-api/);
  assert.match(log, /start titancraft-gateway/);
});

test('enforces the recovery cooldown after a restart', async t => {
  const { env, actions } = await setup(t);
  env.CURL_FAIL = '1';
  for (let i = 0; i < 6; i++) {
    const result = run(env);
    assert.equal(result.status, 0, result.stderr + result.stdout);
  }
  const log = await readFile(actions, 'utf8');
  assert.equal((log.match(/restart titancraft-api/g) || []).length, 1);
  assert.equal((log.match(/restart titancraft-gateway/g) || []).length, 1);
});

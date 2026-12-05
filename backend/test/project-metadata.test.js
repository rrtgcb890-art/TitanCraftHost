'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeProjectMetadata, removeProjectMetadata } = require('../project-metadata');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tch-project-meta-'));
  return {
    dir,
    projectsFile: path.join(dir, 'projects'),
    projidFile: path.join(dir, 'projid'),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

const record = f => ({ ...f, id: '0123456789ab', projectId: 190988, target: '/srv/titancrafthost/worlds/0123456789ab' });

test('writes matching XFS project and project-ID entries', () => {
  const f = fixture();
  try {
    writeProjectMetadata(record(f));
    assert.equal(fs.readFileSync(f.projectsFile, 'utf8'), '190988:/srv/titancrafthost/worlds/0123456789ab\n');
    assert.equal(fs.readFileSync(f.projidFile, 'utf8'), '0123456789ab:190988\n');
  } finally { f.cleanup(); }
});

test('removes only the failed server entries and preserves unrelated metadata', () => {
  const f = fixture();
  try {
    fs.writeFileSync(f.projectsFile, '1234:/srv/other\n');
    fs.writeFileSync(f.projidFile, 'other:1234\n');
    writeProjectMetadata(record(f));
    removeProjectMetadata(record(f));
    assert.equal(fs.readFileSync(f.projectsFile, 'utf8'), '1234:/srv/other\n');
    assert.equal(fs.readFileSync(f.projidFile, 'utf8'), 'other:1234\n');
  } finally { f.cleanup(); }
});

test('rejects a project-ID collision without changing either metadata file', () => {
  const f = fixture();
  try {
    fs.writeFileSync(f.projectsFile, '190988:/srv/already-used\n');
    fs.writeFileSync(f.projidFile, 'existing:190988\n');
    assert.throws(() => writeProjectMetadata(record(f)), /Project ID collision/);
    assert.equal(fs.readFileSync(f.projectsFile, 'utf8'), '190988:/srv/already-used\n');
    assert.equal(fs.readFileSync(f.projidFile, 'utf8'), 'existing:190988\n');
  } finally { f.cleanup(); }
});

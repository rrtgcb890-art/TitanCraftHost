'use strict';

const fs = require('node:fs');

function readFileOrNull(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function replaceFile(file, contents) {
  const temporary = file + '.titancrafthost-tmp';
  fs.writeFileSync(temporary, contents, { mode: 0o600 });
  fs.renameSync(temporary, file);
}

function restoreFile(file, original) {
  if (original === null) {
    try { fs.unlinkSync(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  } else {
    replaceFile(file, original);
  }
}

function writeProjectMetadata({ projectsFile, projidFile, id, projectId, target }) {
  const projectLine = `${projectId}:${target}`;
  const projidLine = `${id}:${projectId}`;
  const projectsOriginal = readFileOrNull(projectsFile);
  const projidOriginal = readFileOrNull(projidFile);
  const projectLines = (projectsOriginal || '').split(/\r?\n/).filter(Boolean);
  const projidLines = (projidOriginal || '').split(/\r?\n/).filter(Boolean);
  if (projectLines.some(line => line.startsWith(projectId + ':')) || projidLines.some(line => line.startsWith(id + ':'))) {
    throw new Error('Project ID collision; refusing to provision');
  }
  const append = (original, line) => (original && !original.endsWith('\n') ? original + '\n' : (original || '')) + line + '\n';
  try {
    replaceFile(projectsFile, append(projectsOriginal, projectLine));
    replaceFile(projidFile, append(projidOriginal, projidLine));
  } catch (error) {
    try { restoreFile(projectsFile, projectsOriginal); } catch (cleanupError) { console.error('Project metadata rollback failed:', cleanupError.message); }
    try { restoreFile(projidFile, projidOriginal); } catch (cleanupError) { console.error('Project ID metadata rollback failed:', cleanupError.message); }
    throw error;
  }
}

function removeProjectMetadata({ projectsFile, projidFile, id, projectId, target }) {
  const remove = (file, exactLine) => {
    const original = readFileOrNull(file);
    if (original === null) return;
    const lines = original.split(/\r?\n/);
    const filtered = lines.filter(line => line !== exactLine);
    if (filtered.length === lines.length) return;
    const contents = filtered.filter((line, index) => line || index < filtered.length - 1).join('\n');
    replaceFile(file, contents ? contents.replace(/\n*$/, '\n') : '');
  };
  remove(projectsFile, `${projectId}:${target}`);
  remove(projidFile, `${id}:${projectId}`);
}

module.exports = { writeProjectMetadata, removeProjectMetadata };

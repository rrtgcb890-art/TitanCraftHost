'use strict';

const fs = require('node:fs');

function readJsonObject(file) {
  let contents;
  try {
    contents = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }

  let value;
  try {
    value = JSON.parse(contents);
  } catch (error) {
    throw new SyntaxError(`Invalid JSON in ${file}; refusing to reset persisted data.`, { cause: error });
  }

  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`Expected a JSON object in ${file}; refusing to reset persisted data.`);
  }
  return value;
}

module.exports = { readJsonObject };

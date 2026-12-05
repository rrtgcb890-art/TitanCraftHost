'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

function createAuthStore(dataDir, options = {}) {
  const now = options.now || Date.now;
  const usersFile = path.join(dataDir, 'users.json');
  const sessionsFile = path.join(dataDir, 'sessions.json');

  function readObject(file) {
    let raw;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      throw error;
    }
    let value;
    try {
      value = JSON.parse(raw);
    } catch (error) {
      error.message = 'Refusing to load corrupted auth store ' + path.basename(file) + ': ' + error.message;
      throw error;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError('Refusing to load invalid auth store ' + path.basename(file) + ': expected a JSON object.');
    }
    return value;
  }

  function write(file, value) {
    const temporary = file + '.' + process.pid + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
    let fd;
    try {
      fd = fs.openSync(temporary, 'wx', 0o600);
      fs.writeFileSync(fd, JSON.stringify(value, null, 2), 'utf8');
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;
      fs.renameSync(temporary, file);
      try {
        const directoryFd = fs.openSync(path.dirname(file), 'r');
        try { fs.fsyncSync(directoryFd); } finally { fs.closeSync(directoryFd); }
      } catch (error) {
        // Some filesystems do not support syncing directory handles. The file itself
        // has already been flushed and atomically renamed.
        if (!['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM'].includes(error.code)) throw error;
      }
    } catch (error) {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch {}
      }
      try { fs.unlinkSync(temporary); } catch (cleanupError) {
        if (cleanupError.code !== 'ENOENT') error.cleanupError = cleanupError;
      }
      throw error;
    }
  }

  let users = readObject(usersFile);
  let sessions = readObject(sessionsFile);
  const publicUser = user => ({ id: user.id, name: user.name, email: user.email, createdAt: user.createdAt });
  const tokenHash = token => crypto.createHash('sha256').update(token).digest('hex');

  async function register({ name, email, password }) {
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!/^[\p{L}0-9][\p{L}0-9 _-]{1,23}$/u.test(cleanName)) {
      const error = new Error('Display name must be 2–24 characters.'); error.status = 400; throw error;
    }
    if (cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      const error = new Error('Enter a valid email address.'); error.status = 400; throw error;
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      const error = new Error('Password must be 8–128 characters.'); error.status = 400; throw error;
    }
    if (Object.values(users).some(user => user.email === cleanEmail)) {
      const error = new Error('An account with that email already exists.'); error.status = 409; throw error;
    }
    const id = crypto.randomBytes(12).toString('hex');
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = (await scrypt(password, salt, 64)).toString('hex');
    if (Object.values(users).some(user => user.email === cleanEmail)) {
      const error = new Error('An account with that email already exists.'); error.status = 409; throw error;
    }
    const user = { id, name: cleanName, email: cleanEmail, salt, passwordHash, createdAt: new Date(now()).toISOString() };
    users[id] = user;
    write(usersFile, users);
    return issueSession(user);
  }

  async function login({ email, password }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const user = Object.values(users).find(item => item.email === cleanEmail);
    if (!user || typeof password !== 'string' || password.length > 128) {
      const error = new Error('Email or password is incorrect.'); error.status = 401; throw error;
    }
    const candidate = await scrypt(password, user.salt, 64);
    const expected = Buffer.from(user.passwordHash, 'hex');
    if (candidate.length !== expected.length || !crypto.timingSafeEqual(candidate, expected)) {
      const error = new Error('Email or password is incorrect.'); error.status = 401; throw error;
    }
    return issueSession(user);
  }

  function issueSession(user) {
    const token = crypto.randomBytes(32).toString('base64url');
    sessions[tokenHash(token)] = { userId: user.id, expiresAt: now() + 7 * 24 * 60 * 60 * 1000 };
    write(sessionsFile, sessions);
    return { token, user: publicUser(user), expiresAt: sessions[tokenHash(token)].expiresAt };
  }

  function resolve(token) {
    if (typeof token !== 'string' || token.length < 32 || token.length > 128) return null;
    const hash = tokenHash(token);
    const session = sessions[hash];
    if (!session) return null;
    if (session.expiresAt <= now() || !users[session.userId]) {
      delete sessions[hash]; write(sessionsFile, sessions); return null;
    }
    return publicUser(users[session.userId]);
  }

  function revoke(token) {
    if (typeof token !== 'string') return;
    const hash = tokenHash(token);
    if (sessions[hash]) { delete sessions[hash]; write(sessionsFile, sessions); }
  }

  return { register, login, resolve, revoke, publicUser };
}

module.exports = { createAuthStore };

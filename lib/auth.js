'use strict';

/**
 * 账号与会话管理：
 * - 密码使用 scrypt 加盐哈希存储（crypto.timingSafeEqual 校验）
 * - 会话令牌持久化在 <data>/sessions.json，支持重启后保持登录
 * - Cookie: panel_session（HttpOnly / SameSite=Lax）
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');

const SESSIONS_FILE = path.join(config.DATA_DIR, 'sessions.json');
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 天滑动过期
const COOKIE_NAME = 'panel_session';

let sessions = {};
let saveTimer = null;

function ensureDir(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch (err) { /* noop */ }
}

function loadSessions() {
  try {
    const raw = fs.readFileSync(SESSIONS_FILE, 'utf8');
    const data = JSON.parse(raw);
    if (data && typeof data === 'object' && data.sessions && typeof data.sessions === 'object') {
      sessions = data.sessions;
    }
  } catch (err) {
    sessions = {};
  }
  // 清理过期会话
  const now = Date.now();
  let changed = false;
  for (const [token, s] of Object.entries(sessions)) {
    if (!s || s.expiresAt <= now) { delete sessions[token]; changed = true; }
  }
  if (changed) persistSessions(true);
}

function persistSessions(immediate = false) {
  const write = () => {
    try {
      ensureDir(config.DATA_DIR);
      const tmp = SESSIONS_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ sessions }, null, 2));
      fs.renameSync(tmp, SESSIONS_FILE);
    } catch (err) {
      console.error('[auth] 会话写入失败:', err.message);
    }
  };
  if (immediate) {
    clearTimeout(saveTimer);
    saveTimer = null;
    write();
    return;
  }
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; write(); }, 400);
  if (saveTimer.unref) saveTimer.unref();
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const hash = crypto.scryptSync(String(password), parts[1], 64);
    const expected = Buffer.from(parts[2], 'hex');
    if (hash.length !== expected.length) return false;
    return crypto.timingSafeEqual(hash, expected);
  } catch (err) {
    return false;
  }
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessions[token] = { userId, createdAt: now, lastSeen: now, expiresAt: now + SESSION_TTL_MS };
  persistSessions();
  return { token, expiresAt: now + SESSION_TTL_MS };
}

function getSession(token) {
  if (!token || typeof token !== 'string') return null;
  const s = sessions[token];
  if (!s) return null;
  const now = Date.now();
  if (s.expiresAt <= now) {
    delete sessions[token];
    persistSessions();
    return null;
  }
  // 滑动续期（每次校验后顺延）
  s.lastSeen = now;
  s.expiresAt = now + SESSION_TTL_MS;
  persistSessions();
  return s;
}

function destroySession(token) {
  if (!token || !sessions[token]) return false;
  delete sessions[token];
  persistSessions(true);
  return true;
}

function destroyUserSessions(userId) {
  let removed = 0;
  for (const [token, s] of Object.entries(sessions)) {
    if (s.userId === userId) { delete sessions[token]; removed += 1; }
  }
  if (removed) persistSessions(true);
  return removed;
}

function parseCookies(header) {
  const out = {};
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    let value = part.slice(idx + 1).trim();
    try { value = decodeURIComponent(value); } catch (err) { /* keep raw */ }
    if (key) out[key] = value;
  }
  return out;
}

function sessionTokenFrom(req) {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[COOKIE_NAME]) return cookies[COOKIE_NAME];
  const header = String(req.headers['x-panel-token'] || '').trim();
  return header || null;
}

function sessionCookie(token, { maxAgeMs = SESSION_TTL_MS } = {}) {
  const maxAge = Math.floor(maxAgeMs / 1000);
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

function clearCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

module.exports = {
  COOKIE_NAME,
  SESSION_TTL_MS,
  loadSessions,
  hashPassword,
  verifyPassword,
  createSession,
  getSession,
  destroySession,
  destroyUserSessions,
  sessionTokenFrom,
  sessionCookie,
  clearCookie,
};

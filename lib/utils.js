'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function uid(prefix = '') {
  const raw = crypto.randomBytes(6).toString('hex');
  return prefix ? `${prefix}-${raw}` : raw;
}

function uuid() {
  return crypto.randomUUID();
}

function stableUuid(input) {
  const hash = crypto.createHash('md5').update(String(input)).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-3${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function shortHash(input) {
  return crypto.createHash('sha1').update(String(input)).digest('hex').slice(0, 8);
}

function hashNumber(input) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value, digits = 1) {
  const p = 10 ** digits;
  return Math.round(value * p) / p;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        const err = new Error('请求体过大');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req, limit = 1024 * 1024) {
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch (err) {
    const e = new Error('无效的 JSON 请求体');
    e.status = 400;
    throw e;
  }
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** i;
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

function relativeTime(iso, now = Date.now()) {
  const diff = Math.max(0, now - new Date(iso).getTime());
  const m = Math.floor(diff / 60000);
  if (m < 1) return '刚刚';
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} 天前`;
  const mo = Math.floor(d / 30);
  return `${mo} 个月前`;
}

function isTextFile(name) {
  const binaryExt = new Set([
    '.jar', '.zip', '.gz', '.tgz', '.rar', '.7z', '.mca', '.dat', '.dat_old', '.bin', '.png',
    '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.class', '.so', '.dll', '.exe', '.woff2',
    '.woff', '.ttf', '.mp3', '.ogg', '.wav', '.mp4', '.lock', '.db', '.sqlite',
  ]);
  return !binaryExt.has(path.extname(name).toLowerCase());
}

function safeFileName(name) {
  return String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 120);
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

module.exports = {
  uid,
  uuid,
  stableUuid,
  shortHash,
  hashNumber,
  clamp,
  round,
  ensureDir,
  readBody,
  readJson,
  httpError,
  formatBytes,
  relativeTime,
  isTextFile,
  safeFileName,
  isInside,
};

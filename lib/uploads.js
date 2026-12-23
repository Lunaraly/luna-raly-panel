'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const importer = require('./importer');
const { httpError, ensureDir, formatBytes } = require('./utils');

const UPLOAD_DIR = path.join(config.DATA_DIR, 'tmp', 'uploads');
const CHUNK_SIZE = 8 * 1024 * 1024;
const MAX_CHUNK_BYTES = CHUNK_SIZE + 256 * 1024;
const STALE_MS = 2 * 3600 * 1000;
const MAX_SESSIONS = 8;
const uploads = new Map();

function cleanupStale() {
  const now = Date.now();
  for (const [id, item] of uploads) {
    if (now - item.createdAt > STALE_MS) removeUpload(id);
  }
  try {
    for (const name of fs.readdirSync(UPLOAD_DIR)) {
      const fp = path.join(UPLOAD_DIR, name);
      let stat;
      try { stat = fs.statSync(fp); } catch (err) { continue; }
      if (!stat.isFile()) continue;
      const id = name.replace(/\.part$/, '');
      if (!uploads.has(id) && now - stat.mtimeMs > STALE_MS) {
        try { fs.rmSync(fp, { force: true }); } catch (err) { /* ignore */ }
      }
    }
  } catch (err) { /* ignore */ }
}

function init() {
  ensureDir(UPLOAD_DIR);
  cleanupStale();
}

function createUpload({ name, size }) {
  cleanupStale();
  const cleanName = importer.sanitizePackageName(name);
  const ext = path.extname(cleanName).toLowerCase();
  if (!cleanName || (ext !== '.jar' && ext !== '.zip')) {
    throw httpError(400, '仅支持上传 .jar 服务端核心，或包含核心与配置的 .zip 整合包');
  }
  const bytes = Number(size);
  if (!Number.isFinite(bytes) || bytes <= 0) throw httpError(400, '文件大小无效');
  if (bytes > importer.MAX_PACKAGE_BYTES) {
    throw httpError(413, `服务端文件不能超过 ${formatBytes(importer.MAX_PACKAGE_BYTES)}`);
  }
  if (uploads.size >= MAX_SESSIONS) {
    throw httpError(429, '同时进行的上传会话过多，请稍候再试');
  }
  const id = `up-${Date.now().toString(36)}-${crypto.randomBytes(5).toString('hex')}`;
  ensureDir(UPLOAD_DIR);
  const filePath = path.join(UPLOAD_DIR, `${id}.part`);
  fs.writeFileSync(filePath, Buffer.alloc(0));
  uploads.set(id, {
    id, name: cleanName, size: bytes, received: 0, filePath, createdAt: Date.now(), inspection: null,
  });
  return { uploadId: id, chunkSize: CHUNK_SIZE, maxBytes: importer.MAX_PACKAGE_BYTES };
}

function getUpload(id) {
  return uploads.get(String(id || '')) || null;
}

function appendChunk(id, offset, buffer) {
  const item = uploads.get(String(id || ''));
  if (!item) throw httpError(404, '上传会话已失效，请重新选择文件');
  if (!buffer || !buffer.length) throw httpError(400, '上传分片为空');
  if (item.received >= item.size) throw httpError(409, '文件已上传完成');
  const pos = Number(offset);
  if (!Number.isInteger(pos) || pos < 0) throw httpError(400, '分片位置无效');
  if (pos !== item.received) {
    const err = httpError(409, `分片位置不一致（服务器已收到 ${item.received} 字节）`);
    err.received = item.received;
    throw err;
  }
  if (item.received + buffer.length > item.size) {
    throw httpError(413, `上传数据超出文件声明大小（${formatBytes(item.size)}）`);
  }
  fs.appendFileSync(item.filePath, buffer);
  item.received += buffer.length;
  return { received: item.received, size: item.size };
}

function removeUpload(id) {
  const key = String(id || '');
  const item = uploads.get(key);
  if (item) {
    uploads.delete(key);
    try { fs.rmSync(item.filePath, { force: true }); } catch (err) { /* ignore */ }
  }
  return Boolean(item);
}

module.exports = {
  init,
  cleanupStale,
  createUpload,
  getUpload,
  appendChunk,
  removeUpload,
  CHUNK_SIZE,
  MAX_CHUNK_BYTES,
};

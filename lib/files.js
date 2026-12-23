'use strict';

const fs = require('fs');
const path = require('path');
const store = require('./store');
const {
  httpError, isTextFile, safeFileName, isInside,
} = require('./utils');

const MAX_EDITABLE = 512 * 1024;
const MAX_WRITE = 1024 * 1024;

function resolveServerPath(serverId, rel = '') {
  const root = store.filesDir(serverId);
  if (!fs.existsSync(root)) throw httpError(404, '服务器文件目录不存在');
  const normalized = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  const abs = path.resolve(root, normalized);
  if (!isInside(root, abs)) throw httpError(403, '非法路径');
  const relPath = path.relative(root, abs).split(path.sep).join('/');
  return { root, abs, rel: relPath };
}

function extOf(name) {
  const ext = path.extname(name).toLowerCase();
  return ext ? ext.slice(1) : '';
}

function listFiles(serverId, rel = '') {
  const { abs, rel: relPath } = resolveServerPath(serverId, rel);
  if (!fs.existsSync(abs)) throw httpError(404, '目录不存在');
  if (!fs.statSync(abs).isDirectory()) throw httpError(400, '不是目录');
  const entries = [];
  for (const item of fs.readdirSync(abs, { withFileTypes: true })) {
    if (item.name === '.DS_Store') continue;
    const full = path.join(abs, item.name);
    let stat;
    try {
      stat = fs.lstatSync(full);
    } catch (err) {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    const isDir = stat.isDirectory();
    const entryRel = relPath ? path.posix.join(relPath, item.name) : item.name;
    entries.push({
      name: item.name,
      path: entryRel,
      type: isDir ? 'dir' : 'file',
      size: isDir ? 0 : stat.size,
      mtime: stat.mtime.toISOString(),
      ext: isDir ? '' : extOf(item.name),
      editable: !isDir && isTextFile(item.name) && stat.size <= MAX_EDITABLE,
    });
  }
  entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
  });
  const parts = relPath ? relPath.split('/') : [];
  const parent = parts.length ? parts.slice(0, -1).join('/') : null;
  return {
    path: relPath,
    parent,
    entries,
  };
}

function readFileContent(serverId, rel) {
  if (!rel) throw httpError(400, '缺少文件路径');
  const { abs, rel: relPath } = resolveServerPath(serverId, rel);
  if (!fs.existsSync(abs)) throw httpError(404, '文件不存在');
  const stat = fs.statSync(abs);
  if (stat.isDirectory()) throw httpError(400, '无法编辑文件夹');
  if (!isTextFile(abs)) throw httpError(415, '二进制文件不支持在线编辑，请下载后查看');
  if (stat.size > MAX_EDITABLE) throw httpError(413, '文件超过 512 KB，请下载后编辑');
  const buf = fs.readFileSync(abs);
  if (buf.includes(0)) throw httpError(415, '二进制文件不支持在线编辑，请下载后查看');
  return {
    path: relPath,
    name: path.basename(abs),
    content: buf.toString('utf8'),
    size: stat.size,
    mtime: stat.mtime.toISOString(),
    editable: true,
  };
}

function saveFileContent(serverId, rel, content) {
  if (!rel) throw httpError(400, '缺少文件路径');
  const text = String(content ?? '');
  if (Buffer.byteLength(text, 'utf8') > MAX_WRITE) throw httpError(413, '文件内容超过 1 MB 限制');
  const { abs, rel: relPath, root } = resolveServerPath(serverId, rel);
  if (abs === root) throw httpError(400, '不能写入根目录');
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) throw httpError(400, '目标是文件夹');
  const parent = path.dirname(abs);
  if (!isInside(root, parent) || !fs.existsSync(parent)) throw httpError(400, '上级目录不存在');
  if (!isTextFile(abs)) throw httpError(415, '该类型文件不支持在线保存');
  fs.writeFileSync(abs, text, 'utf8');
  const stat = fs.statSync(abs);
  return {
    path: relPath,
    size: stat.size,
    mtime: stat.mtime.toISOString(),
  };
}

function mkdir(serverId, rel, name) {
  const clean = safeFileName(name);
  if (!clean || clean === '.' || clean === '..') throw httpError(400, '文件夹名称无效');
  const { root, abs, rel: relPath } = resolveServerPath(serverId, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw httpError(400, '上级目录不存在');
  const target = path.join(abs, clean);
  if (!isInside(root, target)) throw httpError(403, '非法路径');
  if (fs.existsSync(target)) throw httpError(409, '同名文件或文件夹已存在');
  fs.mkdirSync(target);
  return { path: relPath ? path.posix.join(relPath, clean) : clean };
}

function createFile(serverId, rel, name) {
  const clean = safeFileName(name);
  if (!clean || clean === '.' || clean === '..') throw httpError(400, '文件名无效');
  const { root, abs, rel: relPath } = resolveServerPath(serverId, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw httpError(400, '上级目录不存在');
  const target = path.join(abs, clean);
  if (!isInside(root, target)) throw httpError(403, '非法路径');
  if (fs.existsSync(target)) throw httpError(409, '同名文件或文件夹已存在');
  fs.writeFileSync(target, '', 'utf8');
  return { path: relPath ? path.posix.join(relPath, clean) : clean };
}

function renamePath(serverId, rel, newName) {
  const clean = safeFileName(newName);
  if (!clean || clean === '.' || clean === '..') throw httpError(400, '名称无效');
  if (!rel) throw httpError(400, '不能重命名根目录');
  const { abs, rel: relPath } = resolveServerPath(serverId, rel);
  if (!fs.existsSync(abs)) throw httpError(404, '文件或文件夹不存在');
  const target = path.join(path.dirname(abs), clean);
  if (target === abs) return { path: relPath, name: clean };
  if (fs.existsSync(target)) throw httpError(409, '同名文件或文件夹已存在');
  fs.renameSync(abs, target);
  const parentRel = path.posix.dirname(relPath);
  return { path: parentRel === '.' ? clean : path.posix.join(parentRel, clean), name: clean };
}

function deletePaths(serverId, paths) {
  const list = Array.isArray(paths) ? paths : [paths];
  if (!list.length) throw httpError(400, '未指定要删除的文件');
  const { abs: rootAbs } = resolveServerPath(serverId, '');
  let count = 0;
  for (const rel of list) {
    if (!rel) throw httpError(400, '不能删除根目录');
    const { abs } = resolveServerPath(serverId, rel);
    if (abs === rootAbs) throw httpError(400, '不能删除根目录');
    if (!fs.existsSync(abs)) continue;
    fs.rmSync(abs, { recursive: true, force: true });
    count += 1;
  }
  return { deleted: count };
}

function uploadFile(serverId, relDir, fileName, buffer) {
  const clean = safeFileName(fileName);
  if (!clean || clean === '.' || clean === '..') throw httpError(400, '文件名无效');
  if (!buffer || !buffer.length) throw httpError(400, '文件内容为空');
  if (buffer.length > 64 * 1024 * 1024) throw httpError(413, '单文件上传上限为 64 MB');
  const { root, abs, rel: relPath } = resolveServerPath(serverId, relDir);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw httpError(400, '上传目录不存在');
  const target = path.join(abs, clean);
  if (!isInside(root, target)) throw httpError(403, '非法路径');
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) throw httpError(409, '已存在同名文件夹');
  fs.writeFileSync(target, buffer);
  const stat = fs.statSync(target);
  return {
    path: relPath ? path.posix.join(relPath, clean) : clean,
    name: clean,
    size: stat.size,
  };
}

function fileForDownload(serverId, rel) {
  if (!rel) throw httpError(400, '缺少文件路径');
  const { abs, rel: relPath } = resolveServerPath(serverId, rel);
  if (!fs.existsSync(abs)) throw httpError(404, '文件不存在');
  const stat = fs.statSync(abs);
  if (stat.isDirectory()) throw httpError(400, '暂不支持直接下载文件夹，请先备份服务器');
  return {
    abs, name: path.basename(abs), rel: relPath, size: stat.size,
  };
}

module.exports = {
  resolveServerPath,
  listFiles,
  readFileContent,
  saveFileContent,
  mkdir,
  createFile,
  renamePath,
  deletePaths,
  uploadFile,
  fileForDownload,
  MAX_EDITABLE,
};

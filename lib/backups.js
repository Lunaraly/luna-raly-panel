'use strict';

const fs = require('fs');
const path = require('path');
const { execFile, execFileSync } = require('child_process');
const store = require('./store');
const { uid, httpError, ensureDir, formatBytes } = require('./utils');

function pad(n) {
  return String(n).padStart(2, '0');
}

function fileStamp(date = new Date()) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

function zipPathFor(backup) {
  return path.join(store.backupDir(backup.serverId), backup.fileName);
}

function zipDirectory(sourceDir, targetZip) {
  return new Promise((resolve, reject) => {
    ensureDir(path.dirname(targetZip));
    execFile('zip', ['-r', '-q', targetZip, '.'], {
      cwd: sourceDir,
      maxBuffer: 8 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr?.toString().trim() || err.message));
        return;
      }
      resolve();
    });
  });
}

function unzipInto(sourceZip, destDir) {
  return new Promise((resolve, reject) => {
    ensureDir(destDir);
    execFile('unzip', ['-o', '-q', sourceZip, '-d', destDir], {
      maxBuffer: 8 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr?.toString().trim() || err.message));
        return;
      }
      resolve();
    });
  });
}

function initBackups() {
  const state = store.getState();
  let changed = false;
  state.backups.forEach((backup) => {
    if (backup.status !== 'completed') return;
    const target = zipPathFor(backup);
    const server = store.findServer(backup.serverId);
    if (!server) return;
    if (!fs.existsSync(target)) {
      try {
        ensureDir(path.dirname(target));
        execFileSync('zip', ['-r', '-q', target, '.'], {
          cwd: store.filesDir(server.id),
          stdio: 'ignore',
          maxBuffer: 8 * 1024 * 1024,
        });
      } catch (err) {
        console.error(`[backups] 生成种子备份失败 ${backup.fileName}:`, err.message);
        backup.status = 'failed';
        backup.note = '种子归档生成失败';
        changed = true;
        return;
      }
    }
    try {
      const stat = fs.statSync(target);
      if (backup.sizeBytes !== stat.size) {
        backup.sizeBytes = stat.size;
        changed = true;
      }
    } catch (err) {
      // ignore
    }
  });
  if (changed) store.saveNow();
  return state.backups;
}

function pruneIfNeeded(server) {
  const limit = server.limits?.backups || 8;
  const mine = store.getState().backups.filter((b) => b.serverId === server.id);
  const active = mine.filter((b) => b.status !== 'failed');
  if (active.length < limit) return;
  const candidates = active.filter((b) => !b.locked && b.status === 'completed').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (!candidates.length) {
    throw httpError(409, `备份数量已达到上限（${limit} 份），请先删除或解锁一份旧备份`);
  }
  const victim = candidates[0];
  removeBackupFiles(victim);
  const state = store.getState();
  state.backups = state.backups.filter((b) => b.id !== victim.id);
}

function removeBackupFiles(backup) {
  try {
    fs.rmSync(zipPathFor(backup), { force: true });
  } catch (err) {
    // ignore
  }
}

function startBackup(server, opts = {}) {
  pruneIfNeeded(server);
  const state = store.getState();
  const now = new Date();
  const slug = server.slug || server.id;
  const baseName = `${slug}-${fileStamp(now)}`;
  const existing = new Set(state.backups.map((b) => b.fileName));
  let fileName = `${baseName}.zip`;
  let n = 2;
  while (existing.has(fileName)) {
    fileName = `${baseName}-${n}.zip`;
    n += 1;
  }
  const record = {
    id: uid('bk'),
    serverId: server.id,
    name: opts.name || `手动备份 · ${pad(now.getMonth() + 1)}月${pad(now.getDate())}日 ${pad(now.getHours())}:${pad(now.getMinutes())}`,
    fileName,
    sizeBytes: 0,
    createdAt: now.toISOString(),
    status: 'creating',
    locked: !!opts.locked,
    note: opts.note || '由 Luna Raly面板创建',
    createdBy: opts.createdBy || '林澈',
  };
  state.backups.push(record);
  store.scheduleSave(1000);

  const done = (async () => {
    try {
      const target = zipPathFor(record);
      await zipDirectory(store.filesDir(server.id), target);
      const stat = fs.statSync(target);
      record.sizeBytes = stat.size;
      record.status = 'completed';
      store.saveNow();
      return record;
    } catch (err) {
      record.status = 'failed';
      record.note = `打包失败：${err.message}`.slice(0, 160);
      store.saveNow();
      throw err;
    }
  })();
  // 防止未处理的 Promise 拒绝导致进程退出
  done.catch(() => {});
  return { record, done };
}

function findBackup(id) {
  return store.getState().backups.find((b) => b.id === id) || null;
}

function deleteBackup(id) {
  const backup = findBackup(id);
  if (!backup) throw httpError(404, '备份不存在');
  if (backup.locked) throw httpError(409, '该备份已锁定，请先解锁后再删除');
  if (backup.status === 'creating') throw httpError(409, '备份正在创建中，请稍候');
  removeBackupFiles(backup);
  const state = store.getState();
  state.backups = state.backups.filter((b) => b.id !== id);
  store.saveNow();
  return backup;
}

function setBackupLock(id, locked) {
  const backup = findBackup(id);
  if (!backup) throw httpError(404, '备份不存在');
  backup.locked = !!locked;
  store.saveNow();
  return backup;
}

async function restoreBackup(id) {
  const backup = findBackup(id);
  if (!backup) throw httpError(404, '备份不存在');
  const target = zipPathFor(backup);
  if (!fs.existsSync(target)) throw httpError(404, '备份归档文件不存在');
  const server = store.findServer(backup.serverId);
  await unzipInto(target, store.filesDir(server.id));
  return backup;
}

function getBackupStats(serverId) {
  const list = store.getState().backups.filter((b) => b.serverId === serverId);
  const completed = list.filter((b) => b.status === 'completed');
  return {
    count: list.length,
    totalBytes: completed.reduce((sum, b) => sum + (b.sizeBytes || 0), 0),
    limit: store.findServer(serverId)?.limits?.backups || 8,
  };
}

module.exports = {
  initBackups,
  startBackup,
  findBackup,
  deleteBackup,
  setBackupLock,
  restoreBackup,
  getBackupStats,
  zipPathFor,
  formatBytes,
};

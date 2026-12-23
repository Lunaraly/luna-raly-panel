'use strict';

const fs = require('fs');
const path = require('path');
const {
  DATA_DIR, SERVERS_DIR, BACKUPS_DIR, STATE_FILE, SEED_VERSION,
} = require('./config');
const seed = require('./seed');
const { ensureDir } = require('./utils');

let state = null;
let saveTimer = null;

function serverDir(serverId) {
  return path.join(SERVERS_DIR, serverId);
}

function filesDir(serverId) {
  return path.join(serverDir(serverId), 'files');
}

function markerPath(serverId) {
  return path.join(serverDir(serverId), '.seeded');
}

function backupDir(serverId) {
  return path.join(BACKUPS_DIR, serverId);
}

function saveNow() {
  if (!state) return;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  state.meta.updatedAt = new Date().toISOString();
  ensureDir(DATA_DIR);
  const tmp = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, STATE_FILE);
}

function scheduleSave(delay = 4000) {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      saveNow();
    } catch (err) {
      console.error('[store] 保存失败:', err.message);
    }
  }, delay);
  if (saveTimer.unref) saveTimer.unref();
}

function cleanupTrash() {
  if (fs.existsSync(DATA_DIR)) {
    // 只清理本项目 data 目录下由面板生成的种子内容
    fs.rmSync(SERVERS_DIR, { recursive: true, force: true });
    fs.rmSync(BACKUPS_DIR, { recursive: true, force: true });
    fs.rmSync(STATE_FILE, { force: true });
    fs.rmSync(`${STATE_FILE}.tmp`, { force: true });
  }
}

function seedServerIfNeeded(server) {
  const files = filesDir(server.id);
  const marker = markerPath(server.id);
  let current = null;
  try {
    current = fs.readFileSync(marker, 'utf8').trim();
  } catch (err) {
    current = null;
  }
  if (current === String(SEED_VERSION) && fs.existsSync(files)) return;
  fs.rmSync(serverDir(server.id), { recursive: true, force: true });
  ensureDir(serverDir(server.id));
  ensureDir(backupDir(server.id));
  seed.seedServerFiles(server, files);
  fs.writeFileSync(marker, String(SEED_VERSION));
}

function normalizeLoadedState(loaded) {
  loaded.meta = loaded.meta || {};
  loaded.nodes = loaded.nodes || [];
  loaded.users = loaded.users || [];
  loaded.activities = loaded.activities || [];
  loaded.backups = loaded.backups || [];
  loaded.servers = (loaded.servers || []).map((server) => {
    const runtime = server.runtime || {};
    runtime.metrics = Array.isArray(runtime.metrics) ? runtime.metrics : [];
    runtime.logs = Array.isArray(runtime.logs) ? runtime.logs.slice(-600) : [];
    runtime.state = ['running', 'offline', 'starting', 'stopping', 'restarting'].includes(runtime.state) ? runtime.state : 'offline';
    runtime.usage = runtime.usage || { cpu: 0, memoryMb: 0, diskMb: 0, rx: 0, tx: 0 };
    runtime.tps = Number(runtime.tps) || 0;
    runtime.bootProgress = Number(runtime.bootProgress) || 0;
    if (['starting', 'stopping', 'restarting'].includes(runtime.state)) {
      runtime.state = 'offline';
      runtime.startedAt = null;
      runtime.bootProgress = 0;
      runtime.usage = { ...runtime.usage, cpu: 0, memoryMb: 0, rx: 0, tx: 0 };
      runtime.tps = 0;
    }
    runtime.logs.forEach((l) => {
      if (typeof l.ts === 'string') l.ts = new Date(l.ts).getTime();
    });
    server.runtime = runtime;
    server.schedules = (server.schedules || []).map((s) => ({ ...s, nextRunAt: null, lastRunAt: s.lastRunAt || null }));
    return server;
  });
  loaded.backups = loaded.backups.map((b) => {
    if (b.status === 'creating') {
      return { ...b, status: 'failed', note: b.note || '面板重启，任务已中断' };
    }
    return b;
  });
  return loaded;
}

function initStore({ forceReset = false } = {}) {
  ensureDir(DATA_DIR);
  let needSeed = forceReset || !fs.existsSync(STATE_FILE);
  if (!needSeed) {
    try {
      const loaded = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (loaded?.meta?.seedVersion !== SEED_VERSION) {
        needSeed = true;
      } else {
        state = normalizeLoadedState(loaded);
      }
    } catch (err) {
      console.warn('[store] 状态文件损坏，重新生成种子数据:', err.message);
      needSeed = true;
    }
  }
  if (needSeed) {
    cleanupTrash();
    ensureDir(SERVERS_DIR);
    ensureDir(BACKUPS_DIR);
    state = seed.buildState(Date.now());
    state.servers.forEach((server) => seedServerIfNeeded(server));
    saveNow();
  } else {
    state.servers.forEach((server) => seedServerIfNeeded(server));
    ensureDir(BACKUPS_DIR);
    state.servers.forEach((s) => ensureDir(backupDir(s.id)));
  }
  return state;
}

function getState() {
  if (!state) initStore();
  return state;
}

function findServer(id) {
  return getState().servers.find((s) => s.id === id) || null;
}

function addActivity(serverId, { type = 'system', actor = '系统', text, detail = '' }) {
  const entry = {
    id: `act-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`,
    serverId,
    ts: Date.now(),
    type,
    actor,
    text,
    detail,
  };
  state.activities.unshift(entry);
  if (state.activities.length > 500) state.activities.length = 500;
  scheduleSave(1500);
  return entry;
}

function getServerActivities(serverId, limit = 40) {
  return state.activities.filter((a) => a.serverId === serverId).slice(0, limit);
}

function addServer(server) {
  const marker = seedServerIfNeeded(server);
  state.servers.push(server);
  scheduleSave(500);
  return server;
}

function removeServer(id) {
  const idx = state.servers.findIndex((s) => s.id === id);
  if (idx < 0) return null;
  const [server] = state.servers.splice(idx, 1);
  state.backups = state.backups.filter((b) => b.serverId !== id);
  state.activities = state.activities.filter((a) => a.serverId !== id);
  const dataRoot = `${path.resolve(DATA_DIR)}${path.sep}`;
  [serverDir(id), backupDir(id)].forEach((dir) => {
    const target = path.resolve(dir);
    if (target.startsWith(dataRoot)) {
      fs.rmSync(target, { recursive: true, force: true });
    }
  });
  ensureDir(BACKUPS_DIR);
  saveNow();
  return server;
}

function normalizeActivity(serverId, tuple, actorDefault = '系统') {
  const [minutesAgo, type, actor, text, detail] = tuple;
  return {
    id: `act-${serverId}-${Date.now().toString(36)}`,
    serverId,
    ts: Date.now() - (minutesAgo || 0) * 60000,
    type,
    actor: actor || actorDefault,
    text,
    detail: detail || '',
  };
}

module.exports = {
  initStore,
  getState,
  saveNow,
  scheduleSave,
  findServer,
  serverDir,
  filesDir,
  markerPath,
  backupDir,
  addActivity,
  getServerActivities,
  addServer,
  removeServer,
  seedServerIfNeeded,
  normalizeActivity,
  cleanupTrash,
};

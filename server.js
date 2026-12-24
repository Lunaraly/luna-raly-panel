'use strict';

process.env.TZ = process.env.TZ || 'Asia/Shanghai';

const http = require('http');
const fs = require('fs');
const path = require('path');

const config = require('./lib/config');
const store = require('./lib/store');
const backups = require('./lib/backups');
const files = require('./lib/files');
const seed = require('./lib/seed');
const cron = require('./lib/cron');
const importer = require('./lib/importer');
const uploads = require('./lib/uploads');
const runtimes = require('./lib/runtimes');
const runtimeInstall = require('./lib/runtime-install');
const auth = require('./lib/auth');
const { AsyncLocalStorage } = require('async_hooks');
const { PanelRuntime } = require('./lib/runtime');
const {
  httpError, readJson, readBody, uid, ensureDir, isInside, formatBytes, relativeTime,
} = require('./lib/utils');

const { PUBLIC_DIR, PORT, HOST, PALETTES, SOFTWARE } = config;

/* ----------------------------- 初始化 ----------------------------- */

store.initStore();
backups.initBackups();
uploads.init();
auth.loadSessions();
const rt = new PanelRuntime();
rt.start();

const sseClients = new Set();

rt.on('sse', ({ serverId, event, data }) => {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    if (client.serverId !== serverId) continue;
    try {
      client.res.write(payload);
    } catch (err) {
      sseClients.delete(client);
    }
  }
});

const heartbeat = setInterval(() => {
  for (const client of sseClients) {
    try {
      client.res.write(': heartbeat\n\n');
    } catch (err) {
      sseClients.delete(client);
    }
  }
}, 15000);
if (heartbeat.unref) heartbeat.unref();

/* ----------------------------- 响应辅助 ----------------------------- */

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
  });
  res.end(body);
}

function sendError(res, err) {
  const status = err.status || 500;
  if (status >= 500) console.error('[api] 未处理错误:', err);
  const payload = { error: err.message || '服务器内部错误' };
  if (err.code) payload.code = err.code;
  if (err.details) payload.details = err.details;
  if (err.received !== undefined) payload.received = err.received;
  sendJson(res, status, payload);
}

function requireServer(id) {
  const server = store.findServer(id);
  if (!server) throw httpError(404, '服务器不存在');
  return server;
}

const requestStore = new AsyncLocalStorage();

const ROLES = {
  root: { label: '超级管理员', level: 4 },
  admin: { label: '管理员', level: 3 },
  support: { label: '技术支持', level: 2 },
  viewer: { label: '只读访客', level: 1 },
};
const WRITE_ROLES = new Set(['root', 'admin']);

function currentUser() {
  const ctx = requestStore.getStore();
  return ctx ? ctx.user : null;
}

function currentToken() {
  const ctx = requestStore.getStore();
  return ctx ? ctx.token : null;
}

function actorName() {
  return currentUser()?.name || '系统';
}

function publicUser(user) {
  if (!user) return null;
  const { passwordHash, ...rest } = user;
  return rest;
}

function requireRoot() {
  const me = currentUser();
  if (!me || me.role !== 'root') throw httpError(403, '仅超级管理员可执行此操作');
  return me;
}

function validateNewAccount({ name, email, password }) {
  const n = String(name || '').trim();
  const e = String(email || '').trim().toLowerCase();
  const pw = String(password || '');
  if (n.length < 2 || n.length > 16) throw httpError(400, '显示名称长度需为 2–16 个字符');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw httpError(400, '邮箱格式不正确');
  if (pw.length < 8 || pw.length > 72) throw httpError(400, '密码长度需为 8–72 个字符');
  return { name: n, email: e, password: pw };
}

/* 登录失败限流：按 IP，15 分钟窗口内最多 10 次失败 */
const loginFails = new Map();
function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'local';
}
function loginRateCheck(req) {
  const rec = loginFails.get(clientIp(req));
  if (rec && rec.count >= 10 && Date.now() - rec.firstAt < 15 * 60 * 1000) {
    throw httpError(429, '尝试次数过多，请 15 分钟后再试');
  }
}
function recordLoginFail(req) {
  const ip = clientIp(req);
  const now = Date.now();
  const rec = loginFails.get(ip);
  if (!rec || now - rec.firstAt > 15 * 60 * 1000) {
    loginFails.set(ip, { firstAt: now, count: 1 });
  } else {
    rec.count += 1;
  }
}

function requireBackup(serverId, backupId) {
  const backup = backups.findBackup(backupId);
  if (!backup || backup.serverId !== serverId) throw httpError(404, '备份不存在');
  return backup;
}

function requireSchedule(server, scheduleId) {
  const schedule = server.schedules.find((s) => s.id === scheduleId);
  if (!schedule) throw httpError(404, '计划任务不存在');
  return schedule;
}

function backupListFor(serverId) {
  return store.getState().backups
    .filter((b) => b.serverId === serverId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function serverPayload(server) {
  const node = store.getState().nodes.find((n) => n.id === server.nodeId);
  return {
    server: rt.publicServer(server),
    schedules: server.schedules,
    backups: backupListFor(server.id),
    backupStats: backups.getBackupStats(server.id),
    activities: store.getServerActivities(server.id, 80),
    node: node ? rt.nodeStats(node) : null,
    palettes: Object.values(PALETTES),
  };
}

function contentDisposition(name) {
  const fallback = String(name).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

const importJobs = new Map();
const IMPORT_JOB_TTL = 10 * 60 * 1000;

function cleanupImportJobs() {
  const now = Date.now();
  for (const [id, job] of importJobs) {
    if (job.status !== 'running' && now - job.touchedAt > IMPORT_JOB_TTL) importJobs.delete(id);
  }
}

function createImportJob(uploadItem, base) {
  cleanupImportJobs();
  const id = `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const job = {
    id,
    status: 'running',
    progress: { phase: 'prepare', processed: 0, total: 0, bytesDone: 0, bytesTotal: uploadItem.size },
    uploadId: uploadItem.id,
    createdAt: Date.now(),
    touchedAt: Date.now(),
  };
  importJobs.set(id, job);
  setImmediate(async () => {
    try {
      const result = await importer.createImportedServer(rt, {
        fileName: uploadItem.name,
        filePath: uploadItem.filePath,
        inspection: uploadItem.inspection || undefined,
        onProgress: (p) => { job.progress = p; job.touchedAt = Date.now(); },
        name: base.name,
        description: base.description,
        nodeId: base.nodeId,
        memoryMb: base.memoryMb,
        diskMb: base.diskMb,
        paletteId: base.paletteId,
        actor: base.actor,
      });
      job.result = {
        server: rt.summary(result.server),
        overview: rt.adminOverview(),
        detection: importer.publicInspection(result.inspection),
        portInfo: result.portInfo,
        writtenBytes: result.writtenBytes,
      };
      job.status = 'done';
      job.touchedAt = Date.now();
      uploads.removeUpload(uploadItem.id);
    } catch (err) {
      job.status = 'error';
      job.error = (err && err.message) || '导入失败';
      job.touchedAt = Date.now();
      if (err && err.status >= 500) console.error('[import] 导入失败:', err);
    }
  });
  return job;
}

function packagePortInfo(detection) {
  const props = detection.config && detection.config.properties;
  const original = props && Number.isInteger(props.port) ? props.port : null;
  if (!original) return null;
  const used = new Set();
  store.getState().servers.forEach((s) => (s.allocations || []).forEach((a) => used.add(Number(a.port))));
  const inUse = used.has(original);
  let suggested = original;
  if (inUse) {
    suggested = null;
    for (let p = 26010; p <= 26999; p += 1) {
      if (!used.has(p)) { suggested = p; break; }
    }
  }
  return { original, inUse, suggested };
}

/* ----------------------------- API 处理 ----------------------------- */

async function handleApi(req, res, url, seg) {
  const method = req.method;
  const query = url.searchParams;

  if (seg[1] === 'health' && method === 'GET') {
    sendJson(res, 200, { ok: true, time: new Date().toISOString(), name: 'Luna Raly面板' });
    return;
  }

  if (seg[1] === 'bootstrap' && method === 'GET') {
    const state = store.getState();
    sendJson(res, 200, {
      user: publicUser(currentUser()) || state.user,
      meta: state.meta,
      servers: state.servers.map((s) => rt.summary(s)),
      nodes: state.nodes.map(({ baseCpuCores, baseMemoryMb, baseDiskMb, ...n }) => n),
      palettes: Object.values(PALETTES),
    });
    return;
  }

  if (seg[1] === 'auth') {
    if (seg[2] === 'login' && seg[3] === undefined && method === 'POST') {
      const body = await readJson(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (!email || !password) throw httpError(400, '请输入邮箱与密码');
      loginRateCheck(req);
      const state = store.getState();
      const user = state.users.find((u) => u.email && u.email.toLowerCase() === email);
      if (!user || !auth.verifyPassword(password, user.passwordHash)) {
        recordLoginFail(req);
        throw httpError(401, '邮箱或密码不正确');
      }
      if (user.status === 'disabled') throw httpError(403, '该账号已被禁用，请联系超级管理员');
      user.lastSeen = new Date().toISOString();
      state.user = publicUser(user);
      store.saveNow();
      const { token } = auth.createSession(user.id);
      res.setHeader('Set-Cookie', auth.sessionCookie(token));
      sendJson(res, 200, { ok: true, user: publicUser(user) });
      return;
    }
    if (seg[2] === 'logout' && seg[3] === undefined && method === 'POST') {
      const token = currentToken() || auth.sessionTokenFrom(req);
      if (token) auth.destroySession(token);
      res.setHeader('Set-Cookie', auth.clearCookie());
      sendJson(res, 200, { ok: true });
      return;
    }
    if (seg[2] === 'me' && seg[3] === undefined && method === 'GET') {
      sendJson(res, 200, { user: publicUser(currentUser()) });
      return;
    }
    if (seg[2] === 'change-password' && seg[3] === undefined && method === 'POST') {
      const body = await readJson(req);
      const me = currentUser();
      const fresh = store.getState().users.find((u) => u.id === me.id);
      if (!fresh) throw httpError(404, '账号不存在');
      if (!auth.verifyPassword(String(body.current || ''), fresh.passwordHash)) {
        throw httpError(400, '当前密码不正确');
      }
      const next = String(body.next || '');
      if (next.length < 8 || next.length > 72) throw httpError(400, '新密码长度需为 8–72 个字符');
      fresh.passwordHash = auth.hashPassword(next);
      store.saveNow();
      sendJson(res, 200, { ok: true });
      return;
    }
    throw httpError(404, '接口不存在');
  }

  /* ----------------------------- 初始化引导 ----------------------------- */

  if (seg[1] === 'setup') {
    const state = store.getState();
    if (seg[2] === 'status' && seg[3] === undefined && method === 'GET') {
      sendJson(res, 200, { hasAdmin: state.users.some((u) => u.role === 'root' && u.status !== 'disabled') });
      return;
    }
    if (seg[2] === 'admin' && seg[3] === undefined && method === 'POST') {
      if (state.users.some((u) => u.role === 'root')) throw httpError(409, '超级管理员已存在，请直接登录');
      const body = await readJson(req);
      const { name, email, password } = validateNewAccount(body);
      if (state.users.some((u) => u.email && u.email.toLowerCase() === email)) {
        throw httpError(409, '该邮箱已被使用');
      }
      const user = {
        id: 'u-' + uid(),
        name,
        email,
        role: 'root',
        roleLabel: ROLES.root.label,
        color: '#ff7a3d',
        initials: name.trim().slice(0, 1).toUpperCase(),
        twoFactor: false,
        status: 'active',
        createdAt: new Date().toISOString(),
        lastSeen: new Date().toISOString(),
      };
      user.passwordHash = auth.hashPassword(password);
      state.users.push(user);
      state.user = publicUser(user);
      store.saveNow();
      const { token } = auth.createSession(user.id);
      res.setHeader('Set-Cookie', auth.sessionCookie(token));
      sendJson(res, 201, { ok: true, user: publicUser(user) });
      return;
    }
    throw httpError(404, '接口不存在');
  }

  /* ----------------------------- 用户管理（超级管理员） ----------------------------- */

  if (seg[1] === 'admin' && seg[2] === 'users') {
    requireRoot();
    const state = store.getState();
    if (seg[3] === undefined && method === 'GET') {
      sendJson(res, 200, { users: state.users.map(publicUser) });
      return;
    }
    if (seg[3] === undefined && method === 'POST') {
      const body = await readJson(req);
      const { name, email, password } = validateNewAccount(body);
      if (state.users.some((u) => u.email && u.email.toLowerCase() === email)) {
        throw httpError(409, '该邮箱已被使用');
      }
      const role = ROLES[body.role] ? body.role : 'viewer';
      const user = {
        id: 'u-' + uid(),
        name,
        email,
        role,
        roleLabel: ROLES[role].label,
        color: '#978c7c',
        initials: name.trim().slice(0, 1).toUpperCase(),
        twoFactor: false,
        status: 'active',
        createdAt: new Date().toISOString(),
        lastSeen: null,
      };
      user.passwordHash = auth.hashPassword(password);
      state.users.push(user);
      store.saveNow();
      sendJson(res, 201, { user: publicUser(user), users: state.users.map(publicUser) });
      return;
    }
    if (seg[3] && seg[4] === undefined && method === 'PATCH') {
      const body = await readJson(req);
      const target = state.users.find((u) => u.id === seg[3]);
      if (!target) throw httpError(404, '用户不存在');
      const me = currentUser();
      const changes = [];
      if (body.name !== undefined) {
        const name = String(body.name).trim().slice(0, 16);
        if (name.length < 2) throw httpError(400, '显示名称长度需为 2–16 个字符');
        target.name = name;
        target.initials = name.slice(0, 1).toUpperCase();
        changes.push('名称');
      }
      if (body.role !== undefined) {
        if (!ROLES[body.role]) throw httpError(400, '无效的角色');
        if (target.id === me.id && body.role !== 'root') throw httpError(400, '不能降级自己的超级管理员角色');
        if (target.role === 'root' && body.role !== 'root' && state.users.filter((u) => u.role === 'root' && u.status !== 'disabled').length <= 1) {
          throw httpError(400, '至少保留一位超级管理员');
        }
        target.role = body.role;
        target.roleLabel = ROLES[body.role].label;
        changes.push(`角色 → ${ROLES[body.role].label}`);
      }
      if (body.password !== undefined && body.password !== '') {
        const pw = String(body.password);
        if (pw.length < 8 || pw.length > 72) throw httpError(400, '密码长度需为 8–72 个字符');
        target.passwordHash = auth.hashPassword(pw);
        auth.destroyUserSessions(target.id);
        changes.push('重置密码');
      }
      if (body.status !== undefined) {
        const status = body.status === 'disabled' ? 'disabled' : 'active';
        if (target.id === me.id && status === 'disabled') throw httpError(400, '不能禁用自己的账号');
        if (target.role === 'root' && status === 'disabled' && state.users.filter((u) => u.role === 'root' && u.status !== 'disabled').length <= 1) {
          throw httpError(400, '至少保留一位启用的超级管理员');
        }
        target.status = status;
        changes.push(status === 'disabled' ? '已禁用' : '已启用');
        if (status === 'disabled') auth.destroyUserSessions(target.id);
      }
      if (!changes.length) throw httpError(400, '没有需要保存的更改');
      store.saveNow();
      sendJson(res, 200, { user: publicUser(target), users: state.users.map(publicUser), changes });
      return;
    }
    if (seg[3] && seg[4] === undefined && method === 'DELETE') {
      const target = state.users.find((u) => u.id === seg[3]);
      if (!target) throw httpError(404, '用户不存在');
      const me = currentUser();
      if (target.id === me.id) throw httpError(400, '不能删除自己的账号');
      if (target.role === 'root' && state.users.filter((u) => u.role === 'root' && u.status !== 'disabled').length <= 1) {
        throw httpError(400, '至少保留一位超级管理员');
      }
      state.users = state.users.filter((u) => u.id !== target.id);
      auth.destroyUserSessions(target.id);
      store.saveNow();
      sendJson(res, 200, { ok: true, users: state.users.map(publicUser) });
      return;
    }
    throw httpError(404, '接口不存在');
  }

  if (seg[1] === 'assistant' && method === 'POST') {
    const body = await readJson(req);
    const server = requireServer(body.serverId);
    const result = rt.assistant(server, body.message);
    sendJson(res, 200, { ...result, at: new Date().toISOString() });
    return;
  }

  if (seg[1] === 'system' && seg[2] === 'runtimes') {
    if (seg[3] === undefined && method === 'GET') {
      const refresh = ['1', 'true'].includes(String(query.get('refresh') || ''));
      const installed = await runtimes.detectInstalled({ refresh });
      const platform = runtimes.downloadInfo(8).platformLabel;
      const serverId = query.get('serverId');
      if (serverId) {
        const server = requireServer(serverId);
        const check = await runtimes.checkServerRuntime(server, { refresh });
        sendJson(res, 200, { ok: true, check });
        return;
      }
      sendJson(res, 200, { ok: true, installed, platform, checkedAt: new Date().toISOString() });
      return;
    }
    if (seg[3] === 'install' && seg[4] === undefined && method === 'POST') {
      const body = await readJson(req);
      const job = runtimeInstall.startInstall(body.javaVersion);
      sendJson(res, 202, { ok: true, jobId: job.id, job });
      return;
    }
    if (seg[3] === 'install-jobs' && seg[4] && method === 'GET') {
      const job = runtimeInstall.getJob(seg[4]);
      if (!job) throw httpError(404, '安装任务不存在或已过期');
      sendJson(res, 200, { ok: true, ...job });
      return;
    }
    throw httpError(404, '接口不存在');
  }

  /* ----------------------------- 管理后台 ----------------------------- */

  if (seg[1] === 'admin' && seg[2] === 'overview' && method === 'GET') {
    sendJson(res, 200, rt.adminOverview());
    return;
  }

  /* ----------------------------- 节点管理 ----------------------------- */

  function validateNodeInput(body, existing = null) {
    const out = existing ? {} : {
      status: 'online',
      ssl: true,
      daemon: 'wings',
      baseCpuCores: 0.4,
      baseMemoryMb: 768,
      baseDiskMb: 3072,
    };
    if (body.name !== undefined || !existing) {
      const name = String(body.name || '').trim();
      if (name.length < 2 || name.length > 32) throw httpError(400, '节点名称长度需为 2–32 个字符');
      out.name = name;
    }
    if (body.location !== undefined) out.location = String(body.location || '').trim().slice(0, 32);
    if (body.fqdn !== undefined) out.fqdn = String(body.fqdn || '').trim().slice(0, 120);
    if (body.ip !== undefined) out.ip = String(body.ip || '').trim().slice(0, 64);
    if (body.description !== undefined) out.description = String(body.description || '').trim().slice(0, 120);
    if (body.daemon !== undefined) out.daemon = String(body.daemon || '').trim().slice(0, 40) || 'wings';
    if (body.ssl !== undefined) out.ssl = !!body.ssl;
    if (body.status !== undefined) out.status = ['online', 'offline'].includes(body.status) ? body.status : 'online';
    const num = (v) => Math.round(Number(v));
    if (body.cpuCores !== undefined || !existing) {
      const cpuCores = num(body.cpuCores ?? 8);
      if (!Number.isFinite(cpuCores) || cpuCores < 1 || cpuCores > 1024) throw httpError(400, 'CPU 核数需为 1–1024 的整数');
      out.cpuCores = cpuCores;
    }
    if (body.memoryMb !== undefined || !existing) {
      const memoryMb = num(body.memoryMb ?? 32768);
      if (!Number.isFinite(memoryMb) || memoryMb < 1024 || memoryMb > 4 * 1024 * 1024) throw httpError(400, '内存总量需在 1 GB – 4 TB 之间');
      out.memoryMb = memoryMb;
    }
    if (body.diskMb !== undefined || !existing) {
      const diskMb = num(body.diskMb ?? 204800);
      if (!Number.isFinite(diskMb) || diskMb < 10240 || diskMb > 16 * 1024 * 1024) throw httpError(400, '磁盘总量需在 10 GB – 16 TB 之间');
      out.diskMb = diskMb;
    }
    return out;
  }

  function requireNode(id) {
    const node = store.getState().nodes.find((n) => n.id === id);
    if (!node) throw httpError(404, '节点不存在');
    return node;
  }

  if (seg[1] === 'nodes' && seg[2] === undefined && method === 'GET') {
    const nodes = store.getState().nodes.map((n) => rt.nodeStats(n));
    sendJson(res, 200, { nodes });
    return;
  }

  if (seg[1] === 'nodes' && seg[2] === undefined && method === 'POST') {
    const body = await readJson(req);
    const input = validateNodeInput(body);
    const node = {
      id: `node-${uid('').slice(0, 6).toLowerCase()}`,
      ...input,
    };
    store.getState().nodes.push(node);
    store.scheduleSave();
    sendJson(res, 201, {
      ok: true,
      node: rt.nodeStats(node),
      overview: rt.adminOverview(),
    });
    return;
  }

  if (seg[1] === 'nodes' && seg[2] && seg[3] === undefined && method === 'PATCH') {
    const node = requireNode(seg[2]);
    const body = await readJson(req);
    const input = validateNodeInput(body, node);
    Object.assign(node, input);
    store.scheduleSave();
    sendJson(res, 200, {
      ok: true,
      node: rt.nodeStats(node),
      overview: rt.adminOverview(),
    });
    return;
  }

  if (seg[1] === 'nodes' && seg[2] && seg[3] === undefined && method === 'DELETE') {
    const node = requireNode(seg[2]);
    const assigned = store.getState().servers.filter((s) => s.nodeId === node.id);
    if (assigned.length) {
      throw httpError(400, `该节点下仍有 ${assigned.length} 台服务器，请先迁移或删除这些服务器`);
    }
    store.getState().nodes = store.getState().nodes.filter((n) => n.id !== node.id);
    store.scheduleSave();
    sendJson(res, 200, {
      ok: true,
      deleted: { id: node.id, name: node.name },
      overview: rt.adminOverview(),
    });
    return;
  }

  if (seg[1] === 'admin' && seg[2] === 'servers' && seg[3] === undefined && method === 'POST') {
    const body = await readJson(req);
    const name = String(body.name || '').trim();
    if (name.length < 2 || name.length > 24) throw httpError(400, '服务器名称长度需为 2–24 个字符');
    const software = SOFTWARE[body.software] ? body.software : 'Paper';
    const version = SOFTWARE[software].includes(body.version) ? body.version : SOFTWARE[software][0];
    const node = store.getState().nodes.find((n) => n.id === body.nodeId);
    if (!node) throw httpError(400, '请选择有效的节点');
    const memoryMb = Math.round(Number(body.memoryMb) || 4096);
    const diskMb = Math.round(Number(body.diskMb) || 10240);
    if (memoryMb < 1024 || memoryMb > 32768) throw httpError(400, '内存限制需在 1–32 GB 之间');
    if (diskMb < 2048 || diskMb > 102400) throw httpError(400, '磁盘限制需在 2–100 GB 之间');
    const generated = seed.generateNewServer(Date.now(), {
      name,
      description: String(body.description || '').trim().slice(0, 100),
      software,
      version,
      nodeId: node.id,
      memoryMb,
      diskMb,
      paletteId: body.paletteId,
    });
    generated.createdAt = new Date().toISOString();
    generated.runtime.rejoinPool = [];
    generated.runtime.nextAmbientLog = Date.now() + 40000;
    generated.schedules = [];
    try {
      store.addServer(generated);
    } catch (err) {
      throw httpError(500, `创建服务器失败：${err.message}`);
    }
    const act = rt.addActivity(generated.id, {
      type: 'admin',
      actor: actorName(),
      text: `创建了服务器「${generated.name}」`,
      detail: `${node.name} · ${software} ${version} · ${memoryMb / 1024} GB 内存`,
    });
    void act;
    sendJson(res, 201, {
      server: rt.summary(generated),
      overview: rt.adminOverview(),
    });
    return;
  }

  if (seg[1] === 'admin' && seg[2] === 'servers' && seg[3] === 'upload' && method === 'POST') {
    const action = seg[4];
    if (action === 'init') {
      const body = await readJson(req);
      const session = uploads.createUpload({ name: body.name, size: body.size });
      sendJson(res, 200, { ok: true, ...session, limits: { maxBytes: importer.MAX_PACKAGE_BYTES } });
      return;
    }
    if (action === 'chunk') {
      const uploadId = query.get('uploadId');
      const item = uploads.getUpload(uploadId);
      if (!item) throw httpError(404, '上传会话已失效，请重新选择文件');
      const buffer = await readBody(req, uploads.MAX_CHUNK_BYTES).catch((err) => {
        if (err && err.status === 413) throw httpError(413, '单个分片过大，请降低分片大小后重试');
        throw err;
      });
      const result = uploads.appendChunk(uploadId, Number(query.get('offset')), buffer);
      sendJson(res, 200, { ok: true, ...result });
      return;
    }
    if (action === 'abort') {
      uploads.removeUpload(query.get('uploadId'));
      sendJson(res, 200, { ok: true });
      return;
    }
    throw httpError(404, '接口不存在');
  }

  if (seg[1] === 'admin' && seg[2] === 'servers' && seg[3] === 'inspect' && method === 'POST') {
    const uploadId = query.get('uploadId');
    let inspection;
    if (uploadId) {
      const item = uploads.getUpload(uploadId);
      if (!item) throw httpError(404, '上传会话已失效，请重新选择文件');
      if (item.received !== item.size) {
        throw httpError(409, `文件尚未上传完成（${formatBytes(item.received)} / ${formatBytes(item.size)}）`);
      }
      if (!item.inspection) item.inspection = importer.inspectPackageFile(item.name, item.filePath);
      inspection = item.inspection;
    } else {
      const rawName = req.headers['x-file-name'];
      if (!rawName) throw httpError(400, '缺少文件名（x-file-name）');
      const buffer = await readBody(req, importer.MAX_DIRECT_BYTES + 1024 * 1024).catch((err) => {
        if (err && err.status === 413) {
          throw httpError(413, `单请求直传不能超过 ${formatBytes(importer.MAX_DIRECT_BYTES)}，请使用分片上传`);
        }
        throw err;
      });
      inspection = importer.inspectPackage(String(rawName), buffer);
    }
    const detection = importer.publicInspection(inspection);
    detection.portInfo = packagePortInfo(detection);
    sendJson(res, 200, { ok: true, detection, limits: { maxBytes: importer.MAX_PACKAGE_BYTES } });
    return;
  }

  if (seg[1] === 'admin' && seg[2] === 'servers' && seg[3] === 'import' && method === 'POST') {
    const name = String(query.get('name') || '').trim();
    if (name.length < 2 || name.length > 24) throw httpError(400, '服务器名称长度需为 2–24 个字符');
    const node = store.getState().nodes.find((n) => n.id === query.get('nodeId'));
    if (!node) throw httpError(400, '请选择有效的节点');
    const memoryMb = Math.round(Number(query.get('memoryMb')) || 4096);
    const diskMb = Math.round(Number(query.get('diskMb')) || 10240);
    if (memoryMb < 1024 || memoryMb > 32768) throw httpError(400, '内存限制需在 1–32 GB 之间');
    if (diskMb < 2048 || diskMb > 102400) throw httpError(400, '磁盘限制需在 2–100 GB 之间');
    const rawName = req.headers['x-file-name'] ? String(req.headers['x-file-name']) : '';
    const uploadId = query.get('uploadId');
    let uploadItem = null;
    if (uploadId) {
      uploadItem = uploads.getUpload(uploadId);
      if (!uploadItem) throw httpError(404, '上传会话已失效，请重新选择文件');
      if (uploadItem.received !== uploadItem.size) throw httpError(409, '文件尚未上传完成，请稍候');
    } else if (!rawName) {
      throw httpError(400, '缺少服务端文件名（x-file-name）');
    }
    const base = {
      name,
      description: String(query.get('description') || '').trim().slice(0, 100),
      nodeId: node.id,
      memoryMb,
      diskMb,
      paletteId: query.get('paletteId') || undefined,
      actor: actorName(),
      fileName: uploadItem ? uploadItem.name : rawName,
    };

    if (uploadItem) {
      const job = createImportJob(uploadItem, base);
      sendJson(res, 202, { ok: true, jobId: job.id });
      return;
    }

    const buffer = await readBody(req, importer.MAX_DIRECT_BYTES + 1024 * 1024).catch((err) => {
      if (err && err.status === 413) {
        throw httpError(413, `单请求直传不能超过 ${formatBytes(importer.MAX_DIRECT_BYTES)}，请使用分片上传`);
      }
      throw err;
    });
    if (!buffer || !buffer.length) throw httpError(400, '上传的文件为空');
    const result = await importer.createImportedServer(rt, { ...base, buffer });
    sendJson(res, 201, {
      server: rt.summary(result.server),
      overview: rt.adminOverview(),
      detection: importer.publicInspection(result.inspection),
      portInfo: result.portInfo,
      writtenBytes: result.writtenBytes,
    });
    return;
  }

  if (seg[1] === 'admin' && seg[2] === 'servers' && seg[3] === 'import-jobs' && seg[4] && method === 'GET') {
    const job = importJobs.get(seg[4]);
    if (!job) throw httpError(404, '导入任务不存在或已过期');
    job.touchedAt = Date.now();
    if (job.status === 'done') {
      sendJson(res, 200, { ok: true, status: 'done', result: job.result });
    } else if (job.status === 'error') {
      sendJson(res, 200, { ok: true, status: 'error', error: job.error });
    } else {
      sendJson(res, 200, { ok: true, status: 'running', progress: job.progress });
    }
    return;
  }

  /* ----------------------------- 服务器作用域 ----------------------------- */

  if (seg[1] !== 'servers' || !seg[2]) throw httpError(404, '接口不存在');
  const server = requireServer(seg[2]);
  const tail = seg.slice(3);

  // GET /api/servers/:id
  if (tail.length === 0) {
    if (method === 'GET') {
      sendJson(res, 200, serverPayload(server));
      return;
    }
    if (method === 'PATCH') {
      const body = await readJson(req);
      const changes = [];
      if (body.name !== undefined) {
        const name = String(body.name).trim();
        if (name.length < 2 || name.length > 24) throw httpError(400, '服务器名称长度需为 2–24 个字符');
        if (name !== server.name) {
          changes.push(`名称 → ${name}`);
          server.name = name;
        }
      }
      if (body.tagline !== undefined) {
        const tagline = String(body.tagline).trim().slice(0, 16);
        if (tagline !== server.tagline) {
          changes.push(tagline ? `标签 → ${tagline}` : '标签已清空');
          server.tagline = tagline;
        }
      }
      if (body.description !== undefined) {
        const description = String(body.description).trim().slice(0, 120);
        if (description !== server.description) {
          changes.push('服务器简介已更新');
          server.description = description;
        }
      }
      if (body.paletteId !== undefined) {
        if (!PALETTES[body.paletteId]) throw httpError(400, '无效的环境色主题');
        if (server.paletteId !== body.paletteId) {
          changes.push(`环境色 → ${PALETTES[body.paletteId].name}`);
          server.paletteId = body.paletteId;
        }
      }
      if (body.nodeId !== undefined) {
        const node = store.getState().nodes.find((n) => n.id === body.nodeId);
        if (!node) throw httpError(400, '请选择有效的部署节点');
        if (node.id !== server.nodeId) {
          changes.push(`部署节点 → ${node.name}`);
          server.nodeId = node.id;
        }
      }
      if (body.memoryMb !== undefined || body.diskMb !== undefined) {
        const nextMemory = body.memoryMb !== undefined ? Math.round(Number(body.memoryMb)) : server.limits.memoryMb;
        const nextDisk = body.diskMb !== undefined ? Math.round(Number(body.diskMb)) : server.limits.diskMb;
        if (!Number.isFinite(nextMemory) || nextMemory < 1024 || nextMemory > 32768) throw httpError(400, '内存限制需在 1–32 GB 之间');
        if (!Number.isFinite(nextDisk) || nextDisk < 2048 || nextDisk > 102400) throw httpError(400, '磁盘限制需在 2–100 GB 之间');
        if (nextMemory !== server.limits.memoryMb) {
          const usedMb = server.runtime.usage.memoryMb || 0;
          if (nextMemory < usedMb) {
            throw httpError(409, `服务器当前占用 ${formatBytes(usedMb * 1024 * 1024)} 内存，请先停止服务器再调低内存限制`);
          }
          changes.push(`内存限制 ${formatBytes(server.limits.memoryMb * 1024 * 1024)} → ${formatBytes(nextMemory * 1024 * 1024)}`);
          server.limits.memoryMb = nextMemory;
          if (server.profile) {
            server.profile.memBase = Math.min(nextMemory * 0.32, 2100);
            server.profile.memAmp = nextMemory * 0.18;
          }
          const vars = server.startup?.variables || [];
          const minVar = vars.find((v) => v.key === 'MIN_MEMORY');
          const maxVar = vars.find((v) => v.key === 'MAX_MEMORY');
          if (minVar) minVar.value = `${Math.max(1, Math.floor(nextMemory / 2048))}G`;
          if (maxVar) maxVar.value = `${Math.max(1, Math.floor(nextMemory / 1024))}G`;
          if (server.startup) server.startup.command = seed.resolveStartupCommand(server.startup);
        }
        if (nextDisk !== server.limits.diskMb) {
          if (nextDisk < (server.diskUsedMb || 0)) {
            throw httpError(409, `磁盘已使用 ${formatBytes(server.diskUsedMb * 1024 * 1024)}，磁盘限制不能低于当前占用`);
          }
          changes.push(`磁盘限制 ${formatBytes(server.limits.diskMb * 1024 * 1024)} → ${formatBytes(nextDisk * 1024 * 1024)}`);
          server.limits.diskMb = nextDisk;
        }
      }
      if (!changes.length) throw httpError(400, '没有需要保存的更改');
      store.saveNow();
      rt.broadcastStatus(server);
      rt.addActivity(server.id, {
        type: 'settings',
        actor: actorName(),
        text: '更新了服务器设置',
        detail: changes.join(' · '),
      });
      sendJson(res, 200, {
        server: rt.summary(server),
        palette: PALETTES[server.paletteId],
        overview: rt.adminOverview(),
      });
      return;
    }
    if (method === 'DELETE') {
      const state = store.getState();
      if (state.servers.length <= 1) throw httpError(409, '至少需要保留一台服务器，无法删除最后一台');
      const sid = server.id;
      const deletedName = server.name;
      const deletedEgg = server.egg || `${server.software} ${server.version}`;
      // 取消进行中的启动/停止/重启流程，避免删除后继续写入
      rt.transitions.set(sid, Symbol('deleted'));
      for (const client of sseClients) {
        if (client.serverId !== sid) continue;
        try {
          client.res.write(`event: deleted\ndata: ${JSON.stringify({ serverId: sid })}\n\n`);
          client.res.end();
        } catch (err) { /* noop */ }
        sseClients.delete(client);
      }
      const removed = store.removeServer(sid);
      if (!removed) throw httpError(404, '服务器不存在');
      rt.transitions.delete(sid);
      store.addActivity('system', {
        type: 'admin',
        actor: actorName(),
        text: `删除了服务器「${deletedName}」`,
        detail: `${deletedEgg} · 服务器文件、备份与计划任务已一并清除`,
      });
      store.saveNow();
      sendJson(res, 200, {
        ok: true,
        deleted: { id: sid, name: deletedName },
        overview: rt.adminOverview(),
      });
      return;
    }
  }

  // POST /api/servers/:id/power
  if (tail[0] === 'power' && tail.length === 1 && method === 'POST') {
    const body = await readJson(req);
    const action = String(body.action || '');
    if (!['start', 'stop', 'restart', 'kill'].includes(action)) throw httpError(400, '未知的电源操作');
    const willLaunch = (action === 'start' || action === 'restart') && server.runtime.state === 'offline';
    if (willLaunch) {
      const check = await runtimes.checkServerRuntime(server, { refresh: true });
      if (!check.ok) {
        const found = check.installed.length
          ? `已检测到 ${check.installed.map((r) => `Java ${r.major}`).join('、')}，均不满足要求`
          : '本机未检测到可用的 Java 运行时';
        const err = httpError(428, `启动「${server.name}」需要 ${check.required.label}，但${found}。请先下载并安装对应运行时`);
        err.code = 'RUNTIME_MISSING';
        err.details = { runtime: check };
        throw err;
      }
      server.runtime.java = {
        major: check.matched.major,
        version: check.matched.version,
        vendor: check.matched.vendor,
        path: check.matched.path,
        source: check.matched.source,
      };
    }
    const result = await rt.power(server, action, { actor: actorName(), wait: false });
    sendJson(res, 200, { ok: !!result, summary: rt.summary(server) });
    return;
  }

  // POST /api/servers/:id/command
  if (tail[0] === 'command' && tail.length === 1 && method === 'POST') {
    const body = await readJson(req);
    await rt.sendCommand(server, body.command, { actor: actorName() });
    sendJson(res, 200, { ok: true });
    return;
  }

  // GET /api/servers/:id/activity
  if (tail[0] === 'activity' && tail.length === 1 && method === 'GET') {
    sendJson(res, 200, { activities: store.getServerActivities(server.id, 100) });
    return;
  }

  // POST /api/servers/:id/players/:name/action
  if (tail[0] === 'players' && tail[2] === 'action' && tail.length === 3 && method === 'POST') {
    const body = await readJson(req);
    const player = await rt.playerAction(server, tail[1], String(body.action || ''), {
      actor: actorName(), reason: body.reason,
    });
    sendJson(res, 200, { player, players: server.players });
    return;
  }

  /* ----------------------------- 文件管理 ----------------------------- */

  if (tail[0] === 'files') {
    const sub = tail[1] || '';
    if (sub === '' && method === 'GET') {
      sendJson(res, 200, files.listFiles(server.id, query.get('path') || ''));
      return;
    }
    if (sub === 'content' && method === 'GET') {
      sendJson(res, 200, files.readFileContent(server.id, query.get('path') || ''));
      return;
    }
    if (sub === 'content' && method === 'POST') {
      const body = await readJson(req, 2 * 1024 * 1024);
      const saved = files.saveFileContent(server.id, body.path, body.content);
      rt.addActivity(server.id, {
        type: 'file', actor: actorName(), text: `编辑了 ${saved.path}`, detail: `文件大小 ${formatBytes(saved.size)}`,
      });
      sendJson(res, 200, { ok: true, ...saved });
      return;
    }
    if (sub === 'mkdir' && method === 'POST') {
      const body = await readJson(req);
      const created = files.mkdir(server.id, body.path || '', body.name);
      rt.addActivity(server.id, {
        type: 'file', actor: actorName(), text: '新建了文件夹', detail: created.path,
      });
      sendJson(res, 201, { ok: true, ...created });
      return;
    }
    if (sub === 'create' && method === 'POST') {
      const body = await readJson(req);
      const created = files.createFile(server.id, body.path || '', body.name);
      rt.addActivity(server.id, {
        type: 'file', actor: actorName(), text: '新建了文件', detail: created.path,
      });
      sendJson(res, 201, { ok: true, ...created });
      return;
    }
    if (sub === 'rename' && method === 'POST') {
      const body = await readJson(req);
      const renamed = files.renamePath(server.id, body.path, body.newName);
      rt.addActivity(server.id, {
        type: 'file', actor: actorName(), text: '重命名了文件', detail: `${body.path} → ${renamed.name}`,
      });
      sendJson(res, 200, { ok: true, ...renamed });
      return;
    }
    if (sub === 'delete' && method === 'POST') {
      const body = await readJson(req);
      const paths = body.paths || (body.path ? [body.path] : []);
      const result = files.deletePaths(server.id, paths);
      rt.addActivity(server.id, {
        type: 'file', actor: actorName(), text: `删除了 ${result.deleted} 个文件或文件夹`, detail: paths.slice(0, 3).join('、'),
      });
      sendJson(res, 200, { ok: true, ...result });
      return;
    }
    if (sub === 'upload' && method === 'POST') {
      const rawName = req.headers['x-file-name'];
      if (!rawName) throw httpError(400, '缺少文件名');
      let fileName;
      try {
        fileName = decodeURIComponent(String(rawName));
      } catch (err) {
        fileName = String(rawName);
      }
      const buffer = await readBody(req, 64 * 1024 * 1024 + 1024 * 1024).catch((err) => {
        if (err && err.status === 413) throw httpError(413, '单文件上传上限为 64 MB');
        throw err;
      });
      const uploaded = files.uploadFile(server.id, query.get('path') || '', fileName, buffer);
      rt.addActivity(server.id, {
        type: 'file', actor: actorName(), text: `上传了 ${uploaded.name}`, detail: `大小 ${formatBytes(uploaded.size)}`,
      });
      sendJson(res, 201, { ok: true, ...uploaded });
      return;
    }
    if (sub === 'download' && method === 'GET') {
      const target = files.fileForDownload(server.id, query.get('path') || '');
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': target.size,
        'Content-Disposition': contentDisposition(target.name),
        'Cache-Control': 'no-store',
        ...SECURITY_HEADERS,
      });
      fs.createReadStream(target.abs).pipe(res);
      return;
    }
  }

  /* ----------------------------- 备份 ----------------------------- */

  if (tail[0] === 'backups') {
    const sub = tail[1];
    if (!sub && method === 'GET') {
      sendJson(res, 200, {
        backups: backupListFor(server.id),
        stats: backups.getBackupStats(server.id),
        limit: server.limits.backups,
      });
      return;
    }
    if (!sub && method === 'POST') {
      const body = await readJson(req);
      const name = String(body.name || '').trim().slice(0, 40);
      if (name && name.length < 2) throw httpError(400, '备份名称至少需要 2 个字符');
      const record = rt.createBackup(server, {
        name: name || undefined,
        note: String(body.note || '').trim().slice(0, 100) || undefined,
        locked: !!body.locked,
        createdBy: actorName(),
      });
      sendJson(res, 201, {
        backup: record,
        backups: backupListFor(server.id),
        stats: backups.getBackupStats(server.id),
      });
      return;
    }
    if (sub) {
      const backup = requireBackup(server.id, sub);
      if (tail[2] === 'restore' && tail.length === 3 && method === 'POST') {
        await rt.restoreBackup(server, backup, { actor: actorName() });
        sendJson(res, 200, { ok: true, backup });
        return;
      }
      if (tail[2] === 'lock' && tail.length === 3 && method === 'POST') {
        const body = await readJson(req);
        const updated = backups.setBackupLock(backup.id, !!body.locked);
        rt.broadcast(server.id, 'backups', { serverId: server.id });
        rt.addActivity(server.id, {
          type: 'backup',
          actor: actorName(),
          text: `${updated.locked ? '锁定了' : '解锁了'}备份「${updated.name}」`,
          detail: updated.fileName,
        });
        sendJson(res, 200, { ok: true, backup: updated });
        return;
      }
      if (tail[2] === 'download' && tail.length === 3 && method === 'GET') {
        if (backup.status !== 'completed') throw httpError(409, '备份尚未完成，暂时无法下载');
        const target = backups.zipPathFor(backup);
        if (!fs.existsSync(target)) throw httpError(404, '备份归档文件不存在');
        const stat = fs.statSync(target);
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Length': stat.size,
          'Content-Disposition': contentDisposition(backup.fileName),
          'Cache-Control': 'no-store',
          ...SECURITY_HEADERS,
        });
        fs.createReadStream(target).pipe(res);
        return;
      }
      if (tail.length === 1 && method === 'DELETE') {
        backups.deleteBackup(backup.id);
        rt.broadcast(server.id, 'backups', { serverId: server.id });
        rt.addActivity(server.id, {
          type: 'backup', actor: actorName(), text: `删除了备份「${backup.name}」`, detail: backup.fileName,
        });
        sendJson(res, 200, { ok: true });
        return;
      }
    }
  }

  /* ----------------------------- 计划任务 ----------------------------- */

  if (tail[0] === 'schedules') {
    if (tail.length === 1 && method === 'GET') {
      sendJson(res, 200, { schedules: server.schedules });
      return;
    }
    if (tail.length === 1 && method === 'POST') {
      const body = await readJson(req);
      const name = String(body.name || '').trim();
      if (name.length < 2 || name.length > 30) throw httpError(400, '任务名称长度需为 2–30 个字符');
      const action = String(body.action || '');
      if (!['backup', 'command', 'restart', 'stop', 'start'].includes(action)) throw httpError(400, '无效的任务动作');
      const expr = String(body.cron || '').trim();
      let nextRunAt;
      try {
        nextRunAt = cron.nextCronIso(expr, Date.now());
      } catch (err) {
        throw httpError(400, err.message || 'Cron 表达式无效');
      }
      const payload = String(body.payload || '').trim().slice(0, 200);
      if (action === 'command' && !payload) throw httpError(400, '请填写需要执行的服务器指令');
      const schedule = {
        id: uid('sch'),
        name,
        description: String(body.description || '').trim().slice(0, 80),
        cron: expr,
        action,
        payload,
        enabled: body.enabled !== false,
        lastRunAt: null,
        lastStatus: null,
        lastMessage: '',
        nextRunAt,
        createdAt: new Date().toISOString(),
      };
      server.schedules.push(schedule);
      store.saveNow();
      rt.broadcast(server.id, 'schedules', { serverId: server.id, created: schedule.id });
      rt.addActivity(server.id, {
        type: 'schedule',
        actor: actorName(),
        text: `创建了计划任务「${schedule.name}」`,
        detail: `${expr} · ${schedule.enabled ? '已启用' : '已停用'}`,
      });
      sendJson(res, 201, { schedule });
      return;
    }
    if (tail.length === 2) {
      const schedule = requireSchedule(server, tail[1]);
      if (method === 'PATCH') {
        const body = await readJson(req);
        const changes = [];
        if (body.enabled !== undefined) {
          schedule.enabled = !!body.enabled;
          changes.push(schedule.enabled ? '已启用' : '已停用');
        }
        if (body.name !== undefined) {
          const name = String(body.name).trim();
          if (name.length < 2 || name.length > 30) throw httpError(400, '任务名称长度需为 2–30 个字符');
          if (name !== schedule.name) {
            schedule.name = name;
            changes.push('名称已更新');
          }
        }
        if (body.description !== undefined) schedule.description = String(body.description).trim().slice(0, 80);
        if (body.cron !== undefined) {
          const expr = String(body.cron).trim();
          schedule.nextRunAt = cron.nextCronIso(expr, Date.now());
          schedule.cron = expr;
          changes.push('执行周期已更新');
        }
        if (body.action !== undefined) {
          if (!['backup', 'command', 'restart', 'stop', 'start'].includes(body.action)) throw httpError(400, '无效的任务动作');
          schedule.action = body.action;
          changes.push('任务动作已更新');
        }
        if (body.payload !== undefined) schedule.payload = String(body.payload).trim().slice(0, 200);
        if (schedule.action === 'command' && !schedule.payload) throw httpError(400, '请填写需要执行的服务器指令');
        store.saveNow();
        rt.broadcast(server.id, 'schedules', { serverId: server.id, updated: schedule.id });
        rt.addActivity(server.id, {
          type: 'schedule', actor: actorName(), text: `更新了计划任务「${schedule.name}」`, detail: changes.join(' · ') || '配置已保存',
        });
        sendJson(res, 200, { schedule });
        return;
      }
      if (method === 'DELETE') {
        server.schedules = server.schedules.filter((s) => s.id !== schedule.id);
        store.saveNow();
        rt.broadcast(server.id, 'schedules', { serverId: server.id, deleted: schedule.id });
        rt.addActivity(server.id, {
          type: 'schedule', actor: actorName(), text: `删除了计划任务「${schedule.name}」`, detail: schedule.cron,
        });
        sendJson(res, 200, { ok: true });
        return;
      }
    }
    if (tail.length === 3 && tail[2] === 'run' && method === 'POST') {
      const schedule = requireSchedule(server, tail[1]);
      const result = await rt.runSchedule(server, schedule, { manual: true });
      sendJson(res, 200, { ok: true, ...result, schedule });
      return;
    }
  }

  /* ----------------------------- 网络分配 ----------------------------- */

  if (tail[0] === 'allocations') {
    if (tail.length === 1 && method === 'POST') {
      const body = await readJson(req);
      if (server.allocations.length >= server.limits.ports) {
        throw httpError(409, `端口配额已用完（上限 ${server.limits.ports} 个），请先删除一个附加端口`);
      }
      const used = new Set();
      store.getState().servers.forEach((s) => s.allocations.forEach((a) => used.add(a.port)));
      let port = Number(body.port);
      if (!port) {
        port = server.primaryPort + 1;
        while (used.has(port)) port += 1;
      }
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw httpError(400, '端口需在 1024–65535 之间');
      if (used.has(port)) throw httpError(409, `端口 ${port} 已被占用`);
      const alias = String(body.alias || '').trim().toLowerCase().slice(0, 60);
      if (alias && !/^[a-z0-9.-]+$/.test(alias)) throw httpError(400, '域名别名格式无效');
      const alloc = {
        id: uid('alloc'),
        ip: '0.0.0.0',
        port,
        alias,
        notes: String(body.notes || '').trim().slice(0, 80) || '附加端口',
        primary: false,
      };
      server.allocations.push(alloc);
      store.saveNow();
      rt.broadcast(server.id, 'network', { serverId: server.id });
      rt.addActivity(server.id, {
        type: 'network', actor: actorName(), text: `添加了端口 ${port}`, detail: alloc.notes,
      });
      sendJson(res, 201, { allocation: alloc, allocations: server.allocations });
      return;
    }
    if (tail.length === 2) {
      const alloc = server.allocations.find((a) => a.id === tail[1]);
      if (!alloc) throw httpError(404, '端口分配不存在');
      if (method === 'PATCH') {
        const body = await readJson(req);
        if (body.notes !== undefined) alloc.notes = String(body.notes).trim().slice(0, 80);
        if (body.alias !== undefined) {
          const alias = String(body.alias).trim().toLowerCase().slice(0, 60);
          if (alias && !/^[a-z0-9.-]+$/.test(alias)) throw httpError(400, '域名别名格式无效');
          alloc.alias = alias;
          if (alloc.primary) server.domain = alias || server.domain;
        }
        if (body.primary === true && !alloc.primary) {
          const old = server.allocations.find((a) => a.primary);
          if (old) old.primary = false;
          alloc.primary = true;
          server.primaryPort = alloc.port;
          server.domain = alloc.alias || server.domain;
          rt.addActivity(server.id, {
            type: 'network', actor: actorName(), text: `将端口 ${alloc.port} 设为主端口`, detail: alloc.alias ? `连接地址：${alloc.alias}:${alloc.port}` : '未绑定域名别名',
          });
        }
        store.saveNow();
        rt.broadcast(server.id, 'network', { serverId: server.id });
        sendJson(res, 200, { allocations: server.allocations, summary: rt.summary(server) });
        return;
      }
      if (method === 'DELETE') {
        if (alloc.primary) throw httpError(409, '不能删除主端口，请先将其他端口设为主端口');
        server.allocations = server.allocations.filter((a) => a.id !== alloc.id);
        store.saveNow();
        rt.broadcast(server.id, 'network', { serverId: server.id });
        rt.addActivity(server.id, {
          type: 'network', actor: actorName(), text: `删除了端口 ${alloc.port}`, detail: alloc.notes,
        });
        sendJson(res, 200, { ok: true, allocations: server.allocations });
        return;
      }
    }
  }

  /* ----------------------------- 启动设置 ----------------------------- */

  if (tail[0] === 'startup' && tail.length === 1 && method === 'PATCH') {
    const body = await readJson(req);
    if (!body.variables || typeof body.variables !== 'object') throw httpError(400, '缺少启动变量');
    const changes = [];
    for (const variable of server.startup.variables) {
      if (!(variable.key in body.variables)) continue;
      let value = body.variables[variable.key];
      if (variable.type === 'switch') {
        value = value === true || value === 'true' || value === 'on' ? 'true' : 'false';
      } else {
        value = String(value ?? '').trim();
        if (!value) throw httpError(400, `「${variable.label}」不能为空`);
        if (variable.type === 'number' && !Number.isFinite(Number(value))) throw httpError(400, `「${variable.label}」必须是数字`);
        if (variable.type === 'select' && variable.options && !variable.options.includes(value)) {
          throw httpError(400, `「${variable.label}」的取值无效`);
        }
        if (value.length > 200) throw httpError(400, `「${variable.label}」内容过长`);
      }
      if (variable.value !== value) {
        variable.value = value;
        changes.push(`${variable.key} → ${value}`);
      }
    }
    if (!changes.length) throw httpError(400, '没有需要保存的更改');
    server.startup.command = seed.resolveStartupCommand(server.startup);
    store.saveNow();
    rt.broadcastStatus(server);
    rt.addActivity(server.id, {
      type: 'settings', actor: actorName(), text: '更新了启动变量', detail: changes.slice(0, 3).join(' · ').slice(0, 100),
    });
    sendJson(res, 200, { startup: server.startup });
    return;
  }

  /* ----------------------------- 成员 ----------------------------- */

  if (tail[0] === 'members') {
    if (tail.length === 1 && method === 'POST') {
      const body = await readJson(req);
      const email = String(body.email || '').trim().toLowerCase();
      const role = String(body.role || 'viewer');
      const roleMap = { manager: '管理员', support: '技术支持', viewer: '只读访客' };
      if (!roleMap[role]) throw httpError(400, '无效的成员角色');
      const user = store.getState().users.find((u) => u.email.toLowerCase() === email);
      if (!user) throw httpError(404, '未找到该邮箱对应的面板用户');
      if (server.members.some((m) => m.email.toLowerCase() === email)) throw httpError(409, '该用户已经是服务器成员');
      const member = {
        name: user.name, email: user.email, role, roleLabel: roleMap[role], color: user.color, initials: user.initials,
      };
      server.members.push(member);
      store.saveNow();
      rt.addActivity(server.id, {
        type: 'settings', actor: actorName(), text: `添加了子用户 ${user.name}`, detail: `${email} · ${roleMap[role]}`,
      });
      sendJson(res, 201, { member, members: server.members });
      return;
    }
    if (tail.length === 2 && method === 'DELETE') {
      const email = tail[1].toLowerCase();
      const me = currentUser();
      if (me && email === me.email.toLowerCase()) throw httpError(409, '不能移除服务器所有者');
      const member = server.members.find((m) => m.email.toLowerCase() === email);
      if (!member) throw httpError(404, '成员不存在');
      server.members = server.members.filter((m) => m !== member);
      store.saveNow();
      rt.addActivity(server.id, {
        type: 'settings', actor: actorName(), text: `移除了子用户 ${member.name}`, detail: member.email,
      });
      sendJson(res, 200, { ok: true, members: server.members });
      return;
    }
  }

  throw httpError(404, '接口不存在');
}

/* ----------------------------- 静态文件 ----------------------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method Not Allowed' });
    return;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch (err) {
    decoded = pathname;
  }
  let rel = decoded === '/' ? '/index.html' : decoded;
  if (rel === '/favicon.ico') rel = '/assets/favicon.svg';
  const target = path.resolve(PUBLIC_DIR, `.${rel}`);
  if (!isInside(PUBLIC_DIR, target)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }
  let stat;
  try {
    stat = fs.statSync(target);
    if (stat.isDirectory()) {
      sendJson(res, 404, { error: 'Not Found' });
      return;
    }
  } catch (err) {
    sendJson(res, 404, { error: 'Not Found' });
    return;
  }
  const ext = path.extname(target).toLowerCase();
  const isAsset = rel.startsWith('/assets/');
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': isAsset ? 'public, max-age=604800' : 'no-cache',
    ...SECURITY_HEADERS,
  };
  if (ext === '.html') {
    headers['Content-Security-Policy'] = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'";
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(target).pipe(res);
}

/* ----------------------------- SSE ----------------------------- */

function handleSse(req, res, url) {
  const serverId = url.searchParams.get('server');
  const server = store.findServer(serverId);
  if (!server) {
    sendJson(res, 404, { error: '服务器不存在' });
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...SECURITY_HEADERS,
  });
  res.write('retry: 2000\n\n');
  res.write(`event: hello\ndata: ${JSON.stringify({ serverId, at: Date.now() })}\n\n`);
  if (req.socket) {
    req.socket.setTimeout(0);
    req.socket.setNoDelay(true);
  }
  const client = { res, serverId };
  sseClients.add(client);
  const cleanup = () => {
    sseClients.delete(client);
  };
  req.on('close', cleanup);
  req.on('error', cleanup);
  res.on('error', cleanup);
}

/* ----------------------------- 服务器 ----------------------------- */

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (err) {
    sendJson(res, 400, { error: 'Bad Request' });
    return;
  }
  const rawPath = url.pathname;
  if (rawPath === '/api/events') {
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }
    const token = auth.sessionTokenFrom(req);
    const session = token ? auth.getSession(token) : null;
    const user = session ? store.getState().users.find((u) => u.id === session.userId && u.status !== 'disabled') : null;
    if (!user) {
      sendJson(res, 401, { error: '登录状态已失效，请重新登录', code: 'UNAUTHORIZED' });
      return;
    }
    requestStore.run({ user, token }, () => handleSse(req, res, url));
    return;
  }
  if (rawPath.startsWith('/api/')) {
    const seg = rawPath.split('/').filter(Boolean).map((part) => {
      try {
        return decodeURIComponent(part);
      } catch (err) {
        return part;
      }
    });
    const isPublic = (seg[1] === 'health') || (seg[1] === 'setup') || (seg[1] === 'auth' && seg[2] === 'login');
    const token = auth.sessionTokenFrom(req);
    const session = token ? auth.getSession(token) : null;
    const user = session ? store.getState().users.find((u) => u.id === session.userId && u.status !== 'disabled') : null;
    if (!user && !isPublic) {
      sendJson(res, 401, { error: '请先登录面板', code: 'UNAUTHORIZED' });
      return;
    }
    if (user && !isPublic && req.method !== 'GET' && !WRITE_ROLES.has(user.role)) {
      sendJson(res, 403, { error: '当前角色没有执行此操作的权限' });
      return;
    }
    try {
      await requestStore.run({ user, token }, () => handleApi(req, res, url, seg));
    } catch (err) {
      if (res.headersSent) {
        try { res.end(); } catch (e) { /* noop */ }
      } else {
        sendError(res, err);
      }
    }
    return;
  }
  serveStatic(req, res, rawPath);
});

server.listen(PORT, HOST, () => {
  const shownHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
  console.log('');
  console.log('  Luna Raly面板 · Luna Raly Panel');
  console.log(`  ➜  本地访问:   http://${shownHost}:${PORT}`);
  const hasAdmin = store.getState().users.some((u) => u.role === 'root');
  console.log(`  ➜  账号状态:   ${hasAdmin ? '已有管理员账号，请登录' : '首次启动，访问面板可创建超级管理员'}`);
  console.log(`  ➜  数据目录:   ${config.DATA_DIR}`);
  console.log('');
});

async function shutdown() {
  clearInterval(heartbeat);
  rt.stopTimers();
  for (const client of sseClients) {
    try { client.res.end(); } catch (err) { /* noop */ }
  }
  try {
    store.saveNow();
  } catch (err) {
    console.error('[shutdown] 保存状态失败:', err.message);
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 800).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
});
process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]', err);
});

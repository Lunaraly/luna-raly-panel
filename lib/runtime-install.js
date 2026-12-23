'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const config = require('./config');
const { ensureDir, httpError } = require('./utils');
const runtimes = require('./runtimes');

const DATA_DIR = config.DATA_DIR;
const RUNTIMES_DIR = runtimes.RUNTIMES_DIR;
const JAVA_BIN = runtimes.JAVA_BIN;
const MAX_DOWNLOAD_BYTES = 320 * 1024 * 1024;

const JOB_TTL = 15 * 60 * 1000;
const jobs = new Map();

function cleanupJobs() {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (job.status !== 'running' && now - job.touchedAt > JOB_TTL) jobs.delete(id);
  }
}

function publicJob(job) {
  const out = {
    id: job.id,
    javaVersion: job.javaVersion,
    status: job.status,
    progress: job.progress,
    createdAt: job.createdAt,
  };
  if (job.result) out.result = job.result;
  if (job.status === 'error') out.error = job.error;
  return out;
}

function getJob(id) {
  cleanupJobs();
  const job = jobs.get(id);
  if (!job) return null;
  job.touchedAt = Date.now();
  return publicJob(job);
}

function execAsync(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || err.message || 'exec failed').trim().split('\n').slice(-2).join(' ');
        reject(new Error(msg));
        return;
      }
      resolve(String(stdout || ''));
    });
  });
}

function moveDir(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err.code !== 'EXDEV') throw err;
    fs.cpSync(src, dest, { recursive: true });
    fs.rmSync(src, { recursive: true, force: true });
  }
}

function findJavaHome(root) {
  const hasBin = (dir) => fs.existsSync(path.join(dir, 'bin', JAVA_BIN));
  if (hasBin(root)) return root;
  const listDirs = (dir) => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name));
    } catch (err) {
      return [];
    }
  };
  const first = listDirs(root);
  for (const dir of first) {
    if (hasBin(dir)) return dir;
  }
  for (const dir of first) {
    for (const sub of listDirs(dir)) {
      if (hasBin(sub)) return sub;
    }
  }
  return null;
}

function startInstall(javaVersion) {
  const version = Number(javaVersion);
  if (!Number.isInteger(version) || version < 8 || version > 30) {
    throw httpError(400, '不支持的 Java 版本');
  }
  cleanupJobs();
  const info = runtimes.downloadInfo(version);
  if (!info.autoSupported) {
    throw httpError(400, '当前平台暂不支持面板内自动安装，请使用手动安装');
  }
  const id = 'rtjob-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  const job = {
    id,
    javaVersion: version,
    status: 'running',
    progress: { phase: 'prepare', received: 0, total: 0 },
    createdAt: Date.now(),
    touchedAt: Date.now(),
  };
  jobs.set(id, job);
  setImmediate(() => {
    runInstall(job, info).catch((err) => {
      job.status = 'error';
      job.error = (err && err.message) || '安装失败';
      job.touchedAt = Date.now();
    });
  });
  return publicJob(job);
}

async function runInstall(job, info) {
  ensureDir(RUNTIMES_DIR);
  const tmpRoot = path.join(DATA_DIR, 'tmp');
  ensureDir(tmpRoot);
  const tmpBase = fs.mkdtempSync(path.join(tmpRoot, 'jre-'));
  const archive = path.join(tmpBase, 'download');
  try {
    const controller = new AbortController();
    const headerTimer = setTimeout(() => controller.abort(), 30000);
    let res;
    try {
      res = await fetch(info.url, {
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': 'LunaRalyPanel/2.0 runtime-installer' },
      });
    } catch (err) {
      clearTimeout(headerTimer);
      throw new Error('无法连接 Eclipse Adoptium 下载服务，请检查网络或使用手动安装');
    }
    clearTimeout(headerTimer);
    if (!res.ok || !res.body) throw new Error('下载失败（HTTP ' + res.status + '），请稍后重试或使用手动安装');
    const total = Number(res.headers.get('content-length')) || 0;
    if (total > MAX_DOWNLOAD_BYTES) throw new Error('安装包超出大小限制，已取消下载');
    job.progress = { phase: 'download', received: 0, total };
    const overallTimer = setTimeout(() => controller.abort(), 10 * 60 * 1000);
    let received = 0;
    let over = false;
    const stream = Readable.fromWeb(res.body);
    const out = fs.createWriteStream(archive);
    stream.on('data', (chunk) => {
      received += chunk.length;
      if (received > MAX_DOWNLOAD_BYTES) {
        over = true;
        controller.abort();
        return;
      }
      job.progress = { phase: 'download', received, total };
      job.touchedAt = Date.now();
    });
    try {
      await pipeline(stream, out);
    } catch (err) {
      if (over) throw new Error('安装包超出大小限制，已取消下载');
      if (controller.signal.aborted) throw new Error('下载超时，请检查网络后重试，或使用手动安装');
      throw new Error('下载中断，请检查网络后重试或使用手动安装');
    } finally {
      clearTimeout(overallTimer);
    }
    const finalUrl = String(res.url || '').toLowerCase();
    job.progress = { phase: 'extract', received: total || received, total: total || received };
    job.touchedAt = Date.now();
    const extractDir = path.join(tmpBase, 'extract');
    ensureDir(extractDir);
    if (finalUrl.endsWith('.zip')) {
      try {
        await execAsync('tar', ['-xf', archive, '-C', extractDir]);
      } catch (err) {
        await execAsync('unzip', ['-q', '-o', archive, '-d', extractDir]);
      }
    } else {
      await execAsync('tar', ['-xzf', archive, '-C', extractDir]);
    }
    const home = findJavaHome(extractDir);
    if (!home) throw new Error('安装包解压后未找到 Java 可执行文件');
    job.progress = { phase: 'verify', received: 0, total: 0 };
    job.touchedAt = Date.now();
    const probed = await runtimes.probeJava(path.join(home, 'bin', JAVA_BIN));
    if (!probed) throw new Error('安装后的 Java 无法运行');
    if (probed.major < job.javaVersion) throw new Error('安装后的 Java 版本不满足要求');
    const dest = path.join(RUNTIMES_DIR, 'temurin-' + job.javaVersion);
    const staging = path.join(RUNTIMES_DIR, '.installing-' + job.javaVersion + '-' + Date.now());
    moveDir(home, staging);
    const backup = dest + '.old-' + Date.now();
    let hadOld = false;
    if (fs.existsSync(dest)) {
      fs.renameSync(dest, backup);
      hadOld = true;
    }
    try {
      fs.renameSync(staging, dest);
    } catch (err) {
      if (hadOld) {
        try { fs.renameSync(backup, dest); } catch (e) { /* noop */ }
      }
      throw err;
    }
    if (hadOld) {
      try { fs.rmSync(backup, { recursive: true, force: true }); } catch (e) { /* noop */ }
    }
    const installed = await runtimes.detectInstalled({ refresh: true });
    const managed = installed.find((r) => r.source === 'managed') || null;
    job.result = { runtime: managed, installed };
    job.status = 'done';
    job.touchedAt = Date.now();
  } finally {
    try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch (e) { /* noop */ }
  }
}

module.exports = { startInstall, getJob };

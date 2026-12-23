#!/usr/bin/env node
'use strict';

/**
 * 重置面板数据：清空 data/ 目录（服务器文件、备份、账号、状态文件），
 * 然后重新生成三台种子服务器与四份种子备份。
 *
 * 用法：npm run reset
 * 注意：会删除当前 data/ 下的全部内容，请先停止正在运行的面板进程。
 */

const fs = require('fs');
const path = require('path');
const config = require('../lib/config');

const DATA_DIR = path.resolve(config.DATA_DIR);
const ROOT_DIR = path.resolve(config.ROOT_DIR);

// 安全护栏：只允许清理项目内的 data 目录（或通过 MCP_DATA_DIR 显式指定的目录）
const insideProject = DATA_DIR === path.join(ROOT_DIR, 'data');
const explicitEnv = Boolean(process.env.MCP_DATA_DIR);
if (!insideProject && !explicitEnv) {
  console.error(`[reset] 拒绝清理非预期的数据目录：${DATA_DIR}`);
  process.exit(1);
}
if (insideProject) {
  const parent = path.dirname(DATA_DIR);
  const base = path.basename(DATA_DIR);
  if (parent !== ROOT_DIR || base !== 'data') {
    console.error(`[reset] 数据目录校验失败：${DATA_DIR}`);
    process.exit(1);
  }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

console.log(`[reset] 清理数据目录：${DATA_DIR}`);
const RUNTIMES_DIR = path.resolve(config.RUNTIMES_DIR);
const preserveDir = path.join(path.dirname(DATA_DIR), `.runtimes-preserve-${process.pid}`);
let preservedRuntime = false;
if (fs.existsSync(DATA_DIR) && RUNTIMES_DIR.startsWith(DATA_DIR + path.sep) && fs.existsSync(RUNTIMES_DIR)) {
  try {
    fs.renameSync(RUNTIMES_DIR, preserveDir);
    preservedRuntime = true;
  } catch (err) {
    console.warn(`[reset] 无法暂存已安装的运行时：${err.message}`);
  }
}
if (fs.existsSync(DATA_DIR)) {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
if (preservedRuntime && fs.existsSync(preserveDir)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.renameSync(preserveDir, RUNTIMES_DIR);
  console.log('[reset] 已保留 data/runtimes 中已安装的 Java 运行时');
}

// 重新生成种子数据与种子备份（需要在删除目录之后 require，避免模块缓存旧路径状态）
const store = require('../lib/store');
const backups = require('../lib/backups');

const state = store.initStore({ forceReset: true });
backups.initBackups();
store.saveNow();

const backupBytes = state.backups.reduce((sum, b) => sum + (b.sizeBytes || 0), 0);
const scheduleCount = state.servers.reduce((n, s) => n + (s.schedules?.length || 0), 0);
console.log('');
console.log('[reset] 重置完成：');
console.log(`  服务器 ${state.servers.length} 台`);
state.servers.forEach((server) => {
  console.log(`   - ${server.name}（${server.id}）· ${server.software} ${server.version} · 端口 ${server.primaryPort || server.port}`);
});
console.log(`  备份 ${state.backups.length} 份，共 ${formatBytes(backupBytes)}`);
console.log(`  定时任务 ${scheduleCount} 个`);
console.log(`  状态文件：${config.STATE_FILE}`);
console.log('');
console.log('现在可以运行 `npm start` 启动面板，访问 http://localhost:3000 ，首次访问将引导创建超级管理员账号。');

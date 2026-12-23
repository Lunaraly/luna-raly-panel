'use strict';

const { EventEmitter } = require('events');
const crypto = require('crypto');
const store = require('./store');
const backups = require('./backups');
const seed = require('./seed');
const cron = require('./cron');
const { PALETTES } = require('./config');
const {
  httpError, clamp, round, formatBytes, relativeTime,
} = require('./utils');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MIN = 60 * 1000;

class PanelRuntime extends EventEmitter {
  constructor() {
    super();
    this.state = store.getState();
    this.lastAmbient = new Map();
    this.transitions = new Map();
    this.initialize();
  }

  initialize() {
    const now = Date.now();
    this.state.servers.forEach((server) => {
      const r = server.runtime;
      r.rejoinPool = r.rejoinPool || server.players.filter((p) => p.online && !p.banned).map((p) => p.name);
      if (typeof r.nextAmbientLog !== 'number') r.nextAmbientLog = now + 25000 + Math.floor(Math.random() * 25000);
      server.schedules.forEach((sch) => {
        try {
          sch.nextRunAt = cron.nextCronIso(sch.cron, now);
        } catch (err) {
          sch.nextRunAt = null;
        }
        if (sch.lastRunAt === undefined) sch.lastRunAt = null;
      });
      if (!r.state) r.state = 'offline';
    });
    store.saveNow();
  }

  start() {
    this.tickTimer = setInterval(() => this.tick(), 3000);
    this.schedulerTimer = setInterval(() => this.schedulerTick(), 5000);
    this.tick();
  }

  stopTimers() {
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.schedulerTimer) clearInterval(this.schedulerTimer);
  }

  broadcast(serverId, event, data) {
    this.emit('sse', { serverId, event, data });
  }

  addActivity(serverId, activity) {
    const entry = store.addActivity(serverId, activity);
    this.broadcast(serverId, 'activity', entry);
    return entry;
  }

  log(server, level, text) {
    const line = { ts: Date.now(), level, text };
    server.runtime.logs.push(line);
    if (server.runtime.logs.length > 600) server.runtime.logs.splice(0, server.runtime.logs.length - 600);
    this.broadcast(server.id, 'console', { serverId: server.id, line });
    store.scheduleSave(4000);
    return line;
  }

  onlinePlayers(server) {
    return server.players.filter((p) => p.online && !p.banned);
  }

  onlineNames(server) {
    return this.onlinePlayers(server).map((p) => p.name);
  }

  findPlayer(server, name, create = false) {
    const target = String(name || '').trim();
    let player = server.players.find((p) => p.name.toLowerCase() === target.toLowerCase());
    if (!player && create) {
      if (!/^[A-Za-z0-9_\u4e00-\u9fa5]{1,20}$/.test(target)) {
        throw httpError(400, '玩家名称格式无效');
      }
      player = seed.generateOfflinePlayer(Date.now(), target, server.slug === 'creative' ? '创造' : '生存');
      server.players.push(player);
    }
    return player || null;
  }

  resolveAddress(server) {
    const alias = server.allocations.find((a) => a.primary)?.alias;
    return `${alias || server.domain || 'play.lunarly.cn'}:${server.primaryPort}`;
  }

  uptimeSeconds(server) {
    const r = server.runtime;
    if (r.state !== 'running' || !r.startedAt) return 0;
    return Math.max(0, Math.floor((Date.now() - new Date(r.startedAt).getTime()) / 1000));
  }

  summary(server) {
    const r = server.runtime;
    const memoryPercent = Math.round((r.usage.memoryMb / server.limits.memoryMb) * 1000) / 10;
    const diskPercent = Math.round((r.usage.diskMb / server.limits.diskMb) * 1000) / 10;
    return {
      id: server.id,
      name: server.name,
      slug: server.slug,
      tagline: server.tagline,
      description: server.description,
      state: r.state,
      software: server.software,
      version: server.version,
      egg: server.egg,
      address: this.resolveAddress(server),
      domain: server.domain,
      primaryPort: server.primaryPort,
      nodeId: server.nodeId,
      paletteId: server.paletteId,
      palette: PALETTES[server.paletteId] || PALETTES.forest,
      playersOnline: this.onlinePlayers(server).length,
      maxPlayers: server.maxPlayers,
      tps: r.state === 'running' ? round(r.tps, 2) : 0,
      cpu: r.usage.cpu,
      memoryMb: r.usage.memoryMb,
      memoryPercent,
      diskPercent,
      limits: {
        memoryMb: server.limits.memoryMb,
        diskMb: server.limits.diskMb,
      },
      bootProgress: r.bootProgress,
      uptimeSeconds: this.uptimeSeconds(server),
      startedAt: r.startedAt,
      createdAt: server.createdAt || this.state.meta.createdAt,
    };
  }

  publicServer(server) {
    const r = server.runtime;
    return {
      ...server,
      startup: { ...server.startup, command: server.startup.command || seed.resolveStartupCommand(server.startup) },
      runtime: {
        ...r,
        playersOnline: this.onlineNames(server),
        uptimeSeconds: this.uptimeSeconds(server),
      },
    };
  }

  broadcastStatus(server) {
    this.broadcast(server.id, 'status', this.summary(server));
  }

  broadcastPlayers(server) {
    this.broadcast(server.id, 'players', {
      serverId: server.id,
      players: server.players,
      online: this.onlineNames(server),
      maxPlayers: server.maxPlayers,
    });
    this.broadcast(server.id, 'metrics', {
      serverId: server.id,
      usage: server.runtime.usage,
      tps: server.runtime.tps,
      online: this.onlinePlayers(server).length,
    });
  }

  /* ----------------------------- 指标与心跳 ----------------------------- */

  tick() {
    const now = Date.now();
    const hour = new Date(now).getHours() + new Date(now).getMinutes() / 60;
    const load = seed.activityLoad(hour);
    this.state.servers.forEach((server) => {
      const r = server.runtime;
      if (r.state !== 'running') return;
      const p = server.profile;
      const online = this.onlinePlayers(server).length;
      const popularity = clamp(online / Math.max(1, server.maxPlayers) + 0.35, 0.35, 1.15);
      const cpuTarget = clamp(p.cpuBase + p.cpuAmp * load * popularity, 7, 88);
      const memTarget = clamp(p.memBase + p.memAmp * (0.6 * load + 0.4 * popularity), 520, server.limits.memoryMb * 0.86);
      const netTarget = clamp(p.netBase + p.netAmp * load * popularity, 60, 6000);
      const prev = r.usage;
      const cpu = clamp(prev.cpu + (cpuTarget - prev.cpu) * 0.16 + (Math.random() - 0.5) * 3.6, 4, 97);
      const mem = clamp(prev.memoryMb + (memTarget - prev.memoryMb) * 0.09 + (Math.random() - 0.5) * 46, 420, server.limits.memoryMb * 0.92);
      const rx = clamp(prev.rx + (netTarget - prev.rx) * 0.2 + (Math.random() - 0.5) * 130, 30, 8000);
      const tx = clamp(rx * (0.36 + Math.random() * 0.07), 12, 4000);
      const dip = load > 0.78 && Math.random() > 0.9 ? 0.08 + Math.random() * 0.2 : 0;
      const tpsTarget = clamp(p.tpsBase - dip, 17.5, p.tpsBase);
      const tps = clamp(r.tps + (tpsTarget - r.tps) * 0.25 + (Math.random() - 0.5) * 0.018, 17.2, 20);
      r.usage = {
        cpu: round(cpu, 1),
        memoryMb: Math.round(mem),
        diskMb: server.diskUsedMb,
        rx: Math.round(rx),
        tx: Math.round(tx),
      };
      r.tps = round(tps, 2);
      r.lastTickAt = now;

      const lastMetric = r.metrics[r.metrics.length - 1];
      let point = null;
      if (!lastMetric || now - lastMetric.t >= 5500) {
        point = {
          t: now,
          cpu: r.usage.cpu,
          mem: r.usage.memoryMb,
          rx: r.usage.rx,
          tx: r.usage.tx,
          players: online,
          tps: r.tps,
        };
        r.metrics.push(point);
        const cutoff = now - 26 * 60 * MIN;
        while (r.metrics.length > 600 || (r.metrics.length > 0 && r.metrics[0].t < cutoff && r.metrics.length > 320)) {
          r.metrics.shift();
        }
      }
      this.broadcast(server.id, 'metrics', {
        serverId: server.id,
        usage: r.usage,
        tps: r.tps,
        online,
        point,
      });

      if (now >= (r.nextAmbientLog || 0)) {
        r.nextAmbientLog = now + 42000 + Math.floor(Math.random() * 55000);
        this.emitAmbientLog(server);
      }
    });
    store.scheduleSave(9000);
  }

  emitAmbientLog(server) {
    const online = this.onlinePlayers(server);
    const pick = online.length ? online[Math.floor(Math.random() * online.length)].name : 'Steve';
    if (server.slug === 'creative') {
      const pool = [
        ['sys', `[WorldEdit] ${pick} 使用了 //stack，共 ${256 + Math.floor(Math.random() * 2048)} 个方块`],
        ['info', 'Saving the game (this may take a moment!)'],
        ['ok', 'Saved the game'],
        ['chat', `<${pick}> 新塔楼的拱顶比例看起来顺眼多了`],
        ['chat', `<${pick}> 谁有多余的樱花木板？`],
        ['sys', `[Chunky] Task completed for world in 00:00:${30 + Math.floor(Math.random() * 30)}`],
      ];
      const [level, text] = pool[Math.floor(Math.random() * pool.length)];
      this.log(server, level, text);
      return;
    }
    if (server.slug === 'lobby') {
      const pool = [
        ['info', `${pick} joined the game`],
        ['info', `${pick} left the game`],
        ['chat', `<${pick}> 欢迎来到星港大厅，小游戏入口在左侧传送门`],
        ['sys', '[SoulGame] 大厅房间心跳正常，当前空闲房间 6 个'],
      ];
      const idx = Math.floor(Math.random() * pool.length);
      const [level, text] = pool[idx];
      const name = pick;
      if (idx === 0) {
        const pl = this.findPlayer(server, name);
        if (pl && !pl.online) {
          pl.online = true;
          pl.ping = 26 + Math.floor(Math.random() * 40);
          pl.lastSeen = new Date().toISOString();
          this.broadcastPlayers(server);
        } else {
          return;
        }
      } else if (idx === 1) {
        if (online.length <= 1) return;
        const pl = this.findPlayer(server, name);
        if (pl) {
          pl.online = false;
          pl.ping = 0;
          pl.lastSeen = new Date().toISOString();
          this.broadcastPlayers(server);
        }
      }
      this.log(server, level, text);
      return;
    }
    const pool = [
      ['info', `${pick} moved too quickly! (${round(Math.random() * 200, 1)}, 64.0, ${round(-Math.random() * 260, 1)})`],
      ['sys', `[Chunky] Task completed for world in 00:00:${44 + Math.floor(Math.random() * 30)}`],
      ['warn', 'Can\'t keep up! Is the server overloaded? Running 214 ms or 4 ticks behind'],
      ['chat', `<${pick}> 有人一起去下界挖远古残骸吗？`],
      ['chat', `<${pick}> 今晚把东侧岛屿填完，来的扣 1`],
      ['info', 'Saving the game (this may take a moment!)'],
      ['ok', 'Saved the game'],
      ['sys', '[EssentialsX] 已回收 3 个过期传送请求'],
    ];
    const [level, text] = pool[Math.floor(Math.random() * pool.length)];
    this.log(server, level, text);
  }

  /* ----------------------------- 电源操作 ----------------------------- */

  bootSteps(server) {
    const version = server.version;
    const software = server.software;
    const gameType = server.slug === 'creative' ? 'CREATIVE' : server.slug === 'lobby' ? 'ADVENTURE' : 'SURVIVAL';
    const duration = server.slug === 'creative' ? '6.148' : '5.842';
    return [
      [0, 'sys', `Starting minecraft server version ${version}`],
      [220, 'info', 'Loading properties'],
      [420, 'info', `Default game type: ${gameType}`],
      [700, 'info', `This server is running ${software} version ${version}-latest (MC: ${version})`],
      [900, 'info', `Server Ping Player Sample Count: ${this.onlinePlayers(server).length}`],
      [1100, 'info', 'Using 4 threads for Netty based IO'],
      [1500, 'info', '[LuckPerms] Loading configuration...'],
      [1850, 'info', '[EssentialsX] Enabling EssentialsX v2.22.0'],
      [2250, 'sys', '[Chunky] Checking world pre-generation tasks...'],
      [2600, 'ok', '[LuckPerms] Enabled LuckPerms v5.4.142'],
      [2900, 'info', 'Preparing level "world"'],
      [3250, 'info', 'Preparing start region for dimension minecraft:overworld'],
      [3700, 'info', 'Preparing spawn area: 48%'],
      [4150, 'info', 'Preparing spawn area: 100%'],
      [4700, 'ok', `Done (${duration}s)! For help, type "help"`],
    ];
  }

  async doStart(server, token, opts = {}) {
    const r = server.runtime;
    const p = server.profile;
    r.state = 'starting';
    r.startedAt = null;
    r.bootProgress = 0;
    r.usage = {
      ...r.usage, cpu: 0, memoryMb: 0, rx: 0, tx: 0,
    };
    r.tps = 0;
    this.broadcastStatus(server);

    const steps = this.bootSteps(server);
    const total = steps[steps.length - 1][0] || 1;
    let prevAt = 0;
    for (const [at, level, text] of steps) {
      await sleep(Math.max(0, at - prevAt));
      if (this.transitions.get(server.id) !== token) return false;
      prevAt = at;
      this.log(server, level, text);
      r.bootProgress = Math.min(99, Math.round((at / total) * 100));
      this.broadcastStatus(server);
    }
    if (this.transitions.get(server.id) !== token) return false;

    const now = Date.now();
    const hour = new Date(now).getHours() + new Date(now).getMinutes() / 60;
    const load = seed.activityLoad(hour);
    r.state = 'running';
    r.startedAt = new Date(now).toISOString();
    r.lastStoppedAt = null;
    r.bootProgress = 100;
    r.tps = p.tpsBase;
    r.usage = {
      cpu: round(clamp(p.cpuBase + p.cpuAmp * load * 0.7, 8, 80), 1),
      memoryMb: Math.round(clamp(p.memBase + p.memAmp * 0.45, 520, server.limits.memoryMb * 0.8)),
      diskMb: server.diskUsedMb,
      rx: Math.round(clamp(p.netBase + p.netAmp * load * 0.6, 60, 5000)),
      tx: Math.round(clamp((p.netBase + p.netAmp * load * 0.6) * 0.38, 24, 2000)),
    };
    r.nextAmbientLog = now + 35000 + Math.floor(Math.random() * 30000);
    const last = r.metrics[r.metrics.length - 1];
    const point = { t: now, cpu: r.usage.cpu, mem: r.usage.memoryMb, rx: r.usage.rx, tx: r.usage.tx, players: 0, tps: r.tps };
    if (!last || now - last.t > 5000) r.metrics.push(point);
    this.broadcastStatus(server);
    this.broadcast(server.id, 'metrics', {
      serverId: server.id, usage: r.usage, tps: r.tps, online: 0, point,
    });
    store.scheduleSave(2000);

    this.addActivity(server.id, {
      type: 'power',
      actor: opts.actor || '系统',
      text: '启动了服务器',
      detail: `${server.software} ${server.version} · 启动耗时 ${(total / 1000).toFixed(1)} 秒`,
    });

    // 重启后让之前的玩家陆续回到服务器
    const pool = (r.rejoinPool || []).filter((n) => {
      const pl = this.findPlayer(server, n);
      return pl && !pl.banned && !pl.online;
    });
    r.rejoinPool = [];
    if (pool.length) {
      for (const name of pool.slice(0, 20)) {
        await sleep(520 + Math.floor(Math.random() * 260));
        if (this.transitions.get(server.id) !== token || r.state !== 'running') return true;
        const pl = this.findPlayer(server, name);
        if (!pl || pl.banned || pl.online) continue;
        pl.online = true;
        pl.ping = 22 + Math.floor(Math.random() * 48);
        pl.lastSeen = new Date(now).toISOString();
        this.log(server, 'join', `${pl.name} joined the game`);
        this.broadcastPlayers(server);
      }
    }
    return true;
  }

  async doStop(server, token, opts = {}) {
    const r = server.runtime;
    const online = this.onlinePlayers(server).map((p) => p.name);
    const rejoin = online.slice();
    r.rejoinPool = rejoin;
    const stoppingFromStart = opts.wasStarting && !opts.keepState;
    if (!opts.fromRestart && !stoppingFromStart) this.log(server, 'sys', 'Stopping the server');
    else if (stoppingFromStart) this.log(server, 'sys', 'Stopping the server');
    await sleep(260);
    if (this.transitions.get(server.id) !== token) return false;
    this.log(server, 'info', 'Stopping server');
    await sleep(240);
    if (this.transitions.get(server.id) !== token) return false;
    this.log(server, 'info', 'Saving players');
    await sleep(200);
    if (this.transitions.get(server.id) !== token) return false;
    this.log(server, 'info', 'Saving worlds');
    await sleep(240);
    if (this.transitions.get(server.id) !== token) return false;
    this.log(server, 'info', 'Saving chunks for level \'world\'/minecraft:overworld');
    await sleep(320);
    if (this.transitions.get(server.id) !== token) return false;
    this.log(server, 'ok', 'ThreadedAnvilChunkStorage: All dimensions are saved');

    const now = new Date().toISOString();
    server.players.forEach((p) => {
      if (p.online) {
        p.online = false;
        p.ping = 0;
        p.lastSeen = now;
      }
    });
    r.startedAt = null;
    r.lastStoppedAt = now;
    r.bootProgress = 0;
    r.tps = 0;
    r.usage = {
      ...r.usage, cpu: 0, memoryMb: 0, rx: 0, tx: 0,
    };
    if (!opts.keepState) r.state = 'offline';
    this.broadcastStatus(server);
    this.broadcastPlayers(server);
    store.scheduleSave(1500);
    return true;
  }

  startServer(server, opts = {}) {
    const r = server.runtime;
    if (r.state === 'running' || r.state === 'starting') throw httpError(409, r.state === 'starting' ? '服务器正在启动中，请稍候' : '服务器已经在运行');
    if (r.state === 'stopping' || r.state === 'restarting') throw httpError(409, '服务器正在停止或重启，请稍候');
    const token = Symbol('start');
    this.transitions.set(server.id, token);
    const pr = this.doStart(server, token, opts).catch((err) => {
      this.log(server, 'error', `启动失败：${err.message}`);
      return false;
    });
    if (opts.wait === false) return true;
    return pr;
  }

  stopServer(server, opts = {}) {
    const r = server.runtime;
    if (r.state === 'offline') throw httpError(409, '服务器已经处于停止状态');
    if (r.state === 'stopping') throw httpError(409, '服务器正在停止中，请稍候');
    const wasStarting = ['starting', 'restarting'].includes(r.state);
    const token = Symbol('stop');
    this.transitions.set(server.id, token);
    r.state = 'stopping';
    this.broadcastStatus(server);
    const pr = this.doStop(server, token, { wasStarting, actor: opts.actor }).then((ok) => {
      if (ok && !opts.silentActivity) {
        this.addActivity(server.id, {
          type: 'power',
          actor: opts.actor || '林澈',
          text: '停止了服务器',
          detail: '世界数据已完整保存，玩家已平滑断开连接',
        });
      }
      return ok;
    }).catch((err) => {
      this.log(server, 'error', `停止失败：${err.message}`);
      return false;
    });
    if (opts.wait === false) return true;
    return pr;
  }

  restartServer(server, opts = {}) {
    const r = server.runtime;
    if (r.state === 'offline') {
      return this.startServer(server, opts);
    }
    const previous = r.state;
    const token = Symbol('restart');
    this.transitions.set(server.id, token);
    r.state = 'restarting';
    this.broadcastStatus(server);
    this.log(server, 'sys', 'Restarting the server...');
    this.addActivity(server.id, {
      type: 'power',
      actor: opts.actor || '林澈',
      text: '重启了服务器',
      detail: '执行平滑重启，保存世界后重新拉起进程',
    });
    const pr = (async () => {
      if (previous !== 'starting') {
        const stopped = await this.doStop(server, token, { keepState: true, wasStarting: false });
        if (!stopped) return false;
      } else {
        await sleep(150);
        if (this.transitions.get(server.id) !== token) return false;
        const stopped = await this.doStop(server, token, { keepState: true, wasStarting: true });
        if (!stopped) return false;
      }
      if (this.transitions.get(server.id) !== token) return false;
      r.state = 'starting';
      this.broadcastStatus(server);
      return this.doStart(server, token, { actor: opts.actor });
    })().catch((err) => {
      this.log(server, 'error', `重启失败：${err.message}`);
      return false;
    });
    if (opts.wait === false) return true;
    return pr;
  }

  async killServer(server, opts = {}) {
    const r = server.runtime;
    if (r.state === 'offline') throw httpError(409, '服务器已经处于停止状态');
    const token = Symbol('kill');
    this.transitions.set(server.id, token);
    const keepPool = this.onlinePlayers(server).map((p) => p.name);
    if (keepPool.length) r.rejoinPool = keepPool;
    this.log(server, 'warn', 'Server process was killed by operator (SIGKILL)');
    const now = new Date().toISOString();
    server.players.forEach((p) => {
      if (p.online) {
        p.online = false;
        p.ping = 0;
        p.lastSeen = now;
      }
    });
    r.state = 'offline';
    r.startedAt = null;
    r.lastStoppedAt = now;
    r.bootProgress = 0;
    r.tps = 0;
    r.usage = {
      ...r.usage, cpu: 0, memoryMb: 0, rx: 0, tx: 0,
    };
    this.broadcastStatus(server);
    this.broadcastPlayers(server);
    store.saveNow();
    this.addActivity(server.id, {
      type: 'power',
      actor: opts.actor || '林澈',
      text: '强制终止了服务器',
      detail: '进程被立即结束，未保存的区块数据可能丢失',
    });
    return true;
  }

  async power(server, action, opts = {}) {
    switch (action) {
      case 'start': return this.startServer(server, opts);
      case 'stop': return this.stopServer(server, opts);
      case 'restart': return this.restartServer(server, opts);
      case 'kill': return this.killServer(server, opts);
      default: throw httpError(400, '未知的电源操作');
    }
  }

  /* ----------------------------- 控制台指令 ----------------------------- */

  async sendCommand(server, raw, opts = {}) {
    const command = String(raw || '').replace(/^\//, '').trim();
    if (!command) throw httpError(400, '命令不能为空');
    if (server.runtime.state !== 'running') throw httpError(409, '服务器未运行，无法执行命令');
    this.log(server, 'cmd', command);
    await sleep(110);
    if (server.runtime.state !== 'running') throw httpError(409, '服务器状态已改变，命令未执行');
    await this.executeCommand(server, command, opts);
  }

  async executeCommand(server, command, opts = {}) {
    const parts = command.match(/(?:[^\s"]+|"[^"]*")+/g)?.map((s) => s.replace(/^"|"$/g, '')) || [];
    const cmd = (parts.shift() || '').toLowerCase();
    const args = parts;
    const r = server.runtime;
    const out = (level, text) => this.log(server, level, text);
    const knownOrCreate = (name) => {
      const pl = this.findPlayer(server, name, true);
      if (!pl) throw httpError(400, '玩家名称格式无效');
      return pl;
    };

    switch (cmd) {
      case 'help': {
        out('info', '--- Minecraft Commands ---');
        out('info', 'list · tps · say · save-all · whitelist · op · deop · kick · ban · pardon · plugins · version · seed');
        out('info', 'time set · weather · difficulty · gamemode · give · tp · gc · stop · restart');
        out('info', 'Use "help <command>" for more details.');
        break;
      }
      case 'list': {
        const names = this.onlineNames(server);
        out('info', `There are ${names.length} of a max of ${server.maxPlayers} players online: ${names.join(', ') || ''}`);
        break;
      }
      case 'tps': {
        const tps = round(r.tps || 20, 2);
        const color = tps >= 19.5 ? 'green' : tps >= 18 ? 'yellow' : 'red';
        out('info', `TPS from last 1m, 5m, 15m: ${tps}, ${tps}, ${Math.min(20, round(tps + 0.04, 2))} (${color})`);
        break;
      }
      case 'say': {
        const text = args.join(' ');
        if (!text) { out('warn', 'Usage: say <message>'); break; }
        out('chat', `[Server] ${text}`);
        break;
      }
      case 'me': {
        const text = args.join(' ');
        out('chat', `* Console ${text}`);
        break;
      }
      case 'save-all':
      case 'save': {
        out('info', 'Saving the game (this may take a moment!)');
        setTimeout(() => {
          if (server.runtime.state === 'running') out('ok', 'Saved the game');
        }, 380);
        break;
      }
      case 'save-on': out('info', 'Automatic saving is now enabled'); break;
      case 'save-off': out('info', 'Automatic saving is now disabled'); break;
      case 'seed': {
        const props = (() => {
          try {
            const fs = require('fs');
            const path = require('path');
            const text = fs.readFileSync(path.join(store.filesDir(server.id), 'server.properties'), 'utf8');
            return text.match(/^level-seed=(.*)$/m)?.[1] || '0';
          } catch (err) {
            return '0';
          }
        })();
        out('info', `Seed: [${props}]`);
        break;
      }
      case 'version': {
        out('info', `This server is running ${server.software} version ${server.version}-latest (MC: ${server.version})`);
        break;
      }
      case 'plugins':
      case 'pl':
      case 'bukkit:plugins':
      case 'bukkit:pl': {
        out('info', 'Server Plugins (4):');
        out('info', 'LuckPerms (5.4.142), EssentialsX (2.22.0), WorldEdit (7.3.8), Chunky (1.3.9)');
        break;
      }
      case 'gc': {
        out('info', 'System.gc() was invoked successfully.');
        break;
      }
      case 'stop': {
        setTimeout(() => {
          this.stopServer(server, { actor: opts.actor || '控制台' }).catch(() => {});
        }, 160);
        break;
      }
      case 'restart': {
        setTimeout(() => {
          this.restartServer(server, { actor: opts.actor || '控制台' }).catch(() => {});
        }, 160);
        break;
      }
      case 'whitelist': {
        const sub = (args[0] || '').toLowerCase();
        if (sub === 'list') {
          const list = server.players.filter((p) => p.whitelisted && !p.banned).map((p) => p.name);
          out('info', `There are ${list.length} whitelisted player(s): ${list.join(', ')}`);
        } else if (sub === 'add') {
          const name = args[1];
          if (!name) { out('warn', 'Usage: whitelist add <player>'); break; }
          const pl = knownOrCreate(name);
          if (pl.whitelisted) { out('info', `Nothing changed. The player is already whitelisted`); break; }
          pl.whitelisted = true;
          out('info', `Added ${pl.name} to the whitelist`);
          this.broadcastPlayers(server);
        } else if (sub === 'remove') {
          const name = args[1];
          if (!name) { out('warn', 'Usage: whitelist remove <player>'); break; }
          const pl = this.findPlayer(server, name);
          if (!pl) { out('warn', `That player does not exist`); break; }
          if (!pl.whitelisted) { out('info', 'Nothing changed. The player is not whitelisted'); break; }
          pl.whitelisted = false;
          out('info', `Removed ${pl.name} from the whitelist`);
          this.broadcastPlayers(server);
        } else if (sub === 'on') {
          out('info', 'Whitelist is now turned on');
        } else if (sub === 'off') {
          out('info', 'Whitelist is now turned off');
        } else if (sub === 'reload') {
          out('info', 'Whitelist reloaded');
        } else {
          out('warn', 'Usage: whitelist <list|add|remove|on|off|reload> [player]');
        }
        break;
      }
      case 'op': {
        const name = args[0];
        if (!name) { out('warn', 'Usage: op <player>'); break; }
        const pl = knownOrCreate(name);
        if (pl.op) { out('info', 'Nothing changed. The player already is an operator'); break; }
        pl.op = true;
        out('info', `Made ${pl.name} a server operator`);
        this.addActivity(server.id, {
          type: 'player', actor: opts.actor || '控制台', text: `将 ${pl.name} 设为管理员`, detail: '通过控制台执行 op 指令 · 权限等级 4',
        });
        this.broadcastPlayers(server);
        break;
      }
      case 'deop': {
        const name = args[0];
        if (!name) { out('warn', 'Usage: deop <player>'); break; }
        const pl = this.findPlayer(server, name);
        if (!pl) { out('warn', 'That player does not exist'); break; }
        if (!pl.op) { out('info', 'Nothing changed. The player is not an operator'); break; }
        pl.op = false;
        out('info', `Made ${pl.name} no longer a server operator`);
        this.addActivity(server.id, {
          type: 'player', actor: opts.actor || '控制台', text: `取消了 ${pl.name} 的管理员权限`, detail: '通过控制台执行 deop 指令',
        });
        this.broadcastPlayers(server);
        break;
      }
      case 'kick': {
        const name = args[0];
        const reason = args.slice(1).join(' ') || 'Kicked by an operator';
        if (!name) { out('warn', 'Usage: kick <player> [reason]'); break; }
        const pl = this.findPlayer(server, name);
        if (!pl || !pl.online) { out('warn', 'There is no player with that name online'); break; }
        pl.online = false;
        pl.ping = 0;
        pl.lastSeen = new Date().toISOString();
        out('info', `Kicked ${pl.name}: ${reason}`);
        this.addActivity(server.id, {
          type: 'player', actor: opts.actor || '控制台', text: `将 ${pl.name} 移出了服务器`, detail: `原因：${reason}`,
        });
        this.broadcastPlayers(server);
        break;
      }
      case 'ban': {
        const name = args[0];
        const reason = args.slice(1).join(' ') || 'Banned by an operator';
        if (!name) { out('warn', 'Usage: ban <player> [reason]'); break; }
        const pl = knownOrCreate(name);
        pl.banned = true;
        pl.whitelisted = false;
        pl.op = false;
        pl.banReason = reason;
        pl.online = false;
        pl.ping = 0;
        pl.lastSeen = new Date().toISOString();
        out('info', `Banned ${pl.name}: ${reason}`);
        this.addActivity(server.id, {
          type: 'player', actor: opts.actor || '控制台', text: `封禁了玩家 ${pl.name}`, detail: `原因：${reason}`,
        });
        this.broadcastPlayers(server);
        break;
      }
      case 'pardon': {
        const name = args[0];
        if (!name) { out('warn', 'Usage: pardon <player>'); break; }
        const pl = this.findPlayer(server, name);
        if (!pl || !pl.banned) { out('warn', 'That player is not banned'); break; }
        pl.banned = false;
        pl.banReason = null;
        out('info', `Unbanned ${pl.name}`);
        this.addActivity(server.id, {
          type: 'player', actor: opts.actor || '控制台', text: `解除了 ${pl.name} 的封禁`, detail: '通过控制台执行 pardon 指令',
        });
        this.broadcastPlayers(server);
        break;
      }
      case 'time': {
        const sub = (args[0] || '').toLowerCase();
        if (sub === 'set' && args[1]) {
          const value = args[1].toLowerCase();
          const ticks = { day: 1000, noon: 6000, night: 13000, midnight: 18000 }[value] || Number(value);
          if (!Number.isFinite(ticks)) { out('warn', `Unknown time value: ${value}`); break; }
          out('info', `Set the time to ${Math.round(ticks)}`);
        } else if (sub === 'add' && args[1]) {
          out('info', `Added ${args[1]} to the time`);
        } else if (sub === 'query') {
          out('info', 'The time is 1000');
        } else {
          out('warn', 'Usage: time <set|add|query> <value>');
        }
        break;
      }
      case 'weather': {
        const value = (args[0] || '').toLowerCase();
        const map = { clear: 'clear', rain: 'rain', thunder: 'thunder' };
        if (!map[value]) { out('warn', 'Usage: weather <clear|rain|thunder> [duration]'); break; }
        out('info', `Changing to ${map[value]} weather`);
        break;
      }
      case 'difficulty': {
        const value = (args[0] || '').toLowerCase();
        const valid = ['peaceful', 'easy', 'normal', 'hard'];
        if (!valid.includes(value)) { out('warn', 'Usage: difficulty <peaceful|easy|normal|hard>'); break; }
        const label = { peaceful: 'Peaceful', easy: 'Easy', normal: 'Normal', hard: 'Hard' }[value];
        out('info', `The difficulty has been set to ${label}`);
        const v = server.startup.variables.find((x) => x.key === 'DIFFICULTY');
        if (v) v.value = value;
        break;
      }
      case 'gamemode': {
        const modes = ['survival', 'creative', 'adventure', 'spectator'];
        let mode = (args[0] || '').toLowerCase();
        let targetName = args[1];
        if (args[1] && modes.includes((args[1] || '').toLowerCase()) && !modes.includes(mode)) {
          [targetName, mode] = [args[0], args[1].toLowerCase()];
        }
        if (!modes.includes(mode)) { out('warn', 'Usage: gamemode <survival|creative|adventure|spectator> [player]'); break; }
        const pl = targetName ? this.findPlayer(server, targetName) : this.onlinePlayers(server)[0];
        if (!pl) { out('warn', 'That player does not exist'); break; }
        const zh = { survival: '生存', creative: '创造', adventure: '冒险', spectator: '旁观' }[mode];
        pl.gamemode = zh;
        out('info', `Set ${pl.name}'s game mode to ${mode}`);
        this.broadcastPlayers(server);
        break;
      }
      case 'give': {
        const [name, item, count] = args;
        if (!name || !item) { out('warn', 'Usage: give <player> <item> [count]'); break; }
        const pl = this.findPlayer(server, name);
        if (!pl) { out('warn', 'That player does not exist'); break; }
        out('info', `Gave ${count || 1} [${item}] to ${pl.name}`);
        break;
      }
      case 'tp': {
        const [name, target] = args;
        if (!name || !target) { out('warn', 'Usage: tp <player> <target>'); break; }
        const pl = this.findPlayer(server, name);
        if (!pl) { out('warn', 'That player does not exist'); break; }
        out('info', `Teleported ${pl.name} to ${target}`);
        break;
      }
      default: {
        out('warn', 'Unknown or incomplete command, see below for error');
        out('error', `${command}<--[HERE]`);
      }
    }
  }

  async playerAction(server, name, action, opts = {}) {
    const pl = this.findPlayer(server, name);
    if (!pl) throw httpError(404, '玩家不存在');
    const actor = opts.actor || '林澈';
    const reason = String(opts.reason || '').slice(0, 120);
    const r = server.runtime;
    const logIfRunning = (level, text) => {
      if (r.state === 'running') this.log(server, level, text);
    };
    switch (action) {
      case 'kick': {
        if (pl.banned) throw httpError(409, '该玩家已被封禁');
        if (!pl.online) throw httpError(409, '玩家当前不在线，无法踢出');
        pl.online = false;
        pl.ping = 0;
        pl.lastSeen = new Date().toISOString();
        logIfRunning('info', `Kicked ${pl.name}: ${reason || 'Kicked by an operator'}`);
        this.addActivity(server.id, {
          type: 'player', actor, text: `将 ${pl.name} 移出了服务器`, detail: `原因：${reason || '未填写原因'}`,
        });
        break;
      }
      case 'ban': {
        if (pl.banned) throw httpError(409, '该玩家已在黑名单中');
        pl.banned = true;
        pl.online = false;
        pl.op = false;
        pl.whitelisted = false;
        pl.ping = 0;
        pl.banReason = reason || 'Banned by an operator';
        pl.lastSeen = new Date().toISOString();
        logIfRunning('info', `Banned ${pl.name}: ${pl.banReason}`);
        this.addActivity(server.id, {
          type: 'player', actor, text: `封禁了玩家 ${pl.name}`, detail: `原因：${pl.banReason}`,
        });
        break;
      }
      case 'pardon': {
        if (!pl.banned) throw httpError(409, '该玩家未被封禁');
        pl.banned = false;
        pl.banReason = null;
        logIfRunning('info', `Unbanned ${pl.name}`);
        this.addActivity(server.id, {
          type: 'player', actor, text: `解除了 ${pl.name} 的封禁`, detail: '玩家可以重新加入服务器',
        });
        break;
      }
      case 'op': {
        if (pl.banned) throw httpError(409, '已封禁玩家不能设为管理员');
        if (pl.op) throw httpError(409, '该玩家已经是管理员');
        pl.op = true;
        logIfRunning('info', `Made ${pl.name} a server operator`);
        this.addActivity(server.id, {
          type: 'player', actor, text: `将 ${pl.name} 设为管理员`, detail: '权限等级 4 · 允许使用管理指令',
        });
        break;
      }
      case 'deop': {
        if (!pl.op) throw httpError(409, '该玩家不是管理员');
        pl.op = false;
        logIfRunning('info', `Made ${pl.name} no longer a server operator`);
        this.addActivity(server.id, {
          type: 'player', actor, text: `取消了 ${pl.name} 的管理员权限`, detail: '玩家将无法继续使用管理指令',
        });
        break;
      }
      case 'whitelist_add': {
        if (pl.whitelisted) throw httpError(409, '该玩家已在白名单中');
        if (pl.banned) throw httpError(409, '请先解除封禁，再加入白名单');
        pl.whitelisted = true;
        logIfRunning('info', `Added ${pl.name} to the whitelist`);
        this.addActivity(server.id, {
          type: 'player', actor, text: `将 ${pl.name} 加入白名单`, detail: '白名单玩家可在开启验证时加入服务器',
        });
        break;
      }
      case 'whitelist_remove': {
        if (!pl.whitelisted) throw httpError(409, '该玩家不在白名单中');
        pl.whitelisted = false;
        logIfRunning('info', `Removed ${pl.name} from the whitelist`);
        this.addActivity(server.id, {
          type: 'player', actor, text: `将 ${pl.name} 移出白名单`, detail: '玩家将无法在白名单模式下加入',
        });
        break;
      }
      default:
        throw httpError(400, '不支持的玩家操作');
    }
    this.broadcastPlayers(server);
    store.saveNow();
    return pl;
  }

  /* ----------------------------- 备份 ----------------------------- */

  createBackup(server, opts = {}) {
    const { record, done } = backups.startBackup(server, opts);
    this.log(server, 'sys', `[Backup] Creating backup "${record.name}"...`);
    this.broadcast(server.id, 'backups', { serverId: server.id });
    done.then((rec) => {
      this.log(server, 'ok', `[Backup] Backup completed: ${rec.fileName} (${formatBytes(rec.sizeBytes)})`);
      this.addActivity(server.id, {
        type: 'backup',
        actor: opts.createdBy || '林澈',
        text: `创建了备份「${rec.name}」`,
        detail: `归档大小 ${formatBytes(rec.sizeBytes)} · 文件 ${rec.fileName}`,
      });
      this.broadcast(server.id, 'backups', { serverId: server.id });
    }).catch((err) => {
      this.log(server, 'error', `[Backup] Backup failed: ${err.message}`);
      this.addActivity(server.id, {
        type: 'backup',
        actor: opts.createdBy || '林澈',
        text: `备份「${record.name}」创建失败`,
        detail: err.message.slice(0, 120),
      });
      this.broadcast(server.id, 'backups', { serverId: server.id });
    });
    return record;
  }

  async restoreBackup(server, backup, opts = {}) {
    const r = server.runtime;
    if (r.state !== 'offline') {
      if (r.state === 'stopping') {
        // 等待当前停止流程收尾
        for (let i = 0; i < 12 && r.state === 'stopping'; i += 1) await sleep(250);
      }
      if (server.runtime.state !== 'offline') {
        await this.stopServer(server, { actor: opts.actor || '林澈' });
      }
    }
    this.log(server, 'sys', `[Backup] Restoring backup "${backup.name}"...`);
    await backups.restoreBackup(backup.id);
    this.log(server, 'ok', '[Backup] Restore completed. Restart the server to apply the restored files.');
    this.addActivity(server.id, {
      type: 'backup',
      actor: opts.actor || '林澈',
      text: `从备份「${backup.name}」恢复了服务器`,
      detail: '当前文件已被归档内容覆盖，服务器保持停止状态',
    });
    this.broadcast(server.id, 'backups', { serverId: server.id });
    this.broadcastStatus(server);
    store.saveNow();
    return backup;
  }

  /* ----------------------------- 计划任务 ----------------------------- */

  schedulerTick() {
    const now = Date.now();
    this.state.servers.forEach((server) => {
      server.schedules.forEach((sch) => {
        if (!sch.enabled || !sch.nextRunAt || sch.running) return;
        if (now < new Date(sch.nextRunAt).getTime()) return;
        this.runSchedule(server, sch, { manual: false }).catch((err) => {
          console.error('[scheduler]', err.message);
        });
      });
    });
  }

  async runSchedule(server, schedule, { manual = false } = {}) {
    if (schedule.running) throw httpError(409, '该计划任务正在执行中');
    schedule.running = true;
    schedule.lastRunAt = new Date().toISOString();
    try {
      schedule.nextRunAt = cron.nextCronIso(schedule.cron, Date.now());
    } catch (err) {
      schedule.nextRunAt = null;
    }
    let status = 'success';
    let message = '';
    const r = server.runtime;
    try {
      if (schedule.action === 'backup') {
        const rec = this.createBackup(server, {
          name: `自动备份 · ${schedule.name}`,
          note: `由计划任务「${schedule.name}」创建`,
          createdBy: '计划任务',
        });
        message = `已开始打包 ${rec.fileName}`;
      } else if (schedule.action === 'command') {
        if (r.state !== 'running') {
          status = 'skipped';
          message = '服务器未运行，已跳过本次指令';
        } else {
          const command = schedule.payload || 'save-all';
          await this.sendCommand(server, command, { actor: '计划任务' });
          message = `已执行指令：${command}`;
        }
      } else if (schedule.action === 'restart') {
        if (r.state !== 'running') {
          status = 'skipped';
          message = '服务器未运行，已跳过本次重启';
        } else {
          await this.restartServer(server, { actor: '计划任务' });
          message = '服务器已完成重启';
        }
      } else if (schedule.action === 'start') {
        if (r.state === 'running') {
          status = 'skipped';
          message = '服务器已在运行，已跳过';
        } else {
          await this.startServer(server, { actor: '计划任务' });
          message = '服务器已启动';
        }
      } else if (schedule.action === 'stop') {
        if (r.state !== 'running') {
          status = 'skipped';
          message = '服务器未运行，已跳过';
        } else {
          await this.stopServer(server, { actor: '计划任务' });
          message = '服务器已停止';
        }
      } else {
        status = 'failed';
        message = '未知的计划任务动作';
      }
    } catch (err) {
      status = 'failed';
      message = err.message || '执行失败';
    }
    schedule.lastStatus = status;
    schedule.lastMessage = message;
    schedule.running = false;
    store.scheduleSave(800);
    this.broadcast(server.id, 'schedules', {
      serverId: server.id, scheduleId: schedule.id, status, manual,
    });
    this.addActivity(server.id, {
      type: 'schedule',
      actor: manual ? '林澈' : '计划任务',
      text: `计划任务「${schedule.name}」${status === 'success' ? '执行成功' : status === 'skipped' ? '已跳过' : '执行失败'}`,
      detail: message,
    });
    return { status, message };
  }

  /* ----------------------------- 节点与后台 ----------------------------- */

  nodeStats(node) {
    const servers = this.state.servers.filter((s) => s.nodeId === node.id);
    let serverCores = 0;
    let serverMemory = 0;
    let serverDisk = 0;
    let running = 0;
    servers.forEach((s) => {
      serverDisk += s.runtime.usage.diskMb || 0;
      if (s.runtime.state === 'running') {
        running += 1;
        serverCores += (s.runtime.usage.cpu / 100) * (s.limits.cpuPercent / 100);
        serverMemory += s.runtime.usage.memoryMb || 0;
      }
    });
    const cpuUsedCores = node.baseCpuCores + serverCores;
    const memoryUsedMb = node.baseMemoryMb + serverMemory;
    const diskUsedMb = node.baseDiskMb + serverDisk;
    return {
      ...node,
      servers: servers.map((s) => this.summary(s)),
      totalServers: servers.length,
      runningServers: running,
      cpuUsedCores: round(cpuUsedCores, 2),
      cpuPercent: round(clamp((cpuUsedCores / node.cpuCores) * 100, 0, 100), 1),
      memoryUsedMb: Math.round(memoryUsedMb),
      memoryPercent: round(clamp((memoryUsedMb / node.memoryMb) * 100, 0, 100), 1),
      diskUsedMb: Math.round(diskUsedMb),
      diskPercent: round(clamp((diskUsedMb / node.diskMb) * 100, 0, 100), 1),
    };
  }

  adminOverview() {
    const servers = this.state.servers.map((s) => this.summary(s));
    const nodes = this.state.nodes.map((n) => this.nodeStats(n));
    const running = servers.filter((s) => s.state === 'running');
    return {
      totals: {
        servers: servers.length,
        running: running.length,
        playersOnline: running.reduce((n, s) => n + s.playersOnline, 0),
        nodes: nodes.length,
        nodesOnline: nodes.filter((n) => n.status === 'online').length,
        users: this.state.users.length,
        memoryUsedMb: nodes.reduce((n, x) => n + x.memoryUsedMb, 0),
        memoryTotalMb: nodes.reduce((n, x) => n + x.memoryMb, 0),
      },
      nodes,
      servers,
      users: this.state.users.map(({ passwordHash, ...u }) => u),
      activities: this.state.activities.slice(0, 12),
      meta: this.state.meta,
      software: require('./config').SOFTWARE,
    };
  }

  /* ----------------------------- 助手 ----------------------------- */

  assistant(server, message) {
    const text = String(message || '').trim();
    const lower = text.toLowerCase();
    const r = server.runtime;
    const online = this.onlinePlayers(server);
    const memPct = Math.round((r.usage.memoryMb / server.limits.memoryMb) * 100);
    const diskPct = Math.round((r.usage.diskMb / server.limits.diskMb) * 100);
    const bks = this.state.backups.filter((b) => b.serverId === server.id);
    const totalBk = bks.filter((b) => b.status === 'completed').reduce((n, b) => n + b.sizeBytes, 0);
    const name = server.name;
    const now = Date.now();

    if (!text || /帮助|你能做什么|功能|你好|hi|hello/.test(lower)) {
      return {
        reply: `你好，我是小月，${name} 的智能助手。我可以帮你查看服务器状态、分析性能、管理在线玩家，也能直接为你创建备份或执行指令。\n\n试试问我：「现在性能怎么样？」「谁在线？」「帮我备份世界」。`,
        actions: [
          { label: '分析服务器状态', kind: 'ask', value: '服务器状态怎么样？' },
          { label: '立即创建备份', kind: 'backup' },
        ],
      };
    }

    if (/备份|存档|快照/.test(lower) && !/恢复|回滚|还原/.test(lower)) {
      const last = bks.filter((b) => b.status === 'completed').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      return {
        reply: `目前 ${name} 共有 ${bks.length} 份备份，占用 ${formatBytes(totalBk)} 空间${last ? `，最近一份创建于${relativeTime(last.createdAt, now)}` : ''}。\n\n建议在大型建筑改造或版本升级前手动创建一份备份。需要我现在帮你打包当前世界吗？`,
        actions: [
          { label: '立即创建备份', kind: 'backup' },
          { label: '查看备份列表', kind: 'navigate', value: 'backups' },
        ],
      };
    }

    if (/谁|玩家|在线|人数|好友/.test(lower)) {
      if (!online.length) {
        return {
          reply: `${name} 当前没有玩家在线${r.state === 'running' ? '，服务器运行正常，等待冒险者加入。' : '，服务器目前处于停止状态。'}`,
          actions: [{ label: '打开玩家管理', kind: 'navigate', value: 'players' }],
        };
      }
      const names = online.slice(0, 8).map((p) => p.name);
      const avgPing = Math.round(online.reduce((n, p) => n + (p.ping || 0), 0) / online.length);
      return {
        reply: `${name} 当前有 ${online.length} / ${server.maxPlayers} 位玩家在线，平均延迟 ${avgPing} ms。\n\n在线：${names.join('、')}${online.length > names.length ? ` 等 ${online.length} 人` : ''}。`,
        actions: [{ label: '打开玩家管理', kind: 'navigate', value: 'players' }],
      };
    }

    if (/掉线|卡|优化|性能|cpu|内存|tps|延迟|状态|体检|健康|mspt/.test(lower)) {
      const tps = r.state === 'running' ? round(r.tps, 2) : 0;
      if (r.state !== 'running') {
        return {
          reply: `${name} 当前处于「${r.state === 'offline' ? '已停止' : '启动中'}」状态，尚未产生实时性能数据。\n\n磁盘已使用 ${diskPct}%（${server.limits.diskMb / 1024} GB 配额）。启动后我可以继续帮你分析 TPS 与内存。`,
          actions: [
            { label: '启动服务器', kind: 'power', value: 'start' },
            { label: '查看启动日志', kind: 'navigate', value: 'console' },
          ],
        };
      }
      const healthy = tps >= 19.5 && memPct < 85;
      const tips = [];
      if (tps < 19.5) tips.push('TPS 低于 19.5，建议先执行 tps 与 spark 采样，定位高耗时实体或红石机器');
      if (memPct >= 75) tips.push('堆内存占用偏高，可在低峰期重启释放，或检查是否有内存泄漏插件');
      if (server.players.some((p) => p.online) && server.limits.cpuPercent >= 300) tips.push('视距 8 已比较均衡，低峰期可用 Chunky 预生成新区块，减少玩家探索时的卡顿');
      if (!tips.length) tips.push('当前没有明显瓶颈，保持视距 8 与现有 Aikar GC 参数即可；大型改造前记得先创建备份');
      return {
        reply: `${name} 当前状态${healthy ? '很健康' : '需要关注'}：\n\n· TPS ${tps.toFixed(2)} / 20.00\n· CPU ${r.usage.cpu}%（配额 ${server.limits.cpuPercent}%）\n· 内存 ${(r.usage.memoryMb / 1024).toFixed(2)} / ${(server.limits.memoryMb / 1024).toFixed(0)} GB（${memPct}%）\n· 磁盘 ${diskPct}% · 在线 ${online.length} 人\n\n建议：${tips[0]}。`,
        actions: [
          { label: '执行 save-all', kind: 'command', value: 'save-all' },
          { label: '立即创建备份', kind: 'backup' },
          { label: '查看性能图表', kind: 'navigate', value: 'overview' },
        ],
      };
    }

    if (/重启|停止|关服|启动|开机/.test(lower)) {
      const action = /停止|关服/.test(lower) ? 'stop' : /启动|开机/.test(lower) && !/重启/.test(lower) ? 'start' : 'restart';
      const label = { stop: '停止服务器', start: '启动服务器', restart: '重启服务器' }[action];
      const stateText = { running: '运行中', offline: '已停止', starting: '启动中', stopping: '停止中', restarting: '重启中' }[r.state];
      return {
        reply: `${name} 当前状态为「${stateText}」，在线 ${online.length} 人。${action === 'restart' ? '重启会先保存世界并平滑断开玩家，过程中断线约 8–12 秒。' : action === 'stop' ? '停止前会自动保存世界并平滑断开在线玩家。' : ''}\n\n需要我${label.replace('服务器', '服务器')}吗？`,
        actions: [
          { label, kind: 'power', value: action, confirm: true },
          { label: '先做一次备份', kind: 'backup' },
        ],
      };
    }

    if (/定时|计划|cron|自动/.test(lower)) {
      const enabled = server.schedules.filter((s) => s.enabled).length;
      return {
        reply: `${name} 共有 ${server.schedules.length} 个计划任务，其中 ${enabled} 个已启用。\n\n${server.schedules.map((s) => `· ${s.name}（${s.enabled ? '启用' : '停用'}）`).join('\n')}\n\n你可以让我查看或调整它们。`,
        actions: [{ label: '打开计划任务', kind: 'navigate', value: 'schedules' }],
      };
    }

    if (/备份.*恢复|回滚|还原/.test(lower)) {
      return {
        reply: '恢复备份会覆盖当前服务器文件，并先停止服务器。建议把恢复目标选为最近的自动备份，恢复完成后再手动启动服务器。',
        actions: [{ label: '打开备份列表', kind: 'navigate', value: 'backups' }],
      };
    }

    if (/配置文件|server\.properties|文件/.test(lower)) {
      return {
        reply: `你可以直接在文件管理中编辑 server.properties、启动脚本与插件配置。修改 server.properties 后需要重启服务器才会生效；在线编辑支持 Ctrl / ⌘ + S 保存。`,
        actions: [{ label: '打开文件管理', kind: 'navigate', value: 'files' }],
      };
    }

    return {
      reply: `我理解你想了解「${text.slice(0, 28)}${text.length > 28 ? '…' : ''}」。目前我最擅长：\n\n· 查看 ${name} 的性能与 TPS\n· 告诉你谁在线、管理玩家权限\n· 创建备份、恢复存档\n· 启停或重启服务器\n\n你可以换一种更具体的说法，比如「内存用了多少？」。`,
      actions: [
        { label: '分析服务器状态', kind: 'ask', value: '服务器状态怎么样？' },
        { label: '现在谁在线？', kind: 'ask', value: '现在谁在线？' },
      ],
    };
  }

  updateScheduleNext(schedule) {
    try {
      schedule.nextRunAt = cron.nextCronIso(schedule.cron, Date.now());
    } catch (err) {
      schedule.nextRunAt = null;
    }
  }
}

module.exports = { PanelRuntime };

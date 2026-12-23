'use strict';

const fs = require('fs');
const path = require('path');
const {
  PALETTES, SOFTWARE, SEED_VERSION, SERVERS_DIR, BACKUPS_DIR, DATA_DIR,
} = require('./config');
const {
  uid, stableUuid, hashNumber, clamp, round, ensureDir, formatBytes,
} = require('./utils');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const rng = (seed) => {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

function circDist(h, peak) {
  const d = Math.abs(h - peak);
  return Math.min(d, 24 - d);
}

function activityLoad(hour) {
  const evening = Math.exp(-((circDist(hour, 20.5) / 4.2) ** 2));
  const noon = Math.exp(-((circDist(hour, 13) / 2.8) ** 2));
  const morning = 0.2 * Math.exp(-((circDist(hour, 9) / 2.5) ** 2));
  return clamp(0.1 + 0.76 * evening + 0.3 * noon + morning, 0.04, 1);
}

function mkPlayer(now, name, opt = {}) {
  const online = !!opt.online;
  return {
    uuid: stableUuid(`${name}:player`),
    name,
    online,
    op: !!opt.op,
    whitelisted: opt.whitelisted !== false,
    banned: !!opt.banned,
    gamemode: opt.gamemode || '生存',
    playtimeHours: opt.playtime ?? 10,
    ping: online ? opt.ping ?? 34 : 0,
    firstJoin: new Date(now - (opt.days ?? 30) * DAY).toISOString(),
    lastSeen: new Date(now - (opt.lastSeenMin ?? (online ? 0 : 600)) * MIN).toISOString(),
    banReason: opt.banReason || null,
  };
}

function playerVar(key, label, value, type = 'text', extra = {}) {
  return {
    key, label, value: String(value), type, ...extra,
  };
}

function buildServers(now) {
  const survivalOnline = [
    ['Steve_404', { op: true, ping: 28, playtime: 286.4, days: 412 }],
    ['雾岛听风', { op: true, ping: 31, playtime: 198.2, days: 365 }],
    ['LunaCraft', { ping: 42, playtime: 94.6, days: 180 }],
    ['北巷', { ping: 56, playtime: 61.3, days: 96 }],
    ['PixelFox', { ping: 37, playtime: 142.8, days: 240 }],
    ['阿澈', { ping: 64, playtime: 37.5, days: 45 }],
    ['Momo_Chan', { ping: 48, playtime: 75.1, days: 150 }],
    ['RedstoneCat', { op: true, ping: 22, playtime: 211.7, days: 320 }],
    ['星野', { ping: 73, playtime: 18.9, days: 21 }],
    ['Kaito', { ping: 45, playtime: 123.4, days: 260 }],
    ['桃子汽水', { ping: 58, playtime: 29.6, days: 33 }],
    ['VoidWalker', { ping: 39, playtime: 88.2, days: 170 }],
  ].map(([name, opt]) => mkPlayer(now, name, { ...opt, online: true }));

  const survivalOffline = [
    ['云朵贩卖机', { ping: 90, playtime: 54.0, days: 120, lastSeenMin: 140 }],
    ['EnderLyn', { playtime: 166.3, days: 290, lastSeenMin: 320 }],
    ['小满', { playtime: 12.4, days: 18, lastSeenMin: 60 }],
    ['秋刀鱼', { playtime: 43.8, days: 88, lastSeenMin: 500 }],
    ['拾光者', { playtime: 72.9, days: 200, lastSeenMin: 780 }],
    ['白露未晞', { playtime: 9.7, days: 12, lastSeenMin: 1300 }],
    ['江舟', { playtime: 66.1, days: 140, lastSeenMin: 280 }],
    ['Herobrine_CN', {
      playtime: 0.3, days: 300, lastSeenMin: 4300, banned: true, whitelisted: false,
      banReason: '恶意破坏主城建筑', gamemode: '生存',
    }],
  ].map(([name, opt]) => mkPlayer(now, name, opt));

  const creativePlayers = [
    ['阿柚', { online: true, op: true, ping: 21, playtime: 88.6, days: 210, gamemode: '创造' }],
    ['BuildMaster', { online: true, op: true, ping: 26, playtime: 304.2, days: 380, gamemode: '创造' }],
    ['芝士年糕', { online: true, ping: 44, playtime: 52.4, days: 88, gamemode: '创造' }],
    ['小鹿乱撞', { online: true, ping: 51, playtime: 17.3, days: 24, gamemode: '创造' }],
    ['一只考拉', { online: true, ping: 38, playtime: 73.9, days: 160, gamemode: '创造' }],
    ['木木夕', { playtime: 44.2, days: 95, lastSeenMin: 180, gamemode: '创造' }],
    ['造物主', { playtime: 126.5, days: 266, lastSeenMin: 420, gamemode: '创造' }],
    ['糯米团子', { playtime: 22.8, days: 40, lastSeenMin: 82, gamemode: '创造' }],
    ['咸鱼建筑师', { playtime: 64.1, days: 150, lastSeenMin: 620, gamemode: '创造' }],
    ['清酒', { playtime: 15.6, days: 29, lastSeenMin: 900, gamemode: '创造' }],
    ['99号工坊', { playtime: 38.3, days: 72, lastSeenMin: 240, gamemode: '创造' }],
    ['南风知我意', { playtime: 41.7, days: 110, lastSeenMin: 760, gamemode: '创造' }],
    ['六便士', { playtime: 28.4, days: 55, lastSeenMin: 360, gamemode: '创造' }],
    ['云间月', { playtime: 19.2, days: 34, lastSeenMin: 1440, gamemode: '创造' }],
  ].map(([name, opt]) => mkPlayer(now, name, opt));

  const lobbyPlayers = [
    ['江眠', { op: true, playtime: 41.2, days: 180, lastSeenMin: 35, gamemode: '冒险' }],
    ['阿柚', { playtime: 12.8, days: 95, lastSeenMin: 66, gamemode: '冒险' }],
    ['陈野', { playtime: 22.4, days: 150, lastSeenMin: 20, gamemode: '冒险' }],
    ['小满', { playtime: 6.3, days: 18, lastSeenMin: 140, gamemode: '冒险' }],
    ['南风知我意', { playtime: 8.9, days: 60, lastSeenMin: 310, gamemode: '冒险' }],
    ['一只考拉', { playtime: 14.5, days: 120, lastSeenMin: 200, gamemode: '冒险' }],
  ].map(([name, opt]) => mkPlayer(now, name, opt));

  const servers = [
    {
      id: 's-survival',
      uuid: '5f0c9a7e-2d31-4b7d-9a1e-1c3f7e2a8b10',
      identifier: 'a7f3c9e1',
      slug: 'survival',
      name: '雾屿生存',
      tagline: '长期生存服',
      description: '原版生存 · 轻度扩展 · 不删档的群岛世界',
      software: 'Paper',
      version: '1.21.4',
      egg: 'Paper 1.21.4',
      nodeId: 'node-sz',
      paletteId: 'forest',
      domain: 'play.lunarly.cn',
      primaryPort: 25565,
      maxPlayers: 20,
      limits: {
        memoryMb: 8192, cpuPercent: 300, diskMb: 30720, swapMb: 0, ioWeight: 500, ports: 4, backups: 8,
      },
      diskUsedMb: 8120,
      profile: {
        cpuBase: 19, cpuAmp: 34, memBase: 2460, memAmp: 1250, netBase: 360, netAmp: 880,
        tpsBase: 19.97, seed: 11, diskSeed: 8120,
      },
      uptimeMs: 2 * DAY + 7 * HOUR + 34 * MIN + 12 * 1000,
      state: 'running',
      players: [...survivalOnline, ...survivalOffline],
      members: [
        {
          name: '苏晚', email: 'suwan@lunarly.cn', role: 'manager', roleLabel: '管理员', color: '#e98a6a', initials: '苏',
        },
        {
          name: '陈野', email: 'chenye@lunarly.cn', role: 'support', roleLabel: '技术支持', color: '#6e9fe8', initials: '陈',
        },
        {
          name: '江眠', email: 'jiangmian@lunarly.cn', role: 'viewer', roleLabel: '只读访客', color: '#a995ec', initials: '江',
        },
      ],
      allocations: [
        {
          id: 'alloc-s1', ip: '0.0.0.0', port: 25565, alias: 'play.lunarly.cn', notes: '主入口 · Java 版', primary: true,
        },
        {
          id: 'alloc-s2', ip: '0.0.0.0', port: 25566, alias: '', notes: 'Geyser 转发端口', primary: false,
        },
        {
          id: 'alloc-s3', ip: '127.0.0.1', port: 25575, alias: '', notes: 'RCON · 仅内网访问', primary: false,
        },
        {
          id: 'alloc-s4', ip: '0.0.0.0', port: 19132, alias: 'bedrock.lunarly.cn', notes: 'Bedrock · UDP 端口', primary: false,
        },
      ],
      startup: {
        template: 'java -Xms{{MIN_MEMORY}} -Xmx{{MAX_MEMORY}} -XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=40 -XX:G1HeapRegionSize=8M -XX:G1ReservePercent=20 -XX:G1HeapWastePercent=5 -XX:G1MixedGCCountTarget=4 -XX:InitiatingHeapOccupancyPercent=15 -XX:G1MixedGCLiveThresholdPercent=90 -XX:G1RSetUpdatingPauseTimePercent=5 -XX:SurvivorRatio=32 -XX:+PerfDisableSharedMem -XX:MaxTenuringThreshold=1 -Dusing.aikars.flags=https://mcflags.emc.gs -Daikars.new.flags=true -jar {{SERVER_JAR}} nogui',
        variables: [
          playerVar('JAVA_VERSION', 'Java 版本', '21', 'select', { options: ['17', '21'], help: '服务端运行时版本' }),
          playerVar('SERVER_JAR', '服务端核心', 'paper-1.21.4-232.jar', 'text', { help: '位于 / 根目录的 Jar 文件名' }),
          playerVar('MIN_MEMORY', '初始内存', '4G', 'text', { help: '传给 JVM 的 -Xms 值' }),
          playerVar('MAX_MEMORY', '最大内存', '8G', 'text', { help: '传给 JVM 的 -Xmx 值，不要超过内存配额' }),
          playerVar('VIEW_DISTANCE', '视距', '8', 'select', { options: ['6', '8', '10', '12'], help: '玩家可视区块半径' }),
          playerVar('DIFFICULTY', '游戏难度', 'hard', 'select', {
            options: ['peaceful', 'easy', 'normal', 'hard'], help: '世界难度，重启后生效',
          }),
          playerVar('MAX_PLAYERS', '最大玩家数', '20', 'number', { help: '允许同时在线的玩家数量' }),
          playerVar('EULA', '同意 Mojang EULA', 'true', 'switch', { help: '必须同意最终用户许可协议才能启动' }),
          playerVar('AUTO_RESTART', '异常自动重启', 'true', 'switch', { help: '进程异常退出时由守护进程自动拉起' }),
          playerVar('MOTD', '服务器标语', '雾屿生存 · 原版生存 · 长期不删档', 'text', { help: '显示在多人游戏列表中的描述' }),
        ],
      },
      schedules: [
        {
          id: 'sch-s1', name: '每日凌晨自动备份', description: '完整打包世界、插件与配置，保留最近 8 份', cron: '0 4 * * *', action: 'backup', payload: 'auto-daily', enabled: true, lastRunAt: new Date(now - 19 * HOUR).toISOString(),
        },
        {
          id: 'sch-s2', name: '整点保存世界', description: '每小时执行一次 save-all，降低异常断电的损失', cron: '0 * * * *', action: 'command', payload: 'save-all', enabled: true, lastRunAt: new Date(now - 42 * MIN).toISOString(),
        },
        {
          id: 'sch-s3', name: '周日凌晨重启', description: '维护窗口内平滑重启并释放堆外内存', cron: '30 3 * * 0', action: 'restart', payload: '', enabled: false, lastRunAt: null,
        },
      ],
      activity: [
        [18, 'backup', '系统', '自动备份「凌晨 04:00」已完成', '热备份打包完成，已保留最近 3 份归档'],
        [132, 'file', '苏晚', '编辑了 server.properties', '将 view-distance 从 10 调整为 8'],
        [310, 'power', '林澈', '重启了服务器', '维护窗口内平滑重启，耗时 8.4 秒'],
        [522, 'player', '陈野', '将 雾岛听风 设为管理员', '权限等级 4 · 允许绕过人数限制'],
        [980, 'player', '系统', 'LunaCraft 加入了游戏', '来自 112.48.*.* 的连接'],
        [1500, 'settings', '苏晚', '更新了启动变量', 'VIEW_DISTANCE → 8'],
      ],
    },
    {
      id: 's-creative',
      uuid: '8a1e55c2-7b64-4c0f-a12f-6e91b3d4c7aa',
      identifier: 'b4d8e2f0',
      slug: 'creative',
      name: '云上创造',
      tagline: '建筑创造服',
      description: '创造模式 · 建筑社交 · 飞行常开',
      software: 'Purpur',
      version: '1.21.4',
      egg: 'Purpur 1.21.4',
      nodeId: 'node-sz',
      paletteId: 'lavender',
      domain: 'build.lunarly.cn',
      primaryPort: 25570,
      maxPlayers: 30,
      limits: {
        memoryMb: 6144, cpuPercent: 200, diskMb: 40960, swapMb: 0, ioWeight: 500, ports: 2, backups: 6,
      },
      diskUsedMb: 12608,
      profile: {
        cpuBase: 13, cpuAmp: 24, memBase: 1860, memAmp: 980, netBase: 280, netAmp: 720,
        tpsBase: 19.99, seed: 23, diskSeed: 12608,
      },
      uptimeMs: 5 * HOUR + 12 * MIN + 48 * 1000,
      state: 'running',
      players: creativePlayers,
      members: [
        {
          name: '苏晚', email: 'suwan@lunarly.cn', role: 'manager', roleLabel: '管理员', color: '#e98a6a', initials: '苏',
        },
        {
          name: '阿柚', email: 'ayou@lunarly.cn', role: 'manager', roleLabel: '管理员', color: '#f0a6c4', initials: '柚',
        },
      ],
      allocations: [
        {
          id: 'alloc-c1', ip: '0.0.0.0', port: 25570, alias: 'build.lunarly.cn', notes: '主入口 · 建筑服', primary: true,
        },
        {
          id: 'alloc-c2', ip: '0.0.0.0', port: 25571, alias: '', notes: 'WorldEdit CUI 辅助端口', primary: false,
        },
      ],
      startup: {
        template: 'java -Xms{{MIN_MEMORY}} -Xmx{{MAX_MEMORY}} -XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=40 -XX:G1HeapRegionSize=8M -XX:G1ReservePercent=20 -Dusing.aikars.flags=https://mcflags.emc.gs -Daikars.new.flags=true -jar {{SERVER_JAR}} nogui',
        variables: [
          playerVar('JAVA_VERSION', 'Java 版本', '21', 'select', { options: ['17', '21'], help: '服务端运行时版本' }),
          playerVar('SERVER_JAR', '服务端核心', 'purpur-1.21.4-2243.jar', 'text', { help: '位于 / 根目录的 Jar 文件名' }),
          playerVar('MIN_MEMORY', '初始内存', '2G', 'text', { help: '传给 JVM 的 -Xms 值' }),
          playerVar('MAX_MEMORY', '最大内存', '6G', 'text', { help: '传给 JVM 的 -Xmx 值，不要超过内存配额' }),
          playerVar('VIEW_DISTANCE', '视距', '10', 'select', { options: ['6', '8', '10', '12'], help: '玩家可视区块半径' }),
          playerVar('DIFFICULTY', '游戏难度', 'peaceful', 'select', {
            options: ['peaceful', 'easy', 'normal', 'hard'], help: '创造服推荐 peaceful',
          }),
          playerVar('MAX_PLAYERS', '最大玩家数', '30', 'number', { help: '允许同时在线的玩家数量' }),
          playerVar('EULA', '同意 Mojang EULA', 'true', 'switch', { help: '必须同意最终用户许可协议才能启动' }),
          playerVar('AUTO_RESTART', '异常自动重启', 'true', 'switch', { help: '进程异常退出时由守护进程自动拉起' }),
          playerVar('MOTD', '服务器标语', '云上创造 · 把想象搭成风景', 'text', { help: '显示在多人游戏列表中的描述' }),
        ],
      },
      schedules: [
        {
          id: 'sch-c1', name: '每日清晨备份', description: '建筑服世界体积较大，安排在低峰期打包', cron: '0 5 * * *', action: 'backup', payload: 'auto-daily', enabled: true, lastRunAt: new Date(now - 18 * HOUR).toISOString(),
        },
        {
          id: 'sch-c2', name: '每 6 小时保存世界', description: '定时执行 save-all，保护大型建筑存档', cron: '0 */6 * * *', action: 'command', payload: 'save-all', enabled: true, lastRunAt: new Date(now - 2 * HOUR).toISOString(),
        },
        {
          id: 'sch-c3', name: '周一清晨重启', description: '每周一低峰期重启，清理 WorldEdit 会话缓存', cron: '0 4 * * 1', action: 'restart', payload: '', enabled: false, lastRunAt: null,
        },
      ],
      activity: [
        [46, 'backup', '系统', '每日备份「清晨 05:00」已完成', '热备份打包完成，建筑存档已校验'],
        [88, 'player', '阿柚', '将 小鹿乱撞 加入白名单', '建筑社群新成员'],
        [240, 'schedule', '系统', '计划任务「每 6 小时保存世界」执行成功', 'save-all 用时 1.2 秒'],
        [610, 'settings', '苏晚', '更新了服务器环境色', '海盐蓝 → 薰衣草'],
        [1150, 'power', '林澈', '启动了服务器', '冷启动耗时 6.1 秒'],
      ],
    },
    {
      id: 's-lobby',
      uuid: 'c3d7f901-4e2a-4a8b-9c77-2f5a8e1d6b31',
      identifier: 'f2c6a9d4',
      slug: 'lobby',
      name: '星港大厅',
      tagline: '跨服大厅',
      description: '跨服大厅 · 小游戏入口 · 好友聚会',
      software: 'Paper',
      version: '1.21.4',
      egg: 'Paper 1.21.4',
      nodeId: 'node-sh',
      paletteId: 'sunset',
      domain: 'lobby.lunarly.cn',
      primaryPort: 25580,
      maxPlayers: 100,
      limits: {
        memoryMb: 4096, cpuPercent: 150, diskMb: 20480, swapMb: 0, ioWeight: 500, ports: 2, backups: 4,
      },
      diskUsedMb: 3684,
      profile: {
        cpuBase: 8, cpuAmp: 16, memBase: 1280, memAmp: 600, netBase: 200, netAmp: 480,
        tpsBase: 19.99, seed: 37, diskSeed: 3684, offlineTarget: 0,
      },
      uptimeMs: 0,
      lastStoppedMs: 14 * HOUR + 20 * MIN,
      state: 'offline',
      players: lobbyPlayers,
      members: [
        {
          name: '陈野', email: 'chenye@lunarly.cn', role: 'manager', roleLabel: '管理员', color: '#6e9fe8', initials: '陈',
        },
        {
          name: '苏晚', email: 'suwan@lunarly.cn', role: 'support', roleLabel: '技术支持', color: '#e98a6a', initials: '苏',
        },
      ],
      allocations: [
        {
          id: 'alloc-l1', ip: '0.0.0.0', port: 25580, alias: 'lobby.lunarly.cn', notes: '跨服大厅主入口', primary: true,
        },
        {
          id: 'alloc-l2', ip: '0.0.0.0', port: 25581, alias: '', notes: 'Velocity 转发端口', primary: false,
        },
      ],
      startup: {
        template: 'java -Xms{{MIN_MEMORY}} -Xmx{{MAX_MEMORY}} -XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions -XX:+DisableExplicitGC -XX:G1NewSizePercent=30 -Dusing.aikars.flags=https://mcflags.emc.gs -Daikars.new.flags=true -jar {{SERVER_JAR}} nogui',
        variables: [
          playerVar('JAVA_VERSION', 'Java 版本', '21', 'select', { options: ['17', '21'], help: '服务端运行时版本' }),
          playerVar('SERVER_JAR', '服务端核心', 'paper-1.21.4-232.jar', 'text', { help: '位于 / 根目录的 Jar 文件名' }),
          playerVar('MIN_MEMORY', '初始内存', '1G', 'text', { help: '传给 JVM 的 -Xms 值' }),
          playerVar('MAX_MEMORY', '最大内存', '3G', 'text', { help: '传给 JVM 的 -Xmx 值，不要超过内存配额' }),
          playerVar('VIEW_DISTANCE', '视距', '8', 'select', { options: ['6', '8', '10', '12'], help: '玩家可视区块半径' }),
          playerVar('DIFFICULTY', '游戏难度', 'easy', 'select', {
            options: ['peaceful', 'easy', 'normal', 'hard'], help: '大厅推荐 easy',
          }),
          playerVar('MAX_PLAYERS', '最大玩家数', '100', 'number', { help: '允许同时在线的玩家数量' }),
          playerVar('EULA', '同意 Mojang EULA', 'true', 'switch', { help: '必须同意最终用户许可协议才能启动' }),
          playerVar('AUTO_RESTART', '异常自动重启', 'true', 'switch', { help: '进程异常退出时由守护进程自动拉起' }),
          playerVar('MOTD', '服务器标语', '星港大厅 · 从这里出发', 'text', { help: '显示在多人游戏列表中的描述' }),
        ],
      },
      schedules: [
        {
          id: 'sch-l1', name: '每 6 小时重启大厅', description: '低峰期重启，释放小游戏房间占用的内存', cron: '0 */6 * * *', action: 'restart', payload: '', enabled: false, lastRunAt: null,
        },
        {
          id: 'sch-l2', name: '每日 06:00 备份', description: '即使大厅处于离线状态也会保存世界快照', cron: '0 6 * * *', action: 'backup', payload: 'auto-daily', enabled: true, lastRunAt: new Date(now - 17 * HOUR).toISOString(),
        },
      ],
      activity: [
        [70, 'power', '陈野', '停止了服务器', '计划维护：更新小游戏大厅地图'],
        [75, 'player', '系统', '所有玩家已平滑迁移至大厅', '当前在线 0 人'],
        [860, 'schedule', '系统', '已关闭计划任务「每 6 小时重启大厅」', '维护期间暂停自动重启'],
        [1320, 'backup', '系统', '每日备份「清晨 07:00」已完成', '大厅世界快照已保存'],
      ],
    },
  ];
  return servers;
}

function buildNodes() {
  return [
    {
      id: 'node-sz',
      name: '深圳 · 星云一区',
      location: '中国 · 深圳',
      fqdn: 'sz1.lunarly.cn',
      ip: '10.20.1.8',
      status: 'online',
      cpuCores: 16,
      memoryMb: 32768,
      diskMb: 204800,
      baseCpuCores: 1.8,
      baseMemoryMb: 1200,
      baseDiskMb: 16000,
      daemon: 'wings v1.13.3',
      panelVersion: 'v1.15.1',
      ssl: true,
      description: '主力计算节点，承载生存与创造服',
    },
    {
      id: 'node-sh',
      name: '上海 · 星云二区',
      location: '中国 · 上海',
      fqdn: 'sh2.lunarly.cn',
      ip: '10.30.4.12',
      status: 'online',
      cpuCores: 32,
      memoryMb: 65536,
      diskMb: 524288,
      baseCpuCores: 2.2,
      baseMemoryMb: 2100,
      baseDiskMb: 36000,
      daemon: 'wings v1.13.3',
      panelVersion: 'v1.15.1',
      ssl: true,
      description: '大厅与备用节点，预留弹性扩容空间',
    },
  ];
}

function buildUsers(now) {
  return [
    {
      id: 'u-root', name: '林澈', email: 'admin@lunarly.cn', role: 'root', roleLabel: '超级管理员', color: '#ff7a3d', initials: '林', twoFactor: true, lastSeen: new Date(now - 2 * MIN).toISOString(), status: 'online',
    },
    {
      id: 'u-suwan', name: '苏晚', email: 'suwan@lunarly.cn', role: 'admin', roleLabel: '管理员', color: '#e98a6a', initials: '苏', twoFactor: true, lastSeen: new Date(now - 26 * MIN).toISOString(), status: 'online',
    },
    {
      id: 'u-chenye', name: '陈野', email: 'chenye@lunarly.cn', role: 'support', roleLabel: '技术支持', color: '#6e9fe8', initials: '陈', twoFactor: false, lastSeen: new Date(now - 3 * HOUR).toISOString(), status: 'offline',
    },
    {
      id: 'u-ayou', name: '阿柚', email: 'ayou@lunarly.cn', role: 'admin', roleLabel: '管理员', color: '#f0a6c4', initials: '柚', twoFactor: true, lastSeen: new Date(now - 48 * MIN).toISOString(), status: 'online',
    },
    {
      id: 'u-jiangmian', name: '江眠', email: 'jiangmian@lunarly.cn', role: 'viewer', roleLabel: '只读访客', color: '#a995ec', initials: '江', twoFactor: false, lastSeen: new Date(now - 7 * HOUR).toISOString(), status: 'offline',
    },
    {
      id: 'u-gubei', name: '顾北', email: 'gubei@lunarly.cn', role: 'viewer', roleLabel: '只读访客', color: '#6ba872', initials: '顾', twoFactor: false, lastSeen: new Date(now - 2 * DAY).toISOString(), status: 'offline',
    },
  ];
}

function generateMetrics(server, now) {
  const N = 288;
  const step = 5 * MIN;
  const rand = rng(server.profile.seed);
  const p = server.profile;
  const target = p.offlineTarget === 0 ? 0 : server.players.filter((x) => x.online).length;
  const hourNow = (new Date(now).getHours() + new Date(now).getMinutes() / 60) % 24;
  const loadNow = Math.max(0.2, activityLoad(hourNow));
  const metrics = [];
  let slow = 0;
  for (let i = 0; i < N; i += 1) {
    const t = now - (N - 1 - i) * step;
    const d = new Date(t);
    const h = d.getHours() + d.getMinutes() / 60;
    const load = activityLoad(h);
    const ratio = p.offlineTarget === 0 ? 0 : Math.min(1.08, load / loadNow);
    slow += (rand() - 0.5) * 0.08;
    slow = clamp(slow, -0.18, 0.18);
    const wave = 0.5 + 0.5 * Math.sin(i / 11 + p.seed);
    const cpu = p.cpuBase + p.cpuAmp * load * ratio + slow * 9 + (rand() - 0.5) * 5 + wave * 2.2;
    const mem = p.memBase + p.memAmp * (0.55 * load + 0.45 * ratio) + slow * 110 + (rand() - 0.5) * 70 + wave * 30;
    const rx = Math.max(8, p.netBase + p.netAmp * load * ratio + (rand() - 0.5) * 160 + wave * 48);
    const tx = Math.max(4, rx * (0.34 + rand() * 0.1));
    const tpsDip = load > 0.8 && rand() > 0.86 ? (rand() * 0.32 + 0.12) : 0;
    let tps = p.tpsBase - tpsDip - (rand() - 0.5) * 0.035;
    let players = Math.round(target * ratio);
    if (i === N - 1) {
      players = target;
    }
    if (p.offlineTarget === 0) {
      tps = 0;
      players = 0;
    }
    metrics.push({
      t,
      cpu: round(clamp(cpu, 2, 96), 1),
      mem: Math.round(clamp(mem, 300, server.limits.memoryMb * 0.94)),
      rx: Math.round(Math.max(4, rx)),
      tx: Math.round(Math.max(2, tx)),
      players: clamp(players, 0, server.maxPlayers),
      tps: round(clamp(tps, 15, 20), 2),
    });
  }
  return metrics;
}

function logLine(ts, level, text) {
  return { ts, level, text };
}

function buildBootLogs(server, startTs, now, isOffline = false) {
  const logs = [];
  const at = (ms, level, text) => logs.push(logLine(startTs + ms, level, text));
  const version = server.version;
  const software = server.software;
  const online = server.players.filter((p) => p.online).map((p) => p.name);
  const ops = server.players.filter((p) => p.op && !p.banned).map((p) => p.name);
  at(0, 'info', `Starting minecraft server version ${version}`);
  at(420, 'info', 'Loading properties');
  at(460, 'info', `Default game type: ${server.slug === 'creative' ? 'CREATIVE' : server.slug === 'lobby' ? 'ADVENTURE' : 'SURVIVAL'}`);
  at(900, 'info', `This server is running ${software} version ${software === 'Purpur' ? `1.21.4-2243` : '1.21.4-232'} (MC: ${version})`);
  at(940, 'info', `Server Ping Player Sample Count: ${online.length}`);
  at(1280, 'info', 'Using 4 threads for Netty based IO');
  at(1700, 'info', `[LuckPerms] Loading configuration...`);
  at(1900, 'info', `[LuckPerms] Loading user data for ${ops.length + 4} users`);
  at(2150, 'sys', '[Chunky] Checking world pre-generation tasks...');
  at(2480, 'info', `[EssentialsX] Enabling EssentialsX v2.22.0`);
  at(2820, 'info', `[WorldEdit] Enabling WorldEdit v7.3.8+5867`);
  at(3000, 'ok', `[LuckPerms] Enabled LuckPerms v5.4.142`);
  at(3620, 'info', 'Preparing level "world"');
  at(3980, 'info', 'Preparing start region for dimension minecraft:overworld');
  at(4300, 'info', 'Preparing spawn area: 0%');
  at(4740, 'info', 'Time elapsed: 480 ms');
  at(5120, 'info', `[Chunky] Loaded ${server.slug === 'creative' ? '1,284' : '462'} pre-generated chunks`);
  at(5480, 'warn', 'Can\'t keep up! Is the server overloaded? Running 204 ms or 4 ticks behind');
  at(5760, 'ok', `Done (${server.slug === 'creative' ? '6.148' : '5.842'}s)! For help, type "help"`);
  online.forEach((name, i) => {
    at(6200 + i * 420, 'join', `${name} joined the game`);
  });
  if (online.length) {
    at(11600, 'chat', `<${online[0]}> 晚上好，今天继续把东侧岛屿填完`);
  }
  if (isOffline) {
    const stopTs = now - server.lastStoppedMs;
    logs.push(logLine(stopTs, 'sys', 'Stopping the server'));
    logs.push(logLine(stopTs + 300, 'info', 'Stopping server'));
    logs.push(logLine(stopTs + 640, 'info', 'Saving players'));
    logs.push(logLine(stopTs + 980, 'info', 'Saving worlds'));
    logs.push(logLine(stopTs + 1500, 'info', 'Saving chunks for level \'world\'/minecraft:overworld'));
    logs.push(logLine(stopTs + 2200, 'ok', 'ThreadedAnvilChunkStorage: All dimensions are saved'));
    logs.push(logLine(stopTs + 2400, 'sys', 'Server stopped'));
    return logs;
  }
  // 一些稍早的近况日志
  const survivalTail = [
    [now - 118 * MIN, 'info', 'Saving the game (this may take a moment!)'],
    [now - 118 * MIN + 1400, 'ok', 'Saved the game'],
    [now - 74 * MIN, 'info', 'LunaCraft joined the game'],
    [now - 71 * MIN, 'chat', '<LunaCraft> 有人在刷海底神殿吗？'],
    [now - 70 * MIN, 'chat', '<RedstoneCat> 等等我，带点夜视药水'],
    [now - 36 * MIN, 'info', 'PixelFox moved too quickly! (69.8, 64.0, -212.4)'],
    [now - 12 * MIN, 'sys', '[Chunky] Task completed for world in 00:01:12'],
    [now - 4 * MIN, 'info', 'Saving the game (this may take a moment!)'],
    [now - 4 * MIN + 900, 'ok', 'Saved the game'],
  ];
  const creativeTail = [
    [now - 96 * MIN, 'info', 'Saving the game (this may take a moment!)'],
    [now - 96 * MIN + 1700, 'ok', 'Saved the game'],
    [now - 62 * MIN, 'info', 'BuildMaster joined the game'],
    [now - 58 * MIN, 'chat', '<BuildMaster> 新塔楼的拱顶谁有空一起看下比例？'],
    [now - 55 * MIN, 'chat', '<阿柚> 我来了，带两组石英'],
    [now - 31 * MIN, 'sys', '[WorldEdit] BuildMaster 使用了 //paste，共 18,432 个方块'],
    [now - 14 * MIN, 'sys', '[Chunky] Task completed for world in 00:00:41'],
    [now - 5 * MIN, 'info', 'Saving the game (this may take a moment!)'],
    [now - 5 * MIN + 1200, 'ok', 'Saved the game'],
  ];
  const tail = server.slug === 'creative' ? creativeTail : survivalTail;
  tail.forEach(([ts, level, text]) => logs.push(logLine(ts, level, text)));
  return logs.sort((a, b) => a.ts - b.ts);
}

function resolveStartupCommand(startup) {
  const map = Object.fromEntries(startup.variables.map((v) => [v.key, v.value]));
  return startup.template.replace(/\{\{(\w+)\}\}/g, (m, key) => map[key] ?? m);
}

function buildServersWithRuntime(servers, now) {
  return servers.map((server) => {
    const metrics = generateMetrics(server, now);
    const last = metrics[metrics.length - 1];
    const running = server.state === 'running';
    const startedAt = running ? new Date(now - server.uptimeMs).toISOString() : null;
    const lastStoppedAt = running ? null : new Date(now - server.lastStoppedMs).toISOString();
    const logAnchor = running ? new Date(now - server.uptimeMs).getTime() : new Date(now - server.lastStoppedMs - 3 * HOUR).getTime();
    const logs = buildBootLogs(server, logAnchor, now, !running);
    if (!running) {
      metrics.forEach((m, i) => {
        if (m.t > now - server.lastStoppedMs) {
          metrics[i] = {
            ...m, cpu: round(m.cpu * 0.12, 1), mem: Math.round(m.mem * 0.1), rx: 6, tx: 3, players: 0, tps: 0,
          };
        }
      });
    }
    const finalMetric = metrics[metrics.length - 1];
    const usage = {
      cpu: running ? finalMetric.cpu : 0,
      memoryMb: running ? finalMetric.mem : 0,
      diskMb: server.diskUsedMb,
      rx: running ? finalMetric.rx : 0,
      tx: running ? finalMetric.tx : 0,
    };
    return {
      ...server,
      runtime: {
        state: server.state,
        startedAt,
        lastStoppedAt,
        bootProgress: running ? 100 : 0,
        usage,
        tps: running ? finalMetric.tps : 0,
        metrics,
        logs,
        lastTickAt: now,
      },
      // 运行时辅助字段不持久化为独立对象，但保留供生成种子使用
      _seed: {
        uptimeMs: server.uptimeMs,
        lastStoppedMs: server.lastStoppedMs || 0,
      },
    };
  });
}

function buildState(now = Date.now()) {
  const rawServers = buildServers(now);
  const servers = buildServersWithRuntime(rawServers, now);
  servers.forEach((s) => {
    delete s.playersOnline;
    delete s.uptimeMs;
    delete s.lastStoppedMs;
    s.startup.command = resolveStartupCommand(s.startup);
    s.schedules.forEach((sch) => {
      sch.nextRunAt = null;
      sch.createdAt = new Date(now - 30 * DAY).toISOString();
    });
  });

  const activities = [];
  servers.forEach((srv) => {
    (srv.activity || []).forEach(([minutesAgo, type, actor, text, detail], idx) => {
      activities.push({
        id: `act-${srv.id}-${idx}`,
        serverId: srv.id,
        ts: now - minutesAgo * MIN,
        type,
        actor,
        text,
        detail: detail || '',
      });
    });
    delete srv.activity;
  });
  activities.sort((a, b) => b.ts - a.ts);
  servers.forEach((srv) => {
    delete srv._seed;
  });

  const backups = [
    {
      id: 'bk-surv-1', serverId: 's-survival', name: '每周全量归档', fileName: 'survival-weekly-2026-12-21.zip', sizeBytes: 0, createdAt: new Date(now - 2 * DAY - 3 * HOUR).toISOString(), status: 'completed', locked: true, note: '建筑大赛前的完整快照', createdBy: '系统',
    },
    {
      id: 'bk-surv-2', serverId: 's-survival', name: '自动备份 · 凌晨 04:00', fileName: 'survival-daily-2026-12-23.zip', sizeBytes: 0, createdAt: new Date(now - 19 * HOUR - 40 * MIN).toISOString(), status: 'completed', locked: false, note: '由计划任务创建', createdBy: '计划任务',
    },
    {
      id: 'bk-surv-3', serverId: 's-survival', name: '主城改造前', fileName: 'survival-manual-2026-12-23.zip', sizeBytes: 0, createdAt: new Date(now - 6 * HOUR).toISOString(), status: 'completed', locked: false, note: '手动备份 · 保留至主城改造验收', createdBy: '林澈',
    },
    {
      id: 'bk-crea-1', serverId: 's-creative', name: '创造服 · 每日备份', fileName: 'creative-daily-2026-12-23.zip', sizeBytes: 0, createdAt: new Date(now - 18 * HOUR).toISOString(), status: 'completed', locked: false, note: '自动备份', createdBy: '计划任务',
    },
  ];

  // 确保所有计划任务都有 nextRunAt 由运行时计算
  return {
    meta: {
      seedVersion: SEED_VERSION,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
      panelName: 'Luna Raly面板',
      panelVersion: '2.0.0',
      demo: true,
    },
    user: {
      id: 'u-root', name: '林澈', email: 'admin@lunarly.cn', role: 'root', roleLabel: '超级管理员', color: '#ff7a3d', initials: '林',
    },
    users: buildUsers(now),
    nodes: buildNodes(),
    servers,
    backups,
    activities,
  };
}

/* ------------------------------------------------------------------ */
/* 种子文件                                                             */
/* ------------------------------------------------------------------ */

function pseudoBuffer(size, seed) {
  const rand = rng(seed);
  const buf = Buffer.alloc(size);
  for (let i = 0; i < size; i += 1) {
    buf[i] = Math.floor(rand() * 256);
  }
  return buf;
}

function yamlOps(server) {
  return server.players
    .filter((p) => p.op && !p.banned)
    .map((p) => ({ uuid: p.uuid, name: p.name, level: 4, bypassesPlayerLimit: false }));
}

function serverProperties(server) {
  return `#Minecraft server properties
#${new Date().toUTCString()}
allow-flight=${server.slug === 'creative'}
allow-nether=true
broadcast-console-to-ops=true
difficulty=${server.players.find((p) => p.online)?.gamemode === '创造' ? 'peaceful' : 'hard'}
enable-command-block=${server.slug === 'lobby'}
enable-rcon=${server.slug === 'survival'}
enforce-secure-profile=true
enforce-whitelist=true
force-gamemode=false
gamemode=${server.slug === 'creative' ? 'creative' : server.slug === 'lobby' ? 'adventure' : 'survival'}
generate-structures=true
hardcore=false
level-name=world
level-seed=${server.slug === 'survival' ? '-4170982359216345' : server.slug === 'creative' ? '829104773' : '20261223'}
max-players=${server.maxPlayers}
max-tick-time=60000
motd=${server.startup.variables.find((v) => v.key === 'MOTD')?.value || server.name}
online-mode=true
op-permission-level=4
player-idle-timeout=0
prevent-proxy-connections=false
pvp=${server.slug !== 'creative'}
query.port=${server.primaryPort}
rcon.port=${server.primaryPort + 10}
require-resource-pack=false
server-ip=
server-port=${server.primaryPort}
simulation-distance=6
spawn-animals=true
spawn-monsters=${server.slug !== 'creative'}
spawn-protection=${server.slug === 'creative' ? 0 : 16}
view-distance=${server.startup.variables.find((v) => v.key === 'VIEW_DISTANCE')?.value || 8}
white-list=${server.slug !== 'lobby'}
`;
}

function logToText(logs) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${logs.map((l) => {
    const d = new Date(l.ts);
    const stamp = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    return `[${stamp} ${l.level === 'warn' ? 'WARN' : l.level === 'error' ? 'ERROR' : 'INFO'}]: ${l.text}`;
  }).join('\n')}\n`;
}

function seedServerFiles(server, dir) {
  ensureDir(dir);
  const write = (rel, content) => {
    const target = path.join(dir, rel);
    ensureDir(path.dirname(target));
    fs.writeFileSync(target, content);
  };
  const rand = rng(hashNumber(server.id));

  write('server.properties', serverProperties(server));
  write('eula.txt', '#By changing the setting below to TRUE you are indicating your agreement to our EULA (https://aka.ms/MinecraftEULA).\neula=true\n');
  write('ops.json', `${JSON.stringify(yamlOps(server), null, 2)}\n`);
  write('whitelist.json', `${JSON.stringify(server.players.filter((p) => p.whitelisted && !p.banned).map((p) => ({ uuid: p.uuid, name: p.name })), null, 2)}\n`);
  write('banned-players.json', `${JSON.stringify(server.players.filter((p) => p.banned).map((p) => ({
    uuid: p.uuid, name: p.name, created: p.lastSeen, source: 'Server', expires: 'forever', reason: p.banReason || 'Banned by an operator',
  })), null, 2)}\n`);
  write('banned-ips.json', '[]\n');
  write('permissions.yml', `# LuckPerms 默认组权限\n*:\n  - essentials.help\n  - essentials.spawn\n  - essentials.home\n  - essentials.tpa\n`);
  write('bukkit.yml', `settings:\n  allow-end: true\n  warn-on-overload: true\n  connection-throttle: 4000\n  query-plugins: true\n  shutdown-message: "Server closed"\nspawn-limits:\n  monsters: 70\n  animals: 10\n  water-animals: 5\n  ambient: 15\nchunk-gc:\n  period-in-ticks: 400\nticks-per-inactive-entity: 100\n`);
  write('spigot.yml', `settings:\n  bungeecord: false\n  save-user-cache-on-stop-only: ${server.slug === 'creative'}\n  restart-on-crash: true\n  restart-script: ./start.sh\n  debug: false\nworld-settings:\n  default:\n    mob-spawn-range: 6\n    view-distance: ${server.startup.variables.find((v) => v.key === 'VIEW_DISTANCE')?.value || 8}\n    item-despawn-rate: 1200\n    arrow-despawn-rate: 1200\n`);
  write('config/paper-global.yml', `_version: 29\nchunk-loading:\n  autoconfig-send-distance: true\n  target-max-chunk-send-rate: 75\n  max-concurrent-sends: 2\nmessages:\n  kick:\n    authentication-servers-down: "验证服务器暂时不可用，请稍后再试"\n    connection-throttle: "连接过于频繁，请 5 秒后再试"\n    flying-player: "检测到异常飞行，已断开连接"\n  no-permission: "抱歉，你没有权限执行此命令"\nproxies:\n  velocity:\n    enabled: ${server.slug === 'lobby'}\n    online-mode: true\n    secret: ${server.slug === 'lobby' ? 'starship-velocity-secret' : ''}\n`);
  write('config/paper-world-defaults.yml', `_version: 31\nanticheat:\n  anti-xray:\n    enabled: ${server.slug !== 'creative'}\n    engine-mode: 2\n    hidden-blocks:\n      - copper_ore\n      - deepslate_copper_ore\n      - diamond_ore\n      - deepslate_diamond_ore\n      - emerald_ore\n      - deepslate_emerald_ore\nchunks:\n  auto-save-interval: ${server.slug === 'creative' ? '6000' : '3000'}\nentities:\n  spawning:\n    per-player-mob-spawns: true\n`);
  write('plugins/LuckPerms/config.yml', `server: ${server.slug}\nstorage-method: H2\ndata:\n  address: localhost:3306\n  database: luckperms_${server.slug}\n  username: luckperms\n  password: ''\n  pool-settings:\n    maximum-pool-size: 10\n    minimum-idle: 10\nargument-based-command-permissions: true\nmeta-formatting:\n  prefix:\n    format: "{PREFIX}&r "\n`);
  write('plugins/EssentialsX/config.yml', `teleport-cooldown: 0\nteleport-delay: 0\nspawn-on-join: ${server.slug !== 'lobby'}\nhomes:\n  default-count: 3\n  max: 8\nchat:\n  format: '<{DISPLAYNAME}> {MESSAGE}'\n  socialspy: true\nwarps:\n  spawn:\n    world: world\n    x: 0.5\n    y: 64\n    z: 0.5\n    yaw: 0\n    pitch: 0\n`);
  write('plugins/WorldEdit/config.yml', `schematic:\n  save-dir: schematics\n  per-player: true\nlimits:\n  max-blocks-changed:\n    default: -1\n  max-radius: 500\n  max-changes-per-second: 10000\n`);
  write('plugins/Chunky/config.yml', `version: 2\nlanguage: en\ncontinue-on-restart: ${server.slug === 'survival'}\nquiet-mode: false\n`);
  write('plugins/README.txt', `${server.name} 插件目录\n\n已安装：\n- LuckPerms 5.4.142（权限管理）\n- EssentialsX 2.22.0（基础指令）\n- WorldEdit 7.3.8（建筑工具）\n- Chunky 1.3.9（区块预生成）\n\n提示：上传新的 .jar 文件后需重启服务器方可生效。\n`);

  const jarName = server.startup.variables.find((v) => v.key === 'SERVER_JAR')?.value || 'server.jar';
  write(jarName, pseudoBuffer(1250 * 1024 + Math.floor(rand() * 80 * 1024), server.profile.seed + 3));
  write('plugins/LuckPerms-5.4.142.jar', pseudoBuffer(188 * 1024, server.profile.seed + 5));
  write('plugins/EssentialsX-2.22.0.jar', pseudoBuffer(264 * 1024, server.profile.seed + 6));
  write('plugins/Chunky-1.3.9.jar', pseudoBuffer(136 * 1024, server.profile.seed + 7));
  write('plugins/WorldEdit-7.3.8.jar', pseudoBuffer(312 * 1024, server.profile.seed + 8));

  write('world/level.dat', pseudoBuffer(32 * 1024, server.profile.seed + 11));
  write('world/region/r.0.0.mca', pseudoBuffer(server.slug === 'creative' ? 2400 * 1024 : server.slug === 'lobby' ? 880 * 1024 : 1880 * 1024, server.profile.seed + 12));
  write('world/region/r.0.1.mca', pseudoBuffer(server.slug === 'creative' ? 2050 * 1024 : server.slug === 'lobby' ? 640 * 1024 : 1420 * 1024, server.profile.seed + 13));
  if (server.slug !== 'lobby') {
    write('world/region/r.-1.0.mca', pseudoBuffer(server.slug === 'creative' ? 1180 * 1024 : 820 * 1024, server.profile.seed + 14));
  }
  write('world/data/raids.dat', pseudoBuffer(2 * 1024, server.profile.seed + 15));
  write('world/playerdata/_readme.txt', '玩家数据由服务端在玩家首次加入时生成，请勿在开服状态下手动修改。\n');
  write('logs/latest.log', logToText(server.runtime.logs));
  write('logs/2026-12-22-1.log.gz', pseudoBuffer(96 * 1024, server.profile.seed + 17));
  write('start.sh', `#!/usr/bin/env bash\n# ${server.name} 启动脚本（由Luna守护进程托管，请勿手动执行）\ncd "$(dirname "$0")"\n${server.startup.command}\n`);
  write('README.txt', `${server.name} · ${server.software} ${server.version}\n节点：${server.nodeId}\n\n此目录由Luna Raly面板管理。文件改动会实时同步到守护进程，部分配置需重启后生效。\n`);
  write('crash-reports/.keep', '');
}

function seedBackup(backup, server) {
  // 返回 zip 的命令参数，由 backups 模块执行（避免在此处循环依赖）
  return backup;
}

function generateOfflinePlayer(now, name, gamemode = '生存') {
  return mkPlayer(now, name, {
    gamemode, playtime: round(2 + (hashNumber(name) % 400) / 10, 1), days: 1 + (hashNumber(name) % 60), lastSeenMin: 5,
  });
}

function generateNewServer(now, { name, description, software, version, nodeId, memoryMb, diskMb, paletteId }) {
  const id = `s-${uid('').slice(0, 6)}`;
  const softwareKey = SOFTWARE[software] ? software : 'Paper';
  const versionValue = version || SOFTWARE[softwareKey][0];
  const rand = rng(hashNumber(name + now));
  const port = 25600 + Math.floor(rand() * 300);
  const difficulty = 'normal';
  const profile = {
    cpuBase: 12, cpuAmp: 24, memBase: Math.min(memoryMb * 0.32, 2100), memAmp: memoryMb * 0.18, netBase: 240, netAmp: 520, tpsBase: 19.98, seed: Math.floor(rand() * 900) + 3, diskSeed: 0, offlineTarget: 0,
  };
  const server = {
    id,
    uuid: require('crypto').randomUUID(),
    identifier: uid('').slice(0, 8),
    slug: `server-${id.slice(2)}`,
    name,
    tagline: '新服务器',
    description: description || '刚刚创建的 Minecraft 服务器',
    software: softwareKey,
    version: versionValue,
    egg: `${softwareKey} ${versionValue}`,
    nodeId,
    paletteId: PALETTES[paletteId] ? paletteId : 'forest',
    domain: `${id}.lunarly.cn`,
    primaryPort: port,
    maxPlayers: 20,
    limits: {
      memoryMb, cpuPercent: 200, diskMb, swapMb: 0, ioWeight: 500, ports: 2, backups: 4,
    },
    diskUsedMb: 1120,
    profile,
    uptimeMs: 0,
    lastStoppedMs: 0,
    state: 'offline',
    players: [],
    members: [],
    allocations: [{
      id: `alloc-${id}`, ip: '0.0.0.0', port, alias: `${id}.lunarly.cn`, notes: '主入口', primary: true,
    }],
    startup: {
      template: 'java -Xms{{MIN_MEMORY}} -Xmx{{MAX_MEMORY}} -XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -Dusing.aikars.flags=https://mcflags.emc.gs -Daikars.new.flags=true -jar {{SERVER_JAR}} nogui',
      variables: [
        playerVar('JAVA_VERSION', 'Java 版本', '21', 'select', { options: ['17', '21'], help: '服务端运行时版本' }),
        playerVar('SERVER_JAR', '服务端核心', `${softwareKey.toLowerCase()}-${versionValue}-latest.jar`, 'text', { help: '位于 / 根目录的 Jar 文件名' }),
        playerVar('MIN_MEMORY', '初始内存', `${Math.max(1, Math.floor(memoryMb / 2048))}G`, 'text', { help: '传给 JVM 的 -Xms 值' }),
        playerVar('MAX_MEMORY', '最大内存', `${Math.max(1, Math.floor(memoryMb / 1024))}G`, 'text', { help: '传给 JVM 的 -Xmx 值，不要超过内存配额' }),
        playerVar('VIEW_DISTANCE', '视距', '8', 'select', { options: ['6', '8', '10', '12'], help: '玩家可视区块半径' }),
        playerVar('DIFFICULTY', '游戏难度', difficulty, 'select', { options: ['peaceful', 'easy', 'normal', 'hard'], help: '世界难度' }),
        playerVar('MAX_PLAYERS', '最大玩家数', '20', 'number', { help: '允许同时在线的玩家数量' }),
        playerVar('EULA', '同意 Mojang EULA', 'true', 'switch', { help: '必须同意最终用户许可协议才能启动' }),
        playerVar('AUTO_RESTART', '异常自动重启', 'true', 'switch', { help: '进程异常退出时由守护进程自动拉起' }),
        playerVar('MOTD', '服务器标语', `${name} · 欢迎加入`, 'text', { help: '显示在多人游戏列表中的描述' }),
      ],
    },
    schedules: [],
    activity: [[0, 'admin', '林澈', '创建了服务器', `节点 ${nodeId} · ${softwareKey} ${versionValue}`]],
  };
  const withRuntime = buildServersWithRuntime([server], now)[0];
  withRuntime.startup.command = resolveStartupCommand(withRuntime.startup);
  return withRuntime;
}

module.exports = {
  buildState,
  buildServers,
  buildServersWithRuntime,
  generateMetrics,
  generateNewServer,
  generateOfflinePlayer,
  resolveStartupCommand,
  seedServerFiles,
  seedBackup,
  pseudoBuffer,
  logToText,
  logLine,
  yamlOps,
  activityLoad,
  rng,
  MIN,
  HOUR,
  DAY,
  formatBytes,
};

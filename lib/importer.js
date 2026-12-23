'use strict';

/**
 * 服务端包导入：解析上传的 .jar 核心 / .zip 整合包，
 * 自动识别核心类型、Minecraft 版本与 server.properties 等配置文件，
 * 并可直接用它创建一台面板服务器（不依赖外部 unzip 命令）。
 */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const config = require('./config');
const store = require('./store');
const seed = require('./seed');
const { httpError, ensureDir, formatBytes } = require('./utils');

const MAX_PACKAGE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_DIRECT_BYTES = 256 * 1024 * 1024;
const MAX_EXTRACT_BYTES = 4 * 1024 * 1024 * 1024;
const MAX_SINGLE_ENTRY = 256 * 1024 * 1024;
const MAX_ENTRIES = 60000;
const MAX_META_READ = 512 * 1024;
const MAX_NESTED_JAR = 160 * 1024 * 1024;
const SMALL_ENTRY_LIMIT = 24 * 1024 * 1024;
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const KNOWN_CONFIG_FILES = [
  'server.properties', 'eula.txt', 'ops.json', 'whitelist.json', 'banned-players.json', 'banned-ips.json',
  'bukkit.yml', 'spigot.yml', 'paper.yml', 'purpur.yml', 'permissions.yml', 'commands.yml', 'help.yml',
  'taiga.yml', 'arclight.yml', 'config/paper-global.yml', 'config/paper-world-defaults.yml', 'config/purpur.yml',
];

/* ----------------------------- ZIP 解析 ----------------------------- */

function bufferSource(buffer) {
  return {
    kind: 'buffer',
    size: buffer.length,
    read(offset, length) {
      if (offset < 0 || length < 0 || offset + length > buffer.length) {
        throw httpError(400, '压缩包数据区越界，文件可能不完整');
      }
      return buffer.subarray(offset, offset + length);
    },
  };
}

function fileSource(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const size = fs.fstatSync(fd).size;
  let closed = false;
  return {
    kind: 'file',
    path: filePath,
    size,
    fd,
    read(offset, length) {
      if (offset < 0 || length < 0 || offset + length > size) {
        throw httpError(400, '压缩包数据区越界，文件可能不完整');
      }
      const out = Buffer.allocUnsafe(length);
      let done = 0;
      while (done < length) {
        const n = fs.readSync(fd, out, done, length - done, offset + done);
        if (n <= 0) break;
        done += n;
      }
      if (done !== length) throw httpError(400, '压缩包文件不完整');
      return out;
    },
    close() {
      if (closed) return;
      closed = true;
      try { fs.closeSync(fd); } catch (err) { /* ignore */ }
    },
  };
}

function asSource(input) {
  if (Buffer.isBuffer(input)) return bufferSource(input);
  if (input && typeof input.read === 'function' && typeof input.size === 'number') return input;
  throw httpError(500, '内部错误：未知的压缩包来源');
}

function looksLikeZip(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= 22 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}

function sourceLooksLikeZip(src) {
  if (src.size < 22) return false;
  const head = src.read(0, 2);
  return head[0] === 0x50 && head[1] === 0x4b;
}

/**
 * 解析 ZIP 中央目录。入参可为 Buffer，或基于文件的 source（大包不整份读入内存）。
 */
function parseZip(input) {
  const src = asSource(input);
  if (src.size < 22) throw httpError(400, '文件不是有效的 .jar / .zip 压缩包（需要未加密的标准 ZIP 格式）');
  const tailLen = Math.min(src.size, 0xffff + 22);
  const tail = src.read(src.size - tailLen, tailLen);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i -= 1) {
    if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw httpError(400, '压缩包已损坏或格式不受支持，未找到目录区');
  const entriesOnDisk = tail.readUInt16LE(eocd + 8);
  const entriesTotal = tail.readUInt16LE(eocd + 10);
  const cdSize = tail.readUInt32LE(eocd + 12);
  const cdOffset = tail.readUInt32LE(eocd + 16);
  if (entriesTotal === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw httpError(413, '该压缩包使用了 ZIP64 格式（超过 4 GB 或条目数过多），暂不支持；请精简后重新打包');
  }
  if (entriesTotal !== entriesOnDisk) throw httpError(400, '不支持分卷压缩包');
  if (entriesTotal > MAX_ENTRIES) throw httpError(413, `压缩包内文件数量过多（${entriesTotal} 个，上限 ${MAX_ENTRIES} 个）`);
  if (cdOffset + cdSize > src.size) throw httpError(400, '压缩包目录区越界，文件可能不完整');

  const cd = src.read(cdOffset, cdSize);
  const entries = [];
  let p = 0;
  for (let i = 0; i < entriesTotal; i += 1) {
    if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) {
      throw httpError(400, '压缩包目录记录损坏，无法解析');
    }
    const flags = cd.readUInt16LE(p + 8);
    const method = cd.readUInt16LE(p + 10);
    const compSize = cd.readUInt32LE(p + 20);
    const uncompSize = cd.readUInt32LE(p + 24);
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    const extAttr = cd.readUInt32LE(p + 38);
    const localOffset = cd.readUInt32LE(p + 42);
    const nameEnd = p + 46 + nameLen;
    if (nameEnd + extraLen + commentLen > cd.length) throw httpError(400, '压缩包目录记录损坏');
    let name = cd.toString('utf8', p + 46, nameEnd);
    if (name.includes('\u0000')) throw httpError(400, '压缩包内包含非法文件名');
    name = name.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
    const unixType = (extAttr >>> 16) & 0xf000;
    const isDir = name.endsWith('/') || unixType === 0x4000;
    const isSymlink = unixType === 0xa000;
    const encrypted = (flags & 0x0001) !== 0;
    entries.push({
      name: name.replace(/\/+$/, ''),
      rawName: name,
      method, compSize, uncompSize, localOffset, isDir, isSymlink, encrypted,
    });
    p = nameEnd + extraLen + commentLen;
  }
  return { entries, source: src };
}

function entryDataOffset(input, entry) {
  const src = asSource(input);
  const off = entry.localOffset;
  if (off < 0 || off + 30 > src.size) throw httpError(400, '压缩包文件头损坏，无法解压');
  const head = src.read(off, 30);
  if (head.readUInt32LE(0) !== 0x04034b50) throw httpError(400, '压缩包文件头损坏，无法解压');
  const nameLen = head.readUInt16LE(26);
  const extraLen = head.readUInt16LE(28);
  const start = off + 30 + nameLen + extraLen;
  if (start + entry.compSize > src.size) throw httpError(400, '压缩包数据区越界，文件可能不完整');
  return start;
}

function readZipEntry(input, entry, limit = MAX_META_READ) {
  const src = asSource(input);
  if (entry.encrypted) throw httpError(400, '压缩包已加密，请移除密码后再上传');
  if (entry.method !== 0 && entry.method !== 8) {
    const err = new Error(`不支持的压缩方式（method ${entry.method}）`);
    err.code = 'UNSUPPORTED_METHOD';
    throw err;
  }
  if (entry.uncompSize > limit) {
    const err = new Error('条目过大');
    err.code = 'TOO_LARGE';
    throw err;
  }
  const start = entryDataOffset(src, entry);
  if (!entry.compSize) return Buffer.alloc(0);
  const comp = src.read(start, entry.compSize);
  if (entry.method === 0) return Buffer.from(comp);
  try {
    return zlib.inflateRawSync(comp, { maxOutputLength: Math.max(1, limit) });
  } catch (err) {
    const wrapped = new Error('压缩数据解压失败，文件可能已损坏');
    wrapped.code = err.code === 'ERR_BUFFER_TOO_LARGE' ? 'TOO_LARGE' : 'INFLATE_FAILED';
    throw wrapped;
  }
}

function entryByExact(zip, name) {
  const target = name.toLowerCase();
  return zip.entries.find((e) => !e.isDir && e.name.toLowerCase() === target) || null;
}

function zipText(buffer, zip, name, limit = MAX_META_READ) {
  const entry = entryByExact(zip, name);
  if (!entry) return null;
  try {
    return readZipEntry(buffer, entry, limit).toString('utf8');
  } catch (err) {
    return null;
  }
}

/* ----------------------------- 元数据解析 ----------------------------- */

function parseManifest(text) {
  const out = {};
  if (!text) return out;
  let current = '';
  String(text).split(/\r?\n/).forEach((line) => {
    if (/^\s/.test(line) && current) {
      out[current] += line.trim();
      return;
    }
    const idx = line.indexOf(':');
    if (idx <= 0) return;
    current = line.slice(0, idx).trim().toLowerCase();
    out[current] = line.slice(idx + 1).trim();
  });
  return out;
}

function parseSimpleProps(text) {
  const out = {};
  if (!text) return out;
  String(text).split(/\r?\n/).forEach((line) => {
    const raw = line.trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('!')) return;
    const eq = raw.indexOf('=');
    if (eq <= 0) return;
    out[raw.slice(0, eq).trim()] = raw.slice(eq + 1).trim();
  });
  return out;
}

function safeJson(text) {
  if (!text) return null;
  try { return JSON.parse(text); } catch (err) { return null; }
}

function unescapePropValue(value) {
  return String(value)
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\([:=#!\\ ])/g, '$1')
    .replace(/\\t/g, '\t')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r');
}

function escapePropValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n');
}

/** 解析 Java .properties（用于 server.properties） */
function parseProperties(text) {
  const out = {};
  if (!text) return out;
  const logical = [];
  let acc = '';
  String(text).split(/\r?\n/).forEach((line) => {
    if (!acc && /^\s*[#!]/.test(line)) return;
    let s = line;
    const trailing = /(^|[^\\])(\\\\)*\\$/.test(s);
    if (trailing) s = s.slice(0, -1);
    acc += s;
    if (!trailing) {
      if (acc.trim()) logical.push(acc);
      acc = '';
    }
  });
  if (acc.trim()) logical.push(acc);
  logical.forEach((line) => {
    const raw = line.trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('!')) return;
    let splitAt = -1;
    let escaped = false;
    for (let i = 0; i < raw.length; i += 1) {
      const ch = raw[i];
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '=' || ch === ':') { splitAt = i; break; }
    }
    if (splitAt < 0) return;
    const key = raw.slice(0, splitAt).trim();
    const value = raw.slice(splitAt + 1).trim();
    if (key) out[key] = unescapePropValue(value);
  });
  return out;
}

function toInt(value, min, max) {
  const n = Number.parseInt(String(value), 10);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function emptyConfig(totalBytes = 0) {
  return {
    hasServerProperties: false, properties: null, eula: null, files: [],
    plugins: [], pluginCount: 0, mods: [], modCount: 0, worlds: [],
    fileCount: 0, totalBytes,
  };
}

function readTextFromMap(buffer, entriesMap, rel) {
  const entry = entriesMap.get(rel);
  if (!entry) return null;
  try {
    return readZipEntry(buffer, entry, MAX_META_READ).toString('utf8');
  } catch (err) {
    return null;
  }
}

function readConfigSummary(buffer, entriesByRel, relFiles) {
  const relSet = new Set(relFiles);
  const files = KNOWN_CONFIG_FILES.filter((name) => relSet.has(name));
  const extraConfig = relFiles.filter((name) => /^config\//.test(name) && !files.includes(name)).slice(0, 10);
  extraConfig.forEach((name) => files.push(name));

  const pluginJars = relFiles.filter((n) => /^plugins\/[^/]+\.jar$/i.test(n)).map((n) => path.posix.basename(n));
  const modJars = relFiles.filter((n) => /^mods\/[^/]+\.jar$/i.test(n)).map((n) => path.posix.basename(n));
  const worlds = [];
  relFiles.forEach((n) => {
    const m = /^([^/]+)\/level\.dat$/i.exec(n);
    if (m && !worlds.includes(m[1])) worlds.push(m[1]);
  });

  let properties = null;
  if (relSet.has('server.properties')) {
    const text = readTextFromMap(buffer, entriesByRel, 'server.properties');
    if (text != null) {
      const raw = parseProperties(text);
      properties = {
        port: toInt(raw['server-port'], 1, 65535),
        motd: raw.motd ? String(raw.motd).slice(0, 120) : '',
        maxPlayers: toInt(raw['max-players'], 1, 10000),
        difficulty: ['peaceful', 'easy', 'normal', 'hard'].includes(String(raw.difficulty || '').toLowerCase())
          ? String(raw.difficulty).toLowerCase() : null,
        viewDistance: toInt(raw['view-distance'], 3, 32),
        levelName: raw['level-name'] ? String(raw['level-name']).slice(0, 64) : 'world',
        onlineMode: raw['online-mode'] === undefined ? null : String(raw['online-mode']).toLowerCase() === 'true',
        gamemode: raw.gamemode ? String(raw.gamemode).toLowerCase() : null,
      };
    }
  }

  let eula = null;
  if (relSet.has('eula.txt')) {
    const text = readTextFromMap(buffer, entriesByRel, 'eula.txt');
    if (text != null) {
      const props = parseProperties(text);
      if (props.eula !== undefined) eula = String(props.eula).toLowerCase() === 'true';
    }
  }

  const totalBytes = relFiles.reduce((sum, name) => {
    const entry = entriesByRel.get(name);
    return sum + (entry ? entry.uncompSize : 0);
  }, 0);

  return {
    hasServerProperties: properties !== null,
    properties,
    eula,
    files,
    plugins: pluginJars.slice(0, 24),
    pluginCount: pluginJars.length,
    mods: modJars.slice(0, 24),
    modCount: modJars.length,
    worlds: worlds.slice(0, 8),
    fileCount: relFiles.length,
    totalBytes,
  };
}

/* ----------------------------- 核心识别 ----------------------------- */

function extractMcVersion(text) {
  if (!text) return null;
  const m = /(?:^|[^0-9.])1\.\d{1,2}(?:\.\d{1,2})?(?=$|[^0-9.])/.exec(String(text));
  if (!m) return null;
  return /1\.\d{1,2}(?:\.\d{1,2})?/.exec(m[0])[0];
}

function detectCoreInfo(jarName, buffer, zip, relJarPath) {
  const names = zip.entries.map((e) => (e.isDir ? `${e.name}/` : e.name).toLowerCase());
  const hasRe = (re) => names.some((n) => re.test(n));
  const manifest = parseManifest(zipText(buffer, zip, 'META-INF/MANIFEST.MF'));
  const versionJson = safeJson(zipText(buffer, zip, 'version.json'));
  const patchProps = parseSimpleProps(zipText(buffer, zip, 'patch.properties'));
  const installProps = parseSimpleProps(zipText(buffer, zip, 'install.properties') || zipText(buffer, zip, 'fabric-server-launch.properties'));
  const installProfile = safeJson(zipText(buffer, zip, 'install_profile.json'));
  const fabricMod = safeJson(zipText(buffer, zip, 'fabric.mod.json'));

  const mainClass = String(manifest['main-class'] || '').toLowerCase();
  const title = String(manifest['implementation-title'] || manifest['specification-title'] || '').toLowerCase();
  const hint = String(jarName || '').toLowerCase();
  const profileText = installProfile ? JSON.stringify(installProfile).toLowerCase() : '';

  const candidates = [];
  const add = (software, score, evidence) => candidates.push({ software, score, evidence });

  if (hasRe(/^org\/purpurmc\/purpur\//) || mainClass.includes('purpur') || title.includes('purpur')) {
    add('Purpur', 98, '检测到 Purpur 服务端类');
  } else if (hint.includes('purpur')) {
    add('Purpur', 80, '文件名指向 Purpur');
  }

  if (hasRe(/^io\/papermc\/paperclip\//) || mainClass.includes('paperclip') || mainClass.includes('io.papermc')) {
    add('Paper', 97, '检测到 Paperclip / io.papermc 启动类');
  } else if (hasRe(/^io\/papermc\/paper\//) || hasRe(/^com\/destroystokyo\/paper\//)) {
    add('Paper', 94, '检测到 Paper 服务端类');
  } else if (title.includes('paper') || hint.includes('paper')) {
    add('Paper', 78, `文件名或清单指向 Paper（${manifest['implementation-title'] || jarName}）`);
  }

  if (hasRe(/^org\/spigotmc\/spigot\//) || mainClass.includes('craftbukkit') || title.includes('spigot') || title.includes('craftbukkit')) {
    add('Spigot', 88, '检测到 Spigot / CraftBukkit 服务端类');
  } else if (hint.includes('spigot') || hint.includes('craftbukkit')) {
    add('Spigot', 76, '文件名指向 Spigot / CraftBukkit');
  }

  if (hasRe(/^net\/fabricmc\/loader\//) || !!fabricMod || mainClass.includes('fabricmc')) {
    add('Fabric', 95, '检测到 Fabric Loader 启动类或 fabric.mod.json');
  } else if (hint.includes('fabric')) {
    add('Fabric', 80, '文件名指向 Fabric');
  }

  if (hasRe(/^net\/neoforged\//) || profileText.includes('neoforge') || hint.includes('neoforge')) {
    add('NeoForge', 93, '检测到 NeoForge 安装信息或类');
  }
  if (hasRe(/^net\/minecraftforge\//) || hasRe(/^cpw\/mods\//) || profileText.includes('"forge"')
    || mainClass.includes('minecraftforge') || mainClass.includes('cpw.mods')) {
    add('Forge', 91, '检测到 Forge 安装信息或类');
  } else if (/(^|[^a-z])forge([^a-z]|$)/.test(hint)) {
    add('Forge', 76, '文件名指向 Forge');
  }

  const vanillaClass = hasRe(/^net\/minecraft\/server\/main\.class$/) || hasRe(/^net\/minecraft\/server\/minecraftserver\.class$/)
    || mainClass.includes('net.minecraft.server');
  if (vanillaClass) {
    add('Vanilla', 84, '检测到原版服务端入口类');
  } else if (versionJson && !candidates.length) {
    add('Vanilla', 70, '检测到 version.json 且无模组加载器特征');
  } else if (/minecraft_server|vanilla/.test(hint)) {
    add('Vanilla', 74, '文件名指向原版服务端');
  }

  if (!candidates.length) add('自定义核心', 10, '未在文件中发现已知核心特征');
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];

  const versionCandidates = [];
  const pushVersion = (text, priority, source) => {
    const v = extractMcVersion(text);
    if (v) versionCandidates.push({ version: v, priority, source });
  };
  if (versionJson) {
    pushVersion(versionJson.id, 60, 'version.json');
    pushVersion(versionJson.name, 55, 'version.json');
  }
  if (installProps) {
    Object.entries(installProps).forEach(([k, val]) => {
      if (/game.*version|version.*game|minecraft/.test(k.toLowerCase())) pushVersion(val, 58, 'install.properties');
    });
  }
  if (patchProps) {
    ['version', 'minecraftVersion', 'minecraft_version'].forEach((k) => pushVersion(patchProps[k], 56, 'patch.properties'));
  }
  if (installProfile) {
    ['minecraft', 'minecraftVersion'].forEach((k) => pushVersion(installProfile[k], 58, 'install_profile.json'));
    if (installProfile.version && /^1\./.test(String(installProfile.version))) pushVersion(installProfile.version, 50, 'install_profile.json');
  }
  pushVersion(jarName, 52, '文件名');
  pushVersion(title, 42, 'JAR 清单');
  pushVersion(manifest['implementation-version'], 34, 'JAR 清单');
  versionCandidates.sort((a, b) => b.priority - a.priority);
  const versionPick = versionCandidates[0] || null;
  const version = versionPick ? versionPick.version : '';

  const installer = !!(installProfile || hasRe(/^libraries\/.*(forge|neoforge)/)) && ['Forge', 'NeoForge'].includes(best.software);
  const confidence = best.score >= 90 ? 'high' : best.score >= 70 ? 'medium' : 'low';
  const evidence = [];
  candidates.filter((c) => c.software === best.software && c.score >= best.score - 8).forEach((c) => {
    if (!evidence.includes(c.evidence)) evidence.push(c.evidence);
  });
  if (versionPick) evidence.push(`Minecraft ${version}（来自${versionPick.source}）`);

  return {
    software: best.software,
    version,
    versionText: version || '未知版本',
    confidence,
    evidence,
    installer,
    relJarPath,
    score: best.score,
  };
}

/* ----------------------------- 包检查入口 ----------------------------- */

function sanitizePackageName(rawName) {
  let decoded = String(rawName || '');
  try { decoded = decodeURIComponent(decoded); } catch (err) { /* 保持原样 */ }
  const base = decoded.replace(/\\/g, '/').split('/').pop() || '';
  return base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120);
}

function isUnsafeEntryName(name) {
  if (!name) return true;
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return true;
  return name.split('/').some((seg) => seg === '..' || seg === '.' || seg === '');
}

function detectCommonPrefix(fileNames) {
  if (!fileNames.length) return '';
  let rootFile = false;
  const firstSegs = new Set();
  for (const name of fileNames) {
    const idx = name.indexOf('/');
    if (idx < 0) { rootFile = true; break; }
    firstSegs.add(name.slice(0, idx));
  }
  if (rootFile || firstSegs.size !== 1) return '';
  return `${[...firstSegs][0]}/`;
}

function inspectPackageWithSource(fileName, input) {
  const src = asSource(input);
  const size = src.size;
  const cleanName = sanitizePackageName(fileName);
  const ext = path.extname(cleanName).toLowerCase();
  if (ext !== '.jar' && ext !== '.zip') {
    throw httpError(400, '仅支持上传 .jar 服务端核心，或包含核心与配置的 .zip 整合包');
  }
  if (!size) throw httpError(400, '上传的文件为空');
  if (size > MAX_PACKAGE_BYTES) {
    throw httpError(413, `服务端文件不能超过 ${formatBytes(MAX_PACKAGE_BYTES)}`);
  }
  if (!sourceLooksLikeZip(src)) {
    throw httpError(400, '文件不是有效的 .jar / .zip 压缩包（需要未加密的标准 ZIP 格式）');
  }
  const zip = parseZip(src);

  for (const entry of zip.entries) {
    if (entry.isSymlink) throw httpError(400, '压缩包包含符号链接条目，出于安全考虑已拒绝导入');
    if (entry.encrypted) throw httpError(400, '压缩包已加密，请移除密码后再上传');
    if (!entry.isDir && isUnsafeEntryName(entry.name)) {
      throw httpError(400, `压缩包包含非法路径「${entry.name.slice(0, 60)}」，已拒绝导入`);
    }
  }

  const warnings = [];
  const type = ext === '.jar' ? 'jar' : 'zip';
  let core;
  let config;
  let jarFile;
  let internal;

  if (type === 'jar') {
    jarFile = cleanName;
    core = detectCoreInfo(cleanName, src, zip, cleanName);
    config = emptyConfig(0);
    internal = { prefix: '', relFiles: [], entriesByRel: new Map(), syntheticJar: false };
    if (core.installer) {
      warnings.push('检测到 Forge / NeoForge 安装包：已作为核心文件保存，首次启动前请在服务端目录完成安装，或替换为可直接运行的 launch jar。');
    } else if (!core.version) {
      warnings.push('未能从核心文件读取 Minecraft 版本，已记为「未知版本」，可在创建后到「启动」页确认。');
    }
    if (core.software === '自定义核心') {
      warnings.push(`未识别到已知核心特征，将按「自定义核心」导入，启动变量 SERVER_JAR 已指向 ${jarFile}。`);
    }
  } else {
    const allFiles = zip.entries.filter((e) => !e.isDir
      && !/^__MACOSX\//i.test(e.name) && !/(^|\/)\.DS_Store$/i.test(e.name));
    if (!allFiles.length) throw httpError(400, '压缩包是空的');
    const names = allFiles.map((e) => e.name);
    const prefix = detectCommonPrefix(names);
    const relFiles = names.map((n) => (prefix && n.startsWith(prefix) ? n.slice(prefix.length) : n));
    const entriesByRel = new Map();
    relFiles.forEach((rel, i) => entriesByRel.set(rel, allFiles[i]));

    const EXCLUDE_RE = /^(plugins|mods|libraries|lib|cache|logs?|crash-reports|world[^/]*|versions|\.fabric|\.mixin)\//i;
    const candidates = [];
    entriesByRel.forEach((entry, rel) => {
      if (!rel.toLowerCase().endsWith('.jar')) return;
      if (EXCLUDE_RE.test(rel)) return;
      if (!entry.uncompSize || entry.uncompSize > MAX_NESTED_JAR) return;
      candidates.push({ rel, entry, depth: rel.split('/').length - 1 });
    });
    candidates.sort((a, b) => a.depth - b.depth || b.entry.uncompSize - a.entry.uncompSize || a.rel.localeCompare(b.rel));

    const analyses = [];
    for (const cand of candidates.slice(0, 6)) {
      let inner;
      try {
        inner = readZipEntry(src, cand.entry, Math.max(cand.entry.uncompSize, 1));
      } catch (err) {
        continue;
      }
      if (!looksLikeZip(inner)) continue;
      let innerZip;
      try { innerZip = parseZip(inner); } catch (err) { continue; }
      analyses.push(detectCoreInfo(path.posix.basename(cand.rel), inner, innerZip, cand.rel));
    }
    analyses.sort((a, b) => b.score - a.score
      || a.relJarPath.split('/').length - b.relJarPath.split('/').length
      || a.relJarPath.localeCompare(b.relJarPath));

    let best = analyses[0] || null;
    let syntheticJar = false;
    if (!best) {
      const syntheticName = cleanName.replace(/\.zip$/i, '.jar');
      const installerInfo = detectCoreInfo(syntheticName, src, zip, syntheticName);
      const hasProfile = !!entryByExact(zip, 'install_profile.json');
      if (hasProfile && ['Forge', 'NeoForge'].includes(installerInfo.software)) {
        best = installerInfo;
        syntheticJar = true;
        warnings.push('检测到 Forge / NeoForge 安装器压缩包：已保留安装文件，首次启动前请先完成服务端安装。');
      } else {
        throw httpError(400, '压缩包中未找到服务端核心（.jar）。请把核心 jar 与配置文件放在同一个压缩包内后重试，或改选「官方核心」。');
      }
    }
    jarFile = best.relJarPath;
    core = {
      software: best.software,
      version: best.version,
      versionText: best.versionText,
      confidence: best.confidence,
      evidence: best.evidence,
      installer: best.installer,
    };
    config = readConfigSummary(src, entriesByRel, relFiles);
    if (!entriesByRel.has(jarFile)) syntheticJar = true;
    internal = { prefix, relFiles, entriesByRel, syntheticJar };

    if (core.installer) {
      warnings.push('检测到 Forge / NeoForge 安装包：已作为核心文件保存，首次启动前请完成服务端安装，或替换为可直接运行的 launch jar。');
    }
    if (!core.version) {
      warnings.push('未能自动读取 Minecraft 版本，已记为「未知版本」，可在创建后到「启动」页确认。');
    }
    if (core.software === '自定义核心') {
      warnings.push(`未能识别核心类型，将按「自定义核心」导入，核心文件为 ${jarFile}。`);
    }
    if (config.modCount > 0 && ['Paper', 'Purpur', 'Spigot', 'Vanilla', '自定义核心'].includes(core.software)) {
      warnings.push(`检测到 mods/ 目录（${config.modCount} 个模组），但核心不是 Forge / NeoForge / Fabric，请确认整合包是否完整。`);
    }
    if (config.pluginCount > 0 && ['Fabric', 'Forge', 'NeoForge'].includes(core.software)) {
      warnings.push(`检测到 plugins/ 目录（${config.pluginCount} 个插件），${core.software} 通常使用 mods/，请确认核心与包内容是否匹配。`);
    }
    if (!config.hasServerProperties) {
      warnings.push('包内未找到 server.properties，将由面板生成默认配置并写入分配到的端口。');
    } else if (config.properties && !config.properties.port) {
      warnings.push('server.properties 中没有有效的 server-port，将由面板分配端口并写回。');
    }
  }

  const configParts = [];
  if (config.hasServerProperties) configParts.push('server.properties');
  if (config.eula !== null) configParts.push('eula.txt');
  if (config.pluginCount) configParts.push(`plugins ×${config.pluginCount}`);
  if (config.modCount) configParts.push(`mods ×${config.modCount}`);
  if (config.worlds.length) configParts.push(`世界 ${config.worlds.length} 个`);
  if (config.eula === false) {
    warnings.push('eula.txt 当前为 eula=false，已原样保留；启动前请在文件页改为 true，或在启动页打开 EULA 开关。');
  }

  const summary = `${core.software} ${core.versionText} · ${type === 'jar' ? '核心' : '整合包'} ${cleanName}${configParts.length ? ` · ${configParts.join(' / ')}` : ''}`;

  return {
    fileName: cleanName,
    file: { name: cleanName, size, sizeText: formatBytes(size) },
    type,
    core,
    jarFile,
    config,
    warnings,
    summary,
    internal,
  };
}

function publicInspection(inspection) {
  const publicData = { ...inspection };
  delete publicData.internal;
  publicData.core = {
    software: inspection.core.software,
    version: inspection.core.version,
    versionText: inspection.core.versionText,
    confidence: inspection.core.confidence,
    evidence: inspection.core.evidence,
    installer: inspection.core.installer,
  };
  return publicData;
}

function inspectPackage(fileName, buffer) {
  return inspectPackageWithSource(fileName, buffer);
}

function inspectPackageFile(fileName, filePath) {
  const src = fileSource(filePath);
  try {
    return inspectPackageWithSource(fileName, src);
  } finally {
    src.close();
  }
}

/* ----------------------------- 服务器落盘 ----------------------------- */

function nearestViewDistance(value) {
  const options = [6, 8, 10, 12];
  return options.reduce((best, cur) => (Math.abs(cur - value) < Math.abs(best - value) ? cur : best), 8);
}

function pickJavaVersion(mcVersion) {
  const m = /^1\.(\d{1,2})(?:\.(\d{1,2}))?/.exec(String(mcVersion || ''));
  if (!m) return '21';
  const minor = Number(m[1]);
  const patch = Number(m[2] || 0);
  if (minor > 20 || (minor === 20 && patch >= 5)) return '21';
  return '17';
}

function propertyUpdate(text, key, value) {
  const lines = String(text || '').split(/\r?\n/);
  let found = false;
  const out = lines.map((line) => {
    if (!found && new RegExp(`^\\s*${key}\\s*[=:]`).test(line)) {
      found = true;
      return `${key}=${escapePropValue(value)}`;
    }
    return line;
  });
  if (!found) {
    if (out.length && out[out.length - 1] === '') out.splice(out.length - 1, 0, `${key}=${escapePropValue(value)}`);
    else out.push(`${key}=${escapePropValue(value)}`);
  }
  return `${out.join('\n').replace(/\n+$/, '')}\n`;
}

function defaultServerProperties(server, port, props) {
  const vars = {};
  server.startup.variables.forEach((v) => { vars[v.key] = v.value; });
  const lines = [
    '#Minecraft server properties',
    '#Generated by Luna Raly Panel',
    'allow-nether=true',
    `difficulty=${vars.DIFFICULTY || 'normal'}`,
    'enable-command-block=false',
    'enable-rcon=false',
    'enforce-whitelist=false',
    'force-gamemode=false',
    'gamemode=survival',
    'generate-structures=true',
    'hardcore=false',
    `level-name=${escapePropValue(props.levelName || 'world')}`,
    'level-seed=',
    `max-players=${server.maxPlayers}`,
    `motd=${escapePropValue(vars.MOTD || server.name)}`,
    `online-mode=${props.onlineMode === false ? 'false' : 'true'}`,
    'pvp=true',
    'server-ip=',
    `server-port=${port}`,
    'spawn-animals=true',
    'spawn-monsters=true',
    'spawn-npcs=true',
    'spawn-protection=16',
    `view-distance=${vars.VIEW_DISTANCE || '10'}`,
    'simulation-distance=10',
    'white-list=false',
  ];
  return `${lines.join('\n')}\n`;
}

function safeTarget(root, rel) {
  const cleanRel = String(rel).replace(/\\/g, '/');
  if (isUnsafeEntryName(cleanRel)) throw httpError(400, `检测到非法文件路径：${cleanRel.slice(0, 60)}`);
  const target = path.resolve(root, cleanRel);
  const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
  if (target !== root && !target.startsWith(rootPrefix)) {
    throw httpError(400, '检测到越界文件路径，已终止导入');
  }
  return target;
}

function pickPort(originalPort) {
  const used = new Set();
  store.getState().servers.forEach((s) => {
    (s.allocations || []).forEach((a) => used.add(Number(a.port)));
  });
  if (Number.isInteger(originalPort) && originalPort >= 1024 && originalPort <= 65535 && !used.has(originalPort)) {
    return { port: originalPort, adjusted: false, original: originalPort };
  }
  for (let p = 26010; p <= 26999; p += 1) {
    if (!used.has(p)) return { port: p, adjusted: Boolean(originalPort), original: originalPort || null };
  }
  throw httpError(507, '没有可用的空闲端口，请先释放端口或删除无用服务器');
}

async function writeAllFromSource(src, target) {
  if (src.kind === 'file') {
    fs.copyFileSync(src.path, target);
    return src.size;
  }
  const data = src.read(0, src.size);
  fs.writeFileSync(target, data);
  return data.length;
}

function emptyFile(target) {
  fs.writeFileSync(target, Buffer.alloc(0));
}

async function copyRawRange(src, start, length, target) {
  const fd = fs.openSync(target, 'w');
  try {
    const slice = 4 * 1024 * 1024;
    let off = 0;
    while (off < length) {
      const size = Math.min(slice, length - off);
      fs.writeSync(fd, src.read(start + off, size));
      off += size;
    }
  } finally {
    fs.closeSync(fd);
  }
}

async function extractEntryToFile(src, entry, target, rel) {
  if (entry.isSymlink) throw httpError(400, '压缩包包含符号链接条目，出于安全考虑已拒绝导入');
  if (entry.encrypted) throw httpError(400, '压缩包已加密，请移除密码后再上传');
  if (entry.uncompSize > MAX_SINGLE_ENTRY) {
    throw httpError(413, `包内文件「${rel}」解压后超过 ${formatBytes(MAX_SINGLE_ENTRY)}，无法导入`);
  }
  if (!entry.uncompSize) {
    emptyFile(target);
    return 0;
  }
  if (entry.method !== 0 && entry.method !== 8) {
    throw httpError(400, `包内文件「${rel}」使用了不支持的压缩方式`);
  }
  if (entry.method === 0) {
    const start = entryDataOffset(src, entry);
    await copyRawRange(src, start, entry.compSize, target);
    return entry.compSize;
  }
  if (entry.uncompSize <= SMALL_ENTRY_LIMIT) {
    const data = readZipEntry(src, entry, Math.max(entry.uncompSize, 1));
    fs.writeFileSync(target, data);
    return data.length;
  }
  return streamInflateToFile(src, entry, target, rel);
}

async function streamInflateToFile(src, entry, target, rel) {
  const start = entryDataOffset(src, entry);
  const compSize = entry.compSize;
  let pos = 0;
  let outBytes = 0;
  let exceeded = false;
  const source = new Readable({
    read() {
      if (pos >= compSize) { this.push(null); return; }
      const size = Math.min(4 * 1024 * 1024, compSize - pos);
      try {
        this.push(src.read(start + pos, size));
        pos += size;
      } catch (err) {
        this.destroy(err);
      }
    },
  });
  const inflate = zlib.createInflateRaw();
  inflate.on('data', (chunk) => {
    outBytes += chunk.length;
    if (!exceeded && outBytes > entry.uncompSize) {
      exceeded = true;
      inflate.destroy(new Error('entry exceeds declared size'));
    }
  });
  try {
    await pipeline(source, inflate, fs.createWriteStream(target));
  } catch (err) {
    try { fs.rmSync(target, { force: true }); } catch (e) { /* ignore */ }
    if (exceeded) {
      throw httpError(413, `包内文件「${rel}」解压后超过声明大小，压缩包可能已损坏`);
    }
    throw httpError(400, `解压包内文件「${rel}」失败，压缩包可能已损坏`);
  }
  return outBytes;
}

async function createImportedServer(rt, {
  fileName, buffer, filePath, inspection: preInspection, onProgress,
  name, description, nodeId, memoryMb, diskMb, paletteId, actor = '管理员',
}) {
  const src = filePath ? fileSource(filePath) : bufferSource(buffer);
  try {
    return await runImport(rt, src, {
      fileName, inspection: preInspection, onProgress, name, description, nodeId, memoryMb, diskMb, paletteId, actor,
    });
  } finally {
    src.close();
  }
}

async function runImport(rt, src, {
  fileName, inspection: preInspection, onProgress,
  name, description, nodeId, memoryMb, diskMb, paletteId, actor = '管理员',
}) {
  const inspection = preInspection || inspectPackageWithSource(fileName, src);
  const { core } = inspection;
  const props = inspection.config.properties || {};
  const now = Date.now();

  const seedSoftware = config.SOFTWARE[core.software] ? core.software : 'Paper';
  const generated = seed.generateNewServer(now, {
    name,
    description: description || '通过上传服务端创建的 Minecraft 服务器',
    software: seedSoftware,
    version: (config.SOFTWARE[seedSoftware] || ['1.21.4'])[0],
    nodeId,
    memoryMb,
    diskMb,
    paletteId,
  });

  delete generated._seed;
  delete generated.activity;

  const portInfo = pickPort(props.port);
  generated.software = core.software;
  generated.version = core.version || '未知版本';
  generated.egg = `${generated.software} ${generated.version}`;
  generated.tagline = '自上传服务端';
  generated.description = description || '通过上传服务端创建的 Minecraft 服务器';
  generated.primaryPort = portInfo.port;
  generated.domain = `${generated.id}.lunarly.cn`;
  const alloc = generated.allocations[0] || {};
  alloc.id = `alloc-${generated.id}`;
  alloc.ip = '0.0.0.0';
  alloc.port = portInfo.port;
  alloc.alias = `${generated.id}.lunarly.cn`;
  alloc.notes = '主入口';
  alloc.primary = true;
  generated.allocations = [alloc];
  generated.maxPlayers = props.maxPlayers || 20;

  const setVar = (key, value) => {
    const item = generated.startup.variables.find((x) => x.key === key);
    if (item) item.value = String(value);
  };
  setVar('JAVA_VERSION', pickJavaVersion(core.version));
  setVar('SERVER_JAR', inspection.jarFile);
  if (props.difficulty) setVar('DIFFICULTY', props.difficulty);
  if (props.viewDistance) setVar('VIEW_DISTANCE', String(nearestViewDistance(props.viewDistance)));
  setVar('MAX_PLAYERS', String(generated.maxPlayers));
  const cleanMotd = props.motd ? String(props.motd).replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  setVar('MOTD', cleanMotd || `${name} · 欢迎加入`);
  setVar('EULA', inspection.config.eula === false ? 'false' : 'true');
  generated.startup.command = seed.resolveStartupCommand(generated.startup);

  generated.createdAt = new Date().toISOString();
  generated.runtime.rejoinPool = [];
  generated.runtime.nextAmbientLog = Date.now() + 40000;
  generated.schedules = [];

  const extractRoot = store.filesDir(generated.id);
  const backupRoot = store.backupDir(generated.id);
  const maxBytes = Math.min(MAX_EXTRACT_BYTES, Math.max(1, diskMb) * 1024 * 1024);
  let written = 0;
  try {
    fs.rmSync(store.serverDir(generated.id), { recursive: true, force: true });
    ensureDir(extractRoot);
    ensureDir(backupRoot);

    if (inspection.type === 'jar') {
      onProgress?.({ phase: 'extract', processed: 0, total: 1, bytesDone: 0, bytesTotal: src.size });
      written += await writeAllFromSource(src, safeTarget(extractRoot, inspection.jarFile));
    } else {
      const inner = inspection.internal;
      const files = inner.relFiles.filter((rel) => {
        const entry = inner.entriesByRel.get(rel);
        return entry && !entry.isDir && !/(^|\/)\.DS_Store$/i.test(rel);
      });
      let bytesTotal = inner.syntheticJar ? src.size : 0;
      files.forEach((rel) => {
        const entry = inner.entriesByRel.get(rel);
        bytesTotal += entry.uncompSize || 0;
      });
      let processed = 0;
      let lastTick = 0;
      const tick = async (force) => {
        const now = Date.now();
        if (!force && now - lastTick < 120) return;
        lastTick = now;
        if (onProgress) {
          onProgress({ phase: 'extract', processed, total: files.length, bytesDone: written, bytesTotal });
        }
        await new Promise((resolve) => setImmediate(resolve));
      };
      await tick(true);
      for (const rel of files) {
        const entry = inner.entriesByRel.get(rel);
        if (written + entry.uncompSize > maxBytes) {
          throw httpError(413, `解压后内容超过当前磁盘配额（${Math.round(diskMb / 1024)} GB），请提高磁盘配额或精简整合包`);
        }
        const target = safeTarget(extractRoot, rel);
        ensureDir(path.dirname(target));
        written += await extractEntryToFile(src, entry, target, rel);
        processed += 1;
        await tick(false);
      }
      if (inner.syntheticJar) {
        if (written + src.size > maxBytes) {
          throw httpError(413, '安装器文件超过当前磁盘配额，请提高磁盘配额后重试');
        }
        const target = safeTarget(extractRoot, inspection.jarFile);
        ensureDir(path.dirname(target));
        written += await writeAllFromSource(src, target);
      }
      await tick(true);
    }

    onProgress?.({ phase: 'finalize', processed: 0, total: 0, bytesDone: written, bytesTotal: written });

    const propsPath = path.join(extractRoot, 'server.properties');
    if (inspection.type === 'jar' || !fs.existsSync(propsPath)) {
      fs.writeFileSync(propsPath, defaultServerProperties(generated, portInfo.port, props));
    } else {
      const current = fs.readFileSync(propsPath, 'utf8');
      fs.writeFileSync(propsPath, propertyUpdate(current, 'server-port', String(portInfo.port)));
    }
    const eulaPath = path.join(extractRoot, 'eula.txt');
    if (!fs.existsSync(eulaPath)) {
      fs.writeFileSync(eulaPath, '#By changing the setting below to TRUE you are indicating your agreement to our EULA.\neula=true\n');
    }
    if (inspection.jarFile) {
      const jarTarget = safeTarget(extractRoot, inspection.jarFile);
      if (!fs.existsSync(jarTarget)) throw httpError(500, `核心文件 ${inspection.jarFile} 未成功写入服务端目录`);
    }
    fs.writeFileSync(store.markerPath(generated.id), String(config.SEED_VERSION));
    store.addServer(generated);
  } catch (err) {
    try { fs.rmSync(store.serverDir(generated.id), { recursive: true, force: true }); } catch (e) { /* ignore */ }
    try { fs.rmSync(store.backupDir(generated.id), { recursive: true, force: true }); } catch (e) { /* ignore */ }
    throw err;
  }

  generated.diskUsedMb = Math.max(320, Math.round(written / (1024 * 1024)) + 160);
  const importedFiles = inspection.type === 'jar' ? 1 : inspection.config.fileCount;
  rt.addActivity(generated.id, {
    type: 'admin',
    actor,
    text: `导入了服务端包「${inspection.file.name}」`,
    detail: `${inspection.core.software} ${inspection.core.versionText} · ${importedFiles} 个文件 · ${formatBytes(written)}`,
  });
  rt.addActivity(generated.id, {
    type: 'admin',
    actor,
    text: `创建了服务器「${generated.name}」`,
    detail: `上传服务端 · ${inspection.core.software} ${inspection.core.versionText} · 端口 ${portInfo.port}`,
  });

  return {
    server: generated,
    inspection: publicInspection(inspection),
    portInfo,
    writtenBytes: written,
  };
}

module.exports = {
  inspectPackage,
  inspectPackageFile,
  publicInspection,
  createImportedServer,
  sanitizePackageName,
  MAX_PACKAGE_BYTES,
  MAX_DIRECT_BYTES,
};

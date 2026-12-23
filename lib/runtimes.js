'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const config = require('./config');

const IS_WIN = process.platform === 'win32';
const JAVA_BIN = IS_WIN ? 'java.exe' : 'java';
const RUNTIMES_DIR = config.RUNTIMES_DIR;
const ADOPTIUM_BASE = 'https://api.adoptium.net/v3/binary/latest';
const DETECT_TTL = 6000;

let detectCache = { at: 0, list: [] };

function run(file, args, timeout = 4000) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function platformKeys() {
  const osKey = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
  const archKey = process.arch === 'arm64' ? 'aarch64' : process.arch === 'x64' ? 'x64' : process.arch;
  const osLabel = ({ linux: 'Linux', darwin: 'macOS', win32: 'Windows' }[process.platform]) || process.platform;
  return { osKey, archKey, label: osLabel + ' · ' + process.arch };
}

function downloadInfo(javaVersion) {
  const keys = platformKeys();
  const supportedOS = ['linux', 'mac', 'windows'].includes(keys.osKey);
  const supportedArch = ['x64', 'arm64'].includes(process.arch);
  const url = ADOPTIUM_BASE + '/' + javaVersion + '/ga/' + keys.osKey + '/' + keys.archKey + '/jre/hotspot/normal/eclipse';
  const page = 'https://adoptium.net/temurin/releases/?version=' + javaVersion + '&package=jre&os=' + keys.osKey + '&arch=' + keys.archKey;
  const commands = [];
  if (process.platform === 'win32') {
    commands.push('winget install -e --id EclipseAdoptium.Temurin.' + javaVersion + '.JRE');
  } else if (process.platform === 'darwin') {
    commands.push('brew install --cask temurin@' + javaVersion);
  } else {
    commands.push('sudo apt-get update');
    commands.push('sudo apt-get install -y openjdk-' + javaVersion + '-jre-headless');
  }
  return {
    url,
    page,
    commands,
    autoSupported: supportedOS && supportedArch,
    approxMb: javaVersion >= 21 ? 52 : 46,
    platformLabel: keys.label,
    vendorName: 'Eclipse Temurin',
  };
}

function parseVendor(text) {
  if (/Temurin|Eclipse Adoptium/i.test(text)) return 'Eclipse Temurin';
  if (/Zulu/i.test(text)) return 'Azul Zulu';
  if (/Corretto/i.test(text)) return 'Amazon Corretto';
  if (/GraalVM/i.test(text)) return 'GraalVM';
  if (/Microsoft/i.test(text)) return 'Microsoft OpenJDK';
  if (/Semeru|OpenJ9|IBM/i.test(text)) return 'IBM Semeru';
  return 'OpenJDK';
}

async function probeJava(binPath) {
  if (!binPath) return null;
  let real;
  try {
    if (!fs.existsSync(binPath)) return null;
    real = fs.realpathSync(binPath);
  } catch (err) {
    return null;
  }
  const out = await run(real, ['-version'], 4000);
  const text = out.stdout + '\n' + out.stderr;
  const match = text.match(/version\s+"([^"]+)"/i) || text.match(/(?:openjdk|java)\s+(\d[\w.+_-]*)/i);
  if (!match) return null;
  const version = match[1];
  const nums = version.split(/[^\d]+/).filter(Boolean).map(Number);
  let major = nums[0] || 0;
  if (major === 1 && nums[1]) major = nums[1];
  if (!major) return null;
  const bits = /64-Bit/i.test(text) ? 64 : (/32-Bit/i.test(text) ? 32 : null);
  return {
    path: real,
    home: path.dirname(path.dirname(real)),
    version,
    major,
    vendor: parseVendor(text),
    bits,
  };
}

function collectCandidates() {
  const map = new Map();
  const add = (binPath, source) => {
    if (!binPath) return;
    let real;
    try {
      if (!fs.existsSync(binPath)) return;
      real = fs.realpathSync(binPath);
    } catch (err) {
      return;
    }
    if (!map.has(real)) map.set(real, { binPath: real, source });
  };
  const javaIn = (home) => path.join(home, 'bin', JAVA_BIN);
  for (const key of ['JAVA_HOME', 'JDK_HOME']) {
    if (process.env[key]) add(javaIn(process.env[key]), 'env');
  }
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (dir) add(path.join(dir, JAVA_BIN), 'path');
  }
  try {
    if (fs.existsSync(RUNTIMES_DIR)) {
      for (const entry of fs.readdirSync(RUNTIMES_DIR, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith('.')) {
          add(javaIn(path.join(RUNTIMES_DIR, entry.name)), 'managed');
        }
      }
    }
  } catch (err) { /* noop */ }
  const scan = (parent) => {
    let entries;
    try { entries = fs.readdirSync(parent, { withFileTypes: true }); } catch (err) { return; }
    for (const entry of entries) {
      if (entry.isDirectory()) add(path.join(parent, entry.name, 'bin', JAVA_BIN), 'system');
    }
  };
  if (process.platform === 'win32') {
    const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
    for (const root of roots) {
      for (const sub of ['Java', 'Eclipse Adoptium', 'Eclipse Foundation', 'Microsoft', 'Zulu']) {
        scan(path.join(root, sub));
      }
    }
  } else if (process.platform === 'darwin') {
    try {
      const macRoot = '/Library/Java/JavaVirtualMachines';
      for (const name of fs.readdirSync(macRoot)) {
        add(path.join(macRoot, name, 'Contents/Home/bin/java'), 'system');
      }
    } catch (err) { /* noop */ }
  } else {
    for (const base of ['/usr/lib/jvm', '/usr/lib64/jvm', '/usr/lib32/jvm', '/usr/java', '/opt/java', '/usr/local']) {
      scan(base);
    }
    const home = os.homedir();
    for (const base of [path.join(home, '.sdkman/candidates/java'), '/root/.sdkman/candidates/java', '/usr/local/sdkman/candidates/java']) {
      scan(base);
    }
  }
  return Array.from(map.values());
}

async function detectInstalled({ refresh = false } = {}) {
  if (!refresh && detectCache.at && Date.now() - detectCache.at < DETECT_TTL) {
    return detectCache.list;
  }
  const candidates = collectCandidates();
  const probed = await Promise.all(candidates.map(async (item) => {
    const info = await probeJava(item.binPath);
    return info ? { ...info, source: item.source } : null;
  }));
  const list = probed.filter(Boolean).sort((a, b) => {
    if (b.major !== a.major) return b.major - a.major;
    if (a.source !== b.source) {
      if (a.source === 'managed') return -1;
      if (b.source === 'managed') return 1;
    }
    return a.path.localeCompare(b.path);
  });
  detectCache = { at: Date.now(), list };
  return list;
}

function serverRequirement(server) {
  const vars = (server && server.startup && server.startup.variables) || [];
  const raw = (vars.find((v) => v.key === 'JAVA_VERSION') || {}).value;
  const parsed = parseInt(String(raw || '21').replace(/[^\d]/g, ''), 10);
  const javaVersion = Number.isFinite(parsed) && parsed > 0 ? parsed : 21;
  return {
    javaVersion,
    minMajor: javaVersion,
    label: 'Java ' + javaVersion,
    variable: 'JAVA_VERSION',
    reason: '启动变量 JAVA_VERSION = ' + javaVersion,
  };
}

function pickMatched(installed, minMajor) {
  const ok = installed.filter((r) => r.major >= minMajor);
  ok.sort((a, b) => {
    const ae = a.major === minMajor ? 0 : 1;
    const be = b.major === minMajor ? 0 : 1;
    if (ae !== be) return ae - be;
    const am = a.source === 'managed' ? 0 : 1;
    const bm = b.source === 'managed' ? 0 : 1;
    if (am !== bm) return am - bm;
    if (a.major !== b.major) return a.major - b.major;
    return a.path.localeCompare(b.path);
  });
  return ok[0] || null;
}

async function checkServerRuntime(server, { refresh = false } = {}) {
  const installed = await detectInstalled({ refresh });
  const required = serverRequirement(server);
  const matched = pickMatched(installed, required.minMajor);
  const download = downloadInfo(required.javaVersion);
  return {
    ok: Boolean(matched),
    checkedAt: new Date().toISOString(),
    required,
    matched,
    installed,
    download,
    platform: { os: process.platform, arch: process.arch, label: download.platformLabel },
  };
}

module.exports = {
  JAVA_BIN,
  RUNTIMES_DIR,
  detectInstalled,
  probeJava,
  downloadInfo,
  serverRequirement,
  checkServerRuntime,
};

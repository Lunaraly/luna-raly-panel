'use strict';

const path = require('path');

const ROOT_DIR = path.join(__dirname, '..');
const DATA_DIR = process.env.MCP_DATA_DIR || path.join(ROOT_DIR, 'data');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const SERVERS_DIR = path.join(DATA_DIR, 'servers');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const STATE_FILE = path.join(DATA_DIR, 'panel.json');
const RUNTIMES_DIR = process.env.MCP_RUNTIMES_DIR || path.join(DATA_DIR, 'runtimes');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const SEED_VERSION = 4;

const PALETTES = {
  forest: {
    id: 'forest',
    name: '森林晨雾',
    colors: ['#6ba872', '#f1b25a', '#7fa5e6'],
    swatch: 'linear-gradient(135deg, #6ba872 0%, #f1b25a 100%)',
    icon: 'trees',
  },
  sunset: {
    id: 'sunset',
    name: '暮光橙',
    colors: ['#ff9966', '#ffd08a', '#e98a8a'],
    swatch: 'linear-gradient(135deg, #ff9966 0%, #ffd08a 100%)',
    icon: 'sunset',
  },
  ocean: {
    id: 'ocean',
    name: '海盐蓝',
    colors: ['#6e9fe8', '#8fd0d8', '#b9b0ff'],
    swatch: 'linear-gradient(135deg, #6e9fe8 0%, #8fd0d8 100%)',
    icon: 'waves',
  },
  lavender: {
    id: 'lavender',
    name: '薰衣草',
    colors: ['#a995ec', '#f0a6c4', '#8ab8ec'],
    swatch: 'linear-gradient(135deg, #a995ec 0%, #f0a6c4 100%)',
    icon: 'flower-2',
  },
};

const SOFTWARE = {
  Paper: ['1.21.4', '1.21.1', '1.20.6'],
  Purpur: ['1.21.4', '1.21.1', '1.20.6'],
  Fabric: ['1.21.4', '1.21.1'],
  Forge: ['1.21.1', '1.20.1'],
  Vanilla: ['1.21.4', '1.21.1', '1.20.6'],
};

module.exports = {
  ROOT_DIR,
  DATA_DIR,
  PUBLIC_DIR,
  SERVERS_DIR,
  BACKUPS_DIR,
  STATE_FILE,
  RUNTIMES_DIR,
  PORT,
  HOST,
  SEED_VERSION,
  PALETTES,
  SOFTWARE,
};

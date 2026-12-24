/* ============================================================
 * Luna Raly面板 · Luna Raly Panel
 * 参考 Pterodactyl 的 Minecraft 管理面板 · HyperOS 4 柔光玻璃风格
 * ============================================================ */
(() => {
  'use strict';

  /* ----------------------------- 基础工具 ----------------------------- */

  const ICON_SPRITE = '/assets/lucide.svg';
  const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true"><use href="${ICON_SPRITE}#${name}"></use></svg>`;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const pad2 = (n) => String(n).padStart(2, '0');
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const uid = (prefix = 'u') => `${prefix}-${Math.random().toString(36).slice(2, 9)}`;

  const store = {
    get(key, fallback = null) {
      try {
        const raw = localStorage.getItem(key);
        return raw === null ? fallback : raw;
      } catch (err) {
        return fallback;
      }
    },
    set(key, value) {
      try { localStorage.setItem(key, value); } catch (err) { /* noop */ }
    },
  };

  function hashStr(str) {
    let h = 2166136261;
    for (let i = 0; i < String(str).length; i += 1) {
      h ^= String(str).charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a += 0x6d2b79f5;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function fmtBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    const value = n / (1024 ** i);
    return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
  }

  function fmtGb(mb) {
    const gb = (Number(mb) || 0) / 1024;
    return gb >= 10 ? `${gb.toFixed(1)} GB` : `${gb.toFixed(2).replace(/0$/, '')} GB`;
  }

  function fmtDuration(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    if (s < 60) return `${s} 秒`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} 分 ${s % 60} 秒`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} 小时 ${m % 60} 分`;
    const d = Math.floor(h / 24);
    return `${d} 天 ${h % 24} 小时`;
  }

  function fmtPlaytime(hours) {
    const h = Number(hours) || 0;
    return `${h >= 100 ? Math.round(h) : h.toFixed(1)} h`;
  }

  function fmtDate(iso, withTime = true, withYear = false) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    const y = withYear || d.getFullYear() !== new Date().getFullYear() ? `${d.getFullYear()}年` : '';
    const base = `${y}${d.getMonth() + 1}月${d.getDate()}日`;
    return withTime ? `${base} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` : base;
  }

  function fmtDateTimeFull(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function fmtTime(ts) {
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function fmtHM(ts) {
    const d = new Date(ts);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function relTime(iso) {
    if (!iso) return '—';
    const diff = Math.max(0, Date.now() - new Date(iso).getTime());
    const m = Math.floor(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return `${m} 分钟前`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} 小时前`;
    const d = Math.floor(h / 24);
    if (d < 30) return `${d} 天前`;
    return `${Math.floor(d / 30)} 个月前`;
  }

  function pctOf(used, total) {
    if (!total) return 0;
    return clamp((Number(used) / Number(total)) * 100, 0, 100);
  }

  function hexToRgba(hex, alpha = 1) {
    const h = String(hex || '#000').replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const num = parseInt(full, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function debounce(fn, wait = 120) {
    let t = null;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), wait);
    };
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /* ----------------------------- 全局状态 ----------------------------- */

  const savedTheme = store.get('mcp_theme', 'light') === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = savedTheme;

  const state = {
    user: null,
    boot: null,
    S: null,
    page: 'overview',
    pageLoadedAt: 0,
    currentServer: store.get('mcp_server', null),
    theme: savedTheme,
    ui: {
      chart: { metric: 'cpu', range: '1h' },
      playerFilter: 'all',
      playerQuery: '',
      filePath: '',
      files: null,
      fileLoading: false,
      palettePreview: null,
      admin: null,
      notificationsRead: false,
      consoleAutoScroll: true,
      consoleClearedAt: 0,
      lockPasswordVisible: false,
    },
    sse: null,
    sseServer: null,
    sseHadError: false,
    powerBusy: null,
    chartGeom: null,
    chartHover: null,
    assistant: {
      open: false, messages: [], busy: false, seeded: false,
    },
    modals: [],
    popoverCleanup: null,
    lock: { open: false, timer: null },
    editor: null,
    backupCreating: false,
    scheduleBusy: null,
    playerBusy: null,
    timers: [],
  };

  const PAGE_META = {
    overview: { title: '概览', subtitle: '服务器状态、性能与最新动态' },
    console: { title: '控制台', subtitle: '实时日志输出与服务器指令' },
    players: { title: '玩家', subtitle: '在线玩家、白名单与权限管理' },
    files: { title: '文件', subtitle: '浏览、编辑并上传服务器文件' },
    backups: { title: '备份', subtitle: '世界归档、恢复与下载' },
    schedules: { title: '计划任务', subtitle: '让备份、重启与指令自动执行' },
    network: { title: '网络', subtitle: '端口分配、域名与 SFTP 访问' },
    startup: { title: '启动', subtitle: '启动指令、Java 变量与生效说明' },
    settings: { title: '设置', subtitle: '基本信息、环境色与成员权限' },
    admin: { title: '服务器管理', subtitle: '节点、实例、用户与审计日志' },
  };

  function currentSummary() {
    return state.boot?.servers.find((s) => s.id === state.currentServer) || null;
  }

  function server() {
    return state.S?.server || null;
  }

  function paletteOfCurrent() {
    if (state.page === 'settings' && state.ui.palettePreview) {
      const found = (state.boot?.palettes || []).find((p) => p.id === state.ui.palettePreview);
      if (found) return found;
    }
    return server()?.palette || currentSummary()?.palette || state.boot?.palettes?.[0] || {
      colors: ['#6ba872', '#f1b25a', '#7fa5e6'],
    };
  }

  function applyPalette(palette) {
    const colors = palette?.colors || ['#6ba872', '#f1b25a', '#7fa5e6'];
    const root = document.documentElement;
    root.style.setProperty('--a', colors[0]);
    root.style.setProperty('--b', colors[1]);
    root.style.setProperty('--c', colors[2] || colors[0]);
    root.style.setProperty('--server-swatch', palette?.swatch || `linear-gradient(135deg, ${colors[0]}, ${colors[1]})`);
  }

  /* ----------------------------- 像素头像 ----------------------------- */

  const SKIN_TONES = ['#f2c9a5', '#e8b58d', '#d99f78', '#c68a63', '#f5d3b8', '#a9724f', '#8a5a3c', '#f0c19a'];
  const HAIR_COLORS = ['#3b2a20', '#241d19', '#5a3a24', '#8a4f2a', '#c97a3e', '#d8b06a', '#7b3f5e', '#3c4b7a', '#2f5f5a', '#6b6b70', '#b3586a'];
  const EYE_COLORS = ['#3b2f2a', '#2d5f8c', '#357a53', '#6a4b8f', '#8a5a2e', '#3f6f8f'];
  const LIP_COLORS = ['#95584a', '#a35e4e', '#7c4438', '#b06a58'];

  function drawFace(canvas, seedName) {
    if (!canvas) return;
    const rand = mulberry32(hashStr(`face:${seedName}:v2`));
    const pick = (arr) => arr[Math.floor(rand() * arr.length)];
    const skin = pick(SKIN_TONES);
    const hair = pick(HAIR_COLORS);
    const eye = pick(EYE_COLORS);
    const lip = pick(LIP_COLORS);
    const style = Math.floor(rand() * 4);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, 8, 8);
    // 头发底层
    ctx.fillStyle = hair;
    ctx.fillRect(0, 0, 8, 8);
    // 脸部皮肤
    ctx.fillStyle = skin;
    ctx.fillRect(1, 1, 6, 7);
    // 刘海 / 发型
    ctx.fillStyle = hair;
    if (style === 0) {
      ctx.fillRect(1, 1, 4, 1);
      ctx.fillRect(4, 2, 1, 1);
    } else if (style === 1) {
      ctx.fillRect(1, 1, 6, 1);
      ctx.fillRect(2, 2, 1, 1);
      ctx.fillRect(6, 2, 1, 1);
    } else if (style === 2) {
      ctx.fillRect(1, 1, 2, 1);
      ctx.fillRect(5, 1, 2, 1);
    } else {
      ctx.fillRect(1, 1, 5, 1);
      ctx.fillRect(1, 2, 2, 1);
    }
    // 发丝高光
    ctx.fillStyle = 'rgba(255,255,255,.16)';
    ctx.fillRect(2, 0, 2, 1);
    ctx.fillRect(5, 0, 1, 1);
    // 眉毛
    ctx.fillStyle = 'rgba(0,0,0,.16)';
    ctx.fillRect(1, 3, 2, 1);
    ctx.fillRect(5, 3, 2, 1);
    // 眼白与瞳孔
    ctx.fillStyle = '#f8f4ec';
    ctx.fillRect(1, 4, 1, 1);
    ctx.fillRect(6, 4, 1, 1);
    ctx.fillStyle = eye;
    ctx.fillRect(2, 4, 1, 1);
    ctx.fillRect(5, 4, 1, 1);
    // 鼻子阴影
    ctx.fillStyle = 'rgba(0,0,0,.12)';
    ctx.fillRect(3, 5, 2, 1);
    // 嘴巴
    ctx.fillStyle = lip;
    ctx.fillRect(3, 6, 2, 1);
    // 少量腮红
    if (rand() > 0.62) {
      ctx.fillStyle = 'rgba(255,120,100,.2)';
      ctx.fillRect(1, 5, 1, 1);
      ctx.fillRect(6, 5, 1, 1);
    }
  }

  function hydrateFaces(root = document) {
    $$('canvas[data-face]', root).forEach((canvas) => drawFace(canvas, canvas.dataset.face));
  }

  const faceHtml = (name, cls = '') => `<canvas class="pixel face ${cls}" data-face="${esc(name)}" width="8" height="8" aria-hidden="true"></canvas>`;

  /* ----------------------------- Toast / Modal / Popover ----------------------------- */

  function showToast(message, type = 'success', duration = 3200) {
    const root = $('#toast-root');
    if (!root) return;
    const icons = {
      success: 'circle-check-big', error: 'circle-alert', info: 'info', warning: 'triangle-alert',
    };
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.innerHTML = `<span class="toast-ico">${icon(icons[type] || 'info')}</span><span class="toast-msg">${esc(message)}</span>`;
    root.appendChild(el);
    while (root.children.length > 4) root.firstElementChild.remove();
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, duration);
  }

  function syncModalBody() {
    document.body.classList.toggle('modal-open', state.modals.length > 0);
  }

  function openModal({
    className = '', html = '', dismissible = true, onClose = null, onMount = null, escClose = null,
  }) {
    const layer = document.createElement('div');
    layer.className = 'modal-layer';
    layer.innerHTML = `
      <div class="modal-backdrop" data-modal-backdrop></div>
      <div class="modal ${className}" role="dialog" aria-modal="true">${html}</div>`;
    let closed = false;
    const modal = layer.querySelector('.modal');
    const close = (result) => {
      if (closed) return;
      closed = true;
      layer.dataset.closed = '1';
      layer.classList.remove('show');
      state.modals = state.modals.filter((m) => m !== layer);
      syncModalBody();
      if (onClose) onClose(result);
      setTimeout(() => layer.remove(), 280);
    };
    layer._close = close;
    layer._dismissible = dismissible;
    layer._escClose = escClose;
    if (dismissible) {
      layer.querySelector('[data-modal-backdrop]').addEventListener('click', () => close());
    }
    const closeBtns = $$('[data-modal-close]', layer);
    closeBtns.forEach((btn) => btn.addEventListener('click', () => close()));
    layer._closeBtns = closeBtns;
    state.modals.push(layer);
    document.body.appendChild(layer);
    syncModalBody();
    requestAnimationFrame(() => layer.classList.add('show'));
    if (onMount) onMount(modal, close, layer);
    return { layer, modal, close };
  }

  function closeAllModals() {
    state.modals.slice().reverse().forEach((layer) => { try { layer._close(); } catch (err) { /* noop */ } });
  }

  function confirmDialog({
    title, message = '', confirmText = '确认', cancelText = '取消', danger = false,
    iconName = 'circle-help', input = null, extraHtml = '',
  }) {
    return new Promise((resolve) => {
      let settled = false;
      const settle = (ok, value = '') => {
        if (settled) return;
        settled = true;
        resolve({ ok, value });
      };
      const inputHtml = input ? `
        <div class="confirm-field">
          ${input.label ? `<label for="confirm-input">${esc(input.label)}</label>` : ''}
          <input class="field-input" id="confirm-input" type="text" placeholder="${esc(input.placeholder || '')}" value="${esc(input.value || '')}" maxlength="${input.maxlength || 120}" autocomplete="off">
        </div>` : '';
      const { layer, modal, close } = openModal({
        className: 'modal-sm confirm-modal',
        dismissible: true,
        html: `
          <div class="confirm-body">
            <div class="confirm-icon ${danger ? 'danger' : ''}">${icon(iconName)}</div>
            <h3>${esc(title)}</h3>
            ${message ? `<p class="confirm-text">${message}</p>` : ''}
            ${inputHtml}
            ${extraHtml}
            <div class="modal-actions">
              <button class="btn btn-soft" type="button" data-confirm-cancel>${esc(cancelText)}</button>
              <button class="btn ${danger ? 'btn-danger-solid' : 'btn-accent'}" type="button" data-confirm-ok>${esc(confirmText)}</button>
            </div>
          </div>`,
        onClose: (result) => {
          if (result && typeof result === 'object' && 'ok' in result) {
            settle(result.ok, result.value || '');
          } else {
            settle(false);
          }
        },
      });
      const okBtn = $('[data-confirm-ok]', modal);
      const cancelBtn = $('[data-confirm-cancel]', modal);
      const inputEl = $('#confirm-input', modal);
      const finish = (ok) => {
        const value = inputEl ? inputEl.value.trim() : '';
        close({ ok, value });
      };
      okBtn.addEventListener('click', () => finish(true));
      cancelBtn.addEventListener('click', () => close());
      if (inputEl) {
        setTimeout(() => { inputEl.focus(); inputEl.select(); }, 80);
        inputEl.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
        });
      } else {
        setTimeout(() => okBtn.focus(), 80);
      }
      layer._escClose = () => close();
    });
  }

  function promptDialog({
    title, message = '', label = '', placeholder = '', value = '', confirmText = '确定', maxlength = 80, iconName = 'pencil', validate = null,
  }) {
    return new Promise((resolve) => {
      let settled = false;
      const settle = (ok, val = '') => { if (settled) return; settled = true; resolve({ ok, value: val }); };
      const { layer, modal, close } = openModal({
        className: 'modal-sm confirm-modal',
        dismissible: true,
        html: `
          <form class="confirm-body" data-prompt-form novalidate>
            <div class="confirm-icon">${icon(iconName)}</div>
            <h3>${esc(title)}</h3>
            ${message ? `<p class="confirm-text">${message}</p>` : ''}
            <div class="confirm-field">
              ${label ? `<label for="prompt-input">${esc(label)}</label>` : ''}
              <input class="field-input" id="prompt-input" type="text" placeholder="${esc(placeholder)}" value="${esc(value)}" maxlength="${maxlength}" autocomplete="off">
              <p class="field-error" data-prompt-error></p>
            </div>
            <div class="modal-actions">
              <button class="btn btn-soft" type="button" data-modal-close>取消</button>
              <button class="btn btn-accent" type="submit">${esc(confirmText)}</button>
            </div>
          </form>`,
        onClose: (result) => {
          if (result && typeof result === 'object' && 'ok' in result) settle(result.ok, result.value || '');
          else settle(false);
        },
      });
      const form = $('[data-prompt-form]', modal);
      const input = $('#prompt-input', modal);
      const errEl = $('[data-prompt-error]', modal);
      const submit = () => {
        const val = input.value.trim();
        const err = validate ? validate(val) : (!val ? '名称不能为空' : null);
        if (err) {
          errEl.textContent = err;
          input.classList.add('invalid');
          input.focus();
          return;
        }
        close({ ok: true, value: val });
      };
      form.addEventListener('submit', (ev) => { ev.preventDefault(); submit(); });
      input.addEventListener('input', () => { errEl.textContent = ''; input.classList.remove('invalid'); });
      setTimeout(() => { input.focus(); input.select(); }, 80);
      layer._escClose = () => close();
    });
  }

  function closePopover() {
    const root = $('#popover-root');
    if (root) root.innerHTML = '';
    if (state.popoverCleanup) {
      state.popoverCleanup();
      state.popoverCleanup = null;
    }
  }

  function openPopover(anchor, {
    html = '', className = '', width = 320, align = 'start', sheetMobile = false, onMount = null,
  }) {
    closePopover();
    const root = $('#popover-root');
    const backdrop = document.createElement('div');
    backdrop.className = 'popover-backdrop';
    const panel = document.createElement('div');
    panel.className = `popover-panel glass-panel ${className} ${sheetMobile ? 'sheet-mobile' : ''}`;
    panel.style.width = `${width}px`;
    panel.innerHTML = html;
    root.appendChild(backdrop);
    root.appendChild(panel);
    backdrop.addEventListener('click', closePopover);

    const rect = anchor.getBoundingClientRect();
    let left = align === 'end' ? rect.right - width : rect.left;
    left = clamp(left, 12, window.innerWidth - width - 12);
    panel.style.left = `${left}px`;
    panel.style.top = `${Math.max(12, rect.bottom + 10)}px`;
    requestAnimationFrame(() => {
      const h = panel.offsetHeight;
      let top = rect.bottom + 10;
      if (top + h > window.innerHeight - 12 && rect.top - h - 10 > 12) top = rect.top - h - 10;
      panel.style.top = `${Math.max(12, top)}px`;
      panel.classList.add('show');
    });

    const keyHandler = (ev) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        closePopover();
      }
    };
    document.addEventListener('keydown', keyHandler);
    state.popoverCleanup = () => document.removeEventListener('keydown', keyHandler);
    if (onMount) onMount(panel, closePopover);
    return { panel, close: closePopover };
  }

  async function copyText(text, label = '已复制到剪贴板') {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast(label, 'success', 2200);
    } catch (err) {
      showToast('复制失败，请手动选择文本', 'error');
    }
  }

  /* ----------------------------- API ----------------------------- */

  async function api(path, {
    method = 'GET', body, raw = false, headers = {},
  } = {}) {
    const opts = { method, headers: { ...headers } };
    if (body !== undefined) {
      if (raw || body instanceof ArrayBuffer || ArrayBuffer.isView(body) || (typeof Blob !== 'undefined' && body instanceof Blob)) {
        opts.body = body;
      } else {
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
      }
    }
    let res;
    try {
      res = await fetch(path, opts);
    } catch (err) {
      throw new Error('无法连接到面板服务，请确认服务已启动');
    }
    const ct = res.headers.get('content-type') || '';
    let data = null;
    if (ct.includes('application/json')) {
      try { data = await res.json(); } catch (err) { data = null; }
    }
    if (!res.ok) {
      const err = new Error(data?.error || `请求失败（${res.status}）`);
      err.status = res.status;
      err.data = data;
      if (res.status === 401 && state.lock && !state.lock.open
          && !path.startsWith('/api/auth/') && !path.startsWith('/api/setup/')) {
        state.user = null;
        openLockScreen({ mode: 'login' });
      }
      throw err;
    }
    return data;
  }

  const apiServer = (path) => `/api/servers/${encodeURIComponent(state.currentServer)}${path}`;

  /* ----------------------------- 主题 ----------------------------- */

  function setTheme(theme, { silent = false } = {}) {
    const next = theme === 'dark' ? 'dark' : 'light';
    state.theme = next;
    document.documentElement.dataset.theme = next;
    store.set('mcp_theme', next);
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#0e0c09' : '#f3eee4');
    if (silent) return;
    if (state.page === 'overview' && state.S) drawPerfChart();
    if (state.page === 'console') hydrateFaces();
  }

  function toggleTheme() {
    setTheme(state.theme === 'dark' ? 'light' : 'dark');
  }

  /* ----------------------------- 时间与 Cron ----------------------------- */

  function describeCron(expr) {
    const parts = String(expr || '').trim().split(/\s+/);
    if (parts.length !== 5) return expr || '—';
    const [mi, ho, dom, mon, dow] = parts;
    const num = (v) => (/^\d+$/.test(v) ? Number(v) : null);
    if (dom === '*' && mon === '*' && dow === '*') {
      if (/^\d+$/.test(ho) && /^\d+$/.test(mi)) return `每天 ${pad2(ho)}:${pad2(mi)}`;
      if (ho === '*' && /^\d+$/.test(mi)) return `每小时的第 ${Number(mi)} 分`;
      if (/^\*\/\d+$/.test(ho) && /^\d+$/.test(mi)) return `每 ${Number(ho.slice(2))} 小时（第 ${Number(mi)} 分）`;
    }
    if (dom === '*' && mon === '*' && /^\d+$/.test(dow) && /^\d+$/.test(ho) && /^\d+$/.test(mi)) {
      const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      return `每${names[Number(dow) % 7]} ${pad2(ho)}:${pad2(mi)}`;
    }
    return `自定义 · ${expr}`;
  }

  function nextRunLabel(iso) {
    if (!iso) return '未安排';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '未安排';
    const now = new Date();
    const dayStart = (dt) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
    const diffDays = Math.round((dayStart(d) - dayStart(now)) / 86400000);
    const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    if (diffDays === 0) return `今天 ${hm}`;
    if (diffDays === 1) return `明天 ${hm}`;
    if (diffDays === 2) return `后天 ${hm}`;
    return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
  }

  function timeUntil(iso) {
    if (!iso) return '';
    const diff = new Date(iso).getTime() - Date.now();
    if (diff <= 0) return '即将执行';
    const m = Math.ceil(diff / 60000);
    if (m < 60) return `${m} 分钟后`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} 小时 ${m % 60} 分后`;
    return `${Math.floor(h / 24)} 天 ${h % 24} 小时后`;
  }

  /* ----------------------------- 状态与通用 HTML ----------------------------- */

  const STATE_META = {
    running: { label: '运行中', cls: 'running' },
    starting: { label: '启动中', cls: 'starting' },
    stopping: { label: '停止中', cls: 'stopping' },
    restarting: { label: '重启中', cls: 'restarting' },
    offline: { label: '已停止', cls: 'offline' },
  };

  function stateInfo(serverObj) {
    const r = serverObj.runtime;
    const meta = STATE_META[r.state] || STATE_META.offline;
    const label = r.state === 'starting' ? `启动中 ${Math.round(r.bootProgress || 0)}%` : meta.label;
    return { label, cls: meta.cls, state: r.state };
  }

  function statePill(serverObj, withDot = true) {
    const info = stateInfo(serverObj);
    return `<span class="status-pill ${info.cls}" data-state-pill>${withDot ? '<i class="state-dot"></i>' : ''}${esc(info.label)}</span>`;
  }

  function statePillClass(stateName) {
    return (STATE_META[stateName] || STATE_META.offline).cls;
  }

  function powerButtonsHtml(serverObj, variant = 'hero') {
    const st = serverObj.runtime.state;
    if (st === 'offline') {
      return `<button class="btn btn-accent ${variant === 'side' ? 'btn-block' : ''}" data-power="start" type="button">${icon('play')}<span>启动服务器</span></button>`;
    }
    if (st === 'starting' || st === 'stopping' || st === 'restarting') {
      const label = st === 'starting' ? `启动中 ${Math.round(serverObj.runtime.bootProgress || 0)}%` : st === 'stopping' ? '正在停止…' : '正在重启…';
      return variant === 'side'
        ? `<button class="btn btn-soft btn-block" type="button" disabled><span class="spinner"></span><span>${esc(label)}</span></button>`
        : `<button class="btn btn-soft" type="button" disabled><span class="spinner"></span><span data-boot-progress>${esc(label)}</span></button>`;
    }
    if (variant === 'side') {
      return `
        <button class="side-power-btn" data-power="restart" type="button" title="重启服务器">${icon('rotate-cw')}<span>重启</span></button>
        <button class="side-power-btn" data-power="stop" type="button" title="停止服务器">${icon('square')}<span>停止</span></button>
        <button class="side-power-btn danger" data-power="kill" type="button" title="强制终止">${icon('zap')}<span>强停</span></button>`;
    }
    return `
      <button class="btn btn-glass" data-power="restart" type="button">${icon('rotate-cw')}<span>重启</span></button>
      <button class="btn btn-glass" data-power="stop" type="button">${icon('square')}<span>停止</span></button>
      <button class="btn btn-icon-only btn-glass-danger" data-power="kill" type="button" title="强制终止服务器" aria-label="强制终止服务器">${icon('zap')}</button>`;
  }

  function statusBadgeForBackup(status) {
    if (status === 'creating') return `<span class="mini-badge amber"><span class="spinner spinner-xs"></span>正在打包</span>`;
    if (status === 'failed') return `<span class="mini-badge red">${icon('circle-alert', 'icon-12')}失败</span>`;
    return `<span class="mini-badge green">${icon('check', 'icon-12')}已完成</span>`;
  }

  const ACTIVITY_ICONS = {
    backup: 'archive', power: 'power', file: 'file-pen-line', player: 'user-round-cog', schedule: 'calendar-clock',
    settings: 'sliders-horizontal', security: 'shield-check', admin: 'server-cog', network: 'network', system: 'sparkles',
  };
  const ACTIVITY_TINTS = {
    backup: 'amber', power: 'green', file: 'blue', player: 'purple', schedule: 'teal',
    settings: 'gray', security: 'red', admin: 'orange', network: 'blue', system: 'gray',
  };

  function activityIcon(type) {
    return ACTIVITY_ICONS[type] || 'activity';
  }

  function activityTint(type) {
    return ACTIVITY_TINTS[type] || 'gray';
  }

  function renderActivityItems(activities, limit = 4) {
    if (!activities || !activities.length) {
      return `<div class="empty-mini">${icon('sparkles')}<span>还没有动态，操作一次试试</span></div>`;
    }
    return activities.slice(0, limit).map((a) => `
      <div class="activity-item">
        <span class="act-ico tint-${activityTint(a.type)}">${icon(activityIcon(a.type))}</span>
        <div class="act-main">
          <p class="act-text">${esc(a.text)}</p>
          <p class="act-meta">${esc(a.actor)} · ${esc(relTime(a.ts))}</p>
        </div>
      </div>`).join('');
  }

  function playerPingClass(ping) {
    if (ping <= 45) return 'great';
    if (ping <= 90) return 'ok';
    return 'bad';
  }

  function playerStatusPill(player) {
    if (player.banned) return `<span class="mini-badge red">${icon('lock', 'icon-12')}已封禁</span>`;
    if (player.online) return `<span class="mini-badge green"><i class="dot dot-online"></i>在线</span>`;
    return `<span class="mini-badge gray"><i class="dot dot-offline"></i>离线</span>`;
  }

  /* ----------------------------- 图表 ----------------------------- */

  const CHART_METRICS = {
    cpu: { label: 'CPU 负载', short: 'CPU', color: '#ff7a3d', unit: '%', decimals: 1 },
    mem: { label: '内存占用', short: '内存', color: '#6f9be8', unit: 'GB', decimals: 2 },
    tps: { label: 'Tick 速率', short: 'TPS', color: '#35a86f', unit: '', decimals: 2 },
    net: { label: '网络吞吐', short: '网络', color: '#9b86e8', unit: 'MB/s', decimals: 2 },
  };
  const CHART_RANGES = { '1h': 3600000, '6h': 21600000, '24h': 86400000 };

  function metricValue(m, metric, serverObj) {
    if (metric === 'cpu') return Number(m.cpu) || 0;
    if (metric === 'mem') return (Number(m.mem) || 0) / 1024;
    if (metric === 'tps') return Number(m.tps) || 0;
    if (metric === 'net') return ((Number(m.rx) || 0) + (Number(m.tx) || 0)) / 1024;
    return 0;
  }

  function chartValueLabel(metric, value) {
    const cfg = CHART_METRICS[metric];
    return `${Number(value).toFixed(cfg.decimals)}${cfg.unit === '%' ? '%' : cfg.unit ? ` ${cfg.unit}` : ''}`;
  }

  function chartStats(metric) {
    const s = server();
    if (!s) return { current: '—', avg: '—', peak: '—' };
    const rangeMs = CHART_RANGES[state.ui.chart.range] || CHART_RANGES['1h'];
    const now = Date.now();
    const pts = s.runtime.metrics.filter((m) => m.t >= now - rangeMs - 60000).map((m) => metricValue(m, metric, s));
    if (!pts.length) return { current: '—', avg: '—', peak: '—' };
    const current = pts[pts.length - 1];
    const avg = pts.reduce((a, b) => a + b, 0) / pts.length;
    const peak = Math.max(...pts);
    return {
      current: chartValueLabel(metric, current),
      avg: chartValueLabel(metric, avg),
      peak: chartValueLabel(metric, peak),
    };
  }

  function renderChartSummary() {
    const el = $('#chart-summary');
    if (!el) return;
    const st = chartStats(state.ui.chart.metric);
    el.innerHTML = `
      <div class="chart-stat"><span>当前</span><strong>${esc(st.current)}</strong></div>
      <div class="chart-stat"><span>均值</span><strong>${esc(st.avg)}</strong></div>
      <div class="chart-stat"><span>峰值</span><strong>${esc(st.peak)}</strong></div>`;
  }

  function buildSmoothPath(ctx, pts, tension = 5.6) {
    if (!pts.length) return;
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 0; i < pts.length - 1; i += 1) {
      const p0 = pts[i - 1] || pts[i];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] || p2;
      const cp1x = p1.x + (p2.x - p0.x) / tension;
      const cp1y = p1.y + (p2.y - p0.y) / tension;
      const cp2x = p2.x - (p3.x - p1.x) / tension;
      const cp2y = p2.y - (p3.y - p1.y) / tension;
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
    }
  }

  function drawPerfChart() {
    const canvas = $('#perf-chart');
    if (!canvas || !state.S) return;
    const wrap = canvas.parentElement;
    const rect = canvas.getBoundingClientRect();
    const cssW = rect.width || wrap?.clientWidth || 600;
    const cssH = rect.height || 228;
    if (cssW < 40) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const s = server();
    const metric = state.ui.chart.metric;
    const cfg = CHART_METRICS[metric];
    const rangeMs = CHART_RANGES[state.ui.chart.range] || CHART_RANGES['1h'];
    const now = Date.now();
    let data = s.runtime.metrics.filter((m) => m.t >= now - rangeMs - 60000);
    if (data.length < 2) data = s.runtime.metrics.slice(-2);
    if (data.length < 2) return;
    const vals = data.map((m) => metricValue(m, metric, s));

    let yMin = 0;
    let yMax = 100;
    if (metric === 'mem') {
      yMax = s.limits.memoryMb / 1024;
    } else if (metric === 'tps') {
      const running = s.runtime.state === 'running';
      yMin = running ? 15 : 0;
      yMax = 20;
    } else if (metric === 'net') {
      const mx = Math.max(...vals, 0.4);
      yMax = Math.max(1, Math.ceil(mx * 1.25 * 2) / 2);
    } else if (metric === 'cpu') {
      yMax = 100;
    }
    if (yMax - yMin < 0.0001) yMax = yMin + 1;

    const pad = { l: 6, r: 48, t: 14, b: 28 };
    const plotW = Math.max(10, cssW - pad.l - pad.r);
    const plotH = Math.max(10, cssH - pad.t - pad.b);
    const t0 = now - rangeMs;
    const t1 = now;
    const xOf = (t) => pad.l + clamp((t - t0) / (t1 - t0), 0, 1) * plotW;
    const yOf = (v) => pad.t + (1 - clamp((v - yMin) / (yMax - yMin), 0, 1)) * plotH;

    const isDark = state.theme === 'dark';
    const gridColor = isDark ? 'rgba(255,255,255,.075)' : 'rgba(24,20,15,.075)';
    const labelColor = isDark ? 'rgba(247,242,233,.42)' : 'rgba(24,20,15,.42)';
    ctx.font = '500 11px "MiSans VF", "MiSans", "PingFang SC", sans-serif';
    ctx.textBaseline = 'middle';

    // 水平网格与 Y 轴标签
    const ticks = 4;
    for (let i = 0; i <= ticks; i += 1) {
      const v = yMin + ((yMax - yMin) * i) / ticks;
      const y = yOf(v);
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.setLineDash(i === 0 ? [] : [3, 5]);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(pad.l + plotW, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = labelColor;
      ctx.textAlign = 'left';
      let label;
      if (metric === 'cpu') label = `${Math.round(v)}%`;
      else if (metric === 'mem') label = `${v.toFixed(1)}G`;
      else if (metric === 'tps') label = v.toFixed(1);
      else label = v.toFixed(1);
      ctx.fillText(label, pad.l + plotW + 10, y);
    }

    const points = data.map((m) => ({ x: xOf(m.t), y: yOf(metricValue(m, metric, s)), t: m.t, v: metricValue(m, metric, s) }));
    state.chartGeom = { points, cssW, cssH, metric, cfg, plot: { x: pad.l, y: pad.t, w: plotW, h: plotH } };

    // 渐变面积
    const grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + plotH);
    grad.addColorStop(0, hexToRgba(cfg.color, isDark ? 0.34 : 0.26));
    grad.addColorStop(0.65, hexToRgba(cfg.color, isDark ? 0.1 : 0.08));
    grad.addColorStop(1, hexToRgba(cfg.color, 0));
    ctx.beginPath();
    buildSmoothPath(ctx, points);
    ctx.lineTo(points[points.length - 1].x, pad.t + plotH);
    ctx.lineTo(points[0].x, pad.t + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // 曲线柔光与外描边
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    buildSmoothPath(ctx, points);
    ctx.strokeStyle = hexToRgba(cfg.color, 0.16);
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.beginPath();
    buildSmoothPath(ctx, points);
    ctx.strokeStyle = cfg.color;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // 末端光点
    const last = points[points.length - 1];
    ctx.beginPath();
    ctx.arc(last.x, last.y, 8, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(cfg.color, 0.16);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(last.x, last.y, 3.6, 0, Math.PI * 2);
    ctx.fillStyle = cfg.color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = isDark ? '#17130e' : '#fffdf8';
    ctx.stroke();

    // X 轴时间刻度
    ctx.fillStyle = labelColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i < 5; i += 1) {
      const t = t0 + ((t1 - t0) * i) / 4;
      const x = xOf(t);
      let label = fmtHM(t);
      if (i === 4) label = '现在';
      else if (i === 0) label = fmtHM(t);
      if (i === 0) ctx.textAlign = 'left';
      else if (i === 4) ctx.textAlign = 'right';
      else ctx.textAlign = 'center';
      ctx.fillText(label, clamp(x, pad.l, pad.l + plotW), pad.t + plotH + 13);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    // 悬停 / 最新点辅助线与提示
    let hoverIdx = state.chartHover;
    if (hoverIdx !== null && hoverIdx !== undefined) {
      hoverIdx = clamp(hoverIdx, 0, points.length - 1);
      const hp = points[hoverIdx];
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = isDark ? 'rgba(255,255,255,.28)' : 'rgba(24,20,20,.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hp.x, pad.t);
      ctx.lineTo(hp.x, pad.t + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(hp.x, hp.y, 6, 0, Math.PI * 2);
      ctx.fillStyle = isDark ? '#17130e' : '#fffdf8';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(hp.x, hp.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = cfg.color;
      ctx.fill();
      const tip = $('#chart-tip');
      if (tip) {
        const val = chartValueLabel(metric, hp.v);
        tip.innerHTML = `<strong>${esc(val)}</strong><span>${fmtDate(hp.t)}</span>`;
        tip.hidden = false;
        const tw = tip.offsetWidth || 120;
        let left = hp.x - tw / 2;
        left = clamp(left, 6, cssW - tw - 6);
        const top = Math.max(0, hp.y - 56);
        tip.style.transform = `translate(${left}px, ${top}px)`;
      }
    } else {
      const tip = $('#chart-tip');
      if (tip) tip.hidden = true;
    }
  }
  /* ----------------------------- 外壳与状态同步 ----------------------------- */

  function paletteById(id) {
    return (state.boot?.palettes || []).find((p) => p.id === id) || null;
  }

  function serverAddress(s) {
    const primary = s.allocations?.find((a) => a.primary);
    return `${primary?.alias || s.domain || 'play.lunarly.cn'}:${s.primaryPort}`;
  }

  function summaryFromFull(s) {
    const r = s.runtime;
    const palette = s.palette || paletteById(s.paletteId) || state.boot?.palettes?.[0];
    return {
      id: s.id,
      name: s.name,
      slug: s.slug,
      tagline: s.tagline,
      description: s.description,
      state: r.state,
      software: s.software,
      version: s.version,
      egg: s.egg,
      address: serverAddress(s),
      domain: s.domain,
      primaryPort: s.primaryPort,
      nodeId: s.nodeId,
      paletteId: s.paletteId,
      palette,
      playersOnline: (r.playersOnline || []).length,
      maxPlayers: s.maxPlayers,
      tps: r.state === 'running' ? r.tps : 0,
      cpu: r.usage.cpu,
      memoryMb: r.usage.memoryMb,
      memoryPercent: Math.round((r.usage.memoryMb / s.limits.memoryMb) * 1000) / 10,
      diskPercent: Math.round((r.usage.diskMb / s.limits.diskMb) * 1000) / 10,
      bootProgress: r.bootProgress,
      uptimeSeconds: r.uptimeSeconds || 0,
      startedAt: r.startedAt,
      createdAt: s.createdAt,
    };
  }

  function upsertBootSummary(summary) {
    if (!state.boot) return;
    const idx = state.boot.servers.findIndex((s) => s.id === summary.id);
    if (idx >= 0) state.boot.servers[idx] = { ...state.boot.servers[idx], ...summary };
    else state.boot.servers.push(summary);
  }

  function syncBootSummaryFromFull() {
    const s = server();
    if (!s) return;
    s.palette = s.palette || paletteById(s.paletteId) || state.boot?.palettes?.[0];
    upsertBootSummary(summaryFromFull(s));
  }

  function applySummaryToState(summary) {
    upsertBootSummary(summary);
    const s = server();
    if (!s || s.id !== summary.id) return;
    s.state = summary.state;
    s.name = summary.name;
    s.slug = summary.slug;
    s.tagline = summary.tagline;
    s.description = summary.description;
    s.software = summary.software;
    s.version = summary.version;
    s.egg = summary.egg;
    s.domain = summary.domain;
    s.primaryPort = summary.primaryPort;
    s.nodeId = summary.nodeId;
    s.paletteId = summary.paletteId;
    s.palette = summary.palette;
    s.maxPlayers = summary.maxPlayers;
    s.startedAt = summary.startedAt;
    s.createdAt = summary.createdAt;
    const r = s.runtime;
    r.state = summary.state;
    r.bootProgress = summary.bootProgress ?? r.bootProgress;
    r.startedAt = summary.startedAt;
    r.uptimeSeconds = summary.uptimeSeconds;
    r.tps = summary.state === 'offline' ? 0 : summary.tps;
    r.playersOnline = r.playersOnline || [];
    if (summary.state === 'offline') {
      r.usage = { ...r.usage, cpu: 0, memoryMb: 0, rx: 0, tx: 0 };
    } else {
      r.usage = { ...r.usage, cpu: summary.cpu, memoryMb: summary.memoryMb };
    }
  }

  function updateUserChrome() {
    const u = state.user;
    if (!u) return;
    const set = (sel, value) => { const el = $(sel); if (el) el.textContent = value; };
    set('#account-name', u.name);
    set('#account-email', u.email);
    set('#topbar-user-name', u.name);
    set('#topbar-user-role', u.roleLabel || '超级管理员');
    const av = $('#account-avatar'); if (av) av.textContent = u.initials || u.name.slice(0, 1);
    const tav = $('#topbar-avatar'); if (tav) tav.textContent = u.initials || u.name.slice(0, 1);
    $$('.lock-avatar').forEach((el) => { el.textContent = u.initials || u.name.slice(0, 1); });
    const lk = $('.lock-card h2'); if (lk) lk.textContent = u.name;
    const lsub = $('.lock-sub'); if (lsub) lsub.textContent = `Luna Raly面板 · ${u.roleLabel || '超级管理员'}`;
  }

  function serverDotClass(st) {
    if (st === 'running') return 'dot dot-online';
    if (st === 'offline') return 'dot dot-offline';
    return 'dot dot-warn';
  }

  function updateServerChrome() {
    const s = server();
    const sum = currentSummary();
    const node = state.boot?.nodes?.find((n) => n.id === (s?.nodeId || sum?.nodeId));
    const name = s?.name || sum?.name || '加载中';
    const sub = node ? node.name : '未分配节点';
    const st = s?.runtime?.state || sum?.state || 'offline';
    const ssName = $('#ss-name'); if (ssName) ssName.textContent = name;
    const ssSub = $('#ss-sub'); if (ssSub) ssSub.textContent = sub;
    const mn = $('#mobile-server-name'); if (mn) mn.textContent = name;
    const ssDot = $('#ss-dot'); if (ssDot) ssDot.className = serverDotClass(st);
    const mDot = $('#mobile-server-dot'); if (mDot) mDot.className = serverDotClass(st);
    const seed = `${s?.id || 's'}:${name}`;
    drawFace($('#server-switch-avatar'), seed);
    drawFace($('#mobile-server-avatar'), seed);
    updateNavPlayerCount();
  }

  function updateNavPlayerCount() {
    const s = server();
    const sum = currentSummary();
    const count = s ? (s.runtime.playersOnline || []).length : (sum?.playersOnline || 0);
    const el = $('#nav-player-count');
    if (el) {
      el.textContent = String(count);
      el.classList.toggle('zero', count === 0);
    }
  }

  function updateNavState() {
    const page = state.page;
    $$('.nav-item').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
    $$('.dock-item[data-page]').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
    const moreBtn = $('#dock-more');
    if (moreBtn) moreBtn.classList.toggle('active', ['backups', 'schedules', 'network', 'startup', 'settings', 'admin'].includes(page));
  }

  function updateTopbarMeta() {
    const meta = PAGE_META[state.page] || PAGE_META.overview;
    const t = $('#page-title'); if (t) t.textContent = meta.title;
    const sub = $('#page-subtitle'); if (sub) sub.textContent = meta.subtitle;
    document.title = `${meta.title} · Luna Raly面板`;
  }

  function updateUnreadDot() {
    const dot = $('#unread-dot');
    if (dot) dot.hidden = state.ui.notificationsRead;
  }

  function updateShell() {
    updateUserChrome();
    updateServerChrome();
    updateNavState();
    updateTopbarMeta();
    applyPalette(paletteOfCurrent());
    updateUnreadDot();
  }

  async function loadCurrentServer() {
    let data;
    try {
      data = await api(`/api/servers/${encodeURIComponent(state.currentServer)}`);
    } catch (err) {
      const fallback = state.boot?.servers?.[0];
      if (fallback && fallback.id !== state.currentServer) {
        state.currentServer = fallback.id;
        store.set('mcp_server', fallback.id);
        data = await api(`/api/servers/${encodeURIComponent(fallback.id)}`);
      } else {
        throw err;
      }
    }
    const s = data.server;
    s.palette = paletteById(s.paletteId) || state.boot?.palettes?.[0];
    state.S = data;
    state.ui.files = null;
    state.ui.filePath = state.ui.filePath || '';
    state.ui.palettePreview = null;
    syncBootSummaryFromFull();
    updateShell();
  }

  async function refreshCurrentServer({ keepScroll = true, rerender = true } = {}) {
    try {
      const data = await api(`/api/servers/${encodeURIComponent(state.currentServer)}`);
      const s = data.server;
      s.palette = paletteById(s.paletteId) || state.boot?.palettes?.[0];
      state.S = data;
      syncBootSummaryFromFull();
      updateShell();
      if (rerender) renderPage({ keepScroll });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  /* ----------------------------- 路由与渲染 ----------------------------- */

  function parseHashPage() {
    const m = String(location.hash || '').match(/^#\/([a-z-]+)/);
    return m && PAGE_META[m[1]] ? m[1] : null;
  }

  function go(page) {
    if (!PAGE_META[page]) return;
    closePopover();
    if (state.page === page) {
      renderPage();
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    const target = `#/${page}`;
    if (location.hash === target) navigateTo(page);
    else location.hash = target;
  }

  async function navigateTo(page, { keepScroll = false } = {}) {
    if (!PAGE_META[page]) page = 'overview';
    closePopover();
    const prev = state.page;
    state.page = page;
    if (prev !== page) state.ui.palettePreview = null;
    applyPalette(paletteOfCurrent());
    if (page === 'admin') {
      try {
        state.ui.admin = await api('/api/admin/overview');
      } catch (err) {
        state.ui.admin = null;
        showToast(err.message, 'error');
      }
    }
    renderPage({ keepScroll });
    if (!keepScroll) window.scrollTo(0, 0);
  }

  function bindSpotlight(root = document) {
    $$('.spot', root).forEach((el) => {
      if (el.dataset.spotBound === '1') return;
      el.dataset.spotBound = '1';
      el.addEventListener('pointermove', (ev) => {
        const rect = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${((ev.clientX - rect.left) / rect.width) * 100}%`);
        el.style.setProperty('--my', `${((ev.clientY - rect.top) / rect.height) * 100}%`);
      });
    });
  }

  function renderPage({ keepScroll = false } = {}) {
    let pageEl = $('#page');
    if (!pageEl) return;
    // 每次渲染都替换成干净的同名容器，彻底移除上一次渲染在 #page 上绑定的委托事件，
    // 避免多次切换页面后文件/备份/设置等页面的点击处理器被重复触发。
    const cleanPage = pageEl.cloneNode(false);
    pageEl.replaceWith(cleanPage);
    pageEl = cleanPage;
    const prevScroll = window.scrollY;
    const renderer = PAGE_RENDERERS[state.page] || PAGE_RENDERERS.overview;
    const html = renderer();
    pageEl.innerHTML = `<div class="page-anim">${html}</div>`;
    hydrateFaces(pageEl);
    bindSpotlight(pageEl);
    updateNavState();
    updateTopbarMeta();
    updateServerChrome();
    updateUnreadDot();
    const binder = PAGE_BINDERS[state.page];
    if (binder) binder();
    if (state.page === 'overview') {
      renderChartSummary();
      requestAnimationFrame(() => drawPerfChart());
    }
    if (state.page === 'console') {
      renderConsoleLogs();
      updateConsoleChrome();
      updateConsoleSide();
      bindConsoleScroll();
    }
    if (keepScroll) {
      requestAnimationFrame(() => window.scrollTo(0, prevScroll));
    }
    if (state.assistant.open) renderAssistant();
  }

  const PAGE_RENDERERS = {};
  const PAGE_BINDERS = {};

  /* ----------------------------- 实时事件（SSE） ----------------------------- */

  function connectSSE() {
    if (state.sse) {
      try { state.sse.close(); } catch (err) { /* noop */ }
      state.sse = null;
    }
    const sid = state.currentServer;
    state.sseServer = sid;
    state.sseHadError = false;
    let es;
    try {
      es = new EventSource(`/api/events?server=${encodeURIComponent(sid)}`);
    } catch (err) {
      return;
    }
    state.sse = es;

    es.addEventListener('hello', () => {
      if (state.sseHadError) {
        state.sseHadError = false;
        resyncFromSSE();
      }
    });
    es.onerror = () => {
      state.sseHadError = true;
    };
    es.addEventListener('console', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (d.serverId !== state.currentServer) return;
        handleConsoleEvent(d.line);
      } catch (err) { /* noop */ }
    });
    es.addEventListener('status', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (d.id !== state.currentServer) return;
        handleStatusEvent(d);
      } catch (err) { /* noop */ }
    });
    es.addEventListener('metrics', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (d.serverId !== state.currentServer) return;
        handleMetricsEvent(d);
      } catch (err) { /* noop */ }
    });
    es.addEventListener('players', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (d.serverId !== state.currentServer) return;
        handlePlayersEvent(d);
      } catch (err) { /* noop */ }
    });
    es.addEventListener('activity', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (d.serverId !== state.currentServer) return;
        handleActivityEvent(d);
      } catch (err) { /* noop */ }
    });
    es.addEventListener('backups', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (d.serverId !== state.currentServer) return;
        if (state.page === 'backups') refreshBackupsView();
      } catch (err) { /* noop */ }
    });
    es.addEventListener('schedules', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (d.serverId !== state.currentServer) return;
        if (state.page === 'schedules') refreshSchedulesView();
      } catch (err) { /* noop */ }
    });
    es.addEventListener('deleted', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (d.serverId !== state.currentServer) return;
        try { es.close(); } catch (err) { /* noop */ }
        state.sse = null;
        // 当前服务器已在其他标签页被删除，重新加载以切换到剩余实例
        location.reload();
      } catch (err) { /* noop */ }
    });
    es.addEventListener('network', (ev) => {
      try {
        const d = JSON.parse(ev.data);
        if (d.serverId !== state.currentServer) return;
        if (state.page === 'network') refreshCurrentServer({ keepScroll: true });
      } catch (err) { /* noop */ }
    });
  }

  async function resyncFromSSE() {
    if (state.page === 'admin') {
      try {
        state.ui.admin = await api('/api/admin/overview');
        renderPage({ keepScroll: true });
      } catch (err) { /* noop */ }
      return;
    }
    await refreshCurrentServer({ keepScroll: true });
    connectSSE();
  }

  function handleConsoleEvent(line) {
    const s = server();
    if (!s) return;
    s.runtime.logs.push(line);
    if (s.runtime.logs.length > 600) s.runtime.logs.splice(0, s.runtime.logs.length - 600);
    if (state.page === 'console') appendConsoleLine(line);
  }

  function handleMetricsEvent(d) {
    const s = server();
    if (!s) return;
    const r = s.runtime;
    if (d.usage) r.usage = d.usage;
    if (typeof d.tps === 'number') r.tps = d.tps;
    if (d.point) {
      const last = r.metrics[r.metrics.length - 1];
      if (!last || d.point.t > last.t + 1000) {
        r.metrics.push(d.point);
        if (r.metrics.length > 700) r.metrics.splice(0, r.metrics.length - 700);
      } else {
        r.metrics[r.metrics.length - 1] = d.point;
      }
    }
    const sum = currentSummary();
    if (sum) {
      sum.cpu = r.usage.cpu;
      sum.memoryMb = r.usage.memoryMb;
      sum.tps = r.state === 'running' ? r.tps : 0;
      sum.memoryPercent = Math.round((r.usage.memoryMb / s.limits.memoryMb) * 1000) / 10;
      if (typeof d.online === 'number' && d.online !== undefined && !d.players) {
        // online count in metrics is authoritative for running state
        if (r.state === 'running') sum.playersOnline = d.online;
      }
    }
    updateOverviewLive();
    if (state.page === 'console') updateConsoleSide();
    if (state.page === 'admin') { /* 管理页按需刷新 */ }
  }

  function handlePlayersEvent(d) {
    const s = server();
    if (!s) return;
    s.players = d.players || s.players;
    s.runtime.playersOnline = d.online || [];
    s.maxPlayers = d.maxPlayers || s.maxPlayers;
    const sum = currentSummary();
    if (sum) {
      sum.playersOnline = s.runtime.playersOnline.length;
      sum.maxPlayers = s.maxPlayers;
    }
    updateNavPlayerCount();
    updateServerChrome();
    if (state.page === 'overview') updateOverviewPlayers();
    else if (state.page === 'players') refreshPlayersView();
    else if (state.page === 'console') updateConsoleSide();
    else if (state.page === 'settings') { /* 资源配额无需即时更新 */ }
  }

  function handleStatusEvent(summary) {
    const s = server();
    if (!s) return;
    const prevState = s.runtime.state;
    applySummaryToState(summary);
    updateServerChrome();
    updatePowerUI();
    if (prevState !== summary.state) {
      const stable = summary.state === 'running' || summary.state === 'offline';
      if (state.page === 'console') {
        updateConsoleChrome();
        updateConsoleSide();
      } else if (state.page === 'overview' && stable) {
        renderPage({ keepScroll: true });
      } else if (stable && ['players', 'network', 'startup', 'settings'].includes(state.page)) {
        renderPage({ keepScroll: true });
      }
      updateNavState();
    }
  }

  function handleActivityEvent(entry) {
    const s = server();
    if (!s) return;
    state.S.activities.unshift(entry);
    if (state.S.activities.length > 100) state.S.activities.length = 100;
    state.ui.notificationsRead = false;
    updateUnreadDot();
    if (state.page === 'overview') {
      const el = $('#overview-activity-list');
      if (el) el.innerHTML = renderActivityItems(state.S.activities, 4);
    }
  }

  function updatePowerUI() {
    const s = server();
    if (!s) return;
    $$('[data-power-zone]').forEach((zone) => {
      zone.innerHTML = powerButtonsHtml(s, zone.dataset.powerZone || 'hero');
    });
    const info = stateInfo(s);
    $$('[data-state-pill]').forEach((pill) => {
      pill.className = `status-pill ${info.cls}`;
      pill.innerHTML = `<i class="state-dot"></i>${esc(info.label)}`;
    });
    $$('[data-boot-progress]').forEach((el) => { el.textContent = info.label; });
    const dot = $('#ss-dot'); if (dot) dot.className = serverDotClass(s.runtime.state);
    const mdot = $('#mobile-server-dot'); if (mdot) mdot.className = serverDotClass(s.runtime.state);
  }

  /* ----------------------------- 电源操作 ----------------------------- */

  async function handlePower(action, { skipConfirm = false } = {}) {
    const s = server();
    if (!s) return false;
    const st = s.runtime.state;
    if (['start', 'stop', 'restart', 'kill'].every((x) => x !== action)) return false;
    if (action === 'start' && st !== 'offline') {
      showToast(st === 'stopping' ? '服务器正在停止，请稍候再启动' : '服务器已经在运行或正在启动', 'info');
      return false;
    }
    if (action === 'stop' && st === 'offline') {
      showToast('服务器已经处于停止状态', 'info');
      return false;
    }
    if (action === 'kill' && st === 'offline') {
      showToast('服务器已经处于停止状态', 'info');
      return false;
    }
    if (action === 'restart' && st === 'offline') {
      const okStart = await confirmDialog({
        title: '启动服务器？',
        message: `${s.name} 当前处于停止状态，重启将直接启动服务器。`,
        confirmText: '启动服务器', iconName: 'play',
      });
      if (!okStart.ok) return false;
    }
    if (!skipConfirm && (action === 'stop' || action === 'kill')) {
      const online = (s.runtime.playersOnline || []).length;
      const isKill = action === 'kill';
      const res = await confirmDialog({
        title: isKill ? '强制终止服务器进程？' : '停止服务器？',
        message: isKill
          ? `将立即结束 ${s.name} 的进程（SIGKILL），未保存的区块与玩家数据可能丢失。${online ? `当前有 ${online} 位玩家在线。` : ''}`
          : `服务器会先保存世界并平滑断开${online ? ` ${online} 位在线玩家` : '所有连接'}，通常需要几秒钟。`,
        confirmText: isKill ? '强制终止' : '停止服务器',
        iconName: isKill ? 'zap' : 'square',
        danger: isKill,
      });
      if (!res.ok) return false;
    }
    state.powerBusy = action;
    try {
      await api(apiServer('/power'), { method: 'POST', body: { action } });
      const msgs = {
        start: '正在启动服务器…',
        stop: '正在保存世界并停止服务器…',
        restart: '正在平滑重启服务器…',
        kill: '已发送强制终止信号',
      };
      showToast(msgs[action], action === 'kill' ? 'warning' : 'info', 2400);
      return true;
    } catch (err) {
      if (err.data && err.data.code === 'RUNTIME_MISSING' && err.data.details && err.data.details.runtime) {
        const resumeAction = action === 'restart' ? 'start' : action;
        openRuntimeModal(err.data.details.runtime, {
          serverId: s.id,
          serverName: s.name,
          egg: s.egg || `${s.software} ${s.version}`,
          action: resumeAction,
          onReady: () => handlePower(resumeAction, { skipConfirm: true }),
        });
        return false;
      }
      showToast(err.message, 'error');
      return false;
    } finally {
      state.powerBusy = null;
    }
  }

  async function sendConsoleCommand(command) {
    const cmd = String(command || '').trim();
    if (!cmd) return false;
    const s = server();
    if (!s || s.runtime.state !== 'running') {
      showToast('服务器未运行，请先启动服务器再执行指令', 'warning');
      return false;
    }
    try {
      await api(apiServer('/command'), { method: 'POST', body: { command: cmd } });
      return true;
    } catch (err) {
      showToast(err.message, 'error');
      return false;
    }
  }

  /* ----------------------------- 切换服务器 ----------------------------- */

  function openServerSwitcher(anchor) {
    const servers = state.boot?.servers || [];
    const items = servers.map((s) => {
      const node = state.boot?.nodes?.find((n) => n.id === s.nodeId);
      const st = STATE_META[s.state] || STATE_META.offline;
      const active = s.id === state.currentServer;
      return `
        <button class="server-opt ${active ? 'active' : ''}" type="button" data-switch-server="${esc(s.id)}">
          <span class="server-opt-face">${faceHtml(`${s.id}:${s.name}`)}</span>
          <span class="server-opt-main">
            <strong>${esc(s.name)}</strong>
            <small>${esc(node?.name || '未分配节点')} · ${esc(st.label)}${s.state === 'running' ? ` · ${s.playersOnline} 人在线` : ''}</small>
          </span>
          ${active ? `<span class="server-opt-check">${icon('check', 'icon-16')}</span>` : `<span class="dot ${s.state === 'running' ? 'dot-online' : s.state === 'offline' ? 'dot-offline' : 'dot-warn'}"></span>`}
        </button>`;
    }).join('');
    const html = `
      <div class="pop-head">
        <strong>切换服务器</strong>
        <span>${servers.length} 个实例</span>
      </div>
      <div class="server-opts">${items || '<div class="empty-mini">还没有服务器</div>'}</div>
      <div class="pop-foot">
        <button class="pop-link" type="button" data-open-admin>
          ${icon('server-cog', 'icon-16')}<span>管理所有服务器</span>${icon('arrow-right', 'icon-16')}
        </button>
      </div>`;
    const { panel, close } = openPopover(anchor, {
      html, width: 330, className: 'server-pop', sheetMobile: true,
    });
    hydrateFaces(panel);
    panel.addEventListener('click', (ev) => {
      const opt = ev.target.closest('[data-switch-server]');
      if (opt) {
        const id = opt.dataset.switchServer;
        close();
        switchServer(id, { to: state.page === 'admin' ? 'overview' : null });
        return;
      }
      if (ev.target.closest('[data-open-admin]')) {
        close();
        go('admin');
      }
    });
  }

  async function switchServer(id, { to = null } = {}) {
    if (!id) return;
    if (id === state.currentServer && state.S) {
      if (to) go(to);
      return;
    }
    state.currentServer = id;
    store.set('mcp_server', id);
    state.ui.palettePreview = null;
    state.ui.filePath = '';
    state.ui.files = null;
    state.ui.playerFilter = 'all';
    state.ui.playerQuery = '';
    state.ui.chart = { metric: 'cpu', range: '1h' };
    resetAssistant();
    closePopover();
    try {
      await loadCurrentServer();
    } catch (err) {
      showToast(err.message, 'error');
      return;
    }
    connectSSE();
    const target = to || (state.page === 'admin' ? 'overview' : state.page);
    seedAssistantIfNeeded();
    if (target !== state.page) {
      go(target);
    } else {
      renderPage();
      window.scrollTo(0, 0);
    }
    showToast(`已切换到 ${server().name}`, 'success', 1800);
  }

  /* ----------------------------- 命令面板 ----------------------------- */

  const PAGE_ICONS = {
    overview: 'layout-dashboard', console: 'terminal', players: 'users-round', files: 'folder-open',
    backups: 'archive', schedules: 'calendar-clock', network: 'network', startup: 'rocket',
    settings: 'settings', admin: 'server-cog',
  };

  function paletteItems() {
    const s = server();
    const items = [];
    Object.keys(PAGE_META).forEach((p) => {
      items.push({
        id: `page:${p}`, group: '页面', icon: PAGE_ICONS[p], label: PAGE_META[p].title, meta: PAGE_META[p].subtitle, run: () => go(p),
      });
    });
    if (s) {
      items.push({
        id: 'copy:address', group: '服务器操作', icon: 'copy', label: '复制服务器连接地址', meta: serverAddress(s), run: () => copyText(serverAddress(s), '已复制服务器地址'),
      });
      if (s.runtime.state === 'offline') {
        items.push({ id: 'power:start', group: '服务器操作', icon: 'play', label: '启动服务器', meta: s.name, run: () => handlePower('start') });
      } else if (s.runtime.state === 'running') {
        items.push({ id: 'power:restart', group: '服务器操作', icon: 'rotate-cw', label: '重启服务器', meta: '平滑保存并重启', run: () => handlePower('restart') });
        items.push({ id: 'power:stop', group: '服务器操作', icon: 'square', label: '停止服务器', meta: '保存世界并断开玩家', run: () => handlePower('stop') });
        items.push({ id: 'cmd:save', group: '服务器操作', icon: 'save', label: '执行 save-all', meta: '立即保存世界', run: () => { sendConsoleCommand('save-all'); showToast('已发送 save-all', 'info'); } });
      }
      items.push({ id: 'backup:new', group: '服务器操作', icon: 'archive', label: '立即创建备份', meta: '打包当前世界与配置', run: () => openBackupModal() });
    }
    (state.boot?.servers || []).filter((x) => x.id !== state.currentServer).forEach((x) => {
      items.push({
        id: `switch:${x.id}`, group: '切换服务器', icon: 'server', label: x.name, meta: `${x.software} ${x.version} · ${x.playersOnline}/${x.maxPlayers} 在线`, run: () => switchServer(x.id),
      });
    });
    items.push({ id: 'lock:panel', group: '其他', icon: 'lock', label: '锁定面板', meta: '进入柔光玻璃锁屏', run: () => openLockScreen({ mode: 'unlock' }) });
    return items;
  }

  function openCommandPalette() {
    closePopover();
    let allItems = paletteItems();
    let filtered = allItems;
    let selected = 0;
    const { modal, close } = openModal({
      className: 'modal-palette',
      dismissible: true,
      html: `
        <div class="palette-search">
          ${icon('search', 'icon-18')}
          <input id="palette-input" type="text" placeholder="搜索页面、服务器或操作…" autocomplete="off" spellcheck="false">
          <kbd>ESC</kbd>
        </div>
        <div class="palette-list" id="palette-list"></div>
        <div class="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>↵</kbd> 执行</span><span>Luna 快捷指令</span></div>`,
      onMount: (m) => {
        const input = $('#palette-input', m);
        const list = $('#palette-list', m);
        const paint = () => {
          if (!filtered.length) {
            list.innerHTML = `<div class="palette-empty">${icon('search')}<span>没有找到匹配的页面或操作</span></div>`;
            return;
          }
          let html = '';
          let lastGroup = null;
          let idx = -1;
          filtered.forEach((item) => {
            if (item.group !== lastGroup) {
              html += `<div class="pal-group">${esc(item.group)}</div>`;
              lastGroup = item.group;
            }
            idx += 1;
            html += `
              <button class="pal-item ${idx === selected ? 'selected' : ''}" type="button" data-pal-index="${idx}">
                <span class="pal-ico">${icon(item.icon)}</span>
                <span class="pal-main"><strong>${esc(item.label)}</strong><small>${esc(item.meta)}</small></span>
                ${idx === selected ? `<span class="pal-enter">${icon('corner-down-left', 'icon-16')}</span>` : ''}
              </button>`;
          });
          list.innerHTML = html;
          const sel = $('.pal-item.selected', list);
          if (sel) sel.scrollIntoView({ block: 'nearest' });
        };
        const filter = () => {
          const q = input.value.trim().toLowerCase();
          filtered = !q ? allItems : allItems.filter((it) => `${it.group} ${it.label} ${it.meta}`.toLowerCase().includes(q));
          selected = 0;
          paint();
        };
        const run = (i) => {
          const item = filtered[i];
          if (!item) return;
          close();
          setTimeout(() => item.run(), 40);
        };
        input.addEventListener('input', filter);
        input.addEventListener('keydown', (ev) => {
          if (ev.key === 'ArrowDown') { ev.preventDefault(); selected = (selected + 1) % Math.max(1, filtered.length); paint(); }
          else if (ev.key === 'ArrowUp') { ev.preventDefault(); selected = (selected - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length); paint(); }
          else if (ev.key === 'Enter') { ev.preventDefault(); run(selected); }
          else if (ev.key === 'Escape') { ev.preventDefault(); close(); }
        });
        list.addEventListener('click', (ev) => {
          const btn = ev.target.closest('[data-pal-index]');
          if (btn) run(Number(btn.dataset.palIndex));
        });
        list.addEventListener('pointermove', (ev) => {
          const btn = ev.target.closest('[data-pal-index]');
          if (btn && Number(btn.dataset.palIndex) !== selected) {
            selected = Number(btn.dataset.palIndex);
            paint();
          }
        });
        paint();
        setTimeout(() => input.focus(), 60);
      },
    });
    void modal; void close;
  }

  /* ----------------------------- 通知与用户菜单 ----------------------------- */

  function openBellPopover(anchor) {
    const acts = state.S?.activities || [];
    state.ui.notificationsRead = true;
    updateUnreadDot();
    const html = `
      <div class="pop-head">
        <strong>通知</strong>
        <button class="pop-text-btn" type="button" data-read-all>全部已读</button>
      </div>
      <div class="notify-list">
        ${acts.length ? acts.slice(0, 6).map((a) => `
          <button class="notify-item" type="button" data-open-activity>
            <span class="act-ico tint-${activityTint(a.type)}">${icon(activityIcon(a.type))}</span>
            <span class="notify-main">
              <strong>${esc(a.text)}</strong>
              <small>${esc(a.actor)} · ${esc(relTime(a.ts))}</small>
            </span>
          </button>`).join('') : `<div class="empty-mini">${icon('bell')}<span>暂时没有新通知</span></div>`}
      </div>
      <div class="pop-foot">
        <button class="pop-link" type="button" data-open-activity>
          ${icon('history', 'icon-16')}<span>查看全部服务器动态</span>${icon('arrow-right', 'icon-16')}
        </button>
      </div>`;
    const { panel, close } = openPopover(anchor, {
      html, width: 360, align: 'end', className: 'notify-pop', sheetMobile: true,
    });
    panel.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-read-all]')) {
        showToast('已将全部通知标为已读', 'success', 1800);
        close();
        return;
      }
      if (ev.target.closest('[data-open-activity]')) {
        close();
        openActivityModal();
      }
    });
  }

  function openUserMenu(anchor) {
    const u = state.user;
    if (!u) return;
    const html = `
      <div class="user-pop-head">
        <span class="avatar avatar-user avatar-lg">${esc(u.initials || '林')}</span>
        <div><strong>${esc(u.name)}</strong><small>${esc(u.email)}</small><span class="role-badge">${esc(u.roleLabel || '超级管理员')}</span></div>
      </div>
      <div class="pop-menu">
        <button class="pop-menu-item" type="button" data-user-action="settings">${icon('settings', 'icon-18')}<span>账户与服务器设置</span>${icon('chevron-right', 'icon-14')}</button>
        <button class="pop-menu-item" type="button" data-user-action="admin">${icon('server-cog', 'icon-18')}<span>管理后台</span>${icon('chevron-right', 'icon-14')}</button>
        <button class="pop-menu-item" type="button" data-user-action="lock">${icon('lock', 'icon-18')}<span>锁定面板</span><kbd>L</kbd></button>
        <div class="pop-divider"></div>
        <button class="pop-menu-item danger" type="button" data-user-action="logout">${icon('log-out', 'icon-18')}<span>退出登录</span></button>
      </div>`;
    const { panel, close } = openPopover(anchor, {
      html, width: 288, align: 'end', className: 'user-pop',
    });
    panel.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-user-action]');
      if (!btn) return;
      const action = btn.dataset.userAction;
      close();
      if (action === 'settings') go('settings');
      else if (action === 'admin') go('admin');
      else if (action === 'lock') openLockScreen({ mode: 'unlock' });
      else if (action === 'logout') {
        try { await api('/api/auth/logout', { method: 'POST' }); } catch (err) { /* noop */ }
        state.user = null;
        showToast('已退出登录', 'info', 1800);
        setTimeout(() => location.reload(), 500);
      }
    });
  }

  function openActivityModal() {
    const acts = state.S?.activities || [];
    const listHtml = acts.length
      ? `<div class="activity-timeline">${acts.slice(0, 60).map((a) => `
          <div class="timeline-row">
            <span class="act-ico tint-${activityTint(a.type)}">${icon(activityIcon(a.type))}</span>
            <div class="timeline-main">
              <div class="timeline-top"><strong>${esc(a.text)}</strong><span>${esc(relTime(a.ts))}</span></div>
              ${a.detail ? `<p>${esc(a.detail)}</p>` : ''}
              <small>${esc(a.actor)} · ${esc(fmtDate(a.ts, true, true))}</small>
            </div>
          </div>`).join('')}</div>`
      : `<div class="empty-state">${icon('history')}<h4>还没有动态</h4><p>服务器的操作记录会出现在这里。</p></div>`;
    openModal({
      className: 'modal-md',
      dismissible: true,
      html: `
        <div class="modal-head">
          <div><h3>服务器动态</h3><p>${esc(server()?.name || '')} 的全部操作与系统事件</p></div>
          <button class="icon-btn ghost-btn" type="button" data-modal-close aria-label="关闭">${icon('x')}</button>
        </div>
        <div class="modal-body scroll-body">${listHtml}</div>`,
    });
  }

  /* ----------------------------- 锁屏 / 登录 / 初始化引导 ----------------------------- */

  function updateLockClock() {
    const now = new Date();
    const clock = $('#lock-clock');
    const date = $('#lock-date');
    if (clock) clock.textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    if (date) {
      const week = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][now.getDay()];
      date.textContent = `${now.getMonth() + 1}月${now.getDate()}日 ${week}`;
    }
  }

  function lockEyeBtn() {
    return `<button type="button" class="lock-eye" id="lock-eye" aria-label="显示或隐藏密码"><svg class="icon icon-18"><use href="/assets/lucide.svg#eye"></use></svg></button>`;
  }

  function renderLockBody(mode) {
    const body = $('#lock-body');
    if (!body) return;
    const me = state.user;
    if (mode === 'setup') {
      body.innerHTML = `
        <span class="lock-avatar avatar-user">${icon('shield-user', 'icon-24')}</span>
        <h2>创建超级管理员</h2>
        <p class="lock-sub">首次使用面板，请先创建超级管理员账号</p>
        <form id="lock-form" novalidate>
          <label class="lock-input">
            <svg class="icon icon-18"><use href="/assets/lucide.svg#user-round"></use></svg>
            <input type="text" id="lock-name" placeholder="显示名称（2–16 个字符）" autocomplete="nickname" maxlength="16">
          </label>
          <label class="lock-input">
            <svg class="icon icon-18"><use href="/assets/lucide.svg#mail"></use></svg>
            <input type="email" id="lock-email" placeholder="邮箱地址" autocomplete="username">
          </label>
          <label class="lock-input">
            <svg class="icon icon-18"><use href="/assets/lucide.svg#lock"></use></svg>
            <input type="password" id="lock-password" placeholder="密码（至少 8 位）" autocomplete="new-password">
            ${lockEyeBtn()}
          </label>
          <label class="lock-input">
            <svg class="icon icon-18"><use href="/assets/lucide.svg#lock-keyhole"></use></svg>
            <input type="password" id="lock-password2" placeholder="确认密码" autocomplete="new-password">
          </label>
          <p class="lock-error" id="lock-error" role="alert"></p>
          <button class="btn btn-accent lock-submit" type="submit">创建账号并进入面板</button>
        </form>
        <p class="lock-hint">超级管理员拥有面板全部权限，可创建与管理其他成员账号</p>`;
      return;
    }
    if (mode === 'unlock' && me) {
      body.innerHTML = `
        <span class="lock-avatar avatar-user">${esc(me.initials || me.name?.slice(0, 1) || '管')}</span>
        <h2>${esc(me.name || '管理员')}</h2>
        <p class="lock-sub">${esc(me.email || '')} · ${esc(me.roleLabel || '超级管理员')}</p>
        <form id="lock-form" novalidate>
          <label class="lock-input">
            <svg class="icon icon-18"><use href="/assets/lucide.svg#key-round"></use></svg>
            <input type="password" id="lock-password" placeholder="输入账号密码以解锁" autocomplete="current-password">
            ${lockEyeBtn()}
          </label>
          <p class="lock-error" id="lock-error" role="alert"></p>
          <button class="btn btn-accent lock-submit" type="submit">解锁面板</button>
        </form>
        <p class="lock-hint"><button type="button" id="lock-switch-logout">使用其他账号登录</button></p>`;
      return;
    }
    body.innerHTML = `
      <span class="lock-avatar avatar-user">${icon('shield-user', 'icon-24')}</span>
      <h2>登录面板</h2>
      <p class="lock-sub">Luna Raly面板 · Minecraft 服务器管理</p>
      <form id="lock-form" novalidate>
        <label class="lock-input">
          <svg class="icon icon-18"><use href="/assets/lucide.svg#mail"></use></svg>
          <input type="email" id="lock-email" placeholder="邮箱地址" autocomplete="username">
        </label>
        <label class="lock-input">
          <svg class="icon icon-18"><use href="/assets/lucide.svg#lock"></use></svg>
          <input type="password" id="lock-password" placeholder="密码" autocomplete="current-password">
          ${lockEyeBtn()}
        </label>
        <p class="lock-error" id="lock-error" role="alert"></p>
        <button class="btn btn-accent lock-submit" type="submit">登录面板</button>
      </form>`;
  }

  async function openLockScreen({ mode, logout = false } = {}) {
    closePopover();
    state.lock.open = true;
    const el = $('#lock-screen');
    if (!el) return;
    el.hidden = false;
    el.dataset.logout = logout ? '1' : '0';
    let m = mode;
    if (!m) {
      try {
        const st = await api('/api/setup/status');
        m = st.hasAdmin ? 'login' : 'setup';
      } catch (err) {
        m = 'login';
      }
    }
    el.dataset.mode = m;
    renderLockBody(m);
    const err = $('#lock-error'); if (err) err.textContent = '';
    updateLockClock();
    if (state.lock.timer) clearInterval(state.lock.timer);
    state.lock.timer = setInterval(updateLockClock, 1000);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      const first = $('#lock-name') || $('#lock-email') || $('#lock-password');
      if (first) first.focus();
    }, 260);
  }

  function closeLockScreen() {
    const el = $('#lock-screen');
    if (!el) return;
    state.lock.open = false;
    el.classList.remove('show');
    if (state.lock.timer) { clearInterval(state.lock.timer); state.lock.timer = null; }
    setTimeout(() => { if (!state.lock.open) el.hidden = true; }, 420);
  }

  async function submitLockForm(ev) {
    if (ev) ev.preventDefault();
    const screen = $('#lock-screen');
    const mode = screen?.dataset.mode || 'login';
    const errEl = $('#lock-error');
    const card = $('#lock-card');
    const fail = (msg) => {
      if (errEl) errEl.textContent = msg;
      if (card) { card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); }
    };
    try {
      if (mode === 'setup') {
        const name = $('#lock-name')?.value.trim() || '';
        const email = $('#lock-email')?.value.trim() || '';
        const p1 = $('#lock-password')?.value || '';
        const p2 = $('#lock-password2')?.value || '';
        if (!name || !email) throw new Error('请填写显示名称与邮箱地址');
        if (p1.length < 8) throw new Error('密码长度需为 8–72 个字符');
        if (p1 !== p2) throw new Error('两次输入的密码不一致');
        const data = await api('/api/setup/admin', { method: 'POST', body: { name, email, password: p1 } });
        state.user = data.user || null;
        closeLockScreen();
        showToast(`欢迎，${data.user?.name || '管理员'}！超级管理员账号已创建`, 'success', 2800);
        setTimeout(() => location.reload(), 900);
        return;
      }
      const email = (mode === 'unlock' && state.user?.email) ? state.user.email : ($('#lock-email')?.value.trim() || '');
      const pwd = $('#lock-password');
      const value = pwd ? pwd.value : '';
      if (!email) throw new Error('请输入邮箱地址');
      if (!value) throw new Error('请输入密码');
      const data = await api('/api/auth/login', { method: 'POST', body: { email, password: value } });
      state.user = data.user || state.user;
      closeLockScreen();
      const logout = screen?.dataset.logout === '1';
      showToast(logout ? `欢迎回来，${data.user?.name || '管理员'}` : '面板已解锁', 'success', 2200);
      if (pwd) pwd.value = '';
      if (mode === 'login') setTimeout(() => location.reload(), 700);
    } catch (err) {
      fail(err.message || '操作失败，请重试');
      const pwd = $('#lock-password');
      if (pwd && err.status === 401) pwd.select();
    }
  }

  /* ----------------------------- 小月助手 ----------------------------- */

  const ASSISTANT_SUGGESTIONS = ['分析服务器状态', '现在谁在线？', '帮我备份世界', 'TPS 怎么提升？'];

  function seedAssistantIfNeeded() {
    if (state.assistant.seeded) return;
    const s = server();
    if (!s) return;
    state.assistant.seeded = true;
    state.assistant.messages = [{
      role: 'assistant',
      text: `你好，我是小月，${s.name} 的智能助手。\n\n我可以帮你查看性能、管理玩家、创建备份，也能直接执行指令或重启服务器。今天想先看点什么？`,
      actions: [
        { label: '分析服务器状态', kind: 'ask', value: '分析服务器状态' },
        { label: '立即创建备份', kind: 'backup' },
      ],
      at: Date.now(),
    }];
  }

  function resetAssistant() {
    state.assistant.seeded = false;
    state.assistant.messages = [];
    state.assistant.busy = false;
    seedAssistantIfNeeded();
    if (state.assistant.open) renderAssistant();
  }

  function toggleAssistant(force) {
    const open = typeof force === 'boolean' ? force : !state.assistant.open;
    state.assistant.open = open;
    const panel = $('#assistant-panel');
    const orb = $('#assistant-orb');
    if (!panel) return;
    if (open) {
      seedAssistantIfNeeded();
      panel.hidden = false;
      renderAssistant();
      requestAnimationFrame(() => panel.classList.add('show'));
      if (orb) orb.classList.add('active');
      setTimeout(() => { const input = $('#assistant-input'); if (input) input.focus(); }, 220);
    } else {
      panel.classList.remove('show');
      if (orb) orb.classList.remove('active');
      setTimeout(() => { if (!state.assistant.open) panel.hidden = true; }, 260);
    }
  }

  function assistantTextHtml(text) {
    return esc(String(text || '')).replace(/\n/g, '<br>');
  }

  function renderAssistant() {
    const body = $('#assistant-body');
    const suggest = $('#assistant-suggest');
    if (!body) return;
    const msgs = state.assistant.messages;
    body.innerHTML = msgs.map((m) => {
      if (m.role === 'user') {
        return `<div class="as-row user"><div class="as-bubble user">${assistantTextHtml(m.text)}</div></div>`;
      }
      const actions = (m.actions || []).length ? `
        <div class="as-actions">
          ${m.actions.map((a) => `<button class="as-action" type="button" data-as-action data-kind="${esc(a.kind)}" data-value="${esc(a.value || '')}" data-confirm="${a.confirm ? '1' : '0'}">${esc(a.label)}${icon(a.kind === 'ask' ? 'arrow-right' : 'arrow-up-right', 'icon-14')}</button>`).join('')}
        </div>` : '';
      return `
        <div class="as-row assistant">
          <span class="as-avatar">${icon('sparkles', 'icon-14')}</span>
          <div class="as-bubble-wrap"><div class="as-bubble assistant">${assistantTextHtml(m.text)}</div>${actions}</div>
        </div>`;
    }).join('') + (state.assistant.busy ? `
      <div class="as-row assistant">
        <span class="as-avatar">${icon('sparkles', 'icon-14')}</span>
        <div class="as-typing"><i></i><i></i><i></i></div>
      </div>` : '');
    if (suggest) {
      suggest.innerHTML = ASSISTANT_SUGGESTIONS.map((s) => `<button class="as-chip" type="button" data-as-chip="${esc(s)}">${esc(s)}</button>`).join('');
    }
    body.scrollTop = body.scrollHeight;
  }

  async function askAssistant(text) {
    const msg = String(text || '').trim();
    if (!msg || state.assistant.busy) return;
    seedAssistantIfNeeded();
    state.assistant.messages.push({ role: 'user', text: msg, at: Date.now() });
    state.assistant.busy = true;
    renderAssistant();
    const input = $('#assistant-input');
    if (input) input.value = '';
    try {
      const res = await api('/api/assistant', { method: 'POST', body: { serverId: state.currentServer, message: msg } });
      state.assistant.messages.push({
        role: 'assistant', text: res.reply, actions: res.actions || [], at: Date.now(),
      });
    } catch (err) {
      state.assistant.messages.push({
        role: 'assistant', text: `抱歉，我刚刚走神了：${err.message}。请稍后再试一次。`, at: Date.now(),
      });
    }
    state.assistant.busy = false;
    renderAssistant();
  }

  async function quickCreateBackup() {
    if (!server()) return;
    if (state.backupCreating) { showToast('正在创建备份，请稍候', 'info'); return; }
    state.backupCreating = true;
    try {
      await api(apiServer('/backups'), { method: 'POST', body: {} });
      showToast('已开始创建备份，完成后会通知你', 'success');
      if (state.page === 'backups') refreshBackupsView();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.backupCreating = false;
    }
  }

  async function handleAssistantAction(btn) {
    const kind = btn.dataset.kind;
    const value = btn.dataset.value || '';
    const needConfirm = btn.dataset.confirm === '1';
    if (kind === 'ask') {
      askAssistant(value);
      return;
    }
    if (kind === 'navigate') {
      toggleAssistant(false);
      go(value);
      return;
    }
    if (kind === 'command') {
      toggleAssistant(false);
      const ok = await sendConsoleCommand(value);
      if (ok) {
        showToast(`已执行指令：${value}`, 'success', 2200);
        go('console');
      }
      return;
    }
    if (kind === 'backup') {
      toggleAssistant(false);
      await quickCreateBackup();
      if (state.page === 'backups') refreshBackupsView();
      return;
    }
    if (kind === 'power') {
      if (needConfirm) {
        const s = server();
        const titles = { start: '启动服务器？', restart: '重启服务器？', stop: '停止服务器？' };
        const descs = {
          start: `将启动 ${s.name}，玩家可以在启动完成后连接。`,
          restart: `将平滑重启 ${s.name}，在线玩家会短暂断开。`,
          stop: `将保存世界并停止 ${s.name}${(s.runtime.playersOnline || []).length ? `，${s.runtime.playersOnline.length} 位在线玩家会被断开` : ''}。`,
        };
        const res = await confirmDialog({
          title: titles[value] || '确认操作', message: descs[value] || '', confirmText: titles[value]?.replace('？', '') || '确认',
          iconName: value === 'stop' ? 'square' : value === 'restart' ? 'rotate-cw' : 'play', danger: value === 'stop',
        });
        if (!res.ok) return;
      }
      toggleAssistant(false);
      handlePower(value, { skipConfirm: true });
    }
  }
  /* ============================================================
   * 概览
   * ============================================================ */

  const GAUGE_C = 2 * Math.PI * 42;

  function uptimePhrase(s) {
    if (!s) return '';
    const r = s.runtime;
    if (r.state === 'running' && r.startedAt) {
      return `已运行 ${fmtDuration((Date.now() - new Date(r.startedAt).getTime()) / 1000)}`;
    }
    if (r.state === 'offline') return '当前已停止';
    return '状态切换中…';
  }

  function uptimeShort(s) {
    if (!s) return '—';
    const r = s.runtime;
    if (r.state === 'running' && r.startedAt) return fmtDuration((Date.now() - new Date(r.startedAt).getTime()) / 1000);
    if (r.state === 'offline') return '已停止';
    return '切换中…';
  }

  function islandSvg() {
    return `
      <svg class="island-svg" viewBox="0 0 380 330" role="img" aria-label="漂浮的 Minecraft 草地岛屿">
        <defs>
          <radialGradient id="isl-sun" cx="50%" cy="50%" r="50%">
            <stop offset="0" stop-color="#fff8e8" stop-opacity=".96"/>
            <stop offset=".5" stop-color="#ffe1ab" stop-opacity=".58"/>
            <stop offset="1" stop-color="#ffd08a" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="isl-top" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#aade7e"/><stop offset="1" stop-color="#66aa55"/>
          </linearGradient>
          <linearGradient id="isl-left" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#a16f43"/><stop offset="1" stop-color="#7e5431"/>
          </linearGradient>
          <linearGradient id="isl-right" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#895b37"/><stop offset="1" stop-color="#5f3e25"/>
          </linearGradient>
          <linearGradient id="isl-water" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#9fe0f5"/><stop offset="1" stop-color="#3f8fc9"/>
          </linearGradient>
          <linearGradient id="isl-leaf" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#9ad476"/><stop offset="1" stop-color="#5fa653"/>
          </linearGradient>
          <filter id="isl-blur" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="9"/>
          </filter>
        </defs>
        <circle cx="246" cy="140" r="122" fill="url(#isl-sun)"/>
        <g class="isl-cloud isl-cloud-a" fill="#fff" opacity=".64">
          <rect x="40" y="52" width="76" height="20" rx="10"/><rect x="60" y="41" width="44" height="22" rx="11"/>
        </g>
        <g class="isl-cloud isl-cloud-b" fill="#fff" opacity=".48">
          <rect x="276" y="86" width="58" height="16" rx="8"/><rect x="292" y="77" width="32" height="16" rx="8"/>
        </g>
        <g fill="#fff">
          <path class="isl-spark s1" d="M78 126l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" opacity=".82"/>
          <path class="isl-spark s2" d="M316 74l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" opacity=".6"/>
          <circle cx="322" cy="226" r="3" opacity=".5"/>
        </g>
        <ellipse cx="204" cy="290" rx="92" ry="13" fill="#3b2a1a" opacity=".2" filter="url(#isl-blur)"/>
        <g class="isl-float-cube">
          <path d="M62 222l20 10-20 10-20-10z" fill="#9bd673"/>
          <path d="M42 232l20 10v18l-20-10z" fill="#855a37"/>
          <path d="M82 232l-20 10v18l20-10z" fill="#684326"/>
        </g>
        <g class="isl-float-cube two">
          <path d="M330 184l14 7-14 7-14-7z" fill="#a6dc7b"/>
          <path d="M316 191l14 7v13l-14-7z" fill="#855a37"/>
          <path d="M344 191l-14 7v13l14-7z" fill="#684326"/>
        </g>
        <g>
          <path d="M100 116 200 168 200 232 100 180Z" fill="url(#isl-left)"/>
          <path d="M200 168 300 116 300 180 200 232Z" fill="url(#isl-right)"/>
          <path d="M122 146l14 7v11l-14-7z" fill="#8f6038" opacity=".62"/>
          <path d="M160 177l14 7v10l-14-7z" fill="#bb8552" opacity=".5"/>
          <path d="M134 178l8 4v13l-8-4z" fill="#5d3b22" opacity=".5"/>
          <path d="M174 202l10 5v11l-10-5z" fill="#c2b09d" opacity=".7"/>
          <path d="M108 156l10 5v9l-10-5z" fill="#74492a" opacity=".55"/>
          <path d="M254 176l18-9v12l-18 9z" fill="#6c4a2f" opacity=".62"/>
          <path d="M226 203l14-7v12l-14 7z" fill="#a06d45" opacity=".5"/>
          <path d="M282 161l10-5v11l-10 5z" fill="#4b3220" opacity=".55"/>
          <path d="M272 195l10-5v9l-10 5z" fill="#c2b09d" opacity=".6"/>
          <path d="M246 163l14-7v54c0 7-5 11-9 8-3-2-5-6-5-12z" fill="url(#isl-water)"/>
          <path d="M250 164l4-2v51c0 3-2 4-4 2z" fill="#fff" opacity=".36"/>
          <ellipse cx="253" cy="214" rx="13" ry="4" fill="#fff" opacity=".42"/>
          <path d="M100 116 200 168 200 187 100 135Z" fill="#73b058"/>
          <path d="M200 168 300 116 300 135 200 187Z" fill="#5e9d4b"/>
          <path d="M200 64 300 116 200 168 100 116Z" fill="url(#isl-top)"/>
          <path d="M174 104l14 7-14 7-14-7z" fill="#b9e690" opacity=".55"/>
          <path d="M234 128l13 7-13 7-13-7z" fill="#5b9a4b" opacity=".5"/>
          <path d="M212 86l11 6-11 6-11-6z" fill="#8fcd6f" opacity=".55"/>
          <path d="M124 112l10 5-10 5-10-5z" fill="#c6ec9f" opacity=".5"/>
          <path d="M268 130l12 6-12 6-12-6z" fill="#5b9a4b" opacity=".35"/>
          <circle cx="228" cy="148" r="2.6" fill="#ffe08a"/><circle cx="220" cy="143" r="2" fill="#ffb7c9"/>
          <circle cx="116" cy="108" r="2" fill="#ffe08a"/><circle cx="124" cy="132" r="2" fill="#ffd0dc"/>
          <path d="M148 82l5 2v28l-5-2z" fill="#6f4829"/><path d="M153 84l5-2v28l-5 2z" fill="#8a5a34"/>
          <path d="M120 60 152 76 152 94 120 78Z" fill="#4b8f49"/>
          <path d="M184 60 152 76 152 94 184 78Z" fill="#3a753c"/>
          <path d="M152 42 184 60 152 78 120 60Z" fill="url(#isl-leaf)"/>
          <path d="M128 36 152 48 152 63 128 51Z" fill="#5fa653"/>
          <path d="M176 36 152 48 152 63 176 51Z" fill="#4a8b45"/>
          <path d="M152 18 176 36 152 50 128 36Z" fill="#9ad476"/>
          <path d="M141 34l11 6-11 6-11-6z" fill="#fff" opacity=".13"/>
          <path d="M150 26l11 5-11 6-11-6z" fill="#fff" opacity=".16"/>
        </g>
        <g class="isl-cloud isl-cloud-c" fill="#fff" opacity=".42">
          <rect x="270" y="266" width="72" height="18" rx="9"/><rect x="288" y="255" width="40" height="20" rx="10"/>
        </g>
      </svg>`;
  }

  function gaugeHtml(key, value, pct, subText, label) {
    const dash = clamp(pct, 0, 100) * GAUGE_C / 100;
    return `
      <div class="gauge" data-gauge="${key}">
        <div class="gauge-ring">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle class="gauge-track" cx="50" cy="50" r="42"/>
            <circle class="gauge-val" data-gauge-arc="${key}" cx="50" cy="50" r="42" style="stroke:url(#gauge-${key})" stroke-dasharray="${dash.toFixed(1)} ${GAUGE_C.toFixed(1)}"/>
          </svg>
          <div class="gauge-center"><b data-live="${key}-num">${value}</b><small>%</small></div>
        </div>
        <strong class="gauge-name">${label}</strong>
        <small class="gauge-sub" data-live="${key}-sub">${esc(subText)}</small>
      </div>`;
  }

  function heroOnlineChipHtml(s) {
    const online = s.players.filter((p) => p.online && !p.banned);
    const count = online.length;
    if (!count) {
      return `<span class="chip-ico">${icon('moon')}</span><div><strong>${s.runtime.state === 'running' ? '等待冒险者加入' : '服务器已停止'}</strong><small>${s.runtime.state === 'running' ? '世界已准备好' : '启动后即可加入'}</small></div>`;
    }
    return `
      <span class="chip-avatars">${online.slice(0, 3).map((p) => `<span class="chip-face">${faceHtml(p.name)}</span>`).join('')}</span>
      <div><strong>${count} 位冒险者在线</strong><small>${s.runtime.state === 'running' ? '世界正在热闹进行中' : '等待服务器启动'}</small></div>`;
  }

  function overviewPlayersBodyHtml() {
    const s = server();
    const online = s.players.filter((p) => p.online && !p.banned);
    const list = online.slice(0, 5);
    return `
      <div class="card-head">
        <div><h3 class="card-title">在线玩家</h3><p class="card-sub">${online.length ? `${online.length} 位冒险者正在世界里` : '服务器里暂时很安静'}</p></div>
        <button class="text-link" type="button" data-page="players">全部 ${online.length} 人${icon('arrow-right', 'icon-14')}</button>
      </div>
      <div class="ov-player-list">
        ${list.length ? list.map((p) => `
          <button class="ov-player" type="button" data-player-open="${esc(p.name)}">
            <span class="p-avatar sm">${faceHtml(p.name)}</span>
            <span class="ovp-main"><strong>${esc(p.name)}</strong><small>${p.op ? '管理员' : '冒险者'} · ${esc(p.gamemode)}模式</small></span>
            <span class="ping-chip ${playerPingClass(p.ping)}"><i></i>${p.ping} ms</span>
          </button>`).join('') : `<div class="empty-mini">${icon('users-round')}<span>没有玩家在线，稍后再来看看</span></div>`}
      </div>
      <div class="ov-player-foot">
        <span>最多可容纳 ${s.maxPlayers} 人</span>
        <button class="btn btn-soft btn-sm" type="button" data-page="players">${icon('users-round', 'icon-16')}管理玩家</button>
      </div>`;
  }

  function overviewPageHtml() {
    const s = server();
    const r = s.runtime;
    const node = state.S?.node;
    const st = s.players.filter((p) => p.online && !p.banned);
    const memPct = pctOf(r.usage.memoryMb, s.limits.memoryMb);
    const diskPct = pctOf(r.usage.diskMb, s.limits.diskMb);
    const cpuPct = clamp(r.usage.cpu, 0, 100);
    const tps = r.state === 'running' ? r.tps : 0;
    const javaVar = s.startup.variables.find((v) => v.key === 'JAVA_VERSION')?.value || '21';
    const domain = s.domain || 'play.lunarly.cn';
    const addr = serverAddress(s);
    const onlineCount = st.length;

    return `
      <section class="hero card spot">
        <div class="hero-glow"></div>
        <div class="hero-main">
          <div class="hero-badges">
            ${statePill(s)}
            <span class="glass-tag">${icon('box', 'icon-14')}${esc(s.software)} ${esc(s.version)}</span>
            <span class="glass-tag">${icon('coffee', 'icon-14')}Java ${esc(javaVar)}</span>
            <span class="glass-tag hide-sm">${icon('server', 'icon-14')}${esc(node?.name || '未分配')}</span>
          </div>
          <h2 class="hero-title">${esc(s.name)}</h2>
          <p class="hero-desc">${esc(s.description)}</p>
          <button class="address-pill" type="button" data-copy="${esc(addr)}" title="复制连接地址">
            <span class="addr-label">连接地址</span>
            <strong>${esc(domain)}</strong><span class="addr-port">:${s.primaryPort}</span>
            ${icon('copy', 'icon-16')}
          </button>
          <div class="hero-actions">
            <button class="btn btn-dark" type="button" data-page="console">${icon('terminal')}<span>打开控制台</span></button>
            <span class="hero-power" data-power-zone="hero">${powerButtonsHtml(s, 'hero')}</span>
          </div>
          <div class="hero-meta">
            <span>${icon('clock', 'icon-15')}<span data-uptime-phrase>${esc(uptimePhrase(s))}</span></span>
            <i class="meta-sep"></i>
            <span>${icon('users-round', 'icon-15')}<span id="hero-online-text">${onlineCount} / ${s.maxPlayers} 位冒险者在线</span></span>
          </div>
        </div>
        <div class="hero-visual" aria-hidden="true">
          <div class="hero-orb"></div>
          ${islandSvg()}
          <div class="hero-float-chip chip-players" id="hero-online-chip">${heroOnlineChipHtml(s)}</div>
          <div class="hero-float-chip chip-tps">
            <span class="chip-k">TPS</span><strong data-live="hero-tps">${tps ? tps.toFixed(2) : '—'}</strong><i class="${tps >= 19.5 ? 'ok' : tps > 0 ? 'warn' : 'off'}"></i>
          </div>
        </div>
      </section>

      <div class="bento">
        <section class="card chart-card span-8 spot">
          <div class="card-head">
            <div>
              <h3 class="card-title">实时性能</h3>
              <p class="card-sub">每 3 秒采样一次，悬停可查看任意时刻</p>
            </div>
            <div class="segmented" id="chart-range-group" role="group" aria-label="时间范围">
              ${[['1h', '1 小时'], ['6h', '6 小时'], ['24h', '24 小时']].map(([k, label]) => `<button class="seg-btn ${state.ui.chart.range === k ? 'active' : ''}" type="button" data-chart-range="${k}">${label}</button>`).join('')}
            </div>
          </div>
          <div class="chart-toolbar">
            <div class="chart-metrics" id="chart-metric-group" role="group" aria-label="指标">
              ${Object.entries(CHART_METRICS).map(([k, cfg]) => `<button class="metric-chip ${state.ui.chart.metric === k ? 'active' : ''}" type="button" data-chart-metric="${k}"><i style="background:${cfg.color}"></i>${cfg.label}</button>`).join('')}
            </div>
            <div class="chart-summary" id="chart-summary"></div>
          </div>
          <div class="chart-wrap">
            <canvas id="perf-chart" aria-label="服务器性能趋势图"></canvas>
            <div class="chart-tip" id="chart-tip" hidden></div>
          </div>
        </section>

        <section class="card res-card span-4 spot">
          <div class="card-head">
            <div><h3 class="card-title">资源占用</h3><p class="card-sub">相对当前配额</p></div>
            <span class="node-chip">${icon('server', 'icon-14')}${esc(node?.name || '未分配')}</span>
          </div>
          <svg class="svg-defs" width="0" height="0" aria-hidden="true">
            <defs>
              <linearGradient id="gauge-cpu" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffae62"/><stop offset="1" stop-color="#ff5f2c"/></linearGradient>
              <linearGradient id="gauge-mem" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8fb4f5"/><stop offset="1" stop-color="#4f7fe0"/></linearGradient>
              <linearGradient id="gauge-disk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8bd79a"/><stop offset="1" stop-color="#3b9f68"/></linearGradient>
            </defs>
          </svg>
          <div class="gauges">
            ${gaugeHtml('cpu', Math.round(cpuPct), cpuPct, `配额 ${s.limits.cpuPercent}%`, 'CPU')}
            ${gaugeHtml('mem', Math.round(memPct), memPct, `${(r.usage.memoryMb / 1024).toFixed(2)} / ${(s.limits.memoryMb / 1024)} GB`, '内存')}
            ${gaugeHtml('disk', Math.round(diskPct), diskPct, `${fmtGb(r.usage.diskMb)} / ${fmtGb(s.limits.diskMb)}`, '磁盘')}
          </div>
          <div class="res-foot">
            <div class="res-stat"><span>${icon('activity', 'icon-14')}TPS</span><strong data-live="res-tps">${tps ? tps.toFixed(2) : '—'}</strong><small>/ 20.00</small></div>
            <div class="res-stat"><span>${icon('arrow-down-right', 'icon-14')}下行</span><strong data-live="res-rx">${r.usage.rx}</strong><small>KB/s</small></div>
            <div class="res-stat"><span>${icon('arrow-up-right', 'icon-14')}上行</span><strong data-live="res-tx">${r.usage.tx}</strong><small>KB/s</small></div>
          </div>
        </section>

        <section class="card players-card span-4 spot" id="overview-players-card">${overviewPlayersBodyHtml()}</section>

        <section class="card quick-card span-4 spot">
          <div class="card-head">
            <div><h3 class="card-title">快捷操作</h3><p class="card-sub">常用入口，一步直达</p></div>
          </div>
          <div class="quick-grid">
            <button class="quick-tile" type="button" data-quick="backup">
              <span class="qt-ico tint-amber">${icon('archive')}</span>
              <span class="qt-main"><strong>立即备份</strong><small>打包世界与配置</small></span>
              ${icon('arrow-up-right', 'qt-arrow')}
            </button>
            <button class="quick-tile" type="button" data-page="files">
              <span class="qt-ico tint-blue">${icon('folder-open')}</span>
              <span class="qt-main"><strong>文件管理</strong><small>编辑与上传配置</small></span>
              ${icon('arrow-up-right', 'qt-arrow')}
            </button>
            <button class="quick-tile" type="button" data-page="schedules">
              <span class="qt-ico tint-teal">${icon('calendar-clock')}</span>
              <span class="qt-main"><strong>计划任务</strong><small>备份、重启自动化</small></span>
              ${icon('arrow-up-right', 'qt-arrow')}
            </button>
            <button class="quick-tile" type="button" data-page="startup">
              <span class="qt-ico tint-purple">${icon('rocket')}</span>
              <span class="qt-main"><strong>启动变量</strong><small>Java 与内存参数</small></span>
              ${icon('arrow-up-right', 'qt-arrow')}
            </button>
          </div>
          <div class="quick-foot-note">${icon('sparkles', 'icon-15')}<span>小月助手可以帮你一键完成</span><button class="text-link" type="button" data-assistant-open>问问小月${icon('arrow-right', 'icon-14')}</button></div>
        </section>

        <section class="card activity-card span-4 spot">
          <div class="card-head">
            <div><h3 class="card-title">最近动态</h3><p class="card-sub">操作与系统事件</p></div>
            <button class="text-link" type="button" data-open-activity>全部${icon('arrow-right', 'icon-14')}</button>
          </div>
          <div class="activity-list" id="overview-activity-list">${renderActivityItems(state.S.activities, 4)}</div>
        </section>
      </div>`;
  }

  function updateOverviewLive() {
    if (state.page !== 'overview' || !server()) return;
    const s = server();
    const r = s.runtime;
    const setText = (sel, value) => { const el = $(sel); if (el) el.textContent = value; };
    const setArc = (key, pct) => {
      const arc = $(`[data-gauge-arc="${key}"]`);
      if (arc) arc.setAttribute('stroke-dasharray', `${(clamp(pct, 0, 100) * GAUGE_C / 100).toFixed(1)} ${GAUGE_C.toFixed(1)}`);
    };
    const cpuPct = clamp(r.usage.cpu, 0, 100);
    const memPct = pctOf(r.usage.memoryMb, s.limits.memoryMb);
    const diskPct = pctOf(r.usage.diskMb, s.limits.diskMb);
    setText('[data-live="cpu-num"]', String(Math.round(cpuPct)));
    setText('[data-live="cpu-sub"]', `配额 ${s.limits.cpuPercent}%`);
    setArc('cpu', cpuPct);
    setText('[data-live="mem-num"]', String(Math.round(memPct)));
    setText('[data-live="mem-sub"]', `${(r.usage.memoryMb / 1024).toFixed(2)} / ${(s.limits.memoryMb / 1024)} GB`);
    setArc('mem', memPct);
    setText('[data-live="disk-num"]', String(Math.round(diskPct)));
    setText('[data-live="disk-sub"]', `${fmtGb(r.usage.diskMb)} / ${fmtGb(s.limits.diskMb)}`);
    setArc('disk', diskPct);
    const tps = r.state === 'running' ? r.tps : 0;
    setText('[data-live="res-tps"]', tps ? tps.toFixed(2) : '—');
    setText('[data-live="res-rx"]', String(r.usage.rx));
    setText('[data-live="res-tx"]', String(r.usage.tx));
    setText('[data-live="hero-tps"]', tps ? tps.toFixed(2) : '—');
    const heroDot = $('.chip-tps i');
    if (heroDot) heroDot.className = tps >= 19.5 ? 'ok' : tps > 0 ? 'warn' : 'off';
    renderChartSummary();
    drawPerfChart();
  }

  function updateOverviewPlayers() {
    if (state.page !== 'overview' || !server()) return;
    const s = server();
    const card = $('#overview-players-card');
    if (card) {
      card.innerHTML = overviewPlayersBodyHtml();
      hydrateFaces(card);
    }
    const chip = $('#hero-online-chip');
    if (chip) {
      chip.innerHTML = heroOnlineChipHtml(s);
      hydrateFaces(chip);
    }
    const txt = $('#hero-online-text');
    if (txt) txt.textContent = `${s.players.filter((p) => p.online && !p.banned).length} / ${s.maxPlayers} 位冒险者在线`;
  }

  PAGE_RENDERERS.overview = overviewPageHtml;
  PAGE_BINDERS.overview = function bindOverview() {
    const metricGroup = $('#chart-metric-group');
    if (metricGroup) {
      metricGroup.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-chart-metric]');
        if (!btn) return;
        state.ui.chart.metric = btn.dataset.chartMetric;
        $$('.metric-chip', metricGroup).forEach((b) => b.classList.toggle('active', b === btn));
        state.chartHover = null;
        renderChartSummary();
        drawPerfChart();
      });
    }
    const rangeGroup = $('#chart-range-group');
    if (rangeGroup) {
      rangeGroup.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-chart-range]');
        if (!btn) return;
        state.ui.chart.range = btn.dataset.chartRange;
        $$('.seg-btn', rangeGroup).forEach((b) => b.classList.toggle('active', b === btn));
        state.chartHover = null;
        renderChartSummary();
        drawPerfChart();
      });
    }
    const canvas = $('#perf-chart');
    if (canvas) {
      canvas.addEventListener('pointermove', (ev) => {
        const geom = state.chartGeom;
        if (!geom || !geom.points?.length) return;
        const rect = canvas.getBoundingClientRect();
        const x = ev.clientX - rect.left;
        let best = 0;
        let bestDist = Infinity;
        geom.points.forEach((p, i) => {
          const d = Math.abs(p.x - x);
          if (d < bestDist) { bestDist = d; best = i; }
        });
        if (state.chartHover !== best) {
          state.chartHover = best;
          drawPerfChart();
        }
      });
      canvas.addEventListener('pointerleave', () => {
        if (state.chartHover !== null) {
          state.chartHover = null;
          drawPerfChart();
        }
      });
    }
    const backupBtn = $('[data-quick="backup"]');
    if (backupBtn) backupBtn.addEventListener('click', () => quickCreateBackup());
  };

  /* ============================================================
   * 控制台
   * ============================================================ */

  const CONSOLE_COMMANDS = [
    { cmd: 'list', desc: '查看当前在线玩家' },
    { cmd: 'tps', desc: '查看服务器 Tick 速率' },
    { cmd: 'save-all', desc: '立即保存世界与玩家数据' },
    { cmd: 'plugins', desc: '列出已安装的服务端插件' },
    { cmd: 'whitelist list', desc: '查看白名单玩家' },
    { cmd: 'say 大家好', desc: '以服务器身份发送公告' },
    { cmd: 'version', desc: '查看服务端核心版本' },
    { cmd: 'seed', desc: '查看世界种子' },
    { cmd: 'weather clear', desc: '将天气切换为晴天' },
    { cmd: 'time set day', desc: '将时间设置为白天' },
    { cmd: 'difficulty normal', desc: '设置世界难度' },
    { cmd: 'gc', desc: '建议 JVM 执行垃圾回收' },
    { cmd: 'help', desc: '查看可用指令列表' },
  ];

  const QUICK_CONSOLE_CMDS = [
    ['list', 'list', 'list'], ['tps', 'tps', 'tps'], ['save-all', 'save-all', 'save-all'],
    ['plugins', 'plugins', 'plugins'], ['whitelist list', 'whitelist list', 'whitelist list'],
    ['weather clear', 'weather clear', 'weather clear'],
  ];

  function consoleLineHtml(line) {
    const level = line.level || 'info';
    const text = esc(line.text);
    if (level === 'cmd') {
      return `<div class="log-line log-cmd"><span class="log-prompt">❯</span><span class="log-text">${text}</span></div>`;
    }
    const tags = { info: 'INFO', warn: 'WARN', error: 'ERROR', ok: 'INFO', sys: 'SYS', join: 'INFO', chat: 'CHAT' };
    return `<div class="log-line log-${esc(level)}"><span class="log-time">${fmtTime(line.ts)}</span><span class="log-tag">${tags[level] || 'INFO'}</span><span class="log-text">${text}</span></div>`;
  }

  function renderConsoleLogs() {
    const s = server();
    const body = $('#term-body');
    if (!s || !body) return;
    const clearedAt = state.ui.consoleClearedAt || 0;
    const logs = s.runtime.logs.filter((l) => l.ts > clearedAt).slice(-320);
    if (!logs.length) {
      body.innerHTML = `<div class="term-cleared">${icon('sparkles')}<span>${clearedAt ? '控制台视图已清空，等待新的日志输出…' : '暂无日志，启动服务器后这里会实时显示输出'}</span></div>`;
    } else {
      body.innerHTML = logs.map(consoleLineHtml).join('');
    }
    if (state.ui.consoleAutoScroll !== false) body.scrollTop = body.scrollHeight;
  }

  function appendConsoleLine(line) {
    const body = $('#term-body');
    if (!body) return;
    if (line.ts <= (state.ui.consoleClearedAt || 0)) return;
    const empty = $('.term-cleared', body);
    if (empty) empty.remove();
    body.insertAdjacentHTML('beforeend', consoleLineHtml(line));
    while (body.children.length > 800) body.firstElementChild.remove();
    if (state.ui.consoleAutoScroll !== false) body.scrollTop = body.scrollHeight;
    else {
      const hint = $('#term-new-log');
      if (hint) hint.hidden = false;
    }
  }

  function consoleSideBodyHtml() {
    const s = server();
    const r = s.runtime;
    const node = state.S?.node;
    const memPct = pctOf(r.usage.memoryMb, s.limits.memoryMb);
    const diskPct = pctOf(r.usage.diskMb, s.limits.diskMb);
    const online = s.players.filter((p) => p.online && !p.banned).length;
    const bar = (key, value, pctNum) => `
      <div class="side-res-row">
        <div class="side-res-top"><span>${value.label}</span><strong><span data-side="${key}-num">${value.text}</span></strong></div>
        <div class="mini-bar"><i data-side="${key}-bar" style="width:${clamp(pctNum, 0, 100)}%"></i></div>
      </div>`;
    return `
      <div class="side-head">
        <div><h3>服务器状态</h3><p>${esc(node?.name || '未分配节点')}</p></div>
        ${statePill(s)}
      </div>
      <div class="console-power" data-power-zone="side">${powerButtonsHtml(s, 'side')}</div>
      <div class="side-kpis">
        <div class="side-kpi"><span>运行时长</span><strong data-uptime-short>${esc(uptimeShort(s))}</strong></div>
        <div class="side-kpi"><span>在线玩家</span><strong><span data-side="online">${online}</span><small> / ${s.maxPlayers}</small></strong></div>
        <div class="side-kpi"><span>TPS</span><strong data-side="tps">${r.state === 'running' && r.tps ? r.tps.toFixed(2) : '—'}</strong></div>
        <div class="side-kpi"><span>网络吞吐</span><strong class="kpi-net"><i>↓</i><span data-side="rx">${r.usage.rx}</span><em>↑</em><span data-side="tx">${r.usage.tx}</span></strong></div>
      </div>
      <div class="side-res-list">
        ${bar('cpu', { label: 'CPU 负载', text: `${r.usage.cpu}%` }, r.usage.cpu)}
        ${bar('mem', { label: '内存', text: `${(r.usage.memoryMb / 1024).toFixed(2)} / ${(s.limits.memoryMb / 1024)} GB` }, memPct)}
        ${bar('disk', { label: '磁盘', text: `${fmtGb(r.usage.diskMb)} / ${fmtGb(s.limits.diskMb)}` }, diskPct)}
      </div>
      <button class="side-address" type="button" data-copy="${esc(serverAddress(s))}" title="复制连接地址">
        <span class="side-addr-ico">${icon('globe', 'icon-16')}</span>
        <span class="side-addr-main"><small>连接地址</small><strong>${esc(serverAddress(s))}</strong></span>
        ${icon('copy', 'icon-15')}
      </button>`;
  }

  function updateConsoleSide() {
    if (state.page !== 'console' || !server()) return;
    updateConsoleLive();
  }

  function updateConsoleLive() {
    if (state.page !== 'console' || !server()) return;
    const s = server();
    const r = s.runtime;
    const setText = (sel, value) => { const el = $(sel); if (el) el.textContent = value; };
    const setBar = (key, pctNum) => { const el = $(`[data-side="${key}-bar"]`); if (el) el.style.width = `${clamp(pctNum, 0, 100)}%`; };
    setText('[data-side="cpu-num"]', `${r.usage.cpu}%`);
    setBar('cpu', r.usage.cpu);
    const memPct = pctOf(r.usage.memoryMb, s.limits.memoryMb);
    setText('[data-side="mem-num"]', `${(r.usage.memoryMb / 1024).toFixed(2)} / ${(s.limits.memoryMb / 1024)} GB`);
    setBar('mem', memPct);
    const diskPct = pctOf(r.usage.diskMb, s.limits.diskMb);
    setText('[data-side="disk-num"]', `${fmtGb(r.usage.diskMb)} / ${fmtGb(s.limits.diskMb)}`);
    setBar('disk', diskPct);
    setText('[data-side="online"]', String(s.players.filter((p) => p.online && !p.banned).length));
    setText('[data-side="tps"]', r.state === 'running' && r.tps ? r.tps.toFixed(2) : '—');
    setText('[data-side="rx"]', String(r.usage.rx));
    setText('[data-side="tx"]', String(r.usage.tx));
    const phrase = $('[data-uptime-short]');
    if (phrase) phrase.textContent = uptimeShort(s);
  }

  function updateConsoleChrome() {
    if (state.page !== 'console' || !server()) return;
    const s = server();
    const running = s.runtime.state === 'running';
    const live = $('#term-live');
    if (live) {
      live.className = `term-live ${running ? 'on' : s.runtime.state === 'offline' ? 'off' : 'boot'}`;
      live.innerHTML = running
        ? '<i></i>实时连接'
        : s.runtime.state === 'offline'
          ? '<i></i>已停止'
          : `<span class="spinner spinner-xs"></span>${s.runtime.state === 'starting' ? `启动中 ${Math.round(s.runtime.bootProgress || 0)}%` : s.runtime.state === 'stopping' ? '正在停止' : '正在重启'}`;
    }
    const input = $('#cmd-input');
    const sendBtn = $('#cmd-send');
    const quick = $('#quick-cmds');
    if (input) {
      input.disabled = !running;
      input.placeholder = running ? '输入服务器指令，按 Enter 发送（↑↓ 查看历史，Tab 补全）' : s.runtime.state === 'offline' ? '服务器未运行，启动后即可输入指令' : '服务器正在切换状态，请稍候…';
    }
    if (sendBtn) sendBtn.disabled = !running;
    if (quick) $$('.quick-cmd', quick).forEach((b) => { b.disabled = !running; });
    const term = $('#term');
    if (term) term.classList.toggle('term-offline', !running);
  }

  function consolePageHtml() {
    const s = server();
    const r = s.runtime;
    const running = r.state === 'running';
    return `
      <div class="console-layout">
        <section class="console-card spot">
          <div class="console-top">
            <div class="console-head-left">
              <span class="console-face">${faceHtml(`${s.id}:${s.name}`)}</span>
              <div>
                <div class="console-title-line"><strong>${esc(s.name)}</strong><span class="console-tag">${esc(s.slug)} · console</span></div>
                <div class="console-subline">${statePill(s)}<span class="console-addr">${esc(s.software)} ${esc(s.version)} · ${esc(serverAddress(s))}</span></div>
              </div>
            </div>
            <div class="console-tools">
              <button class="term-tool" type="button" data-console-scroll title="自动滚动到最新日志">${icon('arrow-down-to-line', 'icon-15')}<span>跟随最新</span></button>
              <button class="term-tool" type="button" data-console-clear title="仅清空当前视图，不会删除服务器日志">${icon('circle-x', 'icon-15')}<span>清屏</span></button>
            </div>
          </div>
          <div class="term" id="term">
            <div class="term-topline">
              <span class="term-dots"><i></i><i></i><i></i></span>
              <span class="term-path">/home/container · ${esc(s.software)} ${esc(s.version)}</span>
              <span class="term-live ${running ? 'on' : r.state === 'offline' ? 'off' : 'boot'}" id="term-live">${running ? '<i></i>实时连接' : r.state === 'offline' ? '<i></i>已停止' : '切换中'}</span>
            </div>
            <div class="term-body" id="term-body" tabindex="0" aria-label="服务器控制台输出"></div>
            <button class="term-new-log" id="term-new-log" type="button" hidden>${icon('arrow-down', 'icon-14')}有新日志</button>
            <div class="term-input-area">
              <div class="cmd-suggest" id="cmd-suggest" hidden></div>
              <form class="term-input-row" id="cmd-form" autocomplete="off">
                <span class="term-prompt">❯</span>
                <input id="cmd-input" type="text" spellcheck="false" autocomplete="off" placeholder="${running ? '输入服务器指令，按 Enter 发送（↑↓ 查看历史，Tab 补全）' : '服务器未运行，启动后即可输入指令'}" ${running ? '' : 'disabled'}>
                <button class="term-send" id="cmd-send" type="submit" ${running ? '' : 'disabled'}>${icon('send-horizontal', 'icon-16')}<span>发送</span></button>
              </form>
              <div class="quick-cmds" id="quick-cmds">
                <span class="quick-label">快捷指令</span>
                ${QUICK_CONSOLE_CMDS.map(([cmd, label]) => `<button class="quick-cmd" type="button" data-quick-cmd="${esc(cmd)}" ${running ? '' : 'disabled'}>${esc(label)}</button>`).join('')}
              </div>
            </div>
          </div>
        </section>

        <aside class="console-aside">
          <section class="card console-side-card" id="console-side-card">${consoleSideBodyHtml()}</section>
          <section class="card cmd-help-card">
            <div class="card-head">
              <div><h3 class="card-title">指令速查</h3><p class="card-sub">点击即可发送到控制台</p></div>
              <span class="mini-hint">${CONSOLE_COMMANDS.length} 条</span>
            </div>
            <div class="cmd-list">
              ${CONSOLE_COMMANDS.slice(0, 8).map((c) => `
                <button class="cmd-list-item" type="button" data-quick-cmd="${esc(c.cmd)}" ${running ? '' : 'disabled'}>
                  <span class="cmd-code">${esc(c.cmd)}</span>
                  <span class="cmd-desc">${esc(c.desc)}</span>
                  ${icon('corner-down-left', 'icon-14')}
                </button>`).join('')}
            </div>
          </section>
        </aside>
      </div>`;
  }

  function bindConsoleScroll() {
    const body = $('#term-body');
    if (body) {
      body.addEventListener('scroll', () => {
        const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 36;
        if (nearBottom) {
          state.ui.consoleAutoScroll = true;
          const hint = $('#term-new-log');
          if (hint) hint.hidden = true;
        } else {
          state.ui.consoleAutoScroll = false;
        }
        updateConsoleScrollBtn();
      });
    }
    updateConsoleScrollBtn();
  }

  function updateConsoleScrollBtn() {
    const btn = $('[data-console-scroll]');
    if (btn) btn.classList.toggle('active', state.ui.consoleAutoScroll !== false);
  }

  function hideConsoleSuggest() {
    const box = $('#cmd-suggest');
    if (box) { box.hidden = true; box.innerHTML = ''; }
    state.ui.suggestItems = [];
    state.ui.suggestIndex = -1;
  }

  function showConsoleSuggest(input) {
    const box = $('#cmd-suggest');
    if (!box || !input) return;
    const value = input.value.trim().toLowerCase();
    if (!value) { hideConsoleSuggest(); return; }
    const items = CONSOLE_COMMANDS.filter((c) => c.cmd.toLowerCase().startsWith(value) || c.cmd.toLowerCase().includes(value)).slice(0, 6);
    if (!items.length) { hideConsoleSuggest(); return; }
    state.ui.suggestItems = items;
    state.ui.suggestIndex = 0;
    box.innerHTML = items.map((c, i) => `
      <button class="suggest-item ${i === 0 ? 'selected' : ''}" type="button" data-suggest-cmd="${esc(c.cmd)}">
        <code>${esc(c.cmd)}</code><span>${esc(c.desc)}</span>
      </button>`).join('');
    box.hidden = false;
  }

  function applyConsoleSuggestion(cmd) {
    const input = $('#cmd-input');
    if (!input) return;
    input.value = cmd;
    hideConsoleSuggest();
    input.focus();
  }

  PAGE_RENDERERS.console = consolePageHtml;
  PAGE_BINDERS.console = function bindConsole() {
    const form = $('#cmd-form');
    const input = $('#cmd-input');
    const quick = $('#quick-cmds');
    state.ui.suggestItems = [];
    state.ui.suggestIndex = 0;

    if (form && input) {
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const cmd = input.value.trim();
        if (!cmd) return;
        if (server().runtime.state !== 'running') {
          showToast('服务器未运行，无法执行指令', 'warning');
          return;
        }
        hideConsoleSuggest();
        const ok = await sendConsoleCommand(cmd);
        if (ok) {
          const hist = state.ui.cmdHistory || (state.ui.cmdHistory = []);
          if (hist[hist.length - 1] !== cmd) {
            hist.push(cmd);
            if (hist.length > 60) hist.shift();
          }
          state.ui.historyIndex = -1;
          input.value = '';
          input.focus();
        }
      });
      input.addEventListener('input', () => {
        state.ui.historyIndex = -1;
        showConsoleSuggest(input);
      });
      input.addEventListener('keydown', (ev) => {
        const items = state.ui.suggestItems || [];
        if (ev.key === 'Tab') {
          if (items.length) {
            ev.preventDefault();
            applyConsoleSuggestion(items[clamp(state.ui.suggestIndex || 0, 0, items.length - 1)].cmd);
          } else if (input.value.trim()) {
            ev.preventDefault();
            const match = CONSOLE_COMMANDS.find((c) => c.cmd.toLowerCase().startsWith(input.value.trim().toLowerCase()));
            if (match) applyConsoleSuggestion(match.cmd);
          }
          return;
        }
        if (ev.key === 'ArrowDown' && items.length) {
          ev.preventDefault();
          state.ui.suggestIndex = ((state.ui.suggestIndex || 0) + 1) % items.length;
          const box = $('#cmd-suggest');
          $$('.suggest-item', box).forEach((b, i) => b.classList.toggle('selected', i === state.ui.suggestIndex));
          return;
        }
        if (ev.key === 'ArrowUp' && items.length) {
          ev.preventDefault();
          state.ui.suggestIndex = ((state.ui.suggestIndex || 0) - 1 + items.length) % items.length;
          const box = $('#cmd-suggest');
          $$('.suggest-item', box).forEach((b, i) => b.classList.toggle('selected', i === state.ui.suggestIndex));
          return;
        }
        if (ev.key === 'Escape') {
          hideConsoleSuggest();
          return;
        }
        if ((ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && !items.length) {
          const hist = state.ui.cmdHistory || [];
          if (!hist.length) return;
          ev.preventDefault();
          let idx = state.ui.historyIndex;
          if (idx === undefined || idx === null) idx = -1;
          if (ev.key === 'ArrowUp') idx = idx <= 0 ? hist.length - 1 : idx - 1;
          else idx = idx >= hist.length - 1 ? -1 : idx + 1;
          state.ui.historyIndex = idx;
          input.value = idx === -1 ? '' : hist[idx];
          const pos = input.value.length;
          input.setSelectionRange(pos, pos);
        }
      });
      input.addEventListener('blur', () => {
        setTimeout(() => hideConsoleSuggest(), 140);
      });
    }
    if (quick) {
      quick.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-quick-cmd]');
        if (!btn || btn.disabled) return;
        sendConsoleCommand(btn.dataset.quickCmd).then((ok) => { if (ok && input && server().runtime.state === 'running') input.focus(); });
      });
    }
    const suggest = $('#cmd-suggest');
    if (suggest) {
      suggest.addEventListener('mousedown', (ev) => {
        const btn = ev.target.closest('[data-suggest-cmd]');
        if (btn) {
          ev.preventDefault();
          applyConsoleSuggestion(btn.dataset.suggestCmd);
        }
      });
    }
    const clearBtn = $('[data-console-clear]');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        state.ui.consoleClearedAt = Date.now();
        renderConsoleLogs();
        showToast('已清空当前视图，服务器日志文件不受影响', 'info', 2200);
      });
    }
    const scrollBtn = $('[data-console-scroll]');
    if (scrollBtn) {
      scrollBtn.addEventListener('click', () => {
        state.ui.consoleAutoScroll = true;
        const body = $('#term-body');
        if (body) body.scrollTop = body.scrollHeight;
        const hint = $('#term-new-log'); if (hint) hint.hidden = true;
        updateConsoleScrollBtn();
      });
    }
    const newLog = $('#term-new-log');
    if (newLog) {
      newLog.addEventListener('click', () => {
        state.ui.consoleAutoScroll = true;
        const body = $('#term-body');
        if (body) body.scrollTop = body.scrollHeight;
        newLog.hidden = true;
        updateConsoleScrollBtn();
      });
    }
    const term = $('#term');
    if (term && input) {
      term.addEventListener('click', (ev) => {
        if (ev.target.closest('button, input, .term-input-area')) return;
        if (server().runtime.state === 'running') input.focus();
      });
    }
  };

  /* ============================================================
   * 玩家
   * ============================================================ */

  function playerStats(s) {
    const players = s.players;
    const active = players.filter((p) => !p.banned);
    return {
      total: players.length,
      online: active.filter((p) => p.online).length,
      whitelist: active.filter((p) => p.whitelisted).length,
      ops: active.filter((p) => p.op).length,
      banned: players.filter((p) => p.banned).length,
    };
  }

  function filteredPlayers(s) {
    const f = state.ui.playerFilter;
    const q = state.ui.playerQuery.trim().toLowerCase();
    let list = s.players.filter((p) => {
      if (f === 'online') return p.online && !p.banned;
      if (f === 'whitelist') return p.whitelisted && !p.banned;
      if (f === 'ops') return p.op && !p.banned;
      if (f === 'banned') return p.banned;
      return true;
    });
    if (q) list = list.filter((p) => p.name.toLowerCase().includes(q));
    return list.slice().sort((a, b) => {
      if (a.banned !== b.banned) return a.banned ? 1 : -1;
      if (a.online !== b.online) return a.online ? -1 : 1;
      if (a.op !== b.op) return a.op ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN', { sensitivity: 'base' });
    });
  }

  function playerTagsHtml(p) {
    const tags = [];
    if (p.banned) tags.push('<span class="tag tag-ban">封禁</span>');
    if (p.op && !p.banned) tags.push('<span class="tag tag-op">OP</span>');
    if (p.whitelisted && !p.banned) tags.push('<span class="tag tag-wl">白名单</span>');
    return tags.join('');
  }

  function pingHtml(ping) {
    const cls = playerPingClass(ping);
    const bars = cls === 'great' ? 4 : cls === 'ok' ? 3 : 2;
    return `<span class="ping-cell ${cls}"><span class="ping-bars">${[0, 1, 2, 3].map((i) => `<i class="${i < bars ? 'on' : ''}" style="height:${4 + i * 3}px"></i>`).join('')}</span><span>${ping} ms</span></span>`;
  }

  function playerRowsHtml() {
    const s = server();
    const list = filteredPlayers(s);
    if (!list.length) {
      return `<div class="empty-state table-empty">${icon('users-round')}<h4>没有找到玩家</h4><p>${state.ui.playerQuery ? '试试换一个搜索关键词。' : '当前筛选条件下没有玩家。'}</p></div>`;
    }
    return list.map((p) => `
      <button class="pt-row" type="button" data-player-row="${esc(p.name)}">
        <span class="pt-player">
          <span class="p-avatar">${faceHtml(p.name)}</span>
          <span class="pt-name"><strong>${esc(p.name)}</strong><span class="p-tags">${playerTagsHtml(p)}</span></span>
        </span>
        <span class="pt-cell" data-label="状态">${playerStatusPill(p)}</span>
        <span class="pt-cell" data-label="模式">${esc(p.gamemode)}</span>
        <span class="pt-cell" data-label="时长">${fmtPlaytime(p.playtimeHours)}</span>
        <span class="pt-cell" data-label="延迟">${p.online && !p.banned ? pingHtml(p.ping) : '<span class="muted">—</span>'}</span>
        <span class="pt-cell pt-act">${icon('chevron-right', 'icon-16')}</span>
      </button>`).join('');
  }

  function playersPageHtml() {
    const s = server();
    const st = playerStats(s);
    const tabs = [
      ['all', '全部', st.total], ['online', '在线', st.online], ['whitelist', '白名单', st.whitelist],
      ['ops', '管理员', st.ops], ['banned', '黑名单', st.banned],
    ];
    const statCards = [
      { key: 'online', label: '在线玩家', value: st.online, sub: `最多 ${s.maxPlayers} 人同时在线`, icon: 'users-round', tint: 'green' },
      { key: 'whitelist', label: '白名单', value: st.whitelist, sub: '允许加入的玩家', icon: 'user-round-check', tint: 'blue' },
      { key: 'ops', label: '管理员', value: st.ops, sub: '拥有 OP 权限', icon: 'shield-check', tint: 'amber' },
      { key: 'banned', label: '黑名单', value: st.banned, sub: '被禁止加入的玩家', icon: 'lock', tint: 'red' },
    ];
    return `
      <div class="stat-row four">
        ${statCards.map((c) => `
          <div class="stat-card card spot">
            <span class="stat-ico tint-${c.tint}">${icon(c.icon)}</span>
            <div class="stat-main"><span>${c.label}</span><strong data-stat-val="${c.key}">${c.value}</strong><small>${c.sub}</small></div>
          </div>`).join('')}
      </div>
      <section class="card table-card spot">
        <div class="table-toolbar">
          <div class="pill-tabs" id="player-tabs">
            ${tabs.map(([key, label, count]) => `<button class="pill-tab ${state.ui.playerFilter === key ? 'active' : ''}" type="button" data-pfilter="${key}">${label}<span data-tab-count="${key}">${count}</span></button>`).join('')}
          </div>
          <div class="table-tools">
            <label class="search-field">${icon('search', 'icon-16')}<input id="player-search" type="text" placeholder="搜索玩家名称…" value="${esc(state.ui.playerQuery)}" autocomplete="off"></label>
            <button class="icon-btn soft-btn" type="button" data-players-refresh title="刷新玩家列表" aria-label="刷新玩家列表">${icon('refresh-ccw', 'icon-18')}</button>
          </div>
        </div>
        <div class="player-table">
          <div class="pt-head">
            <span>玩家</span><span>状态</span><span>游戏模式</span><span>游戏时长</span><span>延迟</span><span></span>
          </div>
          <div class="pt-rows" id="player-rows">${playerRowsHtml()}</div>
        </div>
        <div class="table-foot"><span id="player-count-text"></span><span>点击任意玩家查看详情与权限操作</span></div>
      </section>`;
  }

  function updatePlayerStatsDom() {
    if (state.page !== 'players' || !server()) return;
    const st = playerStats(server());
    Object.entries(st).forEach(([key, value]) => {
      const el = $(`[data-stat-val="${key}"]`);
      if (el) el.textContent = String(value);
    });
    const tabsMeta = { all: st.total, online: st.online, whitelist: st.whitelist, ops: st.ops, banned: st.banned };
    Object.entries(tabsMeta).forEach(([key, value]) => {
      const el = $(`[data-tab-count="${key}"]`);
      if (el) el.textContent = String(value);
    });
    $$('#player-tabs .pill-tab').forEach((b) => b.classList.toggle('active', b.dataset.pfilter === state.ui.playerFilter));
  }

  function updatePlayerCountText() {
    const el = $('#player-count-text');
    if (!el) return;
    const list = filteredPlayers(server());
    const total = server().players.length;
    el.textContent = `显示 ${list.length} 位玩家，共 ${total} 位`;
  }

  function refreshPlayersRowsOnly() {
    if (state.page !== 'players' || !server()) return;
    const rows = $('#player-rows');
    if (!rows) return;
    rows.innerHTML = playerRowsHtml();
    hydrateFaces(rows);
    updatePlayerCountText();
  }

  function refreshPlayersView() {
    if (state.page !== 'players' || !server()) return;
    updatePlayerStatsDom();
    refreshPlayersRowsOnly();
  }

  function playerSheetHtml(name) {
    const s = server();
    const p = s?.players.find((x) => x.name === name);
    if (!p) return `<div class="empty-state">${icon('users-round')}<h4>玩家不存在</h4><p>列表可能已经更新。</p></div>`;
    const actions = [];
    if (p.online && !p.banned) actions.push({ action: 'kick', label: '踢出服务器', icon: 'user-round-x', tone: 'soft' });
    if (p.banned) actions.push({ action: 'pardon', label: '解除封禁', icon: 'lock-open', tone: 'green' });
    else actions.push({ action: 'ban', label: '封禁玩家', icon: 'lock', tone: 'danger' });
    if (!p.banned) {
      actions.push(p.op ? { action: 'deop', label: '取消管理员', icon: 'shield', tone: 'soft' } : { action: 'op', label: '设为管理员', icon: 'shield-check', tone: 'soft' });
      actions.push(p.whitelisted ? { action: 'whitelist_remove', label: '移出白名单', icon: 'user-round-x', tone: 'soft' } : { action: 'whitelist_add', label: '加入白名单', icon: 'user-round-check', tone: 'soft' });
    }
    return `
      <div class="player-sheet">
        <div class="ps-head">
          <span class="ps-avatar">${faceHtml(p.name)}</span>
          <div class="ps-title">
            <h3>${esc(p.name)}</h3>
            <div class="p-tags">${playerTagsHtml(p)}${p.banned ? '' : p.online ? '<span class="mini-badge green"><i class="dot dot-online"></i>在线</span>' : '<span class="mini-badge gray"><i class="dot dot-offline"></i>离线</span>'}</div>
          </div>
        </div>
        <div class="ps-quick">
          <div><span>游戏时长</span><strong>${fmtPlaytime(p.playtimeHours)}</strong></div>
          <div><span>延迟</span><strong>${p.online && !p.banned ? `${p.ping} ms` : '—'}</strong></div>
          <div><span>游戏模式</span><strong>${esc(p.gamemode)}</strong></div>
          <div><span>上次在线</span><strong>${esc(relTime(p.lastSeen))}</strong></div>
        </div>
        ${p.banned ? `<div class="ps-ban-note">${icon('lock', 'icon-16')}<div><strong>该玩家已被封禁</strong><span>${esc(p.banReason || '未填写封禁原因')}</span></div></div>` : ''}
        <div class="ps-info">
          <div><span>玩家 UUID</span><code>${esc(p.uuid)}</code><button class="copy-mini" type="button" data-copy="${esc(p.uuid)}" title="复制 UUID">${icon('copy', 'icon-14')}</button></div>
          <div><span>首次加入</span><b>${fmtDate(p.firstJoin, false, true)}</b></div>
          <div><span>白名单</span><b>${p.whitelisted ? '已加入' : '未加入'}</b></div>
          <div><span>管理员权限</span><b>${p.op ? 'OP · 权限等级 4' : '无'}</b></div>
        </div>
        <div class="ps-section-title">权限操作</div>
        <div class="ps-actions">
          ${actions.map((a) => `<button class="ps-act ${a.tone}" type="button" data-player-action="${a.action}">${icon(a.icon, 'icon-17')}<span>${a.label}</span></button>`).join('')}
        </div>
        <p class="ps-note">${icon('info', 'icon-14')}操作会实时同步到控制台，并写入服务器审计日志。</p>
      </div>`;
  }

  function openPlayerSheet(name) {
    openModal({
      className: 'modal-player',
      dismissible: true,
      html: `<div id="player-sheet-inner">${playerSheetHtml(name)}</div>`,
      onMount: (modal, close) => {
        hydrateFaces(modal);
        modal.addEventListener('click', async (ev) => {
          const act = ev.target.closest('[data-player-action]');
          if (!act) return;
          await handlePlayerSheetAction(modal, name, act.dataset.playerAction);
        });
      },
    });
  }

  async function handlePlayerSheetAction(modal, name, action) {
    if (state.playerBusy) return;
    const s = server();
    const p = s?.players.find((x) => x.name === name);
    if (!p) return;
    let reason = '';
    if (action === 'ban') {
      const res = await confirmDialog({
        title: `封禁 ${name}？`,
        message: '封禁后玩家将无法加入服务器，并会被移出白名单、取消管理员权限。',
        confirmText: '封禁玩家', danger: true, iconName: 'lock',
        input: { label: '封禁原因（可选）', placeholder: '例如：恶意破坏主城建筑', maxlength: 80 },
      });
      if (!res.ok) return;
      reason = res.value;
    } else if (action === 'kick') {
      const res = await confirmDialog({
        title: `将 ${name} 踢出服务器？`,
        message: '玩家会被立即断开连接，但可以重新加入服务器。',
        confirmText: '踢出服务器', iconName: 'user-round-x',
      });
      if (!res.ok) return;
    } else if (action === 'deop') {
      const res = await confirmDialog({
        title: `取消 ${name} 的管理员权限？`,
        message: '取消后该玩家将无法继续使用 OP 指令。',
        confirmText: '取消管理员', iconName: 'shield',
      });
      if (!res.ok) return;
    }
    state.playerBusy = action;
    try {
      const d = await api(apiServer(`/players/${encodeURIComponent(name)}/action`), {
        method: 'POST', body: { action, reason },
      });
      s.players = d.players || s.players;
      const msgs = {
        kick: `已将 ${name} 移出服务器`,
        ban: `已封禁 ${name}`,
        pardon: `已解除 ${name} 的封禁`,
        op: `已将 ${name} 设为管理员`,
        deop: `已取消 ${name} 的管理员权限`,
        whitelist_add: `已将 ${name} 加入白名单`,
        whitelist_remove: `已将 ${name} 移出白名单`,
      };
      showToast(msgs[action] || '操作成功', action === 'ban' || action === 'kick' ? 'warning' : 'success');
      const inner = $('#player-sheet-inner', modal);
      if (inner) {
        inner.innerHTML = playerSheetHtml(name);
        hydrateFaces(inner);
      }
      updateNavPlayerCount();
      refreshPlayersView();
      if (state.page === 'overview') updateOverviewPlayers();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.playerBusy = null;
    }
  }

  PAGE_RENDERERS.players = playersPageHtml;
  PAGE_BINDERS.players = function bindPlayers() {
    const tabs = $('#player-tabs');
    if (tabs) {
      tabs.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-pfilter]');
        if (!btn) return;
        state.ui.playerFilter = btn.dataset.pfilter;
        updatePlayerStatsDom();
        refreshPlayersRowsOnly();
      });
    }
    const search = $('#player-search');
    if (search) {
      search.addEventListener('input', () => {
        state.ui.playerQuery = search.value;
        refreshPlayersRowsOnly();
      });
    }
    const rows = $('#player-rows');
    if (rows) {
      rows.addEventListener('click', (ev) => {
        const row = ev.target.closest('[data-player-row]');
        if (row) openPlayerSheet(row.dataset.playerRow);
      });
    }
    const refresh = $('[data-players-refresh]');
    if (refresh) {
      refresh.addEventListener('click', async () => {
        refresh.classList.add('spin');
        await refreshCurrentServer({ keepScroll: true });
        showToast('玩家列表已刷新', 'success', 1800);
      });
    }
    updatePlayerCountText();
  };
  /* ============================================================
   * 文件管理
   * ============================================================ */

  function fileVisual(entry) {
    if (entry.type === 'dir') return { icon: 'folder', tint: 'amber' };
    const ext = String(entry.ext || '').toLowerCase();
    const map = {
      jar: ['coffee', 'brown'], yml: ['file-cog', 'blue'], yaml: ['file-cog', 'blue'],
      properties: ['sliders-horizontal', 'teal'], json: ['file-json', 'purple'],
      gz: ['file-archive', 'orange'], tgz: ['file-archive', 'orange'], zip: ['file-archive', 'orange'],
      mca: ['database', 'green'], dat: ['database', 'green'], dat_old: ['database', 'green'],
      sh: ['square-terminal', 'teal'], log: ['scroll-text', 'blue'], txt: ['file-text', 'gray'],
      md: ['file-text', 'gray'], keep: ['file', 'gray'], conf: ['file-cog', 'blue'],
      cfg: ['file-cog', 'blue'], toml: ['file-cog', 'blue'], ini: ['file-cog', 'blue'],
      lock: ['file', 'gray'], png: ['image', 'pink'], jpg: ['image', 'pink'], jpeg: ['image', 'pink'],
    };
    const found = map[ext] || ['file', 'gray'];
    return { icon: found[0], tint: found[1] };
  }

  function filesSkeletonHtml() {
    return `
      <section class="card files-card">
        <div class="files-skeleton">
          <div class="fs-toolbar"><span class="sk sk-pill"></span><span class="sk sk-pill short"></span><span class="sk sk-pill short"></span><span class="fs-flex"></span><span class="sk sk-pill"></span><span class="sk sk-pill"></span></div>
          ${Array.from({ length: 7 }).map((_, i) => `<div class="fs-row"><span class="sk sk-ico"></span><span class="sk" style="width:${28 + (i * 13) % 34}%"></span><span class="sk sk-sm"></span><span class="sk sk-md"></span><span class="sk sk-ico right"></span></div>`).join('')}
        </div>
      </section>`;
  }

  function filesPageHtml() {
    const f = state.ui.files;
    if (state.ui.fileLoading || !f || f.path !== state.ui.filePath) return filesSkeletonHtml();
    if (f.error) {
      return `
        <section class="card files-card">
          <div class="empty-state files-error">
            ${icon('folder-open')}
            <h4>无法读取这个目录</h4>
            <p>${esc(f.error)}</p>
            <div class="empty-actions">
              <button class="btn btn-soft" type="button" data-file-nav="">${icon('arrow-left', 'icon-16')}返回根目录</button>
              <button class="btn btn-accent" type="button" data-file-retry>${icon('refresh-ccw', 'icon-16')}重试</button>
            </div>
          </div>
        </section>`;
    }
    const entries = f.entries || [];
    const dirs = entries.filter((e) => e.type === 'dir').length;
    const fileCount = entries.length - dirs;
    const parts = f.path ? f.path.split('/').filter(Boolean) : [];
    const crumbs = [`<button class="crumb ${parts.length ? '' : 'current'}" type="button" data-file-nav="">${icon('hard-drive', 'icon-14')}根目录</button>`];
    let acc = '';
    parts.forEach((part, i) => {
      acc = acc ? `${acc}/${part}` : part;
      crumbs.push(`<span class="crumb-sep">${icon('chevron-right', 'icon-13')}</span>`);
      crumbs.push(`<button class="crumb ${i === parts.length - 1 ? 'current' : ''}" type="button" data-file-nav="${esc(acc)}">${esc(part)}</button>`);
    });

    const rows = entries.map((entry) => {
      const vis = fileVisual(entry);
      const primaryAct = entry.type === 'dir' ? 'open' : entry.editable ? 'edit' : 'download';
      const primaryLabel = entry.type === 'dir' ? '打开文件夹' : entry.editable ? '编辑文件' : '下载文件';
      return `
        <div class="file-row" data-file-row="${esc(entry.path)}" data-type="${entry.type}" data-editable="${entry.editable ? '1' : '0'}" data-name="${esc(entry.name)}">
          <button class="file-main" type="button" data-file-open="${esc(entry.path)}" title="${primaryLabel}">
            <span class="file-ico tint-${vis.tint}">${icon(vis.icon)}</span>
            <span class="file-name-wrap">
              <span class="file-name">${esc(entry.name)}</span>
              <span class="file-kind">${entry.type === 'dir' ? '文件夹' : entry.editable ? '可在线编辑' : '二进制 · 仅下载'}</span>
            </span>
          </button>
          <span class="file-size">${entry.type === 'dir' ? '—' : fmtBytes(entry.size)}</span>
          <span class="file-mtime">${fmtDate(entry.mtime, true)}</span>
          <span class="file-actions">
            ${entry.type === 'file' && entry.editable ? `<button class="file-act" type="button" data-file-act="edit" data-path="${esc(entry.path)}" title="编辑">${icon('pencil', 'icon-16')}</button>` : ''}
            ${entry.type === 'file' ? `<button class="file-act" type="button" data-file-act="download" data-path="${esc(entry.path)}" title="下载">${icon('download', 'icon-16')}</button>` : ''}
            <button class="file-act" type="button" data-file-act="rename" data-path="${esc(entry.path)}" data-name="${esc(entry.name)}" title="重命名">${icon('file-pen-line', 'icon-16')}</button>
            <button class="file-act danger" type="button" data-file-act="delete" data-path="${esc(entry.path)}" data-name="${esc(entry.name)}" data-type="${entry.type}" title="删除">${icon('trash-2', 'icon-16')}</button>
          </span>
        </div>`;
    }).join('');

    return `
      <section class="card files-card spot">
        <div class="files-toolbar" id="file-toolbar">
          <div class="breadcrumbs">${crumbs.join('')}</div>
          <div class="files-actions">
            <button class="btn btn-soft btn-sm" type="button" data-file-action="mkdir">${icon('folder-plus', 'icon-16')}<span>新建文件夹</span></button>
            <button class="btn btn-soft btn-sm" type="button" data-file-action="create">${icon('file-plus', 'icon-16')}<span>新建文件</span></button>
            <button class="btn btn-accent btn-sm" type="button" data-file-action="upload">${icon('upload', 'icon-16')}<span>上传文件</span></button>
            <button class="icon-btn soft-btn" type="button" data-file-action="refresh" title="刷新目录" aria-label="刷新目录">${icon('refresh-ccw', 'icon-18')}</button>
            <input type="file" id="file-upload-input" multiple hidden>
          </div>
        </div>
        ${entries.length ? `
        <div class="file-list" id="file-list">
          <div class="file-head">
            <span>名称</span><span>大小</span><span>修改时间</span><span></span>
          </div>
          ${rows}
        </div>` : `
        <div class="empty-state files-empty">
          ${icon('folder-open')}
          <h4>这个文件夹是空的</h4>
          <p>上传配置文件，或新建一个文件开始编辑。</p>
          <div class="empty-actions">
            <button class="btn btn-soft" type="button" data-file-action="create">${icon('file-plus', 'icon-16')}新建文件</button>
            <button class="btn btn-accent" type="button" data-file-action="upload">${icon('upload', 'icon-16')}上传文件</button>
          </div>
        </div>`}
        <div class="file-foot">
          <span>${entries.length} 个项目 · ${dirs} 个文件夹 · ${fileCount} 个文件</span>
          <span>${icon('info', 'icon-13')}文本文件可直接在线编辑，保存后立即生效；二进制文件请下载后查看</span>
        </div>
      </section>`;
  }

  async function loadFiles(targetPath = '', { keepScroll = false } = {}) {
    const pathValue = String(targetPath || '');
    state.ui.filePath = pathValue;
    state.ui.fileLoading = true;
    if (state.page === 'files') renderPage({ keepScroll });
    try {
      const data = await api(apiServer(`/files?path=${encodeURIComponent(pathValue)}`));
      if (state.ui.filePath !== pathValue) return;
      state.ui.files = data;
      state.ui.fileLoading = false;
      if (state.page === 'files') renderPage({ keepScroll: true });
    } catch (err) {
      if (state.ui.filePath !== pathValue) return;
      state.ui.fileLoading = false;
      state.ui.files = { path: pathValue, parent: null, entries: [], error: err.message };
      if (state.page === 'files') renderPage({ keepScroll: true });
      showToast(err.message, 'error');
    }
  }

  function triggerDownload(url) {
    const a = document.createElement('a');
    a.href = url;
    a.download = '';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 500);
  }

  async function uploadFilesToCurrent(fileList) {
    const list = Array.from(fileList || []);
    if (!list.length) return;
    const btn = $('[data-file-action="upload"]');
    const original = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner spinner-xs"></span><span>上传中…</span>`;
    }
    let ok = 0;
    for (const file of list) {
      try {
        await api(apiServer(`/files/upload?path=${encodeURIComponent(state.ui.filePath)}`), {
          method: 'POST',
          body: file,
          raw: true,
          headers: { 'x-file-name': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' },
        });
        ok += 1;
      } catch (err) {
        showToast(`${file.name} 上传失败：${err.message}`, 'error', 4200);
      }
    }
    if (btn) { btn.disabled = false; btn.innerHTML = original; }
    if (ok) showToast(`已上传 ${ok} 个文件`, 'success');
    await loadFiles(state.ui.filePath, { keepScroll: true });
  }

  function commandHighlight(cmd) {
    let out = esc(cmd);
    out = out.replace(/(^|\s)(java)(?=\s)/, '$1<span class="cmd-bin">$2</span>');
    out = out.replace(/(-Xms|-Xmx|\s-XX:[^\s]+|\s-D[^\s]+|\snogui|\s--[^\s]+)/g, (m) => `<span class="cmd-flag">${m}</span>`);
    out = out.replace(/(-jar)(\s+)([^\s<]+)/, '<span class="cmd-flag">$1</span>$2<span class="cmd-jar">$3</span>');
    return out;
  }

  function openFileEditor(path) {
    api(apiServer(`/files/content?path=${encodeURIComponent(path)}`))
      .then((data) => {
        const initialContent = data.content;
        let dirty = false;
        let saving = false;
        const { layer, modal, close } = openModal({
          className: 'modal-editor',
          dismissible: false,
          html: `
            <div class="editor-shell">
              <div class="editor-head">
                <div class="editor-file">
                  <span class="editor-file-ico">${icon('code-2')}</span>
                  <div><strong id="editor-title">${esc(data.name)}</strong><span id="editor-path">/${esc(data.path)}</span></div>
                </div>
                <div class="editor-tools">
                  <span class="editor-dirty" id="editor-dirty" hidden><i></i>未保存</span>
                  <button class="editor-btn" type="button" id="editor-cancel">取消</button>
                  <button class="editor-btn primary" type="button" id="editor-save">${icon('save', 'icon-16')}保存<kbd>⌘S</kbd></button>
                </div>
              </div>
              <div class="editor-body">
                <pre class="editor-gutter" id="editor-gutter" aria-hidden="true"></pre>
                <textarea id="editor-textarea" spellcheck="false" autocomplete="off" autocapitalize="off" wrap="off" aria-label="文件内容"></textarea>
              </div>
              <div class="editor-foot">
                <span>${icon('info', 'icon-14')}保存后立即写入服务器目录，部分配置需重启后生效</span>
                <span id="editor-info"></span>
              </div>
            </div>`,
          onMount: (m, closeFn, layerEl) => {
            const ta = $('#editor-textarea', m);
            const gutter = $('#editor-gutter', m);
            const dirtyEl = $('#editor-dirty', m);
            const infoEl = $('#editor-info', m);
            const saveBtn = $('#editor-save', m);
            const cancelBtn = $('#editor-cancel', m);
            ta.value = initialContent;

            const refreshMeta = () => {
              const lines = ta.value.split('\n').length;
              gutter.textContent = Array.from({ length: lines }, (_, i) => i + 1).join('\n');
              const bytes = new Blob([ta.value]).size;
              infoEl.textContent = `${lines} 行 · ${fmtBytes(bytes)} · UTF-8`;
              dirty = ta.value !== initialContent;
              dirtyEl.hidden = !dirty;
              gutter.scrollTop = ta.scrollTop;
            };
            refreshMeta();

            const tryClose = async () => {
              if (saving) return;
              if (!dirty) { closeFn(); return; }
              const res = await confirmDialog({
                title: '放弃未保存的修改？',
                message: `你对 ${esc(data.name)} 的修改还没有保存，关闭后这些修改将丢失。`,
                confirmText: '放弃修改', cancelText: '继续编辑', danger: true, iconName: 'file-pen-line',
              });
              if (res.ok) closeFn();
            };

            ta.addEventListener('input', refreshMeta);
            ta.addEventListener('scroll', () => { gutter.scrollTop = ta.scrollTop; });
            ta.addEventListener('keydown', (ev) => {
              if (ev.key === 'Tab') {
                ev.preventDefault();
                ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
                ta.dispatchEvent(new Event('input', { bubbles: true }));
              }
            });
            m.addEventListener('keydown', (ev) => {
              if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 's') {
                ev.preventDefault();
                save();
              }
            });

            const save = async () => {
              if (saving) return;
              if (!dirty) { closeFn(); return; }
              saving = true;
              saveBtn.disabled = true;
              saveBtn.classList.add('busy');
              saveBtn.innerHTML = `<span class="spinner spinner-xs"></span>保存中…`;
              try {
                await api(apiServer('/files/content'), {
                  method: 'POST', body: { path: data.path, content: ta.value },
                });
                saving = false;
                dirty = false;
                closeFn();
                showToast(`已保存 ${data.name}`, 'success');
                if (state.page === 'files') loadFiles(state.ui.filePath, { keepScroll: true });
              } catch (err) {
                saving = false;
                saveBtn.disabled = false;
                saveBtn.classList.remove('busy');
                saveBtn.innerHTML = `${icon('save', 'icon-16')}保存<kbd>⌘S</kbd>`;
                showToast(err.message, 'error', 4200);
              }
            };
            saveBtn.addEventListener('click', save);
            cancelBtn.addEventListener('click', tryClose);
            layerEl._escClose = tryClose;
            setTimeout(() => ta.focus(), 100);
          },
        });
        void layer; void modal; void close;
      })
      .catch((err) => showToast(err.message, 'error'));
  }

  PAGE_RENDERERS.files = filesPageHtml;
  PAGE_BINDERS.files = function bindFiles() {
    if (state.ui.fileLoading) return;
    const f = state.ui.files;
    if (!f || f.path !== state.ui.filePath) {
      loadFiles(state.ui.filePath, { keepScroll: true });
      return;
    }
    const retry = $('[data-file-retry]');
    if (retry) {
      retry.addEventListener('click', () => loadFiles(state.ui.filePath));
    }
    const navRoot = $('[data-file-nav=""]');
    if (navRoot && !f.error && state.ui.filePath) {
      navRoot.addEventListener('click', () => loadFiles(''));
    }
    if (f.error) return;

    const toolbar = $('#file-toolbar');
    const page = $('#page');
    page.addEventListener('click', async (ev) => {
      const crumb = ev.target.closest('[data-file-nav]');
      if (crumb) {
        ev.preventDefault();
        loadFiles(crumb.dataset.fileNav || '');
        return;
      }
      const actBtn = ev.target.closest('[data-file-action]');
      if (actBtn) {
        ev.preventDefault();
        if (actBtn.disabled) return;
        const act = actBtn.dataset.fileAction;
        if (act === 'refresh') {
          actBtn.classList.add('spin');
          await loadFiles(state.ui.filePath, { keepScroll: true });
          showToast('目录已刷新', 'success', 1600);
        } else if (act === 'mkdir') {
          const res = await promptDialog({
            title: '新建文件夹', message: `将在 /${state.ui.filePath || ''} 下创建文件夹`, label: '文件夹名称',
            placeholder: '例如：schematics', confirmText: '创建文件夹', iconName: 'folder-plus',
          });
          if (!res.ok) return;
          try {
            await api(apiServer('/files/mkdir'), { method: 'POST', body: { path: state.ui.filePath, name: res.value } });
            showToast(`已创建文件夹「${res.value}」`, 'success');
            loadFiles(state.ui.filePath, { keepScroll: true });
          } catch (err) { showToast(err.message, 'error'); }
        } else if (act === 'create') {
          const res = await promptDialog({
            title: '新建文件', message: '创建后会自动打开编辑器。', label: '文件名',
            placeholder: '例如：notes.txt', value: 'new-file.txt', confirmText: '创建并编辑', iconName: 'file-plus',
          });
          if (!res.ok) return;
          try {
            const created = await api(apiServer('/files/create'), { method: 'POST', body: { path: state.ui.filePath, name: res.value } });
            showToast(`已创建「${res.value}」`, 'success', 1800);
            await loadFiles(state.ui.filePath, { keepScroll: true });
            openFileEditor(created.path);
          } catch (err) { showToast(err.message, 'error'); }
        } else if (act === 'upload') {
          const input = $('#file-upload-input');
          if (input) input.click();
        }
        return;
      }
      const fileAct = ev.target.closest('[data-file-act]');
      if (fileAct) {
        ev.preventDefault();
        ev.stopPropagation();
        const path = fileAct.dataset.path;
        const name = fileAct.dataset.name;
        const act = fileAct.dataset.fileAct;
        if (act === 'edit') openFileEditor(path);
        else if (act === 'download') triggerDownload(apiServer(`/files/download?path=${encodeURIComponent(path)}`));
        else if (act === 'rename') {
          const res = await promptDialog({
            title: '重命名', message: `当前名称：${name}`, label: '新名称', value: name, confirmText: '重命名', iconName: 'file-pen-line',
          });
          if (!res.ok || res.value === name) return;
          try {
            await api(apiServer('/files/rename'), { method: 'POST', body: { path, newName: res.value } });
            showToast(`已重命名为「${res.value}」`, 'success');
            loadFiles(state.ui.filePath, { keepScroll: true });
          } catch (err) { showToast(err.message, 'error'); }
        } else if (act === 'delete') {
          const isDir = fileAct.dataset.type === 'dir';
          const res = await confirmDialog({
            title: `删除${isDir ? '文件夹' : '文件'}「${name}」？`,
            message: isDir
              ? '文件夹及其内部所有内容将被永久删除，且无法恢复。建议先创建一次备份。'
              : '该文件将被永久删除，且无法恢复。',
            confirmText: '永久删除', danger: true, iconName: 'trash-2',
          });
          if (!res.ok) return;
          try {
            await api(apiServer('/files/delete'), { method: 'POST', body: { paths: [path] } });
            showToast(`已删除「${name}」`, 'success');
            loadFiles(state.ui.filePath, { keepScroll: true });
          } catch (err) { showToast(err.message, 'error'); }
        }
        return;
      }
      const openBtn = ev.target.closest('[data-file-open]');
      const row = ev.target.closest('[data-file-row]');
      if (openBtn || row) {
        const target = openBtn || row;
        const openPath = openBtn ? openBtn.dataset.fileOpen : row.dataset.fileRow;
        const isDir = row ? row.dataset.type === 'dir' : false;
        const editable = row ? row.dataset.editable === '1' : false;
        if (isDir) loadFiles(openPath, { keepScroll: true });
        else if (editable) openFileEditor(openPath);
        else triggerDownload(apiServer(`/files/download?path=${encodeURIComponent(openPath)}`));
      }
    });

    if (toolbar) {
      const input = $('#file-upload-input');
      if (input) {
        input.addEventListener('change', () => {
          uploadFilesToCurrent(input.files);
          input.value = '';
        });
      }
    }
  };

  /* ============================================================
   * 备份
   * ============================================================ */

  async function refreshBackupsView() {
    if (state.ui.backupsFetching) return;
    state.ui.backupsFetching = true;
    try {
      const d = await api(apiServer('/backups'));
      if (!state.S) return;
      state.S.backups = d.backups;
      state.S.backupStats = d.stats;
      if (state.page === 'backups') renderPage({ keepScroll: true });
    } catch (err) {
      // 静默失败，避免实时事件刷屏
    } finally {
      state.ui.backupsFetching = false;
    }
  }

  function backupRowHtml(b) {
    const creating = b.status === 'creating';
    const failed = b.status === 'failed';
    const done = b.status === 'completed';
    return `
      <div class="backup-row ${creating ? 'is-creating' : ''}" data-backup-id="${esc(b.id)}">
        <span class="backup-ico ${failed ? 'failed' : ''}">${icon(failed ? 'circle-alert' : 'archive')}</span>
        <div class="backup-main">
          <div class="backup-title-line">
            <strong>${esc(b.name)}</strong>
            ${statusBadgeForBackup(b.status)}
            ${b.locked ? `<span class="lock-chip">${icon('lock', 'icon-12')}已锁定</span>` : ''}
          </div>
          <p class="backup-note">${esc(b.note || '由 Luna Raly面板创建')}</p>
          <div class="backup-meta">
            <span>${icon('clock', 'icon-13')}${fmtDate(b.createdAt)}</span>
            <span>${icon('hard-drive', 'icon-13')}${done ? fmtBytes(b.sizeBytes) : creating ? '正在计算…' : '—'}</span>
            <span>${icon('user-round', 'icon-13')}${esc(b.createdBy || '林澈')}</span>
            <span class="backup-file mono">${esc(b.fileName)}</span>
          </div>
          ${creating ? '<div class="backup-progress"><i></i></div>' : ''}
        </div>
        <div class="backup-actions">
          <button class="backup-act" type="button" data-backup-act="download" ${done ? '' : 'disabled'} title="下载备份归档">${icon('download', 'icon-17')}<span>下载</span></button>
          <button class="backup-act" type="button" data-backup-act="restore" ${done ? '' : 'disabled'} title="从此备份恢复">${icon('archive-restore', 'icon-17')}<span>恢复</span></button>
          <button class="backup-act icon-only ${b.locked ? 'active' : ''}" type="button" data-backup-act="lock" ${creating ? 'disabled' : ''} title="${b.locked ? '解锁备份' : '锁定后不可删除'}" aria-label="${b.locked ? '解锁备份' : '锁定备份'}">${icon(b.locked ? 'lock' : 'lock-open', 'icon-17')}</button>
          <button class="backup-act icon-only danger" type="button" data-backup-act="delete" ${b.locked || !done ? 'disabled' : ''} title="${b.locked ? '已锁定，无法删除' : '删除备份'}" aria-label="删除备份">${icon('trash-2', 'icon-17')}</button>
        </div>
      </div>`;
  }

  function backupsPageHtml() {
    const bks = state.S.backups || [];
    const stats = state.S.backupStats || { count: 0, totalBytes: 0, limit: state.S.server.limits.backups };
    const completed = bks.filter((b) => b.status === 'completed').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const last = completed[0];
    return `
      <div class="stat-row three">
        <div class="stat-card card spot">
          <span class="stat-ico tint-amber">${icon('archive')}</span>
          <div class="stat-main"><span>备份归档</span><strong>${stats.count}<small class="stat-of">/ ${stats.limit}</small></strong><small>最多保留 ${stats.limit} 份，超出时自动清理最旧未锁定备份</small></div>
        </div>
        <div class="stat-card card spot">
          <span class="stat-ico tint-blue">${icon('hard-drive')}</span>
          <div class="stat-main"><span>占用空间</span><strong>${fmtBytes(stats.totalBytes)}</strong><small>压缩归档总体积，不会占用服务器磁盘配额</small></div>
        </div>
        <div class="stat-card card spot">
          <span class="stat-ico tint-green">${icon('history')}</span>
          <div class="stat-main"><span>最近备份</span><strong>${last ? esc(relTime(last.createdAt)) : '暂无'}</strong><small>${last ? `${fmtDate(last.createdAt)} · ${esc(last.name)}` : '点击右侧按钮创建第一份备份'}</small></div>
        </div>
      </div>
      <section class="card backups-card spot">
        <div class="card-head">
          <div><h3 class="card-title">备份归档</h3><p class="card-sub">完整打包 /home/container 下的世界、插件与配置，可随时下载或恢复</p></div>
          <button class="btn btn-accent btn-sm" type="button" data-backup-new>${icon('plus', 'icon-16')}<span>立即备份</span></button>
        </div>
        ${bks.length ? `<div class="backup-list" id="backup-list">${bks.map(backupRowHtml).join('')}</div>` : `
          <div class="empty-state backups-empty">
            ${icon('archive')}
            <h4>还没有备份归档</h4>
            <p>创建第一份备份，把当前的世界、玩家数据与插件配置完整保存下来。</p>
            <div class="empty-actions"><button class="btn btn-accent" type="button" data-backup-new>${icon('plus', 'icon-16')}创建第一份备份</button></div>
          </div>`}
        <div class="backups-foot">
          <span>${icon('shield-check', 'icon-14')}恢复备份会先停止服务器，再用归档内容覆盖当前文件</span>
          <span>${icon('info', 'icon-14')}锁定后的备份不会被自动清理，也不能删除</span>
        </div>
      </section>`;
  }

  function openBackupModal() {
    const s = server();
    if (!s) return;
    openModal({
      className: 'modal-form',
      dismissible: true,
      html: `
        <form id="backup-form" novalidate>
          <div class="modal-head">
            <div><h3>创建备份</h3><p>打包 ${esc(s.name)} 的全部服务器文件，通常只需几秒钟</p></div>
            <button class="icon-btn ghost-btn" type="button" data-modal-close aria-label="关闭">${icon('x')}</button>
          </div>
          <div class="modal-body form-grid">
            <div class="field span-2">
              <label for="backup-name">备份名称（可选）</label>
              <input class="field-input" id="backup-name" type="text" maxlength="40" placeholder="留空则自动命名为「手动备份 · 12月23日 23:50」" autocomplete="off">
            </div>
            <div class="field span-2">
              <label for="backup-note">备注（可选）</label>
              <input class="field-input" id="backup-note" type="text" maxlength="100" placeholder="例如：主城改造前的完整快照" autocomplete="off">
            </div>
            <div class="field span-2 switch-row">
              <div><strong>创建后锁定备份</strong><small>锁定后不会被自动清理，也无法被删除，适合长期归档</small></div>
              <label class="switch"><input type="checkbox" id="backup-lock"><span class="switch-track"></span></label>
            </div>
            <div class="backup-tip span-2">${icon('info', 'icon-15')}<span>当前已使用 ${state.S.backups.length} / ${state.S.backupStats.limit} 个备份配额。归档会保存到独立存储，不会占用服务器磁盘配额。</span></div>
            <div class="modal-actions span-2">
              <button class="btn btn-soft" type="button" data-modal-close>取消</button>
              <button class="btn btn-accent" type="submit" id="backup-submit">${icon('archive', 'icon-17')}开始备份</button>
            </div>
          </div>
        </form>`,
      onMount: (modal, close) => {
        const form = $('#backup-form', modal);
        const submit = $('#backup-submit', modal);
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (submit.disabled) return;
          submit.disabled = true;
          submit.innerHTML = `<span class="spinner spinner-xs"></span>正在打包…`;
          try {
            const body = {
              name: $('#backup-name', modal).value.trim(),
              note: $('#backup-note', modal).value.trim(),
              locked: $('#backup-lock', modal).checked,
            };
            await api(apiServer('/backups'), { method: 'POST', body });
            close();
            showToast('已开始创建备份，完成后会通知你', 'success');
            await refreshBackupsView();
            if (state.page === 'overview') {
              // 概览页的动态列表稍后由 SSE 更新
            }
          } catch (err) {
            submit.disabled = false;
            submit.innerHTML = `${icon('archive', 'icon-17')}开始备份`;
            showToast(err.message, 'error', 4200);
          }
        });
        setTimeout(() => $('#backup-name', modal)?.focus(), 80);
      },
    });
  }

  async function handleBackupAction(id, action) {
    const s = state.S;
    const backup = s?.backups.find((b) => b.id === id);
    if (!backup) return;
    if (action === 'download') {
      if (backup.status !== 'completed') { showToast('备份尚未完成，暂时无法下载', 'info'); return; }
      triggerDownload(apiServer(`/backups/${encodeURIComponent(id)}/download`));
      return;
    }
    if (action === 'restore') {
      const res = await confirmDialog({
        title: '从这个备份恢复服务器？',
        message: `将使用「${esc(backup.name)}」（${fmtDate(backup.createdAt)} · ${fmtBytes(backup.sizeBytes)}）覆盖当前服务器文件。<br><br>服务器会先被停止，恢复完成后需要手动启动。此操作不可撤销，建议先创建一份当前状态的备份。`,
        confirmText: '停止并恢复', danger: true, iconName: 'archive-restore',
      });
      if (!res.ok) return;
      showToast('正在恢复备份，请稍候…', 'info', 2600);
      try {
        await api(apiServer(`/backups/${encodeURIComponent(id)}/restore`), { method: 'POST', body: {} });
        showToast('备份已恢复，启动服务器后生效', 'success', 3600);
        await refreshCurrentServer({ keepScroll: true });
      } catch (err) {
        showToast(err.message, 'error', 4200);
        await refreshCurrentServer({ keepScroll: true });
      }
      return;
    }
    if (action === 'lock') {
      try {
        await api(apiServer(`/backups/${encodeURIComponent(id)}/lock`), { method: 'POST', body: { locked: !backup.locked } });
        showToast(backup.locked ? '已解锁备份，可删除或自动清理' : '已锁定备份，不会被删除或自动清理', 'success');
        await refreshBackupsView();
      } catch (err) { showToast(err.message, 'error'); }
      return;
    }
    if (action === 'delete') {
      if (backup.locked) { showToast('该备份已锁定，请先解锁后再删除', 'warning'); return; }
      const res = await confirmDialog({
        title: `删除备份「${backup.name}」？`,
        message: `归档文件 ${esc(backup.fileName)} 将被永久删除，之后无法再恢复到这个时间点。`,
        confirmText: '删除备份', danger: true, iconName: 'trash-2',
      });
      if (!res.ok) return;
      try {
        await api(apiServer(`/backups/${encodeURIComponent(id)}`), { method: 'DELETE' });
        showToast('备份已删除', 'success');
        await refreshBackupsView();
      } catch (err) { showToast(err.message, 'error'); }
    }
  }

  PAGE_RENDERERS.backups = backupsPageHtml;
  PAGE_BINDERS.backups = function bindBackups() {
    const page = $('#page');
    page.addEventListener('click', (ev) => {
      const newBtn = ev.target.closest('[data-backup-new]');
      if (newBtn) { ev.preventDefault(); openBackupModal(); return; }
      const actBtn = ev.target.closest('[data-backup-act]');
      if (actBtn) {
        ev.preventDefault();
        if (actBtn.disabled) return;
        const row = actBtn.closest('[data-backup-id]');
        if (row) handleBackupAction(row.dataset.backupId, actBtn.dataset.backupAct);
      }
    });
  };
  /* ============================================================
   * 计划任务
   * ============================================================ */

  const SCHED_ACTIONS = {
    backup: { label: '备份服务器', icon: 'archive', tint: 'amber', desc: '完整打包世界、插件与配置' },
    command: { label: '执行控制台指令', icon: 'terminal', tint: 'blue', desc: '以控制台身份发送一条指令' },
    restart: { label: '重启服务器', icon: 'rotate-cw', tint: 'green', desc: '保存世界后平滑重启' },
    stop: { label: '停止服务器', icon: 'square', tint: 'gray', desc: '保存并停止服务器' },
    start: { label: '启动服务器', icon: 'play', tint: 'green', desc: '在离线状态下启动服务器' },
  };

  async function refreshSchedulesView() {
    if (state.ui.schedulesFetching) return;
    state.ui.schedulesFetching = true;
    try {
      const d = await api(apiServer('/schedules'));
      if (!state.S) return;
      state.S.schedules = d.schedules;
      if (state.page === 'schedules') renderPage({ keepScroll: true });
    } catch (err) {
      // 静默处理
    } finally {
      state.ui.schedulesFetching = false;
    }
  }

  function scheduleRowHtml(sch) {
    const meta = SCHED_ACTIONS[sch.action] || SCHED_ACTIONS.command;
    const busy = state.scheduleBusy === sch.id;
    const lastLabel = sch.lastStatus === 'success' ? '成功' : sch.lastStatus === 'skipped' ? '已跳过' : sch.lastStatus === 'failed' ? '失败' : '';
    const lastClass = sch.lastStatus === 'success' ? 'green' : sch.lastStatus === 'failed' ? 'red' : 'gray';
    return `
      <div class="sched-row ${sch.enabled ? '' : 'is-disabled'}" data-sched-id="${esc(sch.id)}">
        <span class="sched-ico tint-${meta.tint}">${icon(meta.icon)}</span>
        <div class="sched-main">
          <div class="sched-title-line">
            <strong>${esc(sch.name)}</strong>
            <span class="mini-badge gray">${meta.label}</span>
            ${sch.action === 'command' && sch.payload ? `<code class="sched-payload">${esc(sch.payload)}</code>` : ''}
            ${sch.lastStatus ? `<span class="mini-badge ${lastClass}">上次${lastLabel}</span>` : ''}
          </div>
          <p class="sched-desc">${esc(sch.description || meta.desc)}</p>
          <div class="sched-meta">
            <span>${icon('calendar-clock', 'icon-13')}${esc(describeCron(sch.cron))}<code>${esc(sch.cron)}</code></span>
            <span>${icon('timer', 'icon-13')}${sch.enabled ? `下次 ${esc(nextRunLabel(sch.nextRunAt))} · ${esc(timeUntil(sch.nextRunAt))}` : '任务已停用'}</span>
            ${sch.lastRunAt ? `<span>${icon('history', 'icon-13')}上次运行 ${esc(relTime(sch.lastRunAt))}${sch.lastMessage ? ` · ${esc(sch.lastMessage)}` : ''}</span>` : ''}
          </div>
        </div>
        <div class="sched-actions">
          <button class="icon-btn soft-btn" type="button" data-sched-act="run" title="立即运行一次" aria-label="立即运行" ${busy ? 'disabled' : ''}>${busy ? '<span class="spinner spinner-xs"></span>' : icon('play', 'icon-16')}</button>
          <button class="icon-btn soft-btn danger-hover" type="button" data-sched-act="delete" title="删除任务" aria-label="删除任务" ${busy ? 'disabled' : ''}>${icon('trash-2', 'icon-16')}</button>
          <label class="switch" title="${sch.enabled ? '点击停用' : '点击启用'}">
            <input type="checkbox" data-sched-toggle ${sch.enabled ? 'checked' : ''} ${busy ? 'disabled' : ''} aria-label="启用或停用任务">
            <span class="switch-track"></span>
          </label>
        </div>
      </div>`;
  }

  function schedulesPageHtml() {
    const list = state.S.schedules || [];
    const enabled = list.filter((s) => s.enabled);
    const next = enabled.filter((s) => s.nextRunAt).sort((a, b) => new Date(a.nextRunAt) - new Date(b.nextRunAt))[0];
    const lastRun = list.filter((s) => s.lastRunAt).sort((a, b) => new Date(b.lastRunAt) - new Date(a.lastRunAt))[0];
    return `
      <div class="stat-row three">
        <div class="stat-card card spot">
          <span class="stat-ico tint-teal">${icon('calendar-clock')}</span>
          <div class="stat-main"><span>已启用任务</span><strong>${enabled.length}<small class="stat-of">/ ${list.length}</small></strong><small>计划任务由面板常驻调度器每 5 秒检查一次</small></div>
        </div>
        <div class="stat-card card spot">
          <span class="stat-ico tint-blue">${icon('timer')}</span>
          <div class="stat-main"><span>下次执行</span><strong class="stat-text">${next ? esc(nextRunLabel(next.nextRunAt)) : '暂无安排'}</strong><small>${next ? `${esc(next.name)} · ${esc(timeUntil(next.nextRunAt))}` : '启用一个任务后会自动安排'}</small></div>
        </div>
        <div class="stat-card card spot">
          <span class="stat-ico tint-green">${icon('history')}</span>
          <div class="stat-main"><span>最近执行</span><strong class="stat-text">${lastRun ? esc(relTime(lastRun.lastRunAt)) : '尚未执行'}</strong><small>${lastRun ? `${esc(lastRun.name)} · ${lastRun.lastStatus === 'success' ? '执行成功' : lastRun.lastStatus === 'skipped' ? '已跳过' : lastRun.lastStatus === 'failed' ? '执行失败' : '已触发'}` : '点击任务右侧的播放按钮可立即运行'}</small></div>
        </div>
      </div>
      <section class="card sched-card spot">
        <div class="card-head">
          <div><h3 class="card-title">计划任务</h3><p class="card-sub">按 Cron 周期自动备份、保存、重启或执行指令 · 所有时间均为 Asia/Shanghai（UTC+8）</p></div>
          <button class="btn btn-accent btn-sm" type="button" data-sched-new>${icon('plus', 'icon-16')}<span>新建任务</span></button>
        </div>
        ${list.length ? `<div class="sched-list" id="sched-list">${list.map(scheduleRowHtml).join('')}</div>` : `
          <div class="empty-state sched-empty">
            ${icon('calendar-clock')}
            <h4>还没有计划任务</h4>
            <p>创建第一个定时任务，让备份、保存世界与重启在无人值守时也能自动完成。</p>
            <div class="empty-actions"><button class="btn btn-accent" type="button" data-sched-new>${icon('plus', 'icon-16')}新建任务</button></div>
          </div>`}
        <div class="sched-foot">
          <span>${icon('info', 'icon-14')}目标服务器未运行时，指令与重启类任务会被自动跳过并记录状态</span>
          <span>${icon('shield-check', 'icon-14')}每次执行都会写入服务器动态</span>
        </div>
      </section>`;
  }

  function scheduleCycleFieldsHtml(freq, cfg = {}) {
    if (freq === 'daily') {
      return `
        <div class="field">
          <label for="sched-time">每天的执行时间</label>
          <input class="field-input time-input" id="sched-time" type="time" value="${cfg.time || '04:00'}">
          <small>每天在此时自动执行一次，推荐安排在低峰期</small>
        </div>`;
    }
    if (freq === 'hourly') {
      return `
        <div class="cycle-grid">
          <div class="field">
            <label for="sched-every">每隔多少小时</label>
            <div class="input-affix"><input class="field-input" id="sched-every" type="number" min="1" max="23" value="${cfg.every || 6}"><span>小时</span></div>
          </div>
          <div class="field">
            <label for="sched-minute">在每小时的第几分钟</label>
            <div class="input-affix"><input class="field-input" id="sched-minute" type="number" min="0" max="59" value="${cfg.minute || 0}"><span>分</span></div>
          </div>
        </div>`;
    }
    if (freq === 'weekly') {
      return `
        <div class="cycle-grid">
          <div class="field">
            <label for="sched-weekday">星期</label>
            <div class="select-wrap"><select class="field-input" id="sched-weekday">
              ${[['1', '周一'], ['2', '周二'], ['3', '周三'], ['4', '周四'], ['5', '周五'], ['6', '周六'], ['0', '周日']].map(([v, l]) => `<option value="${v}" ${String(cfg.weekday ?? '1') === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select>${icon('chevron-down', 'icon-16')}</div>
          </div>
          <div class="field">
            <label for="sched-time">执行时间</label>
            <input class="field-input time-input" id="sched-time" type="time" value="${cfg.time || '04:00'}">
          </div>
        </div>`;
    }
    return `
      <div class="field">
        <label for="sched-cron">自定义 Cron 表达式</label>
        <input class="field-input mono-input" id="sched-cron" type="text" value="${cfg.cron || '0 4 * * *'}" placeholder="分 时 日 月 周，例如 0 4 * * *" autocomplete="off" spellcheck="false">
        <small>五个字段依次为：分钟（0-59）、小时（0-23）、日（1-31）、月（1-12）、星期（0-7，0 和 7 都表示周日）</small>
      </div>`;
  }

  function computeScheduleCron(modal) {
    const activeFreq = $('.form-seg .seg-btn.active', modal)?.dataset.freq || 'daily';
    if (activeFreq === 'hourly') {
      const every = Number($('#sched-every', modal)?.value);
      const minute = Number($('#sched-minute', modal)?.value);
      if (!Number.isInteger(every) || every < 1 || every > 23) return { cron: '', error: '间隔小时需为 1–23 的整数' };
      if (!Number.isInteger(minute) || minute < 0 || minute > 59) return { cron: '', error: '分钟需为 0–59 的整数' };
      return { cron: `${minute} */${every} * * *` };
    }
    if (activeFreq === 'custom') {
      const cron = ($('#sched-cron', modal)?.value || '').trim().replace(/\s+/g, ' ');
      if (cron.split(' ').length !== 5 || !/^[\d*,/\-\s]+$/.test(cron)) return { cron: '', error: 'Cron 表达式需要 5 个字段，且只包含数字与 * , / -' };
      return { cron };
    }
    const time = $('#sched-time', modal)?.value || '04:00';
    const [hh, mm] = time.split(':').map(Number);
    if (!Number.isInteger(hh) || !Number.isInteger(mm)) return { cron: '', error: '请选择有效的执行时间' };
    if (activeFreq === 'weekly') {
      const weekday = $('#sched-weekday', modal)?.value ?? '1';
      return { cron: `${mm} ${hh} * * ${weekday}` };
    }
    return { cron: `${mm} ${hh} * * *` };
  }

  function updateSchedulePreview(modal) {
    const result = computeScheduleCron(modal);
    const descEl = $('#sched-cron-preview', modal);
    const codeEl = $('#sched-cron-code', modal);
    const box = $('.sched-preview', modal);
    if (!descEl || !codeEl) return;
    if (result.error) {
      descEl.textContent = result.error;
      codeEl.textContent = '无效表达式';
      box.classList.add('invalid');
      return;
    }
    box.classList.remove('invalid');
    descEl.textContent = describeCron(result.cron);
    codeEl.textContent = result.cron;
  }

  function openScheduleModal() {
    const s = server();
    if (!s) return;
    openModal({
      className: 'modal-form modal-sched',
      dismissible: true,
      html: `
        <form id="sched-form" novalidate>
          <div class="modal-head">
            <div><h3>新建计划任务</h3><p>为 ${esc(s.name)} 安排一项自动执行的日常任务</p></div>
            <button class="icon-btn ghost-btn" type="button" data-modal-close aria-label="关闭">${icon('x')}</button>
          </div>
          <div class="modal-body form-grid">
            <div class="field span-2">
              <label for="sched-name">任务名称</label>
              <input class="field-input" id="sched-name" type="text" maxlength="30" placeholder="例如：每日凌晨自动备份" autocomplete="off">
            </div>
            <div class="field">
              <label for="sched-action">任务动作</label>
              <div class="select-wrap">
                <select class="field-input" id="sched-action">
                  ${Object.entries(SCHED_ACTIONS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}
                </select>${icon('chevron-down', 'icon-16')}
              </div>
            </div>
            <div class="field">
              <label>重复周期</label>
              <div class="segmented form-seg" id="sched-freq">
                <button class="seg-btn active" type="button" data-freq="daily">每天</button>
                <button class="seg-btn" type="button" data-freq="hourly">每 N 小时</button>
                <button class="seg-btn" type="button" data-freq="weekly">每周</button>
                <button class="seg-btn" type="button" data-freq="custom">自定义</button>
              </div>
            </div>
            <div class="field span-2" id="sched-payload-field" hidden>
              <label for="sched-payload">服务器指令</label>
              <input class="field-input mono-input" id="sched-payload" type="text" maxlength="200" placeholder="save-all" autocomplete="off" spellcheck="false">
              <small>不需要输入前导斜杠。服务器未运行时，本次任务会被跳过。</small>
            </div>
            <div class="field span-2" id="sched-cycle-fields">${scheduleCycleFieldsHtml('daily', {})}</div>
            <div class="field span-2">
              <label for="sched-desc">备注（可选）</label>
              <input class="field-input" id="sched-desc" type="text" maxlength="80" placeholder="给未来的自己留一句说明" autocomplete="off">
            </div>
            <div class="field span-2 switch-row">
              <div><strong>创建后立即启用</strong><small>关闭后任务会保持停用状态，可随时在列表中打开</small></div>
              <label class="switch"><input type="checkbox" id="sched-enabled" checked><span class="switch-track"></span></label>
            </div>
            <div class="sched-preview span-2">${icon('calendar-clock', 'icon-17')}<span>执行周期：<b id="sched-cron-preview">每天 04:00</b></span><code id="sched-cron-code">0 4 * * *</code></div>
            <div class="modal-actions span-2">
              <button class="btn btn-soft" type="button" data-modal-close>取消</button>
              <button class="btn btn-accent" type="submit" id="sched-submit">${icon('calendar-plus', 'icon-17')}创建任务</button>
            </div>
          </div>
        </form>`,
      onMount: (modal, close) => {
        const form = $('#sched-form', modal);
        const actionSel = $('#sched-action', modal);
        const payloadField = $('#sched-payload-field', modal);
        const cycleWrap = $('#sched-cycle-fields', modal);
        const freqGroup = $('#sched-freq', modal);
        const submit = $('#sched-submit', modal);
        let freq = 'daily';

        const syncPayload = () => {
          const isCmd = actionSel.value === 'command';
          payloadField.hidden = !isCmd;
          if (isCmd) {
            payloadField.querySelector('input').required = true;
            setTimeout(() => { if (isCmd) $('#sched-payload', modal)?.focus(); }, 40);
          }
        };
        actionSel.addEventListener('change', syncPayload);
        freqGroup.addEventListener('click', (ev) => {
          const btn = ev.target.closest('[data-freq]');
          if (!btn) return;
          freq = btn.dataset.freq;
          $$('.seg-btn', freqGroup).forEach((b) => b.classList.toggle('active', b === btn));
          cycleWrap.innerHTML = scheduleCycleFieldsHtml(freq, {});
          updateSchedulePreview(modal);
        });
        modal.addEventListener('input', (ev) => {
          if (ev.target.closest('#sched-cycle-fields, #sched-cron')) updateSchedulePreview(modal);
        });
        modal.addEventListener('change', (ev) => {
          if (ev.target.closest('#sched-cycle-fields')) updateSchedulePreview(modal);
        });

        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (submit.disabled) return;
          const name = $('#sched-name', modal).value.trim();
          if (name.length < 2) { showToast('任务名称至少需要 2 个字符', 'warning'); $('#sched-name', modal).focus(); return; }
          const action = actionSel.value;
          const payload = $('#sched-payload', modal).value.trim();
          if (action === 'command' && !payload) { showToast('请填写需要执行的服务器指令', 'warning'); $('#sched-payload', modal).focus(); return; }
          const result = computeScheduleCron(modal);
          if (result.error) { showToast(result.error, 'warning'); return; }
          submit.disabled = true;
          submit.innerHTML = `<span class="spinner spinner-xs"></span>正在创建…`;
          try {
            await api(apiServer('/schedules'), {
              method: 'POST',
              body: {
                name, action, payload, cron: result.cron,
                description: $('#sched-desc', modal).value.trim(),
                enabled: $('#sched-enabled', modal).checked,
              },
            });
            close();
            showToast(`计划任务「${name}」已创建`, 'success');
            await refreshSchedulesView();
          } catch (err) {
            submit.disabled = false;
            submit.innerHTML = `${icon('calendar-plus', 'icon-17')}创建任务`;
            showToast(err.message, 'error', 4200);
          }
        });
        syncPayload();
        updateSchedulePreview(modal);
        setTimeout(() => $('#sched-name', modal)?.focus(), 90);
      },
    });
  }

  PAGE_RENDERERS.schedules = schedulesPageHtml;
  PAGE_BINDERS.schedules = function bindSchedules() {
    const page = $('#page');
    page.addEventListener('click', async (ev) => {
      if (ev.target.closest('[data-sched-new]')) {
        ev.preventDefault();
        openScheduleModal();
        return;
      }
      const actBtn = ev.target.closest('[data-sched-act]');
      if (actBtn) {
        ev.preventDefault();
        if (actBtn.disabled) return;
        const row = actBtn.closest('[data-sched-id]');
        if (!row) return;
        const id = row.dataset.schedId;
        const sch = state.S.schedules.find((x) => x.id === id);
        if (!sch) return;
        const act = actBtn.dataset.schedAct;
        if (act === 'delete') {
          const res = await confirmDialog({
            title: `删除计划任务「${sch.name}」？`,
            message: `删除后不再按 ${esc(sch.cron)} 自动执行，已产生的备份和日志不会受到影响。`,
            confirmText: '删除任务', danger: true, iconName: 'trash-2',
          });
          if (!res.ok) return;
          try {
            await api(apiServer(`/schedules/${encodeURIComponent(id)}`), { method: 'DELETE' });
            showToast('计划任务已删除', 'success');
            await refreshSchedulesView();
          } catch (err) { showToast(err.message, 'error'); }
        } else if (act === 'run') {
          if (state.scheduleBusy) return;
          state.scheduleBusy = id;
          renderPage({ keepScroll: true });
          try {
            const d = await api(apiServer(`/schedules/${encodeURIComponent(id)}/run`), { method: 'POST', body: {} });
            const type = d.status === 'success' ? 'success' : d.status === 'skipped' ? 'info' : 'error';
            showToast(`${d.status === 'success' ? '执行成功' : d.status === 'skipped' ? '已跳过' : '执行失败'}：${d.message || ''}`, type, 4200);
          } catch (err) {
            showToast(err.message, 'error', 4200);
          } finally {
            state.scheduleBusy = null;
            await refreshSchedulesView();
          }
        }
      }
    });
    page.addEventListener('change', async (ev) => {
      const toggle = ev.target.closest('[data-sched-toggle]');
      if (!toggle) return;
      const row = toggle.closest('[data-sched-id]');
      const id = row?.dataset.schedId;
      const sch = state.S.schedules.find((x) => x.id === id);
      if (!sch) return;
      toggle.disabled = true;
      const enabled = toggle.checked;
      try {
        await api(apiServer(`/schedules/${encodeURIComponent(id)}`), { method: 'PATCH', body: { enabled } });
        sch.enabled = enabled;
        showToast(enabled ? `已启用「${sch.name}」` : `已停用「${sch.name}」`, 'success', 2200);
        await refreshSchedulesView();
      } catch (err) {
        toggle.checked = !enabled;
        toggle.disabled = false;
        showToast(err.message, 'error');
      }
    });
  };

  /* ============================================================
   * 网络
   * ============================================================ */

  function networkPageHtml() {
    const s = server();
    const node = state.S.node || { name: '未分配节点', fqdn: '—', ip: '—' };
    const allocs = s.allocations || [];
    const primary = allocs.find((a) => a.primary) || allocs[0];
    const full = allocs.length >= s.limits.ports;
    const sftpUser = `${s.slug}.${s.identifier}`;
    const sftpHost = node.fqdn || 'sz1.lunarly.cn';
    const sftpPort = 2022;
    const dnsTarget = node.fqdn || 'sz1.lunarly.cn';
    return `
      <div class="network-grid">
        <section class="card net-card spot">
          <div class="card-head">
            <div><h3 class="card-title">端口分配</h3><p class="card-sub">主端口用于玩家连接，附加端口可用于 Query、RCON 或基岩互通</p></div>
            <span class="quota-chip">${icon('network', 'icon-14')}${allocs.length} / ${s.limits.ports} 个端口</span>
          </div>
          <div class="primary-alloc">
            <div class="pa-main">
              <span class="pa-label">${icon('star', 'icon-14')}主连接地址</span>
              <strong class="pa-addr">${esc(primary.alias || s.domain || sftpHost)}<em>:${primary.port}</em></strong>
              <span class="pa-sub">${icon('server', 'icon-14')}${esc(node.name)} · ${esc(node.ip || '0.0.0.0')} · 端口 ${primary.port}</span>
            </div>
            <div class="pa-actions">
              <button class="btn btn-dark btn-sm" type="button" data-copy="${esc(serverAddress(s))}">${icon('copy', 'icon-16')}<span>复制地址</span></button>
            </div>
          </div>
          <div class="alloc-list" id="alloc-list">
            ${allocs.map((a) => {
              const displayIp = a.ip === '127.0.0.1' ? '127.0.0.1' : (node.ip || '0.0.0.0');
              return `
                <div class="alloc-row ${a.primary ? 'primary' : ''}" data-alloc-id="${esc(a.id)}">
                  <span class="alloc-ico">${icon(a.primary ? 'radio' : 'circle-dot')}</span>
                  <div class="alloc-main">
                    <div class="alloc-title-line">
                      <strong class="alloc-port">${a.port}</strong>
                      ${a.primary ? `<span class="mini-badge green">主端口</span>` : `<span class="mini-badge gray">附加端口</span>`}
                      <code>${esc(displayIp)}:${a.port}</code>
                    </div>
                    <p class="alloc-sub">
                      ${a.alias ? `<span class="alloc-alias">${icon('globe', 'icon-13')}${esc(a.alias)}</span>` : ''}
                      <span>${esc(a.notes || '附加端口')}</span>
                    </p>
                  </div>
                  <div class="alloc-actions">
                    ${a.primary ? `<span class="alloc-primary-mark">${icon('check', 'icon-14')}当前使用</span>` : `<button class="soft-text-btn" type="button" data-alloc-primary="${esc(a.id)}">设为主端口</button><button class="icon-btn soft-btn danger-hover" type="button" data-alloc-delete="${esc(a.id)}" title="删除端口" aria-label="删除端口">${icon('trash-2', 'icon-16')}</button>`}
                  </div>
                </div>`;
            }).join('')}
          </div>
          <div class="net-foot">
            <span>${icon('info', 'icon-14')}修改主端口后，连接地址会立即更新；正在游戏的玩家需要重新连接。</span>
            <button class="btn btn-soft btn-sm" type="button" data-alloc-add ${full ? 'disabled' : ''}>${icon('plus', 'icon-16')}<span>${full ? '端口配额已用完' : '添加端口'}</span></button>
          </div>
        </section>

        <aside class="net-aside">
          <section class="card sftp-card spot">
            <div class="card-head">
              <div><h3 class="card-title">SFTP 访问</h3><p class="card-sub">通过节点守护进程安全传输文件</p></div>
              <span class="card-ico tint-blue">${icon('key-round')}</span>
            </div>
            <div class="cred-list">
              <div class="cred-row"><span>主机地址</span><strong>${esc(sftpHost)}</strong><button class="copy-mini" type="button" data-copy="${esc(sftpHost)}" title="复制主机地址">${icon('copy', 'icon-14')}</button></div>
              <div class="cred-row"><span>端口</span><strong>${sftpPort}</strong><button class="copy-mini" type="button" data-copy="${sftpPort}" title="复制端口">${icon('copy', 'icon-14')}</button></div>
              <div class="cred-row"><span>用户名</span><strong class="mono">${esc(sftpUser)}</strong><button class="copy-mini" type="button" data-copy="${esc(sftpUser)}" title="复制用户名">${icon('copy', 'icon-14')}</button></div>
              <div class="cred-row"><span>认证方式</span><strong>面板密码 / SSH 密钥</strong></div>
            </div>
            <p class="aside-note">${icon('shield-check', 'icon-14')}SFTP 仅可访问此服务器的 <code>/home/container</code> 目录，无法浏览其他实例或宿主机文件。</p>
          </section>

          <section class="card dns-card spot">
            <div class="card-head">
              <div><h3 class="card-title">DNS 与域名</h3><p class="card-sub">将玩家指向你的服务器</p></div>
              <span class="mini-badge green"><i class="dot dot-online"></i>已生效</span>
            </div>
            <div class="dns-flow">
              <div class="dns-node"><small>玩家连接域名</small><strong>${esc(s.domain || sftpHost)}</strong></div>
              <span class="dns-arrow">${icon('arrow-right')}</span>
              <div class="dns-node"><small>节点 Wings 入口</small><strong>${esc(dnsTarget)}</strong></div>
            </div>
            <div class="cred-list dns-list">
              <div class="cred-row"><span>记录类型</span><strong>SRV / A</strong></div>
              <div class="cred-row"><span>目标端口</span><strong>${primary.port}</strong></div>
              <div class="cred-row"><span>节点地址</span><strong>${esc(node.ip || '0.0.0.0')}</strong></div>
            </div>
            <p class="aside-note">${icon('info', 'icon-14')}域名在「端口分配」中修改别名后会自动更新，DNS 解析通常在 5 分钟内生效。</p>
          </section>
        </aside>
      </div>`;
  }

  PAGE_RENDERERS.network = networkPageHtml;
  PAGE_BINDERS.network = function bindNetwork() {
    const page = $('#page');
    page.addEventListener('click', async (ev) => {
      const s = server();
      if (!s) return;
      const addBtn = ev.target.closest('[data-alloc-add]');
      if (addBtn) {
        ev.preventDefault();
        if (addBtn.disabled) return;
        addBtn.disabled = true;
        addBtn.innerHTML = `<span class="spinner spinner-xs"></span><span>正在分配…</span>`;
        try {
          const d = await api(apiServer('/allocations'), { method: 'POST', body: {} });
          s.allocations = d.allocations;
          showToast(`已添加端口 ${d.allocation.port}`, 'success');
          renderPage({ keepScroll: true });
        } catch (err) {
          addBtn.disabled = false;
          addBtn.innerHTML = `${icon('plus', 'icon-16')}<span>添加端口</span>`;
          showToast(err.message, 'error');
        }
        return;
      }
      const primaryBtn = ev.target.closest('[data-alloc-primary]');
      if (primaryBtn) {
        ev.preventDefault();
        const id = primaryBtn.dataset.allocPrimary;
        const alloc = s.allocations.find((a) => a.id === id);
        if (!alloc) return;
        const res = await confirmDialog({
          title: `将端口 ${alloc.port} 设为主端口？`,
          message: `玩家连接地址将切换为 ${esc(alloc.alias || s.domain)}:${alloc.port}，旧主端口仍会保留为附加端口。在线玩家需要重新连接。`,
          confirmText: '设为主端口', iconName: 'network',
        });
        if (!res.ok) return;
        try {
          const d = await api(apiServer(`/allocations/${encodeURIComponent(id)}`), { method: 'PATCH', body: { primary: true } });
          s.allocations = d.allocations;
          if (d.summary) applySummaryToState(d.summary);
          showToast(`主端口已切换为 ${alloc.port}`, 'success');
          renderPage({ keepScroll: true });
        } catch (err) { showToast(err.message, 'error'); }
        return;
      }
      const delBtn = ev.target.closest('[data-alloc-delete]');
      if (delBtn) {
        ev.preventDefault();
        const id = delBtn.dataset.allocDelete;
        const alloc = s.allocations.find((a) => a.id === id);
        if (!alloc) return;
        const res = await confirmDialog({
          title: `删除端口 ${alloc.port}？`,
          message: `端口 ${alloc.port}（${esc(alloc.notes || '附加端口')}）将从服务器移除，使用此端口的服务会无法连接。`,
          confirmText: '删除端口', danger: true, iconName: 'trash-2',
        });
        if (!res.ok) return;
        try {
          const d = await api(apiServer(`/allocations/${encodeURIComponent(id)}`), { method: 'DELETE' });
          s.allocations = d.allocations;
          showToast(`已删除端口 ${alloc.port}`, 'success');
          renderPage({ keepScroll: true });
        } catch (err) { showToast(err.message, 'error'); }
      }
    });
  };

  /* ============================================================
   * 启动
   * ============================================================ */

  function resolveCommandFromValues(template, values) {
    return String(template || '').replace(/\{\{(\w+)\}\}/g, (m, key) => (key in values ? values[key] : m));
  }

  function startupVarFieldHtml(v) {
    const id = `var-${v.key}`;
    if (v.type === 'switch') {
      return `
        <div class="field var-field var-switch">
          <div class="var-switch-text">
            <label for="${id}">${esc(v.label)}</label>
            <small>${esc(v.help || '')}</small>
          </div>
          <label class="switch"><input id="${id}" type="checkbox" data-var-key="${esc(v.key)}" data-var-type="switch" ${v.value === 'true' ? 'checked' : ''}><span class="switch-track"></span></label>
        </div>`;
    }
    if (v.type === 'select') {
      return `
        <div class="field var-field">
          <label for="${id}">${esc(v.label)}</label>
          <div class="select-wrap">
            <select class="field-input" id="${id}" data-var-key="${esc(v.key)}" data-var-type="select">
              ${(v.options || []).map((opt) => `<option value="${esc(opt)}" ${String(v.value) === String(opt) ? 'selected' : ''}>${esc(opt)}</option>`).join('')}
            </select>${icon('chevron-down', 'icon-16')}
          </div>
          <small>${esc(v.help || '')}</small>
        </div>`;
    }
    return `
      <div class="field var-field">
        <label for="${id}">${esc(v.label)}</label>
        <input class="field-input ${v.type === 'number' ? 'short-input' : ''}" id="${id}" type="${v.type === 'number' ? 'number' : 'text'}" data-var-key="${esc(v.key)}" data-var-type="${esc(v.type)}" value="${esc(v.value)}" ${v.type === 'number' ? 'step="1"' : ''} autocomplete="off">
        <small>${esc(v.help || '')}</small>
      </div>`;
  }

  function startupPageHtml() {
    const s = server();
    const st = s.startup;
    const node = state.S.node;
    const javaVer = st.variables.find((v) => v.key === 'JAVA_VERSION')?.value || '21';
    const resolved = resolveCommandFromValues(st.template, Object.fromEntries(st.variables.map((v) => [v.key, v.value])));
    const steps = [
      ['shield-check', '校验 EULA 与启动变量', '确认已同意 Minecraft EULA，并检查内存、核心与端口等变量'],
      ['sliders-horizontal', '解析 JVM 启动参数', '把变量填入启动指令模板，生成带 Aikar 优化参数的 Java 命令'],
      ['box', '加载世界与插件', '守护进程在独立容器中启动进程，加载世界存档、数据包与插件'],
      ['wifi', '开放端口并接受连接', '主端口开始监听，玩家可通过连接地址加入服务器'],
    ];
    return `
      <div class="startup-grid">
        <div class="startup-left">
          <section class="card command-card spot">
            <div class="card-head">
              <div><h3 class="card-title">启动指令</h3><p class="card-sub">由启动变量自动解析生成，修改变量后会实时预览</p></div>
              <button class="icon-btn soft-btn" type="button" data-copy="${esc(resolved)}" title="复制启动指令" aria-label="复制启动指令">${icon('copy', 'icon-18')}</button>
            </div>
            <div class="command-code" id="command-preview">${commandHighlight(resolved)}</div>
            <div class="command-foot"><span>${icon('info', 'icon-13')}重启服务器后生效</span><span>${esc(s.software)} ${esc(s.version)} · 模板变量 {{MIN_MEMORY}} {{MAX_MEMORY}} {{SERVER_JAR}}</span></div>
          </section>

          <section class="card vars-card spot">
            <div class="card-head">
              <div><h3 class="card-title">启动变量</h3><p class="card-sub">修改会在下次启动或重启后生效，不会中断正在运行的服务器</p></div>
              <span class="dirty-chip" id="startup-dirty" hidden><i></i>有未保存的更改</span>
            </div>
            <form id="startup-form" class="vars-grid" novalidate>
              ${st.variables.map(startupVarFieldHtml).join('')}
              <div class="vars-actions">
                <span class="vars-hint" id="startup-hint">${icon('info', 'icon-14')}共 ${st.variables.length} 个变量</span>
                <button class="btn btn-soft btn-sm" type="button" id="startup-reset">${icon('rotate-ccw', 'icon-16')}<span>还原</span></button>
                <button class="btn btn-accent btn-sm" type="submit" id="startup-save" disabled>${icon('save', 'icon-16')}<span>保存更改</span></button>
              </div>
            </form>
          </section>
        </div>

        <aside class="startup-aside">
          <section class="card start-steps-card spot">
            <div class="card-head"><div><h3 class="card-title">启动流程</h3><p class="card-sub">每次开服时守护进程依次执行</p></div></div>
            <div class="startup-steps">
              ${steps.map(([ico, title, desc], i) => `
                <div class="startup-step">
                  <span class="step-num">${i + 1}</span>
                  <div class="step-main"><strong>${icon(ico, 'icon-16')}${esc(title)}</strong><p>${esc(desc)}</p></div>
                </div>`).join('')}
            </div>
          </section>
          <section class="card runtime-info-card spot">
            <div class="card-head"><div><h3 class="card-title">当前运行环境</h3><p class="card-sub">守护进程与节点信息</p></div></div>
            <div class="info-rows">
              <div><span>服务端核心</span><b>${esc(s.software)} ${esc(s.version)}</b></div>
              <div><span>Java 运行时</span><b>OpenJDK ${esc(javaVer)} · 64 位</b></div>
              <div><span>进程管理</span><b>Wings v1.13.3 · Docker</b></div>
              <div><span>所在节点</span><b>${esc(node?.name || '未分配节点')}</b></div>
            </div>
            <p class="aside-note">${icon('shield-check', 'icon-14')}每个服务器运行在独立容器内，CPU、内存与磁盘均受配额保护。</p>
          </section>
        </aside>
      </div>`;
  }

  PAGE_RENDERERS.startup = startupPageHtml;
  PAGE_BINDERS.startup = function bindStartup() {
    const s = server();
    const form = $('#startup-form');
    if (!s || !form) return;
    const st = s.startup;
    const initial = Object.fromEntries(st.variables.map((v) => [v.key, v.value]));
    const dirtyEl = $('#startup-dirty');
    const saveBtn = $('#startup-save');
    const hintEl = $('#startup-hint');
    const preview = $('#command-preview');

    const readValues = () => {
      const values = {};
      $$('[data-var-key]', form).forEach((el) => {
        values[el.dataset.varKey] = el.dataset.varType === 'switch' ? (el.checked ? 'true' : 'false') : el.value;
      });
      return values;
    };
    const updatePreview = () => {
      const values = readValues();
      const resolved = resolveCommandFromValues(st.template, values);
      if (preview) preview.innerHTML = commandHighlight(resolved);
      const changed = Object.keys(initial).filter((k) => initial[k] !== values[k]);
      const dirty = changed.length > 0;
      if (dirtyEl) dirtyEl.hidden = !dirty;
      if (saveBtn) saveBtn.disabled = !dirty;
      if (hintEl) hintEl.innerHTML = dirty ? `${icon('circle-dot', 'icon-14')}已修改 ${changed.length} 个变量，等待保存` : `${icon('info', 'icon-14')}共 ${st.variables.length} 个变量`;
    };
    form.addEventListener('input', updatePreview);
    form.addEventListener('change', updatePreview);
    const resetBtn = $('#startup-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        if (saveBtn && saveBtn.disabled) return;
        renderPage({ keepScroll: true });
      });
    }
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!saveBtn || saveBtn.disabled) return;
      const values = readValues();
      const changed = {};
      Object.keys(initial).forEach((k) => { if (initial[k] !== values[k]) changed[k] = values[k]; });
      if (!Object.keys(changed).length) { showToast('没有需要保存的更改', 'info', 1800); return; }
      saveBtn.disabled = true;
      const oldHtml = saveBtn.innerHTML;
      saveBtn.innerHTML = `<span class="spinner spinner-xs"></span><span>保存中…</span>`;
      try {
        const d = await api(apiServer('/startup'), { method: 'PATCH', body: { variables: changed } });
        s.startup = d.startup;
        showToast('启动变量已保存，将在下次启动时生效', 'success', 3200);
        renderPage({ keepScroll: true });
      } catch (err) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = oldHtml;
        showToast(err.message, 'error', 4200);
      }
    });
  };
  /* ============================================================
   * 设置
   * ============================================================ */

  function quotaRow(label, detail, value, cls) {
    return `
      <div class="quota-row">
        <div class="quota-top"><span>${esc(label)}</span><b>${esc(detail)}</b></div>
        <div class="quota-bar"><i class="bar-${cls}" style="width:${clamp(value, 0, 100).toFixed(1)}%"></i></div>
      </div>`;
  }

  function settingsPageHtml() {
    const s = server();
    const stats = state.S.backupStats || { count: state.S.backups.length, limit: s.limits.backups };
    const activePalette = state.ui.palettePreview || s.paletteId;
    const palettes = state.boot?.palettes || [];
    const node = state.S.node || { name: '未分配节点' };
    const u = state.user;
    const memPct = pctOf(s.runtime.usage.memoryMb, s.limits.memoryMb);
    const cpuPct = pctOf(s.runtime.usage.cpu, s.limits.cpuPercent);
    const diskPct = pctOf(s.runtime.usage.diskMb, s.limits.diskMb);
    return `
      <div class="settings-grid">
        <div class="settings-col">
          <section class="card settings-card spot">
            <div class="card-head"><div><h3 class="card-title">基本信息</h3><p class="card-sub">名称、标签与简介会显示在面板和服务器列表中</p></div></div>
            <form id="settings-basic-form" class="form-grid settings-form" novalidate>
              <div class="field">
                <label for="settings-name">服务器名称</label>
                <input class="field-input" id="settings-name" type="text" maxlength="24" value="${esc(s.name)}" autocomplete="off">
              </div>
              <div class="field">
                <label for="settings-tagline">服务器标签</label>
                <input class="field-input" id="settings-tagline" type="text" maxlength="16" value="${esc(s.tagline || '')}" placeholder="例如：长期生存服" autocomplete="off">
                <small>显示在名称旁的短标签，最多 16 个字符</small>
              </div>
              <div class="field span-2">
                <label for="settings-desc">服务器简介</label>
                <textarea class="field-input" id="settings-desc" rows="3" maxlength="120" placeholder="用一句话介绍你的服务器">${esc(s.description)}</textarea>
                <small>会在概览与服务器切换器中展示</small>
              </div>
              <div class="form-actions span-2">
                <button class="btn btn-accent btn-sm" type="submit" id="settings-save-basic">${icon('save', 'icon-16')}<span>保存基本信息</span></button>
              </div>
            </form>
          </section>

          <section class="card palette-card spot">
            <div class="card-head">
              <div><h3 class="card-title">环境色 · 柔光玻璃</h3><p class="card-sub">选择后立即应用并保存，面板背景与卡片光泽会随服务器环境色变化</p></div>
              <span class="mini-badge gray">${icon('sparkles', 'icon-12')}HyperOS 4 inspired</span>
            </div>
            <div class="palette-grid" id="palette-grid">
              ${palettes.map((p) => `
                <button class="palette-opt ${activePalette === p.id ? 'active' : ''}" type="button" data-palette-id="${esc(p.id)}" style="--sw:${p.swatch}">
                  <span class="palette-preview" style="background:${p.swatch}">
                    <i class="pal-orb o1"></i><i class="pal-orb o2"></i><i class="pal-orb o3"></i><span class="pal-glass"></span>
                  </span>
                  <span class="palette-name"><span>${esc(p.name)}</span><span class="pal-check">${icon('check', 'icon-14')}</span></span>
                </button>`).join('')}
            </div>
            <p class="palette-note">${icon('sparkles', 'icon-14')}当前环境色：<b id="palette-current">${esc((palettes.find((p) => p.id === activePalette) || s.palette || {}).name || '森林晨雾')}</b><span>背景光晕、激活态与柔光玻璃高光会一起过渡。</span></p>
          </section>

          <section class="card members-card spot">
            <div class="card-head">
              <div><h3 class="card-title">子用户与权限</h3><p class="card-sub">被邀请的成员可以登录面板并管理这个服务器</p></div>
              <button class="btn btn-soft btn-sm" type="button" data-member-add>${icon('user-plus', 'icon-16')}<span>添加成员</span></button>
            </div>
            <div class="member-list">
              ${(s.members || []).map((m) => `
                <div class="member-row">
                  <span class="avatar-initials" style="background:${hexToRgba(m.color || '#ff7a3d', 0.16)};color:${m.color || '#ff7a3d'}">${esc(m.initials || m.name.slice(0, 1))}</span>
                  <div class="member-main"><strong>${esc(m.name)}</strong><small>${esc(m.email)}</small></div>
                  <span class="role-badge role-${esc(m.role || 'viewer')}">${esc(m.roleLabel || '只读访客')}</span>
                  <button class="icon-btn ghost-btn member-remove" type="button" data-member-remove="${esc(m.email)}" data-member-name="${esc(m.name)}" title="移除成员" aria-label="移除成员">${icon('user-round-x', 'icon-17')}</button>
                </div>`).join('') || `<div class="empty-mini">${icon('users-round')}<span>还没有子用户，点击右上角添加成员</span></div>`}
            </div>
            <p class="aside-note">${icon('shield-check', 'icon-14')}管理员可以修改文件与启动变量；技术支持可管理备份与玩家；只读访客仅能查看状态，不能执行操作。</p>
          </section>
        </div>

        <div class="settings-col">
          <section class="card quota-card spot">
            <div class="card-head"><div><h3 class="card-title">资源配额</h3><p class="card-sub">当前用量与可用的资源上限</p></div><span class="node-chip">${icon('server', 'icon-14')}${esc(node.name)}</span></div>
            <div class="quota-list">
              ${quotaRow('内存', `${fmtGb(s.runtime.usage.memoryMb)} / ${fmtGb(s.limits.memoryMb)}`, memPct, 'blue')}
              ${quotaRow('CPU', `${s.runtime.usage.cpu}% / ${s.limits.cpuPercent}%`, cpuPct, 'amber')}
              ${quotaRow('磁盘', `${fmtGb(s.runtime.usage.diskMb)} / ${fmtGb(s.limits.diskMb)}`, diskPct, 'green')}
              ${quotaRow('备份', `${stats.count} / ${stats.limit} 份`, pctOf(stats.count, stats.limit), 'purple')}
              ${quotaRow('端口', `${s.allocations.length} / ${s.limits.ports} 个`, pctOf(s.allocations.length, s.limits.ports), 'teal')}
            </div>
            <div class="quota-foot">
              <span>${icon('info', 'icon-14')}配额由超级管理员分配，如需扩容请联系管理员。</span>
              <button class="text-link" type="button" data-page="admin">前往管理后台${icon('arrow-right', 'icon-14')}</button>
            </div>
          </section>

          <section class="card session-card spot">
            <div class="card-head"><div><h3 class="card-title">导出与维护</h3><p class="card-sub">配置留档与面板安全</p></div></div>
            <div class="maint-list">
              <button class="maint-item" type="button" data-export-config>
                <span class="stat-ico tint-blue">${icon('download')}</span>
                <span class="maint-main"><strong>导出服务器配置</strong><small>下载 JSON 配置，用于迁移或留档</small></span>
                ${icon('chevron-right', 'icon-16')}
              </button>
              <button class="maint-item" type="button" data-open-activity>
                <span class="stat-ico tint-purple">${icon('history')}</span>
                <span class="maint-main"><strong>查看操作记录</strong><small>最近的备份、文件与玩家管理动态</small></span>
                ${icon('chevron-right', 'icon-16')}
              </button>
              <button class="maint-item" type="button" data-lock-panel>
                <span class="stat-ico tint-amber">${icon('lock')}</span>
                <span class="maint-main"><strong>锁定面板</strong><small>进入柔光玻璃锁屏，离开时保护面板</small></span>
                ${icon('chevron-right', 'icon-16')}
              </button>
              <button class="maint-item" type="button" data-change-password>
                <span class="stat-ico tint-green">${icon('key-round')}</span>
                <span class="maint-main"><strong>修改账号密码</strong><small>定期更换密码，保护账号安全</small></span>
                ${icon('chevron-right', 'icon-16')}
              </button>
            </div>
            <div class="session-user">
              <span class="avatar avatar-user">${esc(u?.initials || '管')}</span>
              <div><strong>${esc(u?.name || '未登录')}</strong><small>${esc(u?.email || '')} · ${esc(u?.roleLabel || '')}</small></div>
              <span class="mini-badge green">已登录</span>
            </div>
          </section>

          <section class="card danger-card spot">
            <div class="card-head"><div><h3 class="card-title">危险操作</h3><p class="card-sub">删除服务器后，其文件、备份与计划任务都会被永久清除</p></div></div>
            <div class="danger-zone">
              <div class="danger-copy">
                <span class="danger-ico">${icon('alert-triangle', 'icon-18')}</span>
                <div><strong>删除服务器「${esc(s.name)}」</strong><small>此操作不可恢复；如服务器正在运行会先被强制停止，且至少需要保留一台服务器。</small></div>
              </div>
              <button class="btn btn-danger-soft" type="button" data-settings-delete>${icon('trash-2', 'icon-16')}<span>删除此服务器</span></button>
            </div>
          </section>
        </div>
      </div>`;
  }

  function exportServerConfig() {
    const s = server();
    if (!s) return;
    const data = {
      name: s.name,
      tagline: s.tagline,
      description: s.description,
      software: s.software,
      version: s.version,
      egg: s.egg,
      address: serverAddress(s),
      node: state.S.node?.name || '未分配节点',
      limits: s.limits,
      startup: { template: s.startup.template, command: s.startup.command, variables: s.startup.variables },
      allocations: s.allocations,
      paletteId: s.paletteId,
      exportedAt: new Date().toISOString(),
      panel: 'Luna Raly面板 2.0.0',
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${s.slug || s.id}-config.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 600);
    showToast('服务器配置已导出为 JSON', 'success');
  }

  function userRoleOptions(selected) {
    const opts = [
      ['root', '超级管理员 — 全部权限，可管理账号'],
      ['admin', '管理员 — 日常管理全部服务器'],
      ['support', '技术支持 — 管理备份、文件与玩家'],
      ['viewer', '只读访客 — 仅查看，不能执行操作'],
    ];
    return opts.map(([v, label]) => `<option value="${v}" ${selected === v ? 'selected' : ''}>${label}</option>`).join('');
  }

  function openUserModal(target) {
    const isEdit = !!target;
    openModal({
      className: 'modal-form modal-sm',
      dismissible: true,
      html: `
        <form id="user-form" novalidate>
          <div class="modal-head">
            <div><h3>${isEdit ? `编辑账号 · ${esc(target.name)}` : '新建面板账号'}</h3><p>${isEdit ? '修改名称、角色，或重置登录密码' : '创建后即可使用邮箱与密码登录面板'}</p></div>
            <button class="icon-btn ghost-btn" type="button" data-modal-close aria-label="关闭">${icon('x')}</button>
          </div>
          <div class="modal-body form-grid">
            <div class="field span-2">
              <label for="user-name">显示名称</label>
              <input class="field-input" id="user-name" type="text" maxlength="16" value="${isEdit ? esc(target.name) : ''}" placeholder="2–16 个字符">
            </div>
            ${isEdit
              ? `<div class="field span-2"><label>邮箱（登录用，不可修改）</label><input class="field-input" value="${esc(target.email)}" disabled></div>`
              : `<div class="field span-2"><label for="user-email">邮箱地址</label><input class="field-input" id="user-email" type="email" placeholder="name@example.com" autocomplete="off"></div>`}
            <div class="field span-2">
              <label for="user-role">面板角色</label>
              <div class="select-wrap">
                <select class="field-input" id="user-role">${userRoleOptions(isEdit ? target.role : 'viewer')}</select>
                ${icon('chevron-down', 'icon-16')}
              </div>
            </div>
            <div class="field span-2">
              <label for="user-password">${isEdit ? '重置密码（留空则不修改）' : '初始密码'}</label>
              <input class="field-input" id="user-password" type="password" placeholder="${isEdit ? '留空保持现有密码' : '至少 8 位字符'}" autocomplete="new-password">
            </div>
            ${isEdit ? `<div class="field span-2"><small>状态：${target.status === 'disabled' ? '已禁用（该账号无法登录）' : '正常'}${target.id === state.user?.id ? ' · 这是当前登录账号' : ''}</small></div>` : ''}
          </div>
          <div class="modal-foot">
            <button class="btn btn-soft" type="button" data-modal-close>取消</button>
            <button class="btn btn-accent" type="submit" id="user-submit">${icon('circle-check', 'icon-16')}<span>${isEdit ? '保存更改' : '创建账号'}</span></button>
          </div>
        </form>`,
      onMount(modalEl, close) {
        const form = modalEl.querySelector('#user-form');
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const submit = modalEl.querySelector('#user-submit');
          try {
            submit.disabled = true;
            if (isEdit) {
              const body = {
                name: modalEl.querySelector('#user-name').value.trim(),
                role: modalEl.querySelector('#user-role').value,
              };
              const pw = modalEl.querySelector('#user-password').value;
              if (pw) body.password = pw;
              const d = await api(`/api/admin/users/${encodeURIComponent(target.id)}`, { method: 'PATCH', body });
              showToast(`账号已更新（${(d.changes || []).join(' · ')}）`, 'success', 2600);
            } else {
              const body = {
                name: modalEl.querySelector('#user-name').value.trim(),
                email: modalEl.querySelector('#user-email').value.trim(),
                role: modalEl.querySelector('#user-role').value,
                password: modalEl.querySelector('#user-password').value,
              };
              await api('/api/admin/users', { method: 'POST', body });
              showToast('账号已创建，可将邮箱分配到服务器成员', 'success', 2600);
            }
            close();
            if (state.ui.admin) state.ui.admin = await api('/api/admin/overview');
            if (state.page === 'admin') renderPage({ keepScroll: true });
          } catch (err) {
            showToast(err.message, 'error', 4200);
          } finally {
            submit.disabled = false;
          }
        });
      },
    });
  }

  async function deleteUserFlow(user) {
    const res = await confirmDialog({
      title: `删除账号 ${user.name}？`,
      message: `${esc(user.email)} 将无法再登录面板，其所有会话会被立即失效。该操作不可恢复。`,
      confirmText: '删除账号', danger: true, iconName: 'user-round-x',
    });
    if (!res.ok) return;
    try {
      await api(`/api/admin/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' });
      showToast('账号已删除', 'success', 2200);
      if (state.ui.admin) state.ui.admin = await api('/api/admin/overview');
      if (state.page === 'admin') renderPage({ keepScroll: true });
    } catch (err) {
      showToast(err.message, 'error', 4200);
    }
  }

  function openChangePasswordModal() {
    openModal({
      className: 'modal-form modal-sm',
      dismissible: true,
      html: `
        <form id="chpw-form" novalidate>
          <div class="modal-head">
            <div><h3>修改账号密码</h3><p>修改后需要使用新密码重新登录</p></div>
            <button class="icon-btn ghost-btn" type="button" data-modal-close aria-label="关闭">${icon('x')}</button>
          </div>
          <div class="modal-body form-grid">
            <div class="field span-2">
              <label for="chpw-current">当前密码</label>
              <input class="field-input" id="chpw-current" type="password" autocomplete="current-password" placeholder="输入当前密码">
            </div>
            <div class="field span-2">
              <label for="chpw-next">新密码</label>
              <input class="field-input" id="chpw-next" type="password" autocomplete="new-password" placeholder="至少 8 位字符">
            </div>
            <div class="field span-2">
              <label for="chpw-confirm">确认新密码</label>
              <input class="field-input" id="chpw-confirm" type="password" autocomplete="new-password" placeholder="再次输入新密码">
            </div>
          </div>
          <div class="modal-foot">
            <button class="btn btn-soft" type="button" data-modal-close>取消</button>
            <button class="btn btn-accent" type="submit" id="chpw-submit">${icon('key-round', 'icon-16')}<span>确认修改</span></button>
          </div>
        </form>`,
      onMount(modalEl, close) {
        const form = modalEl.querySelector('#chpw-form');
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const current = modalEl.querySelector('#chpw-current').value;
          const next = modalEl.querySelector('#chpw-next').value;
          const confirm2 = modalEl.querySelector('#chpw-confirm').value;
          const submit = modalEl.querySelector('#chpw-submit');
          try {
            if (next.length < 8) throw new Error('新密码长度需为 8–72 个字符');
            if (next !== confirm2) throw new Error('两次输入的新密码不一致');
            submit.disabled = true;
            await api('/api/auth/change-password', { method: 'POST', body: { current, next } });
            showToast('密码已修改，请重新登录', 'success', 2400);
            close();
            try { await api('/api/auth/logout', { method: 'POST' }); } catch (err) { /* noop */ }
            setTimeout(() => location.reload(), 700);
          } catch (err) {
            showToast(err.message, 'error', 3600);
          } finally {
            submit.disabled = false;
          }
        });
      },
    });
  }

  function openAddMemberModal() {
    const s = server();
    if (!s) return;
    openModal({
      className: 'modal-form modal-sm',
      dismissible: true,
      html: `
        <form id="member-form" novalidate>
          <div class="modal-head">
            <div><h3>添加子用户</h3><p>输入已经是Luna Raly面板用户的邮箱地址</p></div>
            <button class="icon-btn ghost-btn" type="button" data-modal-close aria-label="关闭">${icon('x')}</button>
          </div>
          <div class="modal-body form-grid">
            <div class="field span-2">
              <label for="member-email">邮箱地址</label>
              <input class="field-input" id="member-email" type="email" placeholder="输入面板用户的邮箱" autocomplete="off">
              <small>仅限已是面板账号的邮箱；新账号请由超级管理员在管理后台创建</small>
            </div>
            <div class="field span-2">
              <label for="member-role">成员角色</label>
              <div class="select-wrap">
                <select class="field-input" id="member-role">
                  <option value="viewer">只读访客 — 仅查看状态与控制台</option>
                  <option value="support">技术支持 — 可管理备份、文件与玩家</option>
                  <option value="manager">管理员 — 可修改设置、启动变量与成员</option>
                </select>${icon('chevron-down', 'icon-16')}
              </div>
            </div>
            <div class="modal-actions span-2">
              <button class="btn btn-soft" type="button" data-modal-close>取消</button>
              <button class="btn btn-accent" type="submit" id="member-submit">${icon('user-plus', 'icon-17')}添加成员</button>
            </div>
          </div>
        </form>`,
      onMount: (modal, close) => {
        const form = $('#member-form', modal);
        const submit = $('#member-submit', modal);
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (submit.disabled) return;
          const email = $('#member-email', modal).value.trim().toLowerCase();
          const role = $('#member-role', modal).value;
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showToast('请输入有效的邮箱地址', 'warning'); return; }
          submit.disabled = true;
          submit.innerHTML = `<span class="spinner spinner-xs"></span>正在添加…`;
          try {
            const d = await api(apiServer('/members'), { method: 'POST', body: { email, role } });
            s.members = d.members;
            close();
            showToast(`已将 ${d.member.name} 添加为${d.member.roleLabel}`, 'success');
            renderPage({ keepScroll: true });
          } catch (err) {
            submit.disabled = false;
            submit.innerHTML = `${icon('user-plus', 'icon-17')}添加成员`;
            showToast(err.message, 'error', 4200);
          }
        });
        setTimeout(() => $('#member-email', modal)?.focus(), 80);
      },
    });
  }

  PAGE_RENDERERS.settings = settingsPageHtml;
  PAGE_BINDERS.settings = function bindSettings() {
    const s = server();
    if (!s) return;
    const page = $('#page');

    const basicForm = $('#settings-basic-form');
    if (basicForm) {
      const saveBtn = $('#settings-save-basic', basicForm);
      basicForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (saveBtn.disabled) return;
        const name = $('#settings-name', basicForm).value.trim();
        const tagline = $('#settings-tagline', basicForm).value.trim();
        const description = $('#settings-desc', basicForm).value.trim();
        if (name.length < 2) { showToast('服务器名称至少需要 2 个字符', 'warning'); $('#settings-name', basicForm).focus(); return; }
        saveBtn.disabled = true;
        const old = saveBtn.innerHTML;
        saveBtn.innerHTML = `<span class="spinner spinner-xs"></span><span>保存中…</span>`;
        try {
          const d = await api(apiServer(''), { method: 'PATCH', body: { name, tagline, description } });
          applySummaryToState(d.server);
          s.palette = d.palette || s.palette;
          updateShell();
          showToast('服务器信息已保存', 'success');
          renderPage({ keepScroll: true });
        } catch (err) {
          saveBtn.disabled = false;
          saveBtn.innerHTML = old;
          showToast(err.message, 'error');
        }
      });
    }

    if (page) {
      page.addEventListener('click', async (ev) => {
        const paletteBtn = ev.target.closest('[data-palette-id]');
        if (paletteBtn) {
          ev.preventDefault();
          const id = paletteBtn.dataset.paletteId;
          if (id === s.paletteId) {
            state.ui.palettePreview = null;
            $$('.palette-opt').forEach((b) => b.classList.toggle('active', b.dataset.paletteId === id));
            updatePaletteLabel(id);
            return;
          }
          if (state.ui.paletteSaving) return;
          const palette = paletteById(id);
          if (!palette) return;
          state.ui.palettePreview = id;
          state.ui.paletteSaving = true;
          applyPalette(palette);
          $$('.palette-opt').forEach((b) => {
            b.classList.toggle('active', b.dataset.paletteId === id);
            b.disabled = true;
          });
          updatePaletteLabel(id);
          try {
            const d = await api(apiServer(''), { method: 'PATCH', body: { paletteId: id } });
            applySummaryToState(d.server);
            s.paletteId = d.server.paletteId;
            s.palette = d.palette || paletteById(d.server.paletteId) || palette;
            state.ui.palettePreview = null;
            updateShell();
            $$('.palette-opt').forEach((b) => {
              b.classList.toggle('active', b.dataset.paletteId === s.paletteId);
              b.disabled = false;
            });
            updatePaletteLabel(s.paletteId);
            showToast(`环境色已切换为「${s.palette.name}」`, 'success');
          } catch (err) {
            state.ui.palettePreview = null;
            applyPalette(s.palette);
            $$('.palette-opt').forEach((b) => {
              b.classList.toggle('active', b.dataset.paletteId === s.paletteId);
              b.disabled = false;
            });
            updatePaletteLabel(s.paletteId);
            showToast(err.message, 'error');
          } finally {
            state.ui.paletteSaving = false;
          }
          return;
        }
        if (ev.target.closest('[data-export-config]')) {
          ev.preventDefault();
          exportServerConfig();
          return;
        }
        if (ev.target.closest('[data-change-password]')) {
          ev.preventDefault();
          openChangePasswordModal();
          return;
        }
        if (ev.target.closest('[data-settings-delete]')) {
          ev.preventDefault();
          deleteServerFlow(s.id, { from: 'settings' });
          return;
        }
        if (ev.target.closest('[data-member-add]')) {
          ev.preventDefault();
          openAddMemberModal();
          return;
        }
        const removeBtn = ev.target.closest('[data-member-remove]');
        if (removeBtn) {
          ev.preventDefault();
          const email = removeBtn.dataset.memberRemove;
          const name = removeBtn.dataset.memberName;
          const res = await confirmDialog({
            title: `移除成员 ${name}？`,
            message: `${esc(email)} 将无法再访问 ${esc(s.name)}，但不会影响其面板账号与加入的其他服务器。`,
            confirmText: '移除成员', danger: true, iconName: 'user-round-x',
          });
          if (!res.ok) return;
          try {
            const d = await api(apiServer(`/members/${encodeURIComponent(email)}`), { method: 'DELETE' });
            s.members = d.members;
            showToast(`已移除成员 ${name}`, 'success');
            renderPage({ keepScroll: true });
          } catch (err) { showToast(err.message, 'error'); }
        }
      });
    }
  };

  function updatePaletteLabel(id) {
    const p = paletteById(id);
    const el = $('#palette-current');
    if (p && el) el.textContent = p.name;
  }

  /* ============================================================
   * 系统管理
   * ============================================================ */

  function adminPill(stateName, progress = 0) {
    const meta = STATE_META[stateName] || STATE_META.offline;
    const label = stateName === 'starting' ? `启动中 ${Math.round(progress || 0)}%` : meta.label;
    return `<span class="status-pill ${meta.cls}"><i class="state-dot"></i>${esc(label)}</span>`;
  }

  function nodeMeter(label, detail, percent, cls) {
    return `
      <div class="node-meter">
        <div class="nm-top"><span>${esc(label)}</span><b>${esc(detail)}</b></div>
        <div class="quota-bar"><i class="bar-${cls}" style="width:${clamp(percent, 0, 100).toFixed(1)}%"></i></div>
        <small>${Number(percent).toFixed(1)}% 已使用</small>
      </div>`;
  }

  function nodeCardHtml(n) {
    return `
      <section class="card node-card spot">
        <div class="node-head">
          <span class="node-ico">${icon('server')}</span>
          <div class="node-title"><strong>${esc(n.name)}</strong><small>${esc([n.location, n.fqdn, n.ip].filter(Boolean).join(' · ') || '未填写地址信息')}</small></div>
          <span class="status-pill ${n.status === 'online' ? 'running' : 'offline'}"><i class="state-dot"></i>${n.status === 'online' ? '在线' : '离线'}</span>
          <div class="node-head-actions">
            <button class="icon-btn soft-btn" type="button" data-node-edit="${esc(n.id)}" title="编辑节点" aria-label="编辑节点">${icon('pencil', 'icon-16')}</button>
            <button class="icon-btn soft-btn danger-hover" type="button" data-node-delete="${esc(n.id)}" title="删除节点" aria-label="删除节点">${icon('trash-2', 'icon-16')}</button>
          </div>
        </div>
        <div class="node-metrics">
          ${nodeMeter('CPU', `${n.cpuUsedCores} / ${n.cpuCores} 核`, n.cpuPercent, 'amber')}
          ${nodeMeter('内存', `${fmtGb(n.memoryUsedMb)} / ${fmtGb(n.memoryMb)}`, n.memoryPercent, 'blue')}
          ${nodeMeter('磁盘', `${fmtGb(n.diskUsedMb)} / ${fmtGb(n.diskMb)}`, n.diskPercent, 'green')}
        </div>
        <div class="node-foot">
          <span>${icon('boxes', 'icon-14')}${n.totalServers} 台服务器 · ${n.runningServers} 台运行中</span>
          <span>${icon('shield-check', 'icon-14')}${esc(n.daemon || 'wings')}${n.ssl ? ' · SSL' : ''}</span>
        </div>
      </section>`;
  }

  function adminPageHtml() {
    const a = state.ui.admin;
    if (!a) {
      return `
        <section class="card">
          <div class="empty-state admin-error">
            ${icon('server-cog')}
            <h4>无法加载管理数据</h4>
            <p>管理后台接口暂时不可用，请稍后重试。</p>
            <div class="empty-actions"><button class="btn btn-accent" type="button" data-admin-refresh>${icon('refresh-ccw', 'icon-16')}重新加载</button></div>
          </div>
        </section>`;
    }
    const t = a.totals;
    const nodeMap = Object.fromEntries(a.nodes.map((n) => [n.id, n]));
    const serverMap = Object.fromEntries(a.servers.map((s) => [s.id, s]));
    const admins = a.users.filter((u) => ['root', 'admin'].includes(u.role)).length;
    const isRootMe = state.user?.role === 'root';
    const statCards = [
      { icon: 'server', tint: 'amber', label: '节点', value: `${t.nodesOnline}<small class="stat-of">/ ${t.nodes}</small>`, sub: t.nodes ? '全部节点由 Wings 守护进程上报' : '尚未添加节点，点击下方按钮创建' },
      { icon: 'boxes', tint: 'blue', label: '服务器实例', value: `${t.servers}`, sub: `${t.running} 台正在运行 · ${t.servers - t.running} 台已停止` },
      { icon: 'users-round', tint: 'green', label: '在线玩家', value: `${t.playersOnline}`, sub: '所有运行中实例的实时在线人数' },
      { icon: 'user-round-check', tint: 'purple', label: '面板用户', value: `${t.users}`, sub: `其中 ${admins} 位管理员 · 支持 2FA` },
    ];
    return `
      <div class="stat-row four">
        ${statCards.map((c) => `
          <div class="stat-card card spot">
            <span class="stat-ico tint-${c.tint}">${icon(c.icon)}</span>
            <div class="stat-main"><span>${c.label}</span><strong>${c.value}</strong><small>${c.sub}</small></div>
          </div>`).join('')}
      </div>

      <div class="admin-section-title"><h3>节点</h3><span>${icon('wifi', 'icon-14')}${t.nodes ? `Wings 守护进程实时上报 · 共 ${fmtGb(t.memoryTotalMb)} 内存` : '节点是运行服务端的实际机器，先添加一台'}<button class="btn btn-accent btn-sm" type="button" data-node-new>${icon('plus', 'icon-16')}<span>新建节点</span></button></span></div>
      <div class="admin-nodes-grid">
        ${a.nodes.length ? a.nodes.map(nodeCardHtml).join('') : `
          <section class="card node-empty-card spot">
            <span class="node-empty-ico">${icon('server')}</span>
            <div class="node-empty-main">
              <h4>还没有节点</h4>
              <p>节点代表一台运行 Minecraft 服务端的机器（物理机或虚拟机）。点击右上角「新建节点」添加你的第一台机器，再创建服务器即可分配到该节点。</p>
            </div>
            <button class="btn btn-soft btn-sm" type="button" data-node-new>${icon('plus', 'icon-16')}<span>立即创建节点</span></button>
          </section>`}
      </div>

      <section class="card admin-servers-card spot">
        <div class="card-head">
          <div><h3 class="card-title">服务器实例</h3><p class="card-sub">跨节点的全部 Minecraft 实例，可编辑配置、删除或进入管理</p></div>
          <div class="admin-head-actions">
            <button class="icon-btn soft-btn" type="button" data-admin-refresh title="刷新后台数据" aria-label="刷新后台数据">${icon('refresh-ccw', 'icon-18')}</button>
            <button class="btn btn-accent btn-sm" type="button" data-admin-new-server>${icon('plus', 'icon-16')}<span>新建服务器</span></button>
          </div>
        </div>
        <div class="admin-table">
          <div class="admin-table-head">
            <span>服务器</span><span>节点</span><span>状态</span><span>玩家</span><span>CPU</span><span>内存</span><span></span>
          </div>
          <div class="admin-table-body" id="admin-servers-body">
            ${a.servers.map((s) => `
              <div class="admin-srv-row" data-admin-srv="${esc(s.id)}">
                <div class="admin-srv-main">
                  <span class="p-avatar sm">${faceHtml(`${s.id}:${s.name}`)}</span>
                  <div><strong>${esc(s.name)}</strong><small>${esc(s.egg)} · ${esc(s.address)}</small></div>
                </div>
                <div class="asr-cell" data-label="节点"><span class="node-tag">${esc(nodeMap[s.nodeId]?.name || '未分配')}</span></div>
                <div class="asr-cell" data-label="状态">${adminPill(s.state, s.bootProgress)}</div>
                <div class="asr-cell" data-label="玩家"><b>${s.playersOnline}</b><span class="muted"> / ${s.maxPlayers}</span></div>
                <div class="asr-cell" data-label="CPU"><span class="cell-meter"><i style="width:${clamp(s.cpu, 0, 100)}%"></i></span><b>${s.state === 'running' ? `${s.cpu}%` : '—'}</b></div>
                <div class="asr-cell" data-label="内存"><span class="cell-meter blue"><i style="width:${clamp(s.memoryPercent, 0, 100)}%"></i></span><b>${s.state === 'running' ? `${Math.round(s.memoryPercent)}%` : '—'}</b></div>
                <div class="asr-cell asr-act">
                  <button class="icon-btn soft-btn" type="button" data-admin-edit="${esc(s.id)}" title="编辑服务器" aria-label="编辑服务器">${icon('pencil', 'icon-16')}</button>
                  <button class="icon-btn soft-btn danger-hover" type="button" data-admin-delete="${esc(s.id)}" title="删除服务器" aria-label="删除服务器">${icon('trash-2', 'icon-16')}</button>
                  <button class="btn btn-soft btn-xs" type="button" data-admin-enter="${esc(s.id)}">进入管理${icon('arrow-right', 'icon-14')}</button>
                </div>
              </div>`).join('')}
          </div>
        </div>
        <div class="table-foot"><span>共 ${a.servers.length} 台实例 · 面板 ${esc(a.meta.panelVersion || '2.0.0')}</span><span>创建新实例后，可在「启动」页配置变量并启动服务器</span></div>
      </section>

      <div class="admin-bottom">
        <section class="card admin-users-card spot">
          <div class="card-head"><div><h3 class="card-title">面板用户</h3><p class="card-sub">${isRootMe ? '账号与角色管理 · 只有超级管理员可以修改' : '可以登录面板的账号与角色'}</p></div>
            ${isRootMe
              ? `<button class="btn btn-accent btn-sm" type="button" data-user-new>${icon('user-plus', 'icon-16')}<span>新建账号</span></button>`
              : `<span class="quota-chip">${icon('shield-check', 'icon-14')}${a.users.filter((u) => u.twoFactor).length} 人已启用 2FA</span>`}
          </div>
          <div class="admin-user-list">
            ${a.users.map((u) => `
              <div class="admin-user-row">
                <span class="avatar-initials" style="background:${hexToRgba(u.color, 0.16)};color:${u.color}">${esc(u.initials)}</span>
                <div class="admin-user-main"><strong>${esc(u.name)}${u.id === state.user?.id ? '<span class="you-tag">你</span>' : ''}</strong><small>${esc(u.email)}</small></div>
                <span class="role-badge role-${esc(u.role)}">${esc(u.roleLabel)}</span>
                ${u.status === 'disabled' ? '<span class="mini-badge red">已禁用</span>' : ''}
                ${isRootMe
                  ? `<button class="icon-btn soft-btn" type="button" data-user-edit="${esc(u.id)}" title="编辑账号" aria-label="编辑账号">${icon('pencil', 'icon-16')}</button>`
                  : `<span class="twofa ${u.twoFactor ? 'on' : ''}" title="${u.twoFactor ? '已启用两步验证' : '未启用两步验证'}">${icon(u.twoFactor ? 'shield-check' : 'shield', 'icon-16')}</span>`}
                <span class="user-seen">${esc(relTime(u.lastSeen))}</span>
              </div>`).join('')}
          </div>
        </section>

        <section class="card admin-audit-card spot">
          <div class="card-head"><div><h3 class="card-title">审计日志</h3><p class="card-sub">跨服务器的管理与系统事件</p></div><button class="text-link" type="button" data-open-activity>当前服务器动态${icon('arrow-right', 'icon-14')}</button></div>
          <div class="audit-list">
            ${a.activities.length ? a.activities.slice(0, 10).map((act) => `
              <div class="audit-row">
                <span class="act-ico tint-${activityTint(act.type)}">${icon(activityIcon(act.type))}</span>
                <div class="audit-main"><p>${esc(act.text)}</p><small>${esc(serverMap[act.serverId]?.name || '系统')} · ${esc(act.actor)} · ${esc(relTime(act.ts))}</small></div>
              </div>`).join('') : `<div class="empty-mini">${icon('history')}<span>还没有审计事件</span></div>`}
          </div>
        </section>
      </div>`;
  }

  function openCreateServerModal() {
    const a = state.ui.admin;
    if (!a) return;
    const software = a.software || { Paper: ['1.21.4'], Purpur: ['1.21.4'], Fabric: ['1.21.4'], Forge: ['1.21.1'], Vanilla: ['1.21.4'] };
    const palettes = state.boot?.palettes || [];
    let abortActiveUpload = null;
    openModal({
      className: 'modal-form modal-create-server',
      dismissible: true,
      html: `
        <form id="create-server-form" novalidate>
          <div class="modal-head">
            <div><h3>新建服务器</h3><p>选用官方核心，或上传自己的服务端包并自动识别核心与配置</p></div>
            <button class="icon-btn ghost-btn" type="button" data-modal-close aria-label="关闭">${icon('x')}</button>
          </div>
          <div class="modal-body form-grid">
            <div class="field">
              <label for="new-srv-name">服务器名称</label>
              <input class="field-input" id="new-srv-name" type="text" maxlength="24" placeholder="例如：暮色冒险" autocomplete="off">
            </div>
            <div class="field">
              <label for="new-srv-desc">一句话简介（可选）</label>
              <input class="field-input" id="new-srv-desc" type="text" maxlength="100" placeholder="例如：模组生存 · 周五晚开荒" autocomplete="off">
            </div>
            <div class="field span-2">
              <label>安装方式</label>
              <div class="install-mode" role="tablist" aria-label="安装方式">
                <button class="install-mode-btn active" type="button" role="tab" aria-selected="true" data-install-mode="official">
                  ${icon('box', 'icon-17')}
                  <span class="im-text"><strong>官方核心</strong><small>Paper / Purpur / Fabric / Forge / Vanilla</small></span>
                </button>
                <button class="install-mode-btn" type="button" role="tab" aria-selected="false" data-install-mode="upload">
                  ${icon('cloud-upload', 'icon-17')}
                  <span class="im-text"><strong>上传服务端</strong><small>.jar 核心或 .zip 整合包 · 自动识别</small></span>
                </button>
              </div>
            </div>
            <div class="field" id="new-srv-software-field">
              <label for="new-srv-software">服务端核心</label>
              <div class="select-wrap"><select class="field-input" id="new-srv-software">
                ${Object.keys(software).map((name) => `<option value="${esc(name)}">${esc(name)}</option>`).join('')}
              </select>${icon('chevron-down', 'icon-16')}</div>
            </div>
            <div class="field" id="new-srv-version-field">
              <label for="new-srv-version">Minecraft 版本</label>
              <div class="select-wrap"><select class="field-input" id="new-srv-version">
                ${software.Paper.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('')}
              </select>${icon('chevron-down', 'icon-16')}</div>
            </div>
            <div class="field span-2" id="new-srv-import-field" hidden>
              <label for="new-srv-file">服务端文件</label>
              <input type="file" id="new-srv-file" accept=".jar,.zip" hidden>
              <div class="import-drop" id="import-drop" tabindex="0" role="button" aria-label="选择或拖入服务端文件">
                <span class="import-drop-ico">${icon('cloud-upload', 'icon-22')}</span>
                <span class="import-drop-text"><strong>点击选择，或将文件拖到这里</strong><small>支持 .jar 核心或含核心与配置的 .zip 整合包 · 最大 2 GB，大文件自动分片上传</small></span>
                <span class="import-pick-btn">选择文件</span>
              </div>
              <div class="import-file-row" id="import-file-row" hidden>
                <span class="import-file-ico">${icon('file-archive', 'icon-18')}</span>
                <span class="import-file-main"><strong id="import-file-name"></strong><small id="import-file-size"></small></span>
                <button class="icon-btn soft-btn" type="button" id="import-file-change" title="更换文件" aria-label="更换文件">${icon('refresh-cw', 'icon-15')}</button>
                <button class="icon-btn soft-btn danger-hover" type="button" id="import-file-clear" title="移除文件" aria-label="移除文件">${icon('x', 'icon-15')}</button>
              </div>
              <div class="import-progress" id="import-progress" hidden>
                <div class="import-progress-top"><span id="import-progress-text"></span><span id="import-progress-pct">0%</span></div>
                <div class="import-progress-track"><i id="import-progress-bar"></i></div>
              </div>
              <div class="import-state" id="import-state" hidden></div>
              <div class="import-result" id="import-result" hidden></div>
              <div class="import-foot-tip">${icon('shield-check', 'icon-14')}<span>上传后只读取压缩包内容进行识别，不会执行其中任何程序；创建时会解压到该服务器的独立目录。</span></div>
            </div>
            <div class="field">
              <label for="new-srv-node">部署节点</label>
              ${a.nodes.length
                ? `<div class="select-wrap"><select class="field-input" id="new-srv-node">
                    ${a.nodes.map((n) => `<option value="${esc(n.id)}">${esc(n.name)} · 剩余 ${fmtGb(n.memoryMb - n.memoryUsedMb)} 内存</option>`).join('')}
                  </select>${icon('chevron-down', 'icon-16')}</div>`
                : `<div class="select-wrap"><select class="field-input" id="new-srv-node" disabled>
                    <option value="">请先新建节点</option>
                  </select>${icon('chevron-down', 'icon-16')}</div>
                  <small class="field-hint">还没有可用节点，请先在「服务器管理」页新建节点</small>`}
            </div>
            <div class="field two-col">
              <div>
                <label for="new-srv-memory">内存配额（GB）</label>
                <input class="field-input" id="new-srv-memory" type="number" min="1" max="32" value="4">
              </div>
              <div>
                <label for="new-srv-disk">磁盘配额（GB）</label>
                <input class="field-input" id="new-srv-disk" type="number" min="2" max="100" value="10">
              </div>
            </div>
            <div class="field span-2">
              <label>服务器环境色</label>
              <div class="new-server-palettes" id="new-server-palettes">
                ${palettes.map((p, i) => `<button class="new-pal-opt ${i === 0 ? 'active' : ''}" type="button" data-new-palette="${esc(p.id)}" style="background:${p.swatch}"><span>${esc(p.name)}</span></button>`).join('')}
              </div>
              <input type="hidden" id="new-srv-palette" value="${esc(palettes[0]?.id || 'forest')}">
            </div>
            <div class="backup-tip span-2" id="new-srv-tip">${icon('info', 'icon-15')}<span>新实例会自动分配一个空闲端口，并生成 server.properties、EULA、基础插件配置与世界目录；创建后可在「启动」页调整变量并启动。</span></div>
            <div class="modal-actions span-2">
              <button class="btn btn-soft" type="button" data-modal-close>取消</button>
              <button class="btn btn-accent" type="submit" id="create-server-submit">${icon('plus', 'icon-17')}创建服务器</button>
            </div>
          </div>
        </form>`,
      onClose: () => {
        if (abortActiveUpload) abortActiveUpload();
      },
      onMount: (modal, close) => {
        const form = $('#create-server-form', modal);
        const swSel = $('#new-srv-software', modal);
        const verSel = $('#new-srv-version', modal);
        const submit = $('#create-server-submit', modal);
        const tipEl = $('#new-srv-tip', modal);
        const officialFields = [$('#new-srv-software-field', modal), $('#new-srv-version-field', modal)];
        const importField = $('#new-srv-import-field', modal);
        const fileInput = $('#new-srv-file', modal);
        const drop = $('#import-drop', modal);
        const fileRow = $('#import-file-row', modal);
        const stateEl = $('#import-state', modal);
        const resultEl = $('#import-result', modal);
        let mode = 'official';
        let pickedFile = null;
        let detection = null;
        let checking = false;
        let checkSeq = 0;
        abortActiveUpload = abortSession;

        swSel.addEventListener('change', () => {
          const versions = software[swSel.value] || [];
          verSel.innerHTML = versions.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
        });

        const palWrap = $('#new-server-palettes', modal);
        palWrap.addEventListener('click', (ev) => {
          const btn = ev.target.closest('[data-new-palette]');
          if (!btn) return;
          $$('.new-pal-opt', palWrap).forEach((b) => b.classList.toggle('active', b === btn));
          $('#new-srv-palette', modal).value = btn.dataset.newPalette;
        });

        const TIPS = {
          official: '新实例会自动分配一个空闲端口，并生成 server.properties、EULA、基础插件配置与世界目录；创建后可在「启动」页调整变量并启动。',
          upload: '识别结果确认无误后即可创建：核心文件会写入 SERVER_JAR，配置里的端口 / 难度 / 视距 / 最大玩家 / MOTD 会同步到启动变量与 server.properties。',
        };

        function setMode(next) {
          mode = next;
          $$('.install-mode-btn', modal).forEach((b) => {
            const on = b.dataset.installMode === next;
            b.classList.toggle('active', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
          });
          officialFields.forEach((el) => { el.hidden = next !== 'official'; });
          importField.hidden = next !== 'upload';
          if (tipEl) tipEl.innerHTML = `${icon('info', 'icon-15')}<span>${TIPS[next]}</span>`;
        }

        const fmtSize = (n) => {
          if (!Number.isFinite(n) || n < 0) return '—';
          if (n < 1024) return `${n} B`;
          if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
          return `${(n / 1024 / 1024).toFixed(2)} MB`;
        };
        const coreTint = (name) => ({
          Paper: 'orange', Purpur: 'purple', Spigot: 'green', Fabric: 'amber',
          Forge: 'teal', NeoForge: 'red', Vanilla: 'blue',
        }[name] || 'gray');
        function renderDetection(d) {
          const cfg = d.config || {};
          const props = cfg.properties || {};
          const core = d.core || {};
          const chips = [];
          const escText = (s) => esc(String(s));
          if (cfg.hasServerProperties) {
            const bits = [];
            if (props.port) bits.push(`端口 ${props.port}`);
            if (props.maxPlayers) bits.push(`最多 ${props.maxPlayers} 人`);
            if (props.difficulty) bits.push(`难度 ${props.difficulty}`);
            if (props.viewDistance) bits.push(`视距 ${props.viewDistance}`);
            const bitText = bits.length ? `<em>${esc(bits.slice(0, 3).join(' · '))}</em>` : '<em>未包含端口/人数等字段</em>';
            chips.push(`<span class="import-chip tint-orange">${icon('file-cog', 'icon-13')}server.properties ${bitText}</span>`);
          }
          if (cfg.eula === true) chips.push(`<span class="import-chip tint-green">${icon('check-circle-2', 'icon-13')}eula.txt <em>已同意</em></span>`);
          else if (cfg.eula === false) chips.push(`<span class="import-chip tint-red">${icon('alert-triangle', 'icon-13')}eula.txt <em>未同意</em></span>`);
          if (cfg.pluginCount) chips.push(`<span class="import-chip tint-purple">${icon('plug', 'icon-13')}plugins <em>${cfg.pluginCount} 个插件</em></span>`);
          if (cfg.modCount) chips.push(`<span class="import-chip tint-teal">${icon('package', 'icon-13')}mods <em>${cfg.modCount} 个模组</em></span>`);
          if (cfg.worlds && cfg.worlds.length) chips.push(`<span class="import-chip tint-blue">${icon('globe', 'icon-13')}世界 <em>${esc(cfg.worlds.slice(0, 3).join(' / '))}</em></span>`);
          if (cfg.files && cfg.files.length > 1) chips.push(`<span class="import-chip tint-gray">${icon('file-text', 'icon-13')}配置文件 <em>${cfg.files.length} 项</em></span>`);
          if (!chips.length) chips.push(`<span class="import-chip tint-gray">${icon('file', 'icon-13')}未检测到配置文件 <em>将使用默认配置</em></span>`);

          const portInfo = d.portInfo;
          let portNote = '';
          if (portInfo) {
            if (portInfo.inUse) {
              portNote = `<div class="import-port warn">${icon('info', 'icon-14')}<span>配置端口 ${portInfo.original} 已被其他服务器占用，创建时会自动改用空闲端口${portInfo.suggested ? ` ${portInfo.suggested}` : ''}，并写回 server.properties。</span></div>`;
            } else {
              portNote = `<div class="import-port ok">${icon('check', 'icon-14')}<span>将沿用 server.properties 中的端口 ${portInfo.original}。</span></div>`;
            }
          }
          const confText = core.confidence === 'high' ? '高置信度识别' : core.confidence === 'medium' ? '已识别核心' : '未识别核心类型';
          const warns = (d.warnings || []).length
            ? `<ul class="import-warns">${d.warnings.slice(0, 4).map((w) => `<li>${icon('alert-triangle', 'icon-13')}<span>${esc(w)}</span></li>`).join('')}</ul>`
            : '';
          const fileMeta = d.type === 'zip'
            ? `${cfg.fileCount || 0} 个文件 · ${fmtSize(cfg.totalBytes || 0)}`
            : `单核心文件 · ${esc(d.file.sizeText)}`;

          resultEl.hidden = false;
          resultEl.innerHTML = `
            <div class="import-result-head">
              <span class="import-core tint-${coreTint(core.software)}">${icon('box', 'icon-15')}<b>${esc(core.software)}</b><span>${esc(core.versionText)}</span></span>
              <span class="import-conf ${esc(core.confidence)}">${icon(core.confidence === 'low' ? 'alert-triangle' : 'badge-check', 'icon-13')}${confText}</span>
            </div>
            <div class="import-meta">
              <div><span>核心文件</span><strong>${esc(d.jarFile || d.fileName)}</strong></div>
              <div><span>包内容</span><strong>${fileMeta}</strong></div>
              <div><span>识别依据</span><strong>${esc((core.evidence && core.evidence[0]) || '—')}</strong></div>
            </div>
            <div class="import-chips">${chips.join('')}</div>
            ${portNote}${warns}
            <div class="import-apply">${icon('wand-sparkles', 'icon-14')}<span>创建后自动应用：核心文件写入 <code>SERVER_JAR</code>，端口 / 难度 / 视距 / 最大玩家 / MOTD 同步到启动变量与 server.properties。</span></div>`;
        }
        function showState(kind, html) {
          if (!html) { stateEl.hidden = true; stateEl.innerHTML = ''; return; }
          stateEl.hidden = false;
          stateEl.className = `import-state ${kind || ''}`;
          stateEl.innerHTML = html;
        }

        let uploadSession = null;
        let importMaxBytes = 2 * 1024 * 1024 * 1024;

        function setProgress(text, pct) {
          const box = $('#import-progress', modal);
          if (!box) return;
          box.hidden = false;
          $('#import-progress-text', modal).textContent = text;
          const ratio = Math.max(0, Math.min(1, pct / 100));
          $('#import-progress-pct', modal).textContent = `${Math.round(ratio * 100)}%`;
          $('#import-progress-bar', modal).style.width = `${(ratio * 100).toFixed(1)}%`;
        }

        function hideProgress() {
          const box = $('#import-progress', modal);
          if (box) box.hidden = true;
        }

        function abortRemoteUpload(id) {
          if (!id) return;
          fetch(`/api/admin/servers/upload/abort?uploadId=${encodeURIComponent(id)}`, { method: 'POST' }).catch(() => {});
        }

        function abortSession() {
          const session = uploadSession;
          uploadSession = null;
          if (!session) return;
          if (session.controller) {
            try { session.controller.abort(); } catch (err) { /* ignore */ }
          } else if (session.id && !session.importing) {
            abortRemoteUpload(session.id);
          }
        }

        async function sendChunkOnce(session, offset, blob) {
          const url = `/api/admin/servers/upload/chunk?uploadId=${encodeURIComponent(session.id)}&offset=${offset}`;
          let res;
          try {
            res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/octet-stream' },
              body: blob,
              signal: session.controller ? session.controller.signal : undefined,
            });
          } catch (err) {
            if (err && err.name === 'AbortError') throw err;
            const wrapped = new Error('网络连接中断，请检查网络后重试');
            wrapped.retryable = true;
            throw wrapped;
          }
          const data = await res.json().catch(() => null);
          if (!res.ok) {
            const err = new Error(data?.error || `上传分片失败（${res.status}）`);
            err.status = res.status;
            err.received = data?.received;
            err.retryable = res.status >= 500 || res.status === 429;
            throw err;
          }
          return data;
        }

        async function sendChunkWithRetry(session, offset, blob, seq) {
          let pos = offset;
          let tries = 0;
          while (tries < 4) {
            if (seq !== checkSeq) return null;
            try {
              return await sendChunkOnce(session, pos, blob);
            } catch (err) {
              if (err && err.name === 'AbortError') return null;
              if (seq !== checkSeq) return null;
              if (err.status === 409 && Number.isInteger(err.received)) {
                if (err.received === pos + blob.size) return { received: err.received };
                if (err.received > pos && err.received < pos + blob.size) {
                  blob = blob.slice(err.received - pos);
                  pos = err.received;
                  continue;
                }
              }
              tries += 1;
              if (!err.retryable || tries >= 4) throw err;
              await new Promise((resolve) => setTimeout(resolve, 600 * tries));
            }
          }
          throw new Error('上传多次失败，请检查网络后重试');
        }

        function resetImport() {
          checkSeq += 1;
          checking = false;
          abortSession();
          pickedFile = null;
          detection = null;
          fileInput.value = '';
          fileRow.hidden = true;
          drop.hidden = false;
          resultEl.hidden = true;
          resultEl.innerHTML = '';
          hideProgress();
          showState('', '');
        }

        async function uploadAndInspect(file, seq) {
          const init = await api('/api/admin/servers/upload/init', {
            method: 'POST',
            body: { name: file.name, size: file.size },
          });
          if (seq !== checkSeq) { abortRemoteUpload(init.uploadId); return; }
          if (init.limits && init.limits.maxBytes) importMaxBytes = init.limits.maxBytes;
          const session = { id: init.uploadId, controller: new AbortController(), importing: false };
          uploadSession = session;
          const chunk = init.chunkSize || 8 * 1024 * 1024;
          let offset = 0;
          while (offset < file.size) {
            if (seq !== checkSeq) return;
            const end = Math.min(offset + chunk, file.size);
            const res = await sendChunkWithRetry(session, offset, file.slice(offset, end), seq);
            if (!res) return;
            offset = res.received;
            setProgress(`正在上传 ${fmtSize(offset)} / ${fmtSize(file.size)}`, (offset / file.size) * 100);
          }
          if (seq !== checkSeq) return;
          session.controller = null;
          setProgress('上传完成，正在识别核心与配置…', 100);
          const res = await api(`/api/admin/servers/inspect?uploadId=${encodeURIComponent(session.id)}`, { method: 'POST' });
          if (seq !== checkSeq) return;
          if (res.limits && res.limits.maxBytes) importMaxBytes = res.limits.maxBytes;
          detection = res.detection;
          checking = false;
          $('#import-file-size', modal).textContent = `${fmtSize(file.size)} · 识别完成`;
          hideProgress();
          showState('', '');
          renderDetection(detection);
        }

        async function chooseFile(file) {
          if (!file) return;
          const okExt = /\.(jar|zip)$/i.test(file.name);
          if (!okExt) {
            resetImport();
            showState('error', `${icon('alert-triangle', 'icon-15')}<span>只支持 .jar 服务端核心或 .zip 整合包，请重新选择。</span>`);
            return;
          }
          if (file.size > importMaxBytes) {
            resetImport();
            showState('error', `${icon('alert-triangle', 'icon-15')}<span>文件 ${fmtSize(file.size)} 超过 ${fmtSize(importMaxBytes)} 上限，请精简整合包后重试。</span>`);
            return;
          }
          const seq = ++checkSeq;
          abortSession();
          pickedFile = file;
          detection = null;
          checking = true;
          drop.hidden = true;
          fileRow.hidden = false;
          $('#import-file-name', modal).textContent = file.name;
          $('#import-file-size', modal).textContent = fmtSize(file.size);
          resultEl.hidden = true;
          resultEl.innerHTML = '';
          showState('', '');
          setProgress('正在准备上传…', 0);
          try {
            await uploadAndInspect(file, seq);
          } catch (err) {
            if (seq !== checkSeq || (err && err.name === 'AbortError')) return;
            checking = false;
            detection = null;
            if (uploadSession) abortSession();
            $('#import-file-size', modal).textContent = fmtSize(file.size);
            hideProgress();
            showState('error', `${icon('alert-triangle', 'icon-15')}<span>${esc(err.message || '上传或识别失败')}</span>`);
          }
        }

        $$('.install-mode-btn', modal).forEach((btn) => {
          btn.addEventListener('click', () => setMode(btn.dataset.installMode));
        });

        drop.addEventListener('click', () => fileInput.click());
        drop.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fileInput.click(); }
        });
        ['dragenter', 'dragover'].forEach((name) => {
          drop.addEventListener(name, (ev) => { ev.preventDefault(); drop.classList.add('dragging'); });
        });
        ['dragleave', 'dragend'].forEach((name) => {
          drop.addEventListener(name, () => drop.classList.remove('dragging'));
        });
        drop.addEventListener('drop', (ev) => {
          ev.preventDefault();
          drop.classList.remove('dragging');
          const file = ev.dataTransfer?.files?.[0];
          if (file) chooseFile(file);
        });
        fileInput.addEventListener('change', () => {
          if (fileInput.files && fileInput.files[0]) chooseFile(fileInput.files[0]);
        });
        $('#import-file-change', modal).addEventListener('click', () => fileInput.click());
        $('#import-file-clear', modal).addEventListener('click', () => resetImport());
        const resetSubmit = () => {
          submit.disabled = false;
          submit.innerHTML = `${icon('plus', 'icon-17')}创建服务器`;
        };

        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (submit.disabled) return;
          const name = $('#new-srv-name', modal).value.trim();
          const description = $('#new-srv-desc', modal).value.trim();
          const memoryGb = Number($('#new-srv-memory', modal).value);
          const diskGb = Number($('#new-srv-disk', modal).value);
          const nodeId = $('#new-srv-node', modal).value;
          if (!nodeId) { showToast('尚未添加节点，请先在「服务器管理」页新建节点', 'warning'); return; }
          const paletteId = $('#new-srv-palette', modal).value;
          if (name.length < 2) { showToast('服务器名称至少需要 2 个字符', 'warning'); $('#new-srv-name', modal).focus(); return; }
          if (!Number.isInteger(memoryGb) || memoryGb < 1 || memoryGb > 32) { showToast('内存配额需为 1–32 GB 的整数', 'warning'); return; }
          if (!Number.isInteger(diskGb) || diskGb < 2 || diskGb > 100) { showToast('磁盘配额需为 2–100 GB 的整数', 'warning'); return; }

          if (mode === 'upload') {
            if (checking) { showToast('正在上传或识别服务端文件，请稍候', 'warning'); return; }
            if (!pickedFile || !detection || !uploadSession || !uploadSession.id) {
              showToast(pickedFile ? '服务端文件尚未准备就绪，请重新上传后重试' : '请先选择要上传的服务端 .jar 或 .zip 文件', 'warning');
              return;
            }
            submit.disabled = true;
            submit.innerHTML = `<span class="spinner spinner-xs"></span>正在导入并创建…`;
            showState('checking', `<span class="spinner spinner-xs"></span><span>正在创建导入任务…</span>`);
            const session = uploadSession;
            session.importing = true;
            try {
              const params = new URLSearchParams({
                name, description, nodeId,
                memoryMb: String(memoryGb * 1024),
                diskMb: String(diskGb * 1024),
                paletteId,
                uploadId: session.id,
              });
              const started = await api(`/api/admin/servers/import?${params.toString()}`, { method: 'POST' });
              let result = null;
              for (let i = 0; i < 2400; i += 1) {
                const job = await api(`/api/admin/servers/import-jobs/${encodeURIComponent(started.jobId)}`);
                if (job.status === 'done') { result = job.result; break; }
                if (job.status === 'error') throw new Error(job.error || '导入失败');
                const p = job.progress || {};
                if (p.phase === 'extract' && p.total) {
                  const pct = Math.min(99, Math.round((p.processed / p.total) * 100));
                  submit.innerHTML = `<span class="spinner spinner-xs"></span>正在解压导入 ${pct}%`;
                  showState('checking', `<span class="spinner spinner-xs"></span><span>正在解压并写入服务端文件：${p.processed} / ${p.total} 个文件 · ${fmtSize(p.bytesDone)} / ${fmtSize(p.bytesTotal)}</span>`);
                } else {
                  submit.innerHTML = `<span class="spinner spinner-xs"></span>正在写入配置…`;
                }
                await new Promise((resolve) => setTimeout(resolve, 400));
              }
              if (!result) throw new Error('导入耗时较长，请稍后到管理页确认是否创建成功');
              state.ui.admin = result.overview;
              upsertBootSummary(result.server);
              uploadSession = null;
              close();
              const coreInfo = result.detection?.core || {};
              let msg = `已创建「${result.server.name}」· 识别为 ${coreInfo.software || '自定义核心'} ${coreInfo.versionText || ''}`;
              if (result.portInfo?.adjusted) msg += ` · 端口改用 ${result.portInfo.port}`;
              showToast(msg, 'success', 4400);
              renderPage({ keepScroll: true });
            } catch (err) {
              session.importing = false;
              resetSubmit();
              showState('error', `${icon('alert-triangle', 'icon-15')}<span>${esc(err.message || '导入失败')}</span>`);
              showToast(err.message, 'error', 4600);
            }
            return;
          }

          submit.disabled = true;
          submit.innerHTML = `<span class="spinner spinner-xs"></span>正在创建实例…`;
          try {
            const d = await api('/api/admin/servers', {
              method: 'POST',
              body: {
                name, description,
                software: swSel.value,
                version: verSel.value,
                nodeId, memoryMb: memoryGb * 1024, diskMb: diskGb * 1024, paletteId,
              },
            });
            state.ui.admin = d.overview;
            upsertBootSummary(d.server);
            close();
            showToast(`服务器「${d.server.name}」已创建，端口 ${d.server.primaryPort}`, 'success', 3600);
            renderPage({ keepScroll: true });
          } catch (err) {
            resetSubmit();
            showToast(err.message, 'error', 4200);
          }
        });

        setTimeout(() => $('#new-srv-name', modal)?.focus(), 80);
      },
    });
  }

  async function reloadAdminOverview({ toast = false } = {}) {
    try {
      state.ui.admin = await api('/api/admin/overview');
      if (state.page === 'admin') renderPage({ keepScroll: true });
      if (toast) showToast('管理数据已刷新', 'success', 1800);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function reloadBootstrap() {
    const boot = await api('/api/bootstrap');
    state.boot = boot;
    state.user = boot.user;
    if (!state.currentServer || !boot.servers.some((s) => s.id === state.currentServer)) {
      state.currentServer = boot.servers[0]?.id || null;
    }
    if (state.currentServer) store.set('mcp_server', state.currentServer);
    return boot;
  }

  function findServerSummary(id) {
    return (state.ui.admin?.servers || []).find((s) => s.id === id)
      || (state.boot?.servers || []).find((s) => s.id === id)
      || (server()?.id === id ? server() : null);
  }

  function openEditServerModal(id) {
    const s = findServerSummary(id);
    if (!s) { showToast('服务器不存在或已被删除', 'warning'); return; }
    const nodes = (state.ui.admin?.nodes?.length ? state.ui.admin.nodes : null)
      || (state.boot?.nodes || []).map((n) => ({ ...n, memoryUsedMb: null }));
    const memLimitMb = s.limits?.memoryMb || s.memoryLimitMb || 4096;
    const diskLimitMb = s.limits?.diskMb || s.diskLimitMb || 10240;
    const memGb = Math.max(1, Math.round(memLimitMb / 1024));
    const diskGb = Math.max(2, Math.round(diskLimitMb / 1024));
    const online = ['running', 'starting', 'stopping', 'restarting'].includes(s.state);
    openModal({
      className: 'modal-form modal-edit-server',
      dismissible: true,
      html: `
        <form id="edit-server-form" novalidate>
          <div class="modal-head">
            <div><h3>编辑服务器</h3><p>调整名称、部署节点与资源配额，保存后立即生效</p></div>
            <button class="icon-btn ghost-btn" type="button" data-modal-close aria-label="关闭">${icon('x')}</button>
          </div>
          <div class="modal-body form-grid">
            <div class="field">
              <label for="edit-srv-name">服务器名称</label>
              <input class="field-input" id="edit-srv-name" type="text" maxlength="24" value="${esc(s.name)}" autocomplete="off">
            </div>
            <div class="field">
              <label for="edit-srv-tagline">服务器标签</label>
              <input class="field-input" id="edit-srv-tagline" type="text" maxlength="16" value="${esc(s.tagline || '')}" placeholder="例如：长期生存服" autocomplete="off">
            </div>
            <div class="field span-2">
              <label for="edit-srv-desc">服务器简介</label>
              <textarea class="field-input" id="edit-srv-desc" rows="3" maxlength="120" placeholder="用一句话介绍你的服务器">${esc(s.description || '')}</textarea>
            </div>
            <div class="field">
              <label for="edit-srv-node">部署节点</label>
              <div class="select-wrap"><select class="field-input" id="edit-srv-node">
                ${nodes.length ? '' : `<option value="" ${s.nodeId ? '' : 'selected'}>未分配节点</option>`}
                ${nodes.map((n) => {
                  const free = Number.isFinite(n.memoryUsedMb) ? `（余 ${fmtGb(Math.max(0, n.memoryMb - n.memoryUsedMb))}）` : '';
                  return `<option value="${esc(n.id)}" ${n.id === s.nodeId ? 'selected' : ''}>${esc(n.name)}${free}</option>`;
                }).join('')}
                ${nodes.length && !s.nodeId ? `<option value="" selected>未分配节点</option>` : ''}
              </select>${icon('chevron-down', 'icon-16')}</div>
            </div>
            <div class="field">
              <label>当前核心</label>
              <div class="edit-readonly">${icon('box', 'icon-16')}<span>${esc(s.egg || `${s.software} ${s.version}`)}</span></div>
              <small>核心与版本在创建时确定，暂不支持在此更换</small>
            </div>
            <div class="field two-col span-2">
              <div>
                <label for="edit-srv-memory">内存配额（GB）</label>
                <input class="field-input" id="edit-srv-memory" type="number" min="1" max="32" step="1" value="${memGb}">
              </div>
              <div>
                <label for="edit-srv-disk">磁盘配额（GB）</label>
                <input class="field-input" id="edit-srv-disk" type="number" min="2" max="100" step="1" value="${diskGb}">
              </div>
            </div>
            <div class="backup-tip span-2">${icon('info', 'icon-15')}<span>${online ? `服务器当前${s.state === 'running' ? '正在运行' : '状态切换中'}，内存限制不能低于当前占用量；如需大幅下调请先停止服务器。` : '服务器处于停止状态，可直接调整内存与磁盘配额。'}磁盘限制不能低于已使用的空间。</span></div>
            <div class="modal-actions span-2">
              <button class="btn btn-soft" type="button" data-modal-close>取消</button>
              <button class="btn btn-accent" type="submit" id="edit-server-submit">${icon('save', 'icon-17')}保存更改</button>
            </div>
          </div>
        </form>`,
      onMount: (modal, close) => {
        const form = $('#edit-server-form', modal);
        const submit = $('#edit-server-submit', modal);
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (submit.disabled) return;
          const name = $('#edit-srv-name', modal).value.trim();
          const tagline = $('#edit-srv-tagline', modal).value.trim();
          const description = $('#edit-srv-desc', modal).value.trim();
          const nodeId = $('#edit-srv-node', modal).value;
          const memoryGb = Number($('#edit-srv-memory', modal).value);
          const diskGb = Number($('#edit-srv-disk', modal).value);
          if (name.length < 2) { showToast('服务器名称至少需要 2 个字符', 'warning'); $('#edit-srv-name', modal).focus(); return; }
          if (!Number.isFinite(memoryGb) || memoryGb < 1 || memoryGb > 32) { showToast('内存配额需为 1–32 GB', 'warning'); $('#edit-srv-memory', modal).focus(); return; }
          if (!Number.isFinite(diskGb) || diskGb < 2 || diskGb > 100) { showToast('磁盘配额需为 2–100 GB', 'warning'); $('#edit-srv-disk', modal).focus(); return; }
          submit.disabled = true;
          submit.innerHTML = `<span class="spinner spinner-xs"></span>保存中…`;
          try {
            const d = await api(`/api/servers/${encodeURIComponent(id)}`, {
              method: 'PATCH',
              body: {
                name, tagline, description,
                ...(nodeId ? { nodeId } : {}),
                memoryMb: Math.round(memoryGb * 1024),
                diskMb: Math.round(diskGb * 1024),
              },
            });
            applySummaryToState(d.server);
            if (state.ui.admin) {
              state.ui.admin = d.overview || await api('/api/admin/overview');
            }
            if (id === state.currentServer) {
              await refreshCurrentServer({ rerender: false });
            }
            updateShell();
            close();
            showToast(`已保存「${d.server.name}」的配置`, 'success');
            renderPage({ keepScroll: true });
          } catch (err) {
            submit.disabled = false;
            submit.innerHTML = `${icon('save', 'icon-17')}保存更改`;
            showToast(err.message, 'error', 4200);
          }
        });
        setTimeout(() => $('#edit-srv-name', modal)?.focus(), 80);
      },
    });
  }

  function openNodeModal(node) {
    const editing = !!node;
    const memGb = node ? Math.round(node.memoryMb / 1024) : 32;
    const diskGb = node ? Math.round(node.diskMb / 1024) : 200;
    openModal({
      className: 'modal-form modal-node',
      dismissible: true,
      html: `
        <form id="node-form" novalidate>
          <div class="modal-head">
            <div><h3>${editing ? '编辑节点' : '新建节点'}</h3><p>节点代表一台运行 Minecraft 服务端的机器，创建后即可把服务器部署到它上面</p></div>
            <button class="icon-btn ghost-btn" type="button" data-modal-close aria-label="关闭">${icon('x')}</button>
          </div>
          <div class="modal-body form-grid">
            <div class="field">
              <label for="node-name">节点名称 *</label>
              <input class="field-input" id="node-name" type="text" maxlength="32" value="${esc(node?.name || '')}" placeholder="例如：深圳 · 一区" autocomplete="off">
            </div>
            <div class="field">
              <label for="node-location">位置（可选）</label>
              <input class="field-input" id="node-location" type="text" maxlength="32" value="${esc(node?.location || '')}" placeholder="例如：中国 · 深圳" autocomplete="off">
            </div>
            <div class="field">
              <label for="node-fqdn">连接域名 FQDN（可选）</label>
              <input class="field-input" id="node-fqdn" type="text" maxlength="120" value="${esc(node?.fqdn || '')}" placeholder="例如：sz1.example.com" autocomplete="off">
            </div>
            <div class="field">
              <label for="node-ip">内网 IP（可选）</label>
              <input class="field-input" id="node-ip" type="text" maxlength="64" value="${esc(node?.ip || '')}" placeholder="例如：10.0.0.8" autocomplete="off">
            </div>
            <div class="field">
              <label for="node-cpu">CPU 核数</label>
              <input class="field-input" id="node-cpu" type="number" min="1" max="1024" step="1" value="${node?.cpuCores ?? 8}">
            </div>
            <div class="field two-col">
              <div>
                <label for="node-memory">内存总量（GB）</label>
                <input class="field-input" id="node-memory" type="number" min="1" max="4096" step="1" value="${memGb}">
              </div>
              <div>
                <label for="node-disk">磁盘总量（GB）</label>
                <input class="field-input" id="node-disk" type="number" min="10" max="16384" step="1" value="${diskGb}">
              </div>
            </div>
            <div class="field span-2">
              <label for="node-desc">备注（可选）</label>
              <input class="field-input" id="node-desc" type="text" maxlength="120" value="${esc(node?.description || '')}" placeholder="例如：主力节点，承载生存与创造服" autocomplete="off">
            </div>
            <div class="field span-2">
              <label class="check-row" for="node-ssl"><input type="checkbox" id="node-ssl" ${node?.ssl === false ? '' : 'checked'}><span>启用 SSL 加密连接</span></label>
            </div>
            <div class="backup-tip span-2">${icon('info', 'icon-15')}<span>节点信息用于展示与资源统计；删除节点前，需要先迁移或删除该节点下的所有服务器。</span></div>
            <div class="modal-actions span-2">
              <button class="btn btn-soft" type="button" data-modal-close>取消</button>
              <button class="btn btn-accent" type="submit" id="node-submit">${icon(editing ? 'save' : 'plus', 'icon-17')}${editing ? '保存更改' : '创建节点'}</button>
            </div>
          </div>
        </form>`,
      onMount: (modal, close) => {
        const form = $('#node-form', modal);
        const submit = $('#node-submit', modal);
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (submit.disabled) return;
          const body = {
            name: $('#node-name', modal).value.trim(),
            location: $('#node-location', modal).value.trim(),
            fqdn: $('#node-fqdn', modal).value.trim(),
            ip: $('#node-ip', modal).value.trim(),
            description: $('#node-desc', modal).value.trim(),
            cpuCores: Number($('#node-cpu', modal).value),
            memoryMb: Math.round(Number($('#node-memory', modal).value) * 1024),
            diskMb: Math.round(Number($('#node-disk', modal).value) * 1024),
            ssl: $('#node-ssl', modal).checked,
          };
          if (body.name.length < 2) { showToast('节点名称至少需要 2 个字符', 'warning'); $('#node-name', modal).focus(); return; }
          if (!Number.isInteger(body.cpuCores) || body.cpuCores < 1 || body.cpuCores > 1024) { showToast('CPU 核数需为 1–1024 的整数', 'warning'); return; }
          if (!Number.isFinite(body.memoryMb) || body.memoryMb < 1024) { showToast('内存总量至少 1 GB', 'warning'); return; }
          if (!Number.isFinite(body.diskMb) || body.diskMb < 10240) { showToast('磁盘总量至少 10 GB', 'warning'); return; }
          submit.disabled = true;
          submit.innerHTML = `<span class="spinner spinner-xs"></span>${editing ? '保存中…' : '创建中…'}`;
          try {
            const d = await api(editing ? `/api/nodes/${encodeURIComponent(node.id)}` : '/api/nodes', {
              method: editing ? 'PATCH' : 'POST',
              body,
            });
            state.ui.admin = d.overview || await api('/api/admin/overview');
            await reloadBootstrap();
            close();
            showToast(`${editing ? '已保存节点' : '已创建节点'}「${d.node.name}」`, 'success');
            renderPage({ keepScroll: true });
          } catch (err) {
            submit.disabled = false;
            submit.innerHTML = `${icon(editing ? 'save' : 'plus', 'icon-17')}${editing ? '保存更改' : '创建节点'}`;
            showToast(err.message, 'error', 4200);
          }
        });
        setTimeout(() => $('#node-name', modal)?.focus(), 80);
      },
    });
  }

  async function deleteNodeFlow(id) {
    const n = (state.ui.admin?.nodes || []).find((x) => x.id === id);
    if (!n) { showToast('节点不存在或已被删除', 'warning'); return; }
    const res = await confirmDialog({
      title: `删除节点「${n.name}」？`,
      message: `该节点共承载 <b>${n.totalServers}</b> 台服务器。只有节点下没有服务器时才能删除；删除节点不会删除服务器，但会让统计信息消失。`,
      confirmText: '删除节点',
      danger: true,
      iconName: 'trash-2',
    });
    if (!res.ok) return;
    try {
      const d = await api(`/api/nodes/${encodeURIComponent(id)}`, { method: 'DELETE' });
      state.ui.admin = d.overview || await api('/api/admin/overview');
      await reloadBootstrap();
      showToast(`已删除节点「${d.deleted?.name || n.name}」`, 'success', 3200);
      renderPage({ keepScroll: true });
    } catch (err) {
      showToast(err.message, 'error', 4600);
    }
  }

  async function deleteServerFlow(id, { from = 'admin' } = {}) {
    const s = findServerSummary(id);
    if (!s) { showToast('服务器不存在或已被删除', 'warning'); return; }
    const total = state.boot?.servers?.length || state.ui.admin?.servers?.length || 0;
    if (total <= 1) {
      showToast('至少需要保留一台服务器，无法删除最后一台', 'warning');
      return;
    }
    const busy = ['running', 'starting', 'stopping', 'restarting'].includes(s.state);
    const res = await confirmDialog({
      title: `删除服务器「${s.name}」？`,
      message: `此操作<b>不可恢复</b>。服务器文件、世界存档、全部备份、计划任务与端口分配都会被永久删除。${busy ? '<br>服务器当前处于运行或切换状态，删除前会被强制停止。' : ''}`,
      confirmText: '永久删除',
      danger: true,
      iconName: 'trash-2',
    });
    if (!res.ok) return;
    try {
      const d = await api(`/api/servers/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const wasCurrent = id === state.currentServer;
      await reloadBootstrap();
      state.ui.admin = d.overview || await api('/api/admin/overview');
      if (wasCurrent && state.currentServer) {
        await loadCurrentServer();
        connectSSE();
        if (state.page === 'settings') {
          state.page = 'admin';
          state.ui.palettePreview = null;
          try { history.replaceState(null, '', '#/admin'); } catch (err) { /* noop */ }
        }
      }
      updateShell();
      showToast(`已删除服务器「${d.deleted?.name || s.name}」`, 'success', 3200);
      renderPage({ keepScroll: !wasCurrent });
    } catch (err) {
      showToast(err.message, 'error', 4200);
    }
  }

  PAGE_RENDERERS.admin = adminPageHtml;
  PAGE_BINDERS.admin = function bindAdmin() {
    const page = $('#page');
    if (page) {
      page.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-user-new]')) {
          ev.preventDefault();
          openUserModal(null);
          return;
        }
        const userEditBtn = ev.target.closest('[data-user-edit]');
        if (userEditBtn) {
          ev.preventDefault();
          const target = (state.ui.admin?.users || []).find((u) => u.id === userEditBtn.dataset.userEdit);
          if (target) openUserModal(target);
          return;
        }
        if (ev.target.closest('[data-admin-new-server]')) {
          ev.preventDefault();
          openCreateServerModal();
          return;
        }
        if (ev.target.closest('[data-node-new]')) {
          ev.preventDefault();
          openNodeModal(null);
          return;
        }
        const nodeEditBtn = ev.target.closest('[data-node-edit]');
        if (nodeEditBtn) {
          ev.preventDefault();
          const target = (state.ui.admin?.nodes || []).find((n) => n.id === nodeEditBtn.dataset.nodeEdit);
          if (target) openNodeModal(target);
          return;
        }
        const nodeDel = ev.target.closest('[data-node-delete]');
        if (nodeDel) {
          ev.preventDefault();
          deleteNodeFlow(nodeDel.dataset.nodeDelete);
          return;
        }
        const edit = ev.target.closest('[data-admin-edit]');
        if (edit) {
          ev.preventDefault();
          openEditServerModal(edit.dataset.adminEdit);
          return;
        }
        const del = ev.target.closest('[data-admin-delete]');
        if (del) {
          ev.preventDefault();
          deleteServerFlow(del.dataset.adminDelete, { from: 'admin' });
          return;
        }
        const enter = ev.target.closest('[data-admin-enter]');
        if (enter) {
          ev.preventDefault();
          switchServer(enter.dataset.adminEnter, { to: 'overview' });
        }
      });
    }
  };

  /* ============================================================
   * 移动端“更多”面板
   * ============================================================ */

  function openMobileMore(anchor) {
    const items = [
      ['backups', 'archive', '备份', '归档与恢复', 'amber'],
      ['schedules', 'calendar-clock', '计划任务', '自动化流程', 'teal'],
      ['network', 'network', '网络', '端口与 SFTP', 'blue'],
      ['startup', 'rocket', '启动', '变量与指令', 'purple'],
      ['settings', 'settings', '设置', '环境色与成员', 'gray'],
      ['admin', 'server-cog', '服务器管理', '节点与实例', 'orange'],
    ];
    const html = `
      <div class="pop-head"><strong>更多功能</strong><span>服务器与系统</span></div>
      <div class="more-grid">
        ${items.map(([page, ico, label, sub, tint]) => `
          <button class="more-item" type="button" data-page="${page}">
            <span class="stat-ico tint-${tint}">${icon(ico)}</span>
            <span class="more-main"><strong>${label}</strong><small>${sub}</small></span>
            ${icon('chevron-right', 'icon-15')}
          </button>`).join('')}
      </div>`;
    openPopover(anchor, {
      html, width: 360, align: 'end', className: 'more-pop', sheetMobile: true,
    });
  }

  /* ============================================================
   * 全局事件与初始化
   * ============================================================ */

  function tickUptime() {
    const s = server();
    if (!s) return;
    const phrase = uptimePhrase(s);
    const short = uptimeShort(s);
    $$('[data-uptime-phrase]').forEach((el) => { if (el.textContent !== phrase) el.textContent = phrase; });
    $$('[data-uptime-short]').forEach((el) => { if (el.textContent !== short) el.textContent = short; });
  }

  function bindGlobalEvents() {
    document.addEventListener('click', (ev) => {
      const inPopover = ev.target.closest('.popover-panel');
      const pageEl = ev.target.closest('[data-page]');
      if (pageEl) {
        ev.preventDefault();
        go(pageEl.dataset.page);
        return;
      }
      const navEl = ev.target.closest('[data-nav]');
      if (navEl) {
        ev.preventDefault();
        go(navEl.dataset.nav);
        return;
      }
      const copyEl = ev.target.closest('[data-copy]');
      if (copyEl) {
        ev.preventDefault();
        copyText(copyEl.dataset.copy);
        return;
      }
      const powerEl = ev.target.closest('[data-power]');
      if (powerEl) {
        ev.preventDefault();
        if (powerEl.disabled) return;
        handlePower(powerEl.dataset.power);
        return;
      }
      const playerOpen = ev.target.closest('[data-player-open]');
      if (playerOpen) {
        ev.preventDefault();
        openPlayerSheet(playerOpen.dataset.playerOpen);
        return;
      }
      if (ev.target.closest('[data-open-activity]')) {
        ev.preventDefault();
        if (inPopover) return;
        closePopover();
        openActivityModal();
        return;
      }
      if (ev.target.closest('[data-assistant-open]')) {
        ev.preventDefault();
        toggleAssistant(true);
        return;
      }
      if (ev.target.closest('[data-lock-panel]')) {
        ev.preventDefault();
        openLockScreen({ mode: 'unlock' });
      }
    });

    document.addEventListener('keydown', (ev) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        if (!state.modals.length) openCommandPalette();
        return;
      }
      if (ev.key === 'Escape') {
        if (state.modals.length) {
          const layer = state.modals[state.modals.length - 1];
          if (layer.dataset.closed === '1') return;
          if (typeof layer._escClose === 'function') layer._escClose();
          else if (layer._dismissible) layer._close();
          return;
        }
        if ($('#popover-root')?.children.length) { closePopover(); return; }
        if (state.assistant.open) toggleAssistant(false);
        return;
      }
      if ((ev.key === 'l' || ev.key === 'L') && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
        const tag = (ev.target.tagName || '').toLowerCase();
        const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || ev.target.isContentEditable;
        if (!typing && !state.modals.length && !state.lock.open) openLockScreen({ mode: 'unlock' });
      }
    });

    document.addEventListener('pointerdown', (ev) => {
      const target = ev.target.closest('.btn, .icon-btn, .seg-btn, .metric-chip, .quick-tile, .dock-item, .nav-item, .backup-act, .ps-act, .side-power-btn, .term-send, .server-opt, .as-chip, .as-action, .pill-tab, .text-link, .pop-link, .quick-cmd, .maint-item, .more-item, .file-act, .smi, .ps-act, .editor-btn, .palette-opt');
      if (!target || target.disabled) return;
      const rect = target.getBoundingClientRect();
      const size = Math.max(rect.width, rect.height) * 1.05;
      const glow = document.createElement('span');
      glow.className = 'tap-glow';
      glow.style.width = `${size}px`;
      glow.style.height = `${size}px`;
      glow.style.left = `${ev.clientX - rect.left - size / 2}px`;
      glow.style.top = `${ev.clientY - rect.top - size / 2}px`;
      target.appendChild(glow);
      setTimeout(() => glow.remove(), 640);
    });

    window.addEventListener('hashchange', () => {
      const p = parseHashPage() || 'overview';
      if (p !== state.page) navigateTo(p);
    });
    window.addEventListener('resize', debounce(() => {
      if (state.page === 'overview' && state.S) drawPerfChart();
    }, 140));

    const on = (sel, event, handler) => {
      const el = $(sel);
      if (el) el.addEventListener(event, handler);
    };
    on('#theme-btn', 'click', () => toggleTheme());
    on('#search-btn', 'click', () => openCommandPalette());
    on('#bell-btn', 'click', (ev) => { ev.stopPropagation(); openBellPopover(ev.currentTarget); });
    on('#user-chip', 'click', (ev) => { ev.stopPropagation(); openUserMenu(ev.currentTarget); });
    on('#server-switch', 'click', (ev) => { ev.stopPropagation(); openServerSwitcher(ev.currentTarget); });
    on('#mobile-server-pill', 'click', (ev) => { ev.stopPropagation(); openServerSwitcher(ev.currentTarget); });
    on('#dock-more', 'click', (ev) => { ev.stopPropagation(); openMobileMore(ev.currentTarget); });
    on('#account-mini', 'click', (ev) => {
      if (ev.target.closest('#sidebar-lock')) return;
      openUserMenu(ev.currentTarget);
    });
    on('#sidebar-lock', 'click', (ev) => { ev.stopPropagation(); openLockScreen({ mode: 'unlock' }); });
    on('#sidebar-lock', 'keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); openLockScreen({ mode: 'unlock' }); }
    });
    on('#assistant-orb', 'click', () => toggleAssistant());
    on('#assistant-close', 'click', () => toggleAssistant(false));
    on('#assistant-form', 'submit', (ev) => {
      ev.preventDefault();
      const input = $('#assistant-input');
      if (input) askAssistant(input.value);
    });
    on('#assistant-suggest', 'click', (ev) => {
      const chip = ev.target.closest('[data-as-chip]');
      if (chip) askAssistant(chip.dataset.asChip);
    });
    on('#assistant-body', 'click', (ev) => {
      const btn = ev.target.closest('[data-as-action]');
      if (btn) handleAssistantAction(btn);
    });
    document.addEventListener('submit', (ev) => {
      if (ev.target && ev.target.id === 'lock-form') {
        ev.preventDefault();
        submitLockForm(ev);
      }
    });
    document.addEventListener('click', async (ev) => {
      if (ev.target.closest('#lock-eye')) {
        const pwd = $('#lock-password');
        if (!pwd) return;
        pwd.type = pwd.type === 'password' ? 'text' : 'password';
        const eyeBtn = $('#lock-eye');
        if (eyeBtn) eyeBtn.innerHTML = icon(pwd.type === 'password' ? 'eye' : 'eye-off', 'icon-18');
        pwd.focus();
        return;
      }
      if (ev.target.closest('#lock-switch-logout')) {
        try { await api('/api/auth/logout', { method: 'POST' }); } catch (err) { /* noop */ }
        state.user = null;
        const screen = $('#lock-screen');
        if (screen) { screen.dataset.mode = 'login'; screen.dataset.logout = '0'; }
        renderLockBody('login');
        const first = $('#lock-email');
        if (first) first.focus();
      }
    });
  }

  function showFatalError(err) {
    const page = $('#page');
    if (!page) return;
    page.innerHTML = `
      <div class="fatal-error card glass-panel">
        <div class="fatal-ico">${icon('cloud-sun', 'icon-32')}</div>
        <h2>面板服务没有响应</h2>
        <p>${esc(err.message || '无法连接到后端服务')}。请确认已在项目目录执行 <code>npm start</code>，然后重新加载页面。</p>
        <button class="btn btn-accent" type="button" id="fatal-retry">${icon('refresh-ccw', 'icon-16')}重新加载</button>
      </div>`;
    const retry = $('#fatal-retry');
    if (retry) retry.addEventListener('click', () => location.reload());
  }

  async function init() {
    bindGlobalEvents();
    setTheme(savedTheme, { silent: true });
    updateLockClock();
    try {
      const st = await api('/api/setup/status');
      if (!st.hasAdmin) {
        openLockScreen({ mode: 'setup' });
        return;
      }
    } catch (err) { /* 网络错误时继续尝试 bootstrap */ }
    try {
      const boot = await api('/api/bootstrap');
      state.boot = boot;
      state.user = boot.user;
      if (!state.currentServer || !boot.servers.some((s) => s.id === state.currentServer)) {
        state.currentServer = boot.servers[0]?.id || null;
      }
      if (!state.currentServer) throw new Error('还没有可管理的服务器');
      store.set('mcp_server', state.currentServer);
      await loadCurrentServer();
      state.page = parseHashPage() || 'overview';
      if (location.hash !== `#/${state.page}`) history.replaceState(null, '', `#/${state.page}`);
      applyPalette(paletteOfCurrent());
      if (state.page === 'admin') {
        try { state.ui.admin = await api('/api/admin/overview'); } catch (err) { state.ui.admin = null; }
      }
      seedAssistantIfNeeded();
      connectSSE();
      renderPage();
      tickUptime();
      setInterval(tickUptime, 1000);
      window.__MCP_READY__ = true;
    } catch (err) {
      if (err.status === 401) {
        if (!state.lock.open) openLockScreen({ mode: 'login' });
        return;
      }
      console.error(err);
      showFatalError(err);
    }
  }

  function runtimeFmtSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  function runtimeChipsHtml(check) {
    const need = check.required.minMajor;
    if (!check.installed || !check.installed.length) {
      return `<span class="rt-chip bad">${icon('circle-x', 'icon-13')}未检测到任何 Java 运行时</span>`;
    }
    return check.installed.map((r) => {
      const ok = r.major >= need;
      const extra = r.source === 'managed' ? ' · 面板托管' : '';
      return `<span class="rt-chip ${ok ? 'ok' : 'bad'}">${icon(ok ? 'circle-check' : 'circle-x', 'icon-13')}Java ${esc(r.major)}${r.vendor ? ` · ${esc(r.vendor)}` : ''}${extra}</span>`;
    }).join('');
  }

  function openRuntimeModal(check, opts = {}) {
    const serverId = opts.serverId;
    const req = check.required || { javaVersion: 21, minMajor: 21, label: 'Java 21' };
    const dl = check.download || { commands: [], page: 'https://adoptium.net/temurin/releases/', approxMb: 52 };
    const cmdText = (dl.commands || []).join('\n');
    let closed = false;
    let installing = false;
    let current = check;

    const headHtml = `
      <div class="modal-head runtime-head">
        <div class="runtime-head-main">
          <span class="runtime-ico">${icon('coffee', 'icon-22')}</span>
          <div>
            <h3>未找到 ${esc(req.label)} 运行时</h3>
            <p>启动「${esc(opts.serverName || '服务器')}」前已自动检测，当前环境不满足要求</p>
          </div>
        </div>
        <button class="icon-btn ghost-btn" type="button" data-modal-close aria-label="关闭">${icon('x')}</button>
      </div>`;

    const alertHtml = `
      <div class="runtime-alert">
        <div class="runtime-req-row">
          <div class="rt-req-main">
            <span>启动要求</span>
            <strong>${esc(req.label)} 或更高版本</strong>
            <small>来自启动变量 <code>${esc(req.variable || 'JAVA_VERSION')}</code> = ${esc(req.javaVersion)}</small>
          </div>
          <span class="rt-egg">${icon('box', 'icon-14')}${esc(opts.egg || '')}</span>
        </div>
        <div class="rt-detected-row">
          <span>已检测到</span>
          <div class="rt-chips" id="rt-detected">${runtimeChipsHtml(check)}</div>
        </div>
      </div>`;

    const autoCard = dl.autoSupported ? `
      <div class="rt-auto-card">
        <div class="rt-auto-info">
          <span class="rt-auto-ico">${icon('download', 'icon-18')}</span>
          <div>
            <strong>自动安装 ${esc(dl.vendorName || 'Eclipse Temurin')} JRE ${esc(String(req.javaVersion))}</strong>
            <small>${esc(dl.platformLabel || '')} · 约 ${dl.approxMb || 50} MB · 安装到面板托管目录，完成后启动自动使用</small>
          </div>
        </div>
        <button class="btn btn-primary rt-install-btn" type="button" id="rt-auto-install">${icon('download', 'icon-15')}自动下载并安装</button>
        <div class="rt-progress" id="rt-progress" hidden>
          <div class="rt-progress-bar"><i id="rt-progress-fill"></i></div>
          <div class="rt-progress-meta"><span id="rt-progress-text">准备中…</span><span id="rt-progress-pct">0%</span></div>
        </div>
      </div>` : '';

    const manualCard = `
      <div class="rt-manual-card">
        <div class="rt-manual-head">
          <span class="rt-manual-title">手动安装</span>
          <button class="btn btn-ghost btn-xs" type="button" id="rt-recheck">${icon('refresh-cw', 'icon-13')}安装后重新检测</button>
        </div>
        ${(dl.commands || []).length ? `
          <pre class="rt-cmd" id="rt-cmd">${esc(cmdText)}</pre>
          <button class="btn btn-soft btn-xs rt-copy-btn" type="button" id="rt-copy">${icon('copy', 'icon-13')}复制命令</button>` : ''}
        <a class="rt-link" href="${esc(dl.page)}" target="_blank" rel="noopener noreferrer">${icon('external-link', 'icon-13')}前往 Adoptium 官方下载页</a>
      </div>`;

    const html = `
      ${headHtml}
      <div class="modal-body rt-body">
        ${alertHtml}
        ${autoCard}
        ${manualCard}
      </div>
      <div class="modal-foot rt-foot">
        <button class="btn btn-soft" type="button" data-modal-close>暂不启动</button>
        <button class="btn btn-primary" type="button" id="rt-continue" disabled>${icon('play', 'icon-15')}继续启动服务器</button>
      </div>`;

    openModal({
      className: 'modal-runtime',
      html,
      onClose: () => { closed = true; },
      onMount(modalEl, close) {
        const continueBtn = modalEl.querySelector('#rt-continue');
        const progress = modalEl.querySelector('#rt-progress');
        const fill = modalEl.querySelector('#rt-progress-fill');
        const pText = modalEl.querySelector('#rt-progress-text');
        const pPct = modalEl.querySelector('#rt-progress-pct');
        const installBtn = modalEl.querySelector('#rt-auto-install');

        const refreshChips = (check2) => {
          current = check2;
          const chips = modalEl.querySelector('#rt-detected');
          if (chips) chips.innerHTML = runtimeChipsHtml(check2);
          if (check2.ok) {
            continueBtn.disabled = false;
            installBtn && (installBtn.disabled = true);
          }
        };

        const setProgress = (p) => {
          if (!progress) return;
          progress.hidden = false;
          const phase = p.phase || 'prepare';
          if (phase === 'download') {
            const total = p.total || dl.approxMb * 1024 * 1024 || 1;
            const pct = Math.min(100, Math.round((p.received / total) * 100));
            fill.style.width = `${pct}%`;
            pText.textContent = `下载中 · ${runtimeFmtSize(p.received)} / ${runtimeFmtSize(total)}`;
            pPct.textContent = `${pct}%`;
          } else if (phase === 'extract') {
            fill.style.width = '100%';
            pText.textContent = '正在解压安装包…';
            pPct.textContent = '…';
          } else if (phase === 'verify') {
            fill.style.width = '100%';
            pText.textContent = '正在验证 Java 可执行…';
            pPct.textContent = '…';
          } else {
            fill.style.width = '8%';
            pText.textContent = '准备中…';
            pPct.textContent = '…';
          }
        };

        const pollJob = (jobId) => new Promise((resolve, reject) => {
          const tick = async () => {
            if (closed) { reject(new Error('cancelled')); return; }
            try {
              const d = await api(`/api/system/runtimes/install-jobs/${jobId}`);
              setProgress(d.progress || {});
              if (d.status === 'done') resolve(d);
              else if (d.status === 'error') reject(new Error(d.error || '安装失败'));
              else setTimeout(tick, 700);
            } catch (err) { reject(err); }
          };
          setTimeout(tick, 450);
        });

        installBtn && installBtn.addEventListener('click', async () => {
          if (installing) return;
          installing = true;
          installBtn.disabled = true;
          installBtn.innerHTML = `${icon('refresh-cw', 'icon-15')}正在安装…`;
          progress && (progress.hidden = false);
          try {
            const started = await api('/api/system/runtimes/install', { method: 'POST', body: { javaVersion: req.javaVersion } });
            const done = await pollJob(started.jobId);
            if (progress && fill && pText && pPct) {
              progress.hidden = false;
              fill.style.width = '100%';
              pText.textContent = '安装完成，已就绪';
              pPct.textContent = '100%';
            }
            showToast(`Java ${req.javaVersion} 安装完成`, 'success', 2600);
            refreshChips({ ...current, ok: true, installed: (done.result && done.result.installed) || current.installed, matched: done.result && done.result.runtime });
            installBtn.innerHTML = `${icon('circle-check', 'icon-15')}安装完成`;
          } catch (err) {
            if (err.message !== 'cancelled') {
              showToast(err.message, 'error', 4200);
              installing = false;
              installBtn.disabled = false;
              installBtn.innerHTML = `${icon('download', 'icon-15')}重试自动安装`;
            }
          }
        });

        const recheckBtn = modalEl.querySelector('#rt-recheck');
        recheckBtn && recheckBtn.addEventListener('click', async () => {
          try {
            const d = await api(`/api/system/runtimes?serverId=${encodeURIComponent(serverId || '')}&refresh=1`);
            if (d.check && d.check.ok) {
              showToast(`已检测到 ${d.check.matched.vendor} Java ${d.check.matched.major}`, 'success', 2400);
              close({ ok: true });
            } else {
              if (d.check) refreshChips(d.check);
              showToast('仍未检测到满足要求的 Java 运行时', 'warning', 3000);
            }
          } catch (err) {
            showToast(err.message, 'error');
          }
        });

        const copyBtn = modalEl.querySelector('#rt-copy');
        copyBtn && copyBtn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(cmdText);
            showToast('命令已复制到剪贴板', 'success', 1800);
          } catch (err) {
            showToast('复制失败，请手动选择复制', 'warning');
          }
        });

        continueBtn.addEventListener('click', () => {
          close({ ok: true });
          if (opts.onReady) opts.onReady();
        });
      },
    });
  }

  init();
})();

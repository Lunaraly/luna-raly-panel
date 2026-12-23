'use strict';

const { httpError } = require('./utils');

function parseField(field, min, max, { dow = false } = {}) {
  const set = new Set();
  const parts = String(field).split(',');
  for (const part of parts) {
    if (!part) throw httpError(400, `无效的 Cron 表达式字段：${field}`);
    const [rangePart, stepPart] = part.split('/');
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step <= 0) throw httpError(400, `无效的 Cron 步长：${part}`);
    let start = min;
    let end = max;
    if (rangePart === '*') {
      // full range
    } else if (rangePart.includes('-')) {
      const [a, b] = rangePart.split('-').map(Number);
      if (!Number.isInteger(a) || !Number.isInteger(b)) throw httpError(400, `无效的 Cron 范围：${part}`);
      start = a;
      end = b;
    } else {
      const value = Number(rangePart);
      if (!Number.isInteger(value)) throw httpError(400, `无效的 Cron 字段：${part}`);
      start = value;
      end = stepPart === undefined ? value : max;
    }
    if (dow) {
      if (start === 7) start = 0;
      if (end === 7) end = 0;
    }
    if (start < min || end > max || start > end) {
      throw httpError(400, `Cron 字段超出范围（${min}-${max}）：${part}`);
    }
    for (let v = start; v <= end; v += step) set.add(v);
  }
  return set;
}

function parseCron(expr) {
  const fields = String(expr || '').trim().split(/\s+/);
  if (fields.length !== 5) throw httpError(400, 'Cron 表达式需要 5 个字段：分 时 日 月 周');
  const [minute, hour, dom, month, dow] = fields;
  return {
    minute: parseField(minute, 0, 59),
    hour: parseField(hour, 0, 23),
    dom: parseField(dom, 1, 31),
    month: parseField(month, 1, 12),
    dow: { set: parseField(dow, 0, 6, { dow: true }), any: dow === '*' },
    domAny: dom === '*',
    domField: dom,
    dowField: dow,
  };
}

function matches(parsed, date) {
  if (!parsed.minute.has(date.getMinutes())) return false;
  if (!parsed.hour.has(date.getHours())) return false;
  if (!parsed.month.has(date.getMonth() + 1)) return false;
  const domOk = parsed.dom.has(date.getDate());
  const dowOk = parsed.dow.set.has(date.getDay());
  if (!parsed.domAny && !parsed.dow.any) return domOk || dowOk;
  return domOk && dowOk;
}

function nextCronTime(expr, from = Date.now()) {
  const parsed = parseCron(expr);
  const start = new Date(from);
  start.setSeconds(0, 0);
  start.setMinutes(start.getMinutes() + 1);
  const limit = 400 * 24 * 60;
  for (let i = 0; i < limit; i += 1) {
    if (matches(parsed, start)) return start.getTime();
    start.setMinutes(start.getMinutes() + 1);
  }
  throw httpError(400, '该 Cron 表达式在 400 天内不会触发，请检查设置');
}

function nextCronIso(expr, from = Date.now()) {
  return new Date(nextCronTime(expr, from)).toISOString();
}

function validateCron(expr) {
  try {
    parseCron(expr);
    nextCronTime(expr, Date.now());
    return true;
  } catch (err) {
    return false;
  }
}

module.exports = {
  parseCron,
  nextCronTime,
  nextCronIso,
  validateCron,
};

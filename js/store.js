// 資料存放與備份驗證。資料只存在手機瀏覽器的 localStorage，不會上傳。
import { isSupported } from './money.js';
import { isValidISO } from './dates.js';

export const STORAGE_KEY = 'card-tracker-v1';
export const STATE_VERSION = 1;

export function defaultState() {
  return {
    version: STATE_VERSION,
    cards: [],
    transactions: [],
    fixed: [],
    overrides: {},
    rates: {},
    settings: {},
  };
}

export function makeId() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch {
    // ignore
  }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPositive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const isNonNeg = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isInt = (v) => Number.isInteger(v);
const isYM = (v) => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const RATE_SOURCES = ['auto', 'manual', 'manual-hkd', 'fixed'];
const TX_TYPES = ['purchase', 'refund'];

const fail = (error) => ({ ok: false, error });

// 接受 JSON 字串或已解析的物件；驗證後回傳乾淨的 state 複本。
export function parseBackup(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      return fail('不是有效的 JSON 檔');
    }
  }
  if (!isObj(data)) return fail('備份檔格式不正確');
  if (data.version !== STATE_VERSION) return fail('不支援的備份版本');
  if (!Array.isArray(data.cards) || !Array.isArray(data.transactions) || !Array.isArray(data.fixed)) {
    return fail('備份檔格式不正確');
  }
  if (!isObj(data.overrides) || !isObj(data.rates)) return fail('備份檔格式不正確');

  const cards = [];
  for (const c of data.cards) {
    if (
      !isObj(c) ||
      typeof c.id !== 'string' ||
      !c.id ||
      typeof c.name !== 'string' ||
      !c.name.trim() ||
      !isInt(c.cutoffDay) ||
      c.cutoffDay < 1 ||
      c.cutoffDay > 31 ||
      !isInt(c.dueDay) ||
      c.dueDay < 1 ||
      c.dueDay > 31
    ) {
      return fail('卡片資料格式不正確');
    }
    cards.push({
      id: c.id,
      name: c.name,
      label: typeof c.label === 'string' ? c.label : '',
      cutoffDay: c.cutoffDay,
      dueDay: c.dueDay,
      color: typeof c.color === 'string' ? c.color : '#4f46e5',
    });
  }

  const transactions = [];
  for (const t of data.transactions) {
    if (
      !isObj(t) ||
      typeof t.id !== 'string' ||
      !t.id ||
      typeof t.cardId !== 'string' ||
      !isValidISO(t.date) ||
      !isSupported(t.currency) ||
      !isPositive(t.amount) ||
      !isNonNeg(t.hkd) ||
      !isPositive(t.rate) ||
      !isValidISO(t.rateDate) ||
      !RATE_SOURCES.includes(t.rateSource) ||
      (t.type !== undefined && !TX_TYPES.includes(t.type))
    ) {
      return fail('消費紀錄格式不正確');
    }
    transactions.push({
      id: t.id,
      cardId: t.cardId,
      date: t.date,
      currency: t.currency,
      amount: t.amount,
      note: typeof t.note === 'string' ? t.note : '',
      hkd: t.hkd,
      rate: t.rate,
      rateDate: t.rateDate,
      rateSource: t.rateSource,
      type: t.type === 'refund' ? 'refund' : 'purchase',
      createdAt: typeof t.createdAt === 'string' ? t.createdAt : '',
      updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : '',
    });
  }

  const fixed = [];
  for (const f of data.fixed) {
    const endMonth = f && f.endMonth === undefined ? null : f && f.endMonth;
    if (
      !isObj(f) ||
      typeof f.id !== 'string' ||
      !f.id ||
      typeof f.name !== 'string' ||
      !f.name.trim() ||
      typeof f.cardId !== 'string' ||
      !isPositive(f.amount) ||
      !isSupported(f.currency) ||
      !['monthly', 'yearly'].includes(f.cycle) ||
      !isInt(f.day) ||
      f.day < 1 ||
      f.day > 31 ||
      !isYM(f.startMonth) ||
      !(endMonth === null || isYM(endMonth)) ||
      typeof f.active !== 'boolean'
    ) {
      return fail('固定扣費格式不正確');
    }
    if (endMonth && endMonth < f.startMonth) return fail('固定扣費格式不正確');
    if (f.cycle === 'yearly' && (!isInt(f.month) || f.month < 1 || f.month > 12)) {
      return fail('固定扣費格式不正確');
    }
    fixed.push({
      id: f.id,
      name: f.name,
      cardId: f.cardId,
      amount: f.amount,
      currency: f.currency,
      cycle: f.cycle,
      day: f.day,
      ...(f.cycle === 'yearly' ? { month: f.month } : {}),
      startMonth: f.startMonth,
      endMonth,
      active: f.active,
    });
  }

  const overrides = {};
  for (const [key, ov] of Object.entries(data.overrides)) {
    const parts = typeof key === 'string' ? key.split('|') : [];
    if (parts.length !== 2 || !parts[0] || !isValidISO(parts[1]) || !isObj(ov)) {
      return fail('固定扣費調整紀錄格式不正確');
    }
    const clean = {};
    if (ov.skipped !== undefined) {
      if (typeof ov.skipped !== 'boolean') return fail('固定扣費調整紀錄格式不正確');
      if (ov.skipped) clean.skipped = true;
    }
    if (ov.amount !== undefined) {
      if (!isPositive(ov.amount)) return fail('固定扣費調整紀錄格式不正確');
      clean.amount = ov.amount;
    }
    if (Object.keys(clean).length) overrides[key] = clean;
  }

  const rates = {};
  for (const [key, r] of Object.entries(data.rates)) {
    if (
      typeof key !== 'string' ||
      !key.includes(':') ||
      !isObj(r) ||
      !isPositive(r.rate) ||
      !isValidISO(r.date)
    ) {
      return fail('匯率快取格式不正確');
    }
    const clean = { rate: r.rate, date: r.date };
    if (isValidISO(r.fetchedOn)) clean.fetchedOn = r.fetchedOn;
    rates[key] = clean;
  }

  const settings = {};
  if (isObj(data.settings) && typeof data.settings.lastExportAt === 'string') {
    settings.lastExportAt = data.settings.lastExportAt;
  }

  return {
    ok: true,
    state: { version: STATE_VERSION, cards, transactions, fixed, overrides, rates, settings },
  };
}

// 刪除卡片時一併清掉它的消費、固定扣費範本與相關的調整紀錄。
export function deleteCardCascade(state, cardId) {
  const removedFixed = new Set(state.fixed.filter((f) => f.cardId === cardId).map((f) => f.id));
  state.cards = state.cards.filter((c) => c.id !== cardId);
  state.transactions = state.transactions.filter((t) => t.cardId !== cardId);
  state.fixed = state.fixed.filter((f) => f.cardId !== cardId);
  for (const key of Object.keys(state.overrides)) {
    const fid = key.split('|')[0];
    if (removedFixed.has(fid)) delete state.overrides[key];
  }
  return state;
}

export function loadState(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const res = parseBackup(raw);
    return res.ok ? res.state : defaultState();
  } catch {
    return defaultState();
  }
}

export function saveState(state, storage = globalThis.localStorage) {
  storage.setItem(STORAGE_KEY, JSON.stringify(state));
}

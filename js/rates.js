// 匯率來源：fawazahmed0/currency-api（每日市場中間價，免金鑰）。
// 主機 https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api，備援 https://<date>.currency-api.pages.dev。
// 端點 /v1/currencies/<外幣>.json 回傳「1 單位外幣 = ? HKD」。

import * as D from './dates.js';

const PRIMARY_BASE = 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api';
const PAGES_HOST = 'currency-api.pages.dev';
const MAX_LOOKBACK_DAYS = 7;

export class RateError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RateError';
  }
}

export function parseCurrencyApi(data, currency) {
  if (!data || typeof data !== 'object') return null;
  const table = data[String(currency).toLowerCase()];
  if (!table || typeof table !== 'object') return null;
  const rate = table.hkd;
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return null;
  return rate;
}

export function rateUrlsForDate(currency, date) {
  const lc = String(currency).toLowerCase();
  return [
    `${PRIMARY_BASE}@${date}/v1/currencies/${lc}.json`,
    `https://${date}.${PAGES_HOST}/v1/currencies/${lc}.json`,
  ];
}

export function rateUrlsForLatest(currency) {
  const lc = String(currency).toLowerCase();
  return [
    `${PRIMARY_BASE}@latest/v1/currencies/${lc}.json`,
    `https://latest.${PAGES_HOST}/v1/currencies/${lc}.json`,
  ];
}

async function tryFetchJson(fetchJson, urls) {
  for (const url of urls) {
    try {
      const data = await fetchJson(url);
      if (data) return data;
    } catch {
      // 換下一個來源
    }
  }
  return null;
}

// 取得「1 單位 currency = ? HKD」的匯率。
// - HKD 直接回傳 1。
// - date <= today：先查快取，沒有就抓 date 當天，抓不到往回找最多 7 天（假日／尚未更新）。
// - date > today（未來的固定扣費）：用最新匯率，當天內重複使用快取。
// - 成功時寫入 cache（state.rates 的參考），失敗丟 RateError。
export async function lookupRate({ currency, date, today, cache = {}, fetchJson }) {
  const cur = String(currency).toUpperCase();
  if (cur === 'HKD') return { rate: 1, rateDate: date, source: 'fixed' };
  if (typeof fetchJson !== 'function') throw new RateError('缺少匯率抓取函式');

  if (date > today) {
    const latestKey = `${cur}:latest`;
    const cachedLatest = cache[latestKey];
    if (cachedLatest && cachedLatest.fetchedOn === today && typeof cachedLatest.rate === 'number') {
      return { rate: cachedLatest.rate, rateDate: cachedLatest.date, source: 'auto' };
    }
    const data = await tryFetchJson(fetchJson, rateUrlsForLatest(cur));
    const rate = data ? parseCurrencyApi(data, cur) : null;
    const rateDate = data && D.isValidISO(data.date) ? data.date : null;
    if (rate === null || !rateDate) throw new RateError(`匯率取得失敗：${cur}`);
    cache[`${cur}:${rateDate}`] = { rate, date: rateDate };
    cache[latestKey] = { rate, date: rateDate, fetchedOn: today };
    return { rate, rateDate, source: 'auto' };
  }

  let d = date;
  for (let i = 0; i <= MAX_LOOKBACK_DAYS; i++) {
    const key = `${cur}:${d}`;
    const cached = cache[key];
    if (cached && typeof cached.rate === 'number') {
      return { rate: cached.rate, rateDate: cached.date || d, source: 'auto' };
    }
    const data = await tryFetchJson(fetchJson, rateUrlsForDate(cur, d));
    const rate = data ? parseCurrencyApi(data, cur) : null;
    if (rate !== null) {
      cache[key] = { rate, date: d };
      return { rate, rateDate: d, source: 'auto' };
    }
    d = D.addDays(d, -1);
  }
  throw new RateError(`匯率取得失敗：${cur}（${date}）`);
}

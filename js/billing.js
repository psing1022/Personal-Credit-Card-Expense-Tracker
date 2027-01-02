// 信用卡帳單規則：
// 一期帳單 = 上月截單日翌日 ～ 本月截單日（含當天），繳費日為下一個月的指定日期。
// 短月沒有所選日期時，以月底計算。

import * as D from './dates.js';
import { convert, roundMoney } from './money.js';

export function cutoffInMonth(card, ym) {
  const [y, m] = ym.split('-').map(Number);
  return D.toISO(y, m, D.clampDay(y, m, card.cutoffDay));
}

export function statementFromCutoff(card, cutoffISO) {
  const p = D.parseISO(cutoffISO);
  const ym = D.toYM(p.y, p.m);
  const prevCutoff = cutoffInMonth(card, D.addMonths(ym, -1));
  const nextYM = D.addMonths(ym, 1);
  const [ny, nm] = nextYM.split('-').map(Number);
  const dueDate = D.toISO(ny, nm, D.clampDay(ny, nm, card.dueDay));
  return {
    cardId: card.id,
    cutoff: cutoffISO,
    periodStart: D.addDays(prevCutoff, 1),
    periodEnd: cutoffISO,
    dueDate,
  };
}

// 某一天（消費日）屬於哪一期帳單：截單日當天算本期，隔天算下一期。
export function statementForDate(card, iso) {
  const p = D.parseISO(iso);
  const ym = D.toYM(p.y, p.m);
  const c = cutoffInMonth(card, ym);
  const cutoff = iso <= c ? c : cutoffInMonth(card, D.addMonths(ym, 1));
  return statementFromCutoff(card, cutoff);
}

export function statementKey(cardId, cutoff) {
  return `${cardId}|${cutoff}`;
}

export function statementsFromMonths(card, fromYM, toYM) {
  const out = [];
  let ym = fromYM;
  let guard = 0;
  while (ym <= toYM && guard++ < 1200) {
    out.push(statementFromCutoff(card, cutoffInMonth(card, ym)));
    ym = D.addMonths(ym, 1);
  }
  return out;
}

// 固定扣費在 [fromISO, toISO] 內實際會扣款的日期（由範本推算，不另外儲存）。
export function occurrencesBetween(tpl, fromISO, toISO) {
  if (!tpl || tpl.active === false) return [];
  if (fromISO > toISO) return [];
  const startMonth = tpl.startMonth;
  const endMonth = tpl.endMonth || null;
  if (!startMonth || (endMonth && endMonth < startMonth)) return [];

  const fromYM = D.monthOf(fromISO);
  const toYM = D.monthOf(toISO);
  const lo = startMonth > fromYM ? startMonth : fromYM;
  const hi = endMonth && endMonth < toYM ? endMonth : toYM;
  if (lo > hi) return [];

  const out = [];
  if (tpl.cycle === 'yearly') {
    const month = tpl.month;
    const y1 = Number(lo.slice(0, 4));
    const y2 = Number(hi.slice(0, 4));
    for (let y = y1; y <= y2; y++) {
      const ym = D.toYM(y, month);
      if (ym < lo || ym > hi) continue;
      const iso = D.toISO(y, month, D.clampDay(y, month, tpl.day));
      if (iso >= fromISO && iso <= toISO) out.push(iso);
    }
  } else {
    let ym = lo;
    let guard = 0;
    while (ym <= hi && guard++ < 1200) {
      const [y, m] = ym.split('-').map(Number);
      const iso = D.toISO(y, m, D.clampDay(y, m, tpl.day));
      if (iso >= fromISO && iso <= toISO) out.push(iso);
      ym = D.addMonths(ym, 1);
    }
  }
  return out;
}

// 一筆交易對帳單總額的影響：退款／折抵為負值。
export function txEffect(tx) {
  return tx.type === 'refund' ? -tx.hkd : tx.hkd;
}

// 把一期的消費與固定扣費組合成明細。
// rateLookup(currency, date) 同步查快取匯率，回傳 { rate, rateDate } 或 null（表示待補）。
export function buildStatementItems({ stmt, transactions = [], templates = [], overrides = {}, rateLookup = () => null }) {
  const items = [];

  for (const tx of transactions) {
    if (tx.cardId !== stmt.cardId) continue;
    if (tx.date < stmt.periodStart || tx.date > stmt.periodEnd) continue;
    items.push({ kind: 'tx', date: tx.date, order: tx.createdAt || '', tx, effect: txEffect(tx) });
  }

  for (const tpl of templates) {
    if (tpl.cardId !== stmt.cardId) continue;
    for (const date of occurrencesBetween(tpl, stmt.periodStart, stmt.periodEnd)) {
      const key = `${tpl.id}|${date}`;
      const ov = overrides[key];
      if (ov && ov.skipped) continue;
      const overridden = !!(ov && typeof ov.amount === 'number');
      const amount = overridden ? ov.amount : tpl.amount;

      let rate = null;
      let rateDate = null;
      let hkd = null;
      if (tpl.currency === 'HKD') {
        rate = 1;
        rateDate = date;
        hkd = roundMoney(amount);
      } else {
        const lk = rateLookup(tpl.currency, date);
        if (lk && typeof lk.rate === 'number' && lk.rate > 0) {
          rate = lk.rate;
          rateDate = lk.rateDate || date;
          hkd = convert(amount, rate);
        }
      }

      items.push({
        kind: 'fixed',
        date,
        order: '',
        key,
        fixedId: tpl.id,
        name: tpl.name,
        currency: tpl.currency,
        amount,
        hkd,
        effect: hkd,
        rate,
        rateDate,
        overridden,
      });
    }
  }

  items.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.kind !== b.kind) return a.kind === 'fixed' ? -1 : 1;
    return a.order.localeCompare(b.order);
  });

  let total = 0;
  let pendingCount = 0;
  for (const it of items) {
    const h = it.effect;
    if (typeof h === 'number' && Number.isFinite(h)) total += h;
    else pendingCount++;
  }

  return { items, total: roundMoney(total), pendingCount };
}

export function dueLabel(dueISO, todayISO) {
  const d = D.diffDays(todayISO, dueISO);
  if (d > 0) return `還有 ${d} 天`;
  if (d === 0) return '今日到期';
  return `已過 ${-d} 天`;
}

export function cutoffLabel(cutoffISO, todayISO) {
  const d = D.diffDays(todayISO, cutoffISO);
  if (d > 0) return `還有 ${d} 天截單`;
  if (d === 0) return '今日截單';
  return `已過 ${-d} 天截單`;
}

export function statementName(cutoffISO) {
  const p = D.parseISO(cutoffISO);
  return `${p.m} 月 ${p.d} 日帳單`;
}

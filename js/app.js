import * as D from './dates.js';
import * as B from './billing.js';
import { CURRENCIES, currencyName, isSupported, convert, formatHKD, formatOriginal, formatRate } from './money.js';
import { loadState, saveState, parseBackup, deleteCardCascade, makeId } from './store.js';
import { lookupRate } from './rates.js';

const APP_VERSION = '1.1.0';
const COLORS = ['#4f46e5', '#d97706', '#0f766e', '#be123c', '#7c3aed', '#0284c7', '#65a30d', '#db2777'];
const ICON_BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';

let state = loadState();
const ui = { tab: 'bills', route: { name: 'tab' } };
const pendingRateAttempts = new Set();

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

function today() {
  return D.todayISO();
}

function cardById(id) {
  return state.cards.find((c) => c.id === id);
}

function badgeHTML(card, small = false) {
  const color = card.color || COLORS[0];
  const text = (card.name || '?').slice(0, 2);
  return `<span class="badge${small ? ' sm' : ''}" style="--c:${esc(color)}">${esc(text)}</span>`;
}

function persist() {
  try {
    saveState(state);
  } catch {
    alert('無法儲存資料：瀏覽器可能不允許儲存，或空間已滿。請先匯出備份。');
  }
}

function parseAmount(s) {
  const t = String(s ?? '').replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseRateInput(s) {
  const t = String(s ?? '').trim();
  if (!/^\d+(\.\d{1,10})?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function formatDateTime(iso) {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return `${dt.getFullYear()}/${dt.getMonth() + 1}/${dt.getDate()} ${D.pad2(dt.getHours())}:${D.pad2(dt.getMinutes())}`;
}

// ---------- 匯率 ----------

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

// 同步查已快取的匯率；回傳 { rate, rateDate } 或 null。
function cachedRateInfo(currency, date) {
  if (currency === 'HKD') return { rate: 1, rateDate: date };
  const key = `${currency}:${date}`;
  const hit = state.rates[key];
  if (hit) return { rate: hit.rate, rateDate: hit.date || date };
  if (date > today()) {
    const latest = state.rates[`${currency}:latest`];
    if (latest) return { rate: latest.rate, rateDate: latest.date };
  }
  for (let i = 1; i <= 7; i++) {
    const d = D.addDays(date, -i);
    const e = state.rates[`${currency}:${d}`];
    if (e) return { rate: e.rate, rateDate: e.date || d };
  }
  return null;
}

function collectNeeds(items, needs) {
  for (const it of items) {
    if (it.kind === 'fixed' && it.hkd === null) needs.push({ currency: it.currency, date: it.date });
  }
}

// 為外幣固定扣費補抓匯率（每項每次開啟只自動嘗試一次，失敗就顯示待補，不打無限循環）。
function runRateJobs(needs) {
  const todo = [];
  const seen = new Set();
  for (const n of needs) {
    if (!n || n.currency === 'HKD') continue;
    const key = `${n.currency}:${n.date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (cachedRateInfo(n.currency, n.date)) continue;
    if (pendingRateAttempts.has(key)) continue;
    pendingRateAttempts.add(key);
    todo.push(n);
  }
  if (!todo.length) return;

  let changed = false;
  Promise.all(
    todo.map(async (n) => {
      try {
        await lookupRate({ currency: n.currency, date: n.date, today: today(), cache: state.rates, fetchJson });
        changed = true;
      } catch {
        // 保留待補狀態
      }
    }),
  ).then(() => {
    if (changed) {
      try {
        persist();
      } catch {
        // ignore
      }
      render();
    }
  });
}

// ---------- 帳單計算 ----------

function computeStatement(card, cutoff) {
  const stmt = B.statementFromCutoff(card, cutoff);
  const built = B.buildStatementItems({
    stmt,
    transactions: state.transactions,
    templates: state.fixed,
    overrides: state.overrides,
    rateLookup: cachedRateInfo,
  });
  return { stmt, items: built.items, total: built.total, pendingCount: built.pendingCount };
}

function earliestMonthForCard(card) {
  let min = null;
  const take = (ym) => {
    if (ym && (!min || ym < min)) min = ym;
  };
  for (const tx of state.transactions) if (tx.cardId === card.id) take(D.monthOf(tx.date));
  for (const f of state.fixed) if (f.cardId === card.id) take(f.startMonth);
  return min;
}

// ---------- 畫面：帳單 ----------

function emptyNoCardHTML(msg) {
  return `<div class="empty"><h2>先新增信用卡</h2><p class="muted">${esc(msg)}</p><button type="button" class="btn primary" data-action="add-card">新增卡片</button></div>`;
}

function statementRowHTML(x, kind, t) {
  const { card, stmt } = x;
  const dueDays = D.diffDays(t, stmt.dueDate);
  let title;
  let pill;
  let pillCls;
  if (kind === 'open') {
    title = `進行中 · ${B.statementName(stmt.cutoff)}`;
    pill = B.cutoffLabel(stmt.cutoff, t);
    pillCls = 'pill ok';
  } else {
    title = B.statementName(stmt.cutoff);
    pill = B.dueLabel(stmt.dueDate, t);
    pillCls = kind === 'history' ? 'pill danger' : dueDays <= 3 ? 'pill warn' : 'pill ok';
  }
  const period = `${D.formatSlash(stmt.periodStart)} – ${D.formatSlash(stmt.periodEnd)}`;
  const dueLine = `繳費日 ${D.formatSlash(stmt.dueDate)}（${D.weekdayZh(stmt.dueDate)}）`;
  return `<button type="button" class="row stmt-row" data-action="open-statement" data-card-id="${esc(card.id)}" data-cutoff="${stmt.cutoff}">
    ${badgeHTML(card)}
    <span class="row-main">
      <span class="row-title">${esc(title)}</span>
      <span class="row-sub">${period}</span>
      <span class="row-sub">${esc(dueLine)}</span>
      ${x.pendingCount ? `<span class="row-sub warn-text">另有 ${x.pendingCount} 項匯率待補</span>` : ''}
    </span>
    <span class="row-right">
      <span class="amt">${formatHKD(x.total)}${x.pendingCount ? '<sup>＋</sup>' : ''}</span>
      <span class="${pillCls}">${esc(pill)}</span>
    </span>
  </button>`;
}

function renderBills() {
  const main = $('#main');
  if (state.cards.length === 0) {
    main.innerHTML = `<div class="empty"><h2>開始記帳</h2><p class="muted">先新增一張信用卡（簡稱、截單日、繳費日）。卡片和消費資料只存在這部手機，不會上傳到 GitHub。</p><button type="button" class="btn primary" data-action="add-card">新增卡片</button></div>`;
    return;
  }

  const t = today();
  const upcoming = [];
  const open = [];
  const history = [];
  const needs = [];

  for (const card of state.cards) {
    const openStmt = B.statementForDate(card, t);
    const openYM = D.monthOf(openStmt.cutoff);
    let fromYM = earliestMonthForCard(card) || openYM;
    if (fromYM < '2000-01') fromYM = '2000-01';

    let ym = fromYM;
    let guard = 0;
    while (ym < openYM && guard++ < 1200) {
      const cutoff = B.cutoffInMonth(card, ym);
      if (cutoff < t) {
        const res = computeStatement(card, cutoff);
        if (res.stmt.dueDate >= t) upcoming.push({ card, ...res });
        else history.push({ card, ...res });
        collectNeeds(res.items, needs);
      }
      ym = D.addMonths(ym, 1);
    }

    const openRes = computeStatement(card, openStmt.cutoff);
    open.push({ card, ...openRes });
    collectNeeds(openRes.items, needs);
  }

  upcoming.sort((a, b) => a.stmt.dueDate.localeCompare(b.stmt.dueDate) || a.card.name.localeCompare(b.card.name));
  open.sort((a, b) => a.stmt.cutoff.localeCompare(b.stmt.cutoff) || a.card.name.localeCompare(b.card.name));
  history.sort((a, b) => b.stmt.cutoff.localeCompare(a.stmt.cutoff) || a.card.name.localeCompare(b.card.name));

  let html = '';
  html += `<section class="section"><h2 class="section-title">即將繳費</h2>`;
  html += upcoming.length
    ? `<div class="list">${upcoming.map((x) => statementRowHTML(x, 'upcoming', t)).join('')}</div>`
    : `<p class="muted pad">目前沒有已截單、等待繳費的帳單。</p>`;
  html += `</section>`;

  html += `<section class="section"><h2 class="section-title">進行中（未截單）</h2><div class="list">${open
    .map((x) => statementRowHTML(x, 'open', t))
    .join('')}</div></section>`;

  html += `<section class="section"><h2 class="section-title">歷史帳單</h2>`;
  if (history.length) {
    const groups = new Map();
    for (const x of history) {
      const ym = D.monthOf(x.stmt.cutoff);
      if (!groups.has(ym)) groups.set(ym, []);
      groups.get(ym).push(x);
    }
    for (const [ym, arr] of groups) {
      const [gy, gm] = ym.split('-').map(Number);
      html += `<h3 class="group-title">${gy} 年 ${gm} 月</h3><div class="list">${arr
        .map((x) => statementRowHTML(x, 'history', t))
        .join('')}</div>`;
    }
  } else {
    html += `<p class="muted pad">還沒有已過繳費日的帳單。</p>`;
  }
  html += `</section>`;

  main.innerHTML = html;
  runRateJobs(needs);
}

function renderStatementPage() {
  const main = $('#main');
  const { cardId, cutoff } = ui.route;
  const card = cardById(cardId);
  if (!card) {
    ui.route = { name: 'tab' };
    render();
    return;
  }

  const { stmt, items, total, pendingCount } = computeStatement(card, cutoff);
  const t = today();
  const isOpen = cutoff >= t;
  const dueDays = D.diffDays(t, stmt.dueDate);
  let duePillCls = 'pill ok';
  if (dueDays < 0) duePillCls = 'pill danger';
  else if (dueDays <= 3) duePillCls = 'pill warn';

  const needs = [];
  collectNeeds(items, needs);

  const refundTotal = items.reduce((sum, it) => (it.kind === 'tx' && it.tx.type === 'refund' ? sum + it.tx.hkd : sum), 0);

  const rows = items
    .map((it) => {
      if (it.kind === 'tx') {
        const tx = it.tx;
        const refund = tx.type === 'refund';
        const custom = tx.rateSource === 'manual' || tx.rateSource === 'manual-hkd';
        return `<button type="button" class="row item-row" data-action="edit-tx" data-id="${esc(tx.id)}">
          <span class="date-col">${D.formatShort(tx.date)}</span>
          <span class="row-main">
            <span class="row-title">${esc(tx.note || (refund ? '退款' : '消費'))}${refund ? '<span class="tag refund">退款</span>' : ''}</span>
            ${tx.currency !== 'HKD' ? `<span class="row-sub">${esc(formatOriginal(tx.amount, tx.currency))}${custom ? ' · 自訂換算' : ''}</span>` : ''}
          </span>
          <span class="amt${refund ? ' refund-amt' : ''}">${formatHKD(it.effect)}</span>
        </button>`;
      }
      return `<button type="button" class="row item-row" data-action="edit-occ" data-fixed-id="${esc(it.fixedId)}" data-date="${it.date}">
        <span class="date-col">${D.formatShort(it.date)}</span>
        <span class="row-main">
          <span class="row-title">${esc(it.name)}<span class="tag">固定</span>${it.overridden ? '<span class="tag">已修改</span>' : ''}</span>
          ${it.currency !== 'HKD' ? `<span class="row-sub">${esc(formatOriginal(it.amount, it.currency))}</span>` : ''}
        </span>
        <span class="amt">${it.hkd === null ? '—' : formatHKD(it.hkd)}</span>
      </button>`;
    })
    .join('');

  main.innerHTML = `
    <section class="summary">
      <div class="summary-head">
        ${badgeHTML(card)}
        <div class="summary-who">
          <strong>${esc(card.name)}</strong>${card.label ? `<span class="muted"> · ${esc(card.label)}</span>` : ''}
          <div class="muted small">${esc(B.statementName(stmt.cutoff))}${isOpen ? ' · 未截單' : ''}</div>
        </div>
      </div>
      <div class="summary-total">${formatHKD(total)}</div>
      ${refundTotal > 0 ? `<div class="muted small">含退款／折抵 ${formatHKD(-refundTotal)}</div>` : ''}
      ${pendingCount ? `<div class="muted small">另有 ${pendingCount} 項匯率待補，未計入總額</div>` : ''}
      <dl class="meta">
        <div><dt>帳單期間</dt><dd>${D.formatSlash(stmt.periodStart)} – ${D.formatSlash(stmt.periodEnd)}</dd></div>
        <div><dt>截單日</dt><dd>${D.formatSlash(stmt.cutoff)}${isOpen ? `（${esc(B.cutoffLabel(stmt.cutoff, t))}）` : ''}</dd></div>
        <div><dt>繳費日</dt><dd>${D.formatSlash(stmt.dueDate)}（${D.weekdayZh(stmt.dueDate)}）<span class="${duePillCls}">${esc(B.dueLabel(stmt.dueDate, t))}</span></dd></div>
      </dl>
    </section>
    <section class="section">
      <h2 class="section-title">明細（${items.length}）</h2>
      ${items.length ? `<div class="list">${rows}</div>` : `<p class="muted pad">這期還沒有消費、退款或固定扣費。</p>`}
      <div class="section-actions"><button type="button" class="btn soft" data-action="add-refund" data-card-id="${esc(card.id)}" data-cutoff="${esc(stmt.cutoff)}">＋ 退款／折抵</button></div>
      <p class="hint pad">點擊消費或退款可編輯；點擊固定扣費可改本期金額或略過本期。</p>
    </section>`;
  runRateJobs(needs);
}

// ---------- 畫面：消費 ----------

function renderTx() {
  const main = $('#main');
  if (state.cards.length === 0) {
    main.innerHTML = emptyNoCardHTML('新增信用卡後就能開始記消費。');
    return;
  }
  if (state.transactions.length === 0) {
    main.innerHTML = `<div class="empty"><h2>還沒有消費紀錄</h2><p class="muted">按右下角「＋」記下第一筆刷卡消費，日期會自動帶入今天。</p><button type="button" class="btn primary" data-action="add-tx">記一筆消費</button></div>`;
    return;
  }

  const sorted = [...state.transactions].sort(
    (a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''),
  );
  const groups = new Map();
  for (const tx of sorted) {
    const ym = D.monthOf(tx.date);
    if (!groups.has(ym)) groups.set(ym, []);
    groups.get(ym).push(tx);
  }

  let html = '';
  for (const [ym, arr] of groups) {
    const [gy, gm] = ym.split('-').map(Number);
    const rows = arr
      .map((tx) => {
        const card = cardById(tx.cardId);
        const refund = tx.type === 'refund';
        const sub = `${D.formatShort(tx.date)}（${D.weekdayZh(tx.date)}）${card ? ` · ${esc(card.name)}` : ''}${
          tx.currency !== 'HKD' ? ` · ${esc(formatOriginal(tx.amount, tx.currency))}` : ''
        }`;
        return `<button type="button" class="row" data-action="edit-tx" data-id="${esc(tx.id)}">
          ${card ? badgeHTML(card, true) : '<span class="badge sm" style="--c:#9ca3af">?</span>'}
          <span class="row-main"><span class="row-title">${esc(tx.note || (refund ? '退款' : '消費'))}${refund ? '<span class="tag refund">退款</span>' : ''}</span><span class="row-sub">${sub}</span></span>
          <span class="amt${refund ? ' refund-amt' : ''}">${formatHKD(B.txEffect(tx))}</span>
        </button>`;
      })
      .join('');
    html += `<h3 class="group-title">${gy} 年 ${gm} 月</h3><div class="list">${rows}</div>`;
  }
  main.innerHTML = html;
}

// ---------- 畫面：固定扣費 ----------

function scheduleText(tpl) {
  return tpl.cycle === 'yearly' ? `每年 ${tpl.month} 月 ${tpl.day} 號` : `每月 ${tpl.day} 號`;
}

function periodText(tpl, t) {
  const start = D.formatYM(tpl.startMonth);
  if (tpl.endMonth) {
    const end = D.formatYM(tpl.endMonth);
    const active = { ...tpl, active: true };
    const all = B.occurrencesBetween(active, `${tpl.startMonth}-01`, D.endOfMonthISO(tpl.endMonth));
    const startISO = `${tpl.startMonth}-01`;
    const from = t > startISO ? t : startISO;
    const remaining = B.occurrencesBetween(active, from, D.endOfMonthISO(tpl.endMonth));
    let s = `${start} – ${end}・共 ${all.length} 期`;
    if (remaining.length === 0) s += '・已結束';
    else if (remaining.length < all.length) s += `（剩 ${remaining.length} 期）`;
    return s;
  }
  return `${start} 起・${tpl.active ? '生效中' : '已停用'}`;
}

function renderFixed() {
  const main = $('#main');
  if (state.fixed.length === 0) {
    main.innerHTML = `<div class="empty"><h2>固定扣費</h2><p class="muted">把每月或每年的固定扣款（分期、訂閱、月費）存成範本，之後每期會自動列入對應的帳單，不用重複記。</p><button type="button" class="btn primary" data-action="add-fixed">新增固定扣費</button></div>`;
    return;
  }
  const t = today();
  const rows = state.fixed
    .map((tpl) => {
      const card = cardById(tpl.cardId);
      return `<button type="button" class="row" data-action="edit-fixed" data-id="${esc(tpl.id)}">
        ${card ? badgeHTML(card, true) : '<span class="badge sm" style="--c:#9ca3af">?</span>'}
        <span class="row-main">
          <span class="row-title">${esc(tpl.name)}${tpl.active ? '' : '<span class="tag">已停用</span>'}</span>
          <span class="row-sub">${scheduleText(tpl)}</span>
          <span class="row-sub">${esc(periodText(tpl, t))}</span>
        </span>
        <span class="amt">${formatOriginal(tpl.amount, tpl.currency)}</span>
      </button>`;
    })
    .join('');
  main.innerHTML = `<div class="list">${rows}</div>
    <div class="section-actions"><button type="button" class="btn soft" data-action="add-fixed">＋ 新增固定扣費</button></div>
    <p class="hint pad">固定扣費會依扣款日自動列入對應的帳單期間。點擊可修改範本；單一期數的調整（改金額、略過）請到帳單明細點該項目。</p>`;
}

// ---------- 畫面：設定 ----------

function renderSettings() {
  const main = $('#main');
  const lastExport = state.settings?.lastExportAt ? formatDateTime(state.settings.lastExportAt) : '尚未匯出';

  const cardRows = state.cards
    .map(
      (c) => `<button type="button" class="row" data-action="edit-card" data-id="${esc(c.id)}">
        ${badgeHTML(c)}
        <span class="row-main">
          <span class="row-title">${esc(c.name)}${c.label ? ` <span class="muted">${esc(c.label)}</span>` : ''}</span>
          <span class="row-sub">截單日：每月 ${c.cutoffDay} 號 · 繳費日：下月 ${c.dueDay} 號</span>
        </span>
        <span class="chev">›</span>
      </button>`,
    )
    .join('');

  main.innerHTML = `
    <section class="section">
      <h2 class="section-title">信用卡</h2>
      ${state.cards.length ? `<div class="list">${cardRows}</div>` : `<p class="muted pad">還沒有卡片。</p>`}
      <div class="section-actions"><button type="button" class="btn soft" data-action="add-card">＋ 新增卡片</button></div>
    </section>

    <section class="section">
      <h2 class="section-title">備份</h2>
      <div class="panel">
        <p class="muted">所有資料只存在這部手機的瀏覽器裡，不會上傳。清除瀏覽器資料或換手機前，請先匯出備份檔（內含個人資料，請勿上傳到 GitHub 或公開分享）。</p>
        <p class="muted">上次匯出：${esc(lastExport)}</p>
        <div class="btn-row">
          <button type="button" class="btn primary" data-action="export">匯出備份</button>
          <button type="button" class="btn soft" data-action="import">匯入備份</button>
        </div>
        <input type="file" id="import-file" accept=".json,application/json" hidden>
      </div>
    </section>

    <section class="section">
      <h2 class="section-title">加到手機主畫面</h2>
      <div class="panel">
        <p><strong>iPhone（Safari）</strong>：用 Safari 開啟本頁 → 點「分享」圖示 →「加入主畫面」→「加入」。</p>
        <p><strong>Android（Chrome）</strong>：開啟本頁 → 右上角「⋮」選單 →「安裝應用程式」或「加到主畫面」。</p>
        <p class="muted">之後請固定用主畫面圖示開啟，並定期匯出備份。</p>
      </div>
    </section>

    <section class="section">
      <h2 class="section-title">關於</h2>
      <div class="panel">
        <p>外幣匯率來源：<a href="https://github.com/fawazahmed0/exchange-api" target="_blank" rel="noopener">Currency API</a>（每日市場匯率，估算用）。按消費日換算，假日或當日未更新時取最近一日的匯率；可在記帳時自訂匯率或輸入實際扣款金額。</p>
        <p class="muted">卡費追蹤 v${APP_VERSION}・資料不上傳・程式碼託管於 GitHub</p>
      </div>
    </section>`;

  const fileInput = $('#import-file', main);
  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = parseBackup(text);
      if (!res.ok) {
        alert('匯入失敗：' + res.error);
        return;
      }
      const s = res.state;
      if (
        !confirm(
          `匯入會覆蓋目前這部手機上的所有資料。\n備份內容：${s.cards.length} 張卡、${s.transactions.length} 筆消費、${s.fixed.length} 個固定扣費。\n確定要匯入？`,
        )
      ) {
        return;
      }
      state = s;
      pendingRateAttempts.clear();
      persist();
      alert('已匯入備份。');
      render();
    } catch (e) {
      alert('匯入失敗：' + (e && e.message ? e.message : '無法讀取檔案'));
    } finally {
      fileInput.value = '';
    }
  });
}

function exportBackup() {
  try {
    state.settings = state.settings || {};
    state.settings.lastExportAt = new Date().toISOString();
    persist();
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kafei-backup-${today()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    render();
  } catch (e) {
    alert('匯出失敗：' + (e && e.message ? e.message : '未知錯誤'));
  }
}

// ---------- 對話框共用 ----------

const sheetEl = document.getElementById('sheet');

function openSheet(html) {
  sheetEl.innerHTML = html;
  sheetEl.onclick = (e) => {
    if (e.target === sheetEl) sheetEl.close();
  };
  if (!sheetEl.open) sheetEl.showModal();
  return sheetEl;
}

function promptAddCard(msg = '需要先建立卡片（簡稱、截單日、繳費日）才能繼續。') {
  const dlg = openSheet(`
    <div class="sheet-inner">
      <h2>先新增一張信用卡</h2>
      <p class="muted">${esc(msg)}</p>
      <div class="actions">
        <span class="spacer"></span>
        <button type="button" class="btn ghost" id="nac-cancel">取消</button>
        <button type="button" class="btn primary" id="nac-add">新增卡片</button>
      </div>
    </div>`);
  $('#nac-cancel', dlg).onclick = () => dlg.close();
  $('#nac-add', dlg).onclick = () => {
    dlg.close();
    openCardDialog();
  };
}

function dayOptions(selected) {
  return Array.from({ length: 31 }, (_, i) => i + 1)
    .map((d) => `<option value="${d}" ${d === selected ? 'selected' : ''}>${d} 號</option>`)
    .join('');
}

function monthOptions(selected) {
  return Array.from({ length: 12 }, (_, i) => i + 1)
    .map((m) => `<option value="${m}" ${m === selected ? 'selected' : ''}>${m} 月</option>`)
    .join('');
}

function currencyOptions(selected) {
  return CURRENCIES.map((c) => `<option value="${c.code}" ${c.code === selected ? 'selected' : ''}>${c.code} ${c.name}</option>`).join('');
}

// ---------- 對話框：卡片 ----------

function openCardDialog({ card } = {}) {
  const editing = !!card;
  const c = card ? { ...card } : { name: '', label: '', cutoffDay: 1, dueDay: 1 };
  const dlg = openSheet(`
    <form id="card-form" class="sheet-inner" novalidate>
      <h2>${editing ? '編輯卡片' : '新增卡片'}</h2>
      <div class="field"><label for="card-name">簡稱</label><input id="card-name" type="text" maxlength="6" autocomplete="off" placeholder="例如：C1" value="${esc(c.name)}"></div>
      <div class="field"><label for="card-label">名稱（選填）</label><input id="card-label" type="text" maxlength="30" autocomplete="off" placeholder="例如：滙豐 Visa" value="${esc(c.label || '')}"></div>
      <div class="frow">
        <div class="field grow"><label for="card-cutoff">截單日</label><select id="card-cutoff">${dayOptions(c.cutoffDay)}</select></div>
        <div class="field grow"><label for="card-due">繳費日（下個月）</label><select id="card-due">${dayOptions(c.dueDay)}</select></div>
      </div>
      <p class="hint">一期帳單＝上月截單日翌日～本月截單日（含當天）；繳費日是下一個月的指定日期。當月沒有所選日期時，以月底計算。</p>
      <p id="card-error" class="error" hidden></p>
      <div class="actions">
        ${editing ? '<button type="button" class="btn danger-text" id="card-delete">刪除</button><span class="spacer"></span>' : '<span class="spacer"></span>'}
        <button type="button" class="btn ghost" id="card-cancel">取消</button>
        <button type="submit" class="btn primary">儲存</button>
      </div>
    </form>`);

  const errEl = $('#card-error', dlg);
  $('#card-cancel', dlg).onclick = () => dlg.close();

  $('#card-form', dlg).addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#card-name', dlg).value.trim();
    const label = $('#card-label', dlg).value.trim();
    const cutoffDay = Number($('#card-cutoff', dlg).value);
    const dueDay = Number($('#card-due', dlg).value);
    if (!name) {
      errEl.textContent = '請輸入簡稱';
      errEl.hidden = false;
      return;
    }
    if (state.cards.some((x) => x.id !== card?.id && x.name.toLowerCase() === name.toLowerCase())) {
      errEl.textContent = '已有相同簡稱的卡片';
      errEl.hidden = false;
      return;
    }
    if (editing) {
      const target = cardById(card.id);
      if (target) {
        target.name = name;
        target.label = label;
        target.cutoffDay = cutoffDay;
        target.dueDay = dueDay;
      }
    } else {
      state.cards.push({ id: makeId(), name, label, cutoffDay, dueDay, color: COLORS[state.cards.length % COLORS.length] });
    }
    persist();
    dlg.close();
    render();
  });

  if (editing) {
    $('#card-delete', dlg).onclick = () => {
      const txN = state.transactions.filter((t) => t.cardId === card.id).length;
      const fxN = state.fixed.filter((f) => f.cardId === card.id).length;
      const msg =
        txN || fxN
          ? `「${card.name}」有 ${txN} 筆消費、${fxN} 個固定扣費。刪除卡片會一併刪除這些資料，且無法復原。確定刪除？`
          : `確定刪除卡片「${card.name}」？`;
      if (!confirm(msg)) return;
      state = deleteCardCascade(state, card.id);
      if (ui.route.name === 'statement' && ui.route.cardId === card.id) ui.route = { name: 'tab' };
      persist();
      dlg.close();
      render();
    };
  }
}

// ---------- 對話框：消費 ----------

function openTxDialog({ tx, preset } = {}) {
  if (state.cards.length === 0) {
    promptAddCard('記一筆消費或退款前，需要先建立卡片。');
    return;
  }
  const editing = !!tx;
  const lockedType = !editing && preset?.lockType === true;
  const lockedCard = !editing && preset?.lockCard === true;
  const allowedMin = !editing && preset?.minDate ? preset.minDate : '';
  const allowedMax = !editing && preset?.maxDate ? preset.maxDate : '';
  const initialDate = tx ? tx.date : preset?.date || today();
  const f = {
    type: tx ? (tx.type === 'refund' ? 'refund' : 'purchase') : preset?.type === 'refund' ? 'refund' : 'purchase',
    cardId: tx?.cardId || preset?.cardId || state.cards[0].id,
    currency: tx?.currency || 'HKD',
    mode: tx ? (tx.rateSource === 'manual' ? 'rate' : tx.rateSource === 'manual-hkd' ? 'hkd' : 'auto') : 'auto',
    autoRate: tx && tx.currency !== 'HKD' && tx.rateSource === 'auto' ? { rate: tx.rate, rateDate: tx.rateDate } : null,
    fetchState: tx && tx.currency !== 'HKD' && tx.rateSource === 'auto' ? 'ready' : 'idle',
    token: 0,
  };

  const cardChips = state.cards
    .map(
      (c) =>
        `<button type="button" class="chip ${c.id === f.cardId ? 'on' : ''}" data-card="${esc(c.id)}" style="--c:${esc(c.color || COLORS[0])}" ${lockedCard ? 'disabled' : ''}>${esc(c.name)}</button>`,
    )
    .join('');

  const dlg = openSheet(`
    <form id="tx-form" class="sheet-inner" novalidate>
      <h2 id="tx-title">${editing ? (f.type === 'refund' ? '編輯退款／折抵' : '編輯消費') : f.type === 'refund' ? '新增退款／折抵' : '新增消費'}</h2>
      <div class="field"><span class="label">卡片</span><div class="chips" id="tx-cards">${cardChips}</div></div>
      ${
        lockedType
          ? ''
          : `<div class="field"><span class="label">類型</span><div class="seg" id="tx-type">
              <button type="button" data-type="purchase" class="${f.type === 'purchase' ? 'on' : ''}">消費</button>
              <button type="button" data-type="refund" class="${f.type === 'refund' ? 'on' : ''}">退款／折抵</button>
            </div></div>`
      }
      <div class="frow">
        <div class="field grow"><label for="tx-amount" id="tx-amount-label">${f.type === 'refund' ? '退款金額' : '金額'}</label><input id="tx-amount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${tx ? esc(tx.amount) : ''}"></div>
        <div class="field"><label for="tx-currency">幣別</label><select id="tx-currency">${currencyOptions(f.currency)}</select></div>
      </div>
      <div class="field"><label for="tx-date">日期</label><input id="tx-date" type="date" max="${allowedMax || today()}" ${allowedMin ? `min="${allowedMin}"` : ''} value="${esc(initialDate)}"></div>
      ${allowedMin ? '<p class="hint">日期限制在這期帳單期間內。</p>' : ''}
      <div class="field"><label for="tx-note" id="tx-note-label">${f.type === 'refund' ? '備註（選填，例如退貨、減免）' : '備註（選填）'}</label><input id="tx-note" type="text" maxlength="60" autocomplete="off" placeholder="${f.type === 'refund' ? '例如：退貨、手續費減免' : '例如：晚餐、買書'}" value="${tx ? esc(tx.note || '') : ''}"></div>
      <div id="tx-conv" class="conv" hidden>
        <div id="conv-auto">
          <div id="conv-auto-text" class="conv-line"></div>
          <div id="conv-approx" class="conv-approx"></div>
          <div class="conv-links"><button type="button" class="linkbtn" data-m="rate">自訂匯率</button><button type="button" class="linkbtn" data-m="hkd">輸入實際 HK$ 金額</button></div>
        </div>
        <div id="conv-manual" hidden>
          <div class="seg">
            <button type="button" data-m="rate" id="seg-rate">自訂匯率</button>
            <button type="button" data-m="hkd" id="seg-hkd">實際 HK$ 金額</button>
            <button type="button" data-m="auto" id="seg-auto">用自動匯率</button>
          </div>
          <div id="conv-rate-wrap" class="conv-input"><label for="conv-rate" id="conv-rate-label">匯率</label><input id="conv-rate" inputmode="decimal" autocomplete="off" placeholder="0.0000" value="${tx?.rateSource === 'manual' ? String(tx.rate) : ''}"></div>
          <div id="conv-hkd-wrap" class="conv-input" hidden><label for="conv-hkd">實際扣款 HK$</label><input id="conv-hkd" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${tx?.rateSource === 'manual-hkd' ? tx.hkd.toFixed(2) : ''}"></div>
          <div id="conv-result" class="conv-approx"></div>
        </div>
      </div>
      <p id="tx-error" class="error" hidden></p>
      <div class="actions">
        ${editing ? '<button type="button" class="btn danger-text" id="tx-delete">刪除</button>' : ''}
        <span class="spacer"></span>
        <button type="button" class="btn ghost" id="tx-cancel">取消</button>
        <button type="submit" class="btn primary" id="tx-save">儲存</button>
      </div>
    </form>`);

  const el = (sel) => $(sel, dlg);
  const amountEl = el('#tx-amount');
  const curEl = el('#tx-currency');
  const dateEl = el('#tx-date');
  const noteEl = el('#tx-note');
  const convEl = el('#tx-conv');
  const autoBox = el('#conv-auto');
  const manualBox = el('#conv-manual');
  const autoText = el('#conv-auto-text');
  const approxEl = el('#conv-approx');
  const resultEl = el('#conv-result');
  const rateWrap = el('#conv-rate-wrap');
  const hkdWrap = el('#conv-hkd-wrap');
  const rateLabel = el('#conv-rate-label');
  const rateInput = el('#conv-rate');
  const hkdInput = el('#conv-hkd');
  const saveEl = el('#tx-save');
  const errEl = el('#tx-error');
  const segRate = el('#seg-rate');
  const segHkd = el('#seg-hkd');
  const typeEl = el('#tx-type');

  function setSave(ok) {
    saveEl.disabled = !ok;
  }

  function syncTypeUI() {
    const refund = f.type === 'refund';
    el('#tx-title').textContent = editing
      ? refund
        ? '編輯退款／折抵'
        : '編輯消費'
      : refund
        ? '新增退款／折抵'
        : '新增消費';
    el('#tx-amount-label').textContent = refund ? '退款金額' : '金額';
    el('#tx-note-label').textContent = refund ? '備註（選填，例如退貨、減免）' : '備註（選填）';
    noteEl.placeholder = refund ? '例如：退貨、手續費減免' : '例如：晚餐、買書';
    if (typeEl) $$('button[data-type]', typeEl).forEach((b) => b.classList.toggle('on', b.dataset.type === f.type));
  }

  function syncConv() {
    const cur = curEl.value;
    const amount = parseAmount(amountEl.value);
    if (cur === 'HKD') {
      convEl.hidden = true;
      setSave(amount !== null);
      return;
    }
    convEl.hidden = false;
    if (f.mode === 'auto') {
      autoBox.hidden = false;
      manualBox.hidden = true;
      let ok = false;
      if (f.fetchState === 'loading') {
        autoText.textContent = '取得匯率中…';
        approxEl.textContent = '';
      } else if (f.fetchState !== 'ready' || !f.autoRate) {
        autoText.innerHTML = `抓不到 ${esc(cur)} 的匯率。 <button type="button" class="linkbtn" data-m="rate">手動輸入匯率</button>`;
        approxEl.textContent = '';
      } else {
        autoText.textContent = `1 ${cur} = ${formatRate(f.autoRate.rate)} HKD（${D.formatSlash(f.autoRate.rateDate)} 匯率）`;
        if (amount !== null) {
          approxEl.textContent = `≈ ${formatHKD(convert(amount, f.autoRate.rate))}`;
          ok = true;
        } else {
          approxEl.textContent = '';
        }
      }
      setSave(amount !== null && ok);
      return;
    }

    autoBox.hidden = true;
    manualBox.hidden = false;
    const isRate = f.mode === 'rate';
    rateWrap.hidden = !isRate;
    hkdWrap.hidden = isRate;
    segRate.classList.toggle('on', isRate);
    segHkd.classList.toggle('on', !isRate);
    rateLabel.textContent = `1 ${cur} 兌 HKD`;
    if (isRate) {
      const rate = parseRateInput(rateInput.value);
      if (amount === null) {
        resultEl.textContent = '請先輸入有效金額';
        setSave(false);
      } else if (rate === null) {
        resultEl.textContent = '請輸入有效的匯率（大於 0）';
        setSave(false);
      } else {
        resultEl.textContent = `≈ ${formatHKD(convert(amount, rate))}`;
        setSave(true);
      }
    } else {
      const hkd = parseAmount(hkdInput.value);
      if (amount === null) {
        resultEl.textContent = '請先輸入有效金額';
        setSave(false);
      } else if (hkd === null) {
        resultEl.textContent = '請輸入實際扣款 HK$ 金額';
        setSave(false);
      } else {
        resultEl.textContent = `對應匯率 1 ${cur} = ${formatRate(hkd / amount)} HKD`;
        setSave(true);
      }
    }
  }

  async function fetchAuto() {
    const cur = curEl.value;
    const d = dateEl.value;
    if (cur === 'HKD' || !D.isValidISO(d)) return;
    const token = ++f.token;
    f.fetchState = 'loading';
    f.autoRate = null;
    if (f.mode === 'auto') syncConv();
    try {
      const r = await lookupRate({ currency: cur, date: d, today: today(), cache: state.rates, fetchJson });
      if (token !== f.token) return;
      f.autoRate = { rate: r.rate, rateDate: r.rateDate };
      f.fetchState = 'ready';
      try {
        persist();
      } catch {
        // ignore
      }
    } catch {
      if (token !== f.token) return;
      f.fetchState = 'error';
      f.autoRate = null;
    }
    if (dlg.open && f.mode === 'auto') syncConv();
  }

  function switchMode(m) {
    if (m === f.mode) return;
    const prev = f.mode;
    const cur = curEl.value;
    const amount = parseAmount(amountEl.value);
    if (m === 'rate') {
      if (!rateInput.value) {
        if (prev === 'auto' && f.autoRate) {
          rateInput.value = String(Number(f.autoRate.rate.toPrecision(10)));
        } else if (prev === 'hkd') {
          const h = parseAmount(hkdInput.value);
          if (h !== null && amount !== null) rateInput.value = String(Number((h / amount).toPrecision(10)));
        }
      }
    } else if (m === 'hkd') {
      if (!hkdInput.value) {
        if (prev === 'auto' && f.autoRate && amount !== null) {
          hkdInput.value = convert(amount, f.autoRate.rate).toFixed(2);
        } else if (prev === 'rate') {
          const r = parseRateInput(rateInput.value);
          if (r !== null && amount !== null) hkdInput.value = convert(amount, r).toFixed(2);
        }
      }
    }
    f.mode = m;
    if (m === 'auto' && cur !== 'HKD' && !f.autoRate && f.fetchState !== 'loading') fetchAuto();
    syncConv();
  }

  $$('#tx-cards .chip', dlg).forEach((b) => {
    b.onclick = () => {
      if (lockedCard) return;
      f.cardId = b.dataset.card;
      $$('#tx-cards .chip', dlg).forEach((x) => x.classList.toggle('on', x === b));
    };
  });

  if (typeEl) {
    typeEl.addEventListener('click', (e) => {
      const b = e.target.closest('[data-type]');
      if (!b || b.dataset.type === f.type) return;
      f.type = b.dataset.type === 'refund' ? 'refund' : 'purchase';
      syncTypeUI();
    });
  }

  amountEl.addEventListener('input', syncConv);

  curEl.addEventListener('change', () => {
    f.autoRate = null;
    f.fetchState = 'idle';
    f.token++;
    if (f.mode === 'auto' && curEl.value !== 'HKD') fetchAuto();
    else syncConv();
  });

  dateEl.addEventListener('change', () => {
    f.token++;
    if (curEl.value !== 'HKD') {
      f.autoRate = null;
      f.fetchState = 'idle';
    }
    if (f.mode === 'auto' && curEl.value !== 'HKD') fetchAuto();
    else syncConv();
  });

  convEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]');
    if (b) switchMode(b.dataset.m);
  });

  rateInput.addEventListener('input', syncConv);
  hkdInput.addEventListener('input', syncConv);

  el('#tx-cancel').onclick = () => dlg.close();
  if (editing) {
    el('#tx-delete').onclick = () => {
      if (!confirm('確定刪除這筆消費？')) return;
      state.transactions = state.transactions.filter((x) => x.id !== tx.id);
      persist();
      dlg.close();
      render();
    };
  }

  el('#tx-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const showErr = (m) => {
      errEl.textContent = m;
      errEl.hidden = false;
    };
    const amount = parseAmount(amountEl.value);
    if (amount === null) return showErr('請輸入大於 0 的金額（最多 2 位小數）');
    const cur = curEl.value;
    if (!isSupported(cur)) return showErr('不支援的幣別');
    const date = dateEl.value;
    if (!D.isValidISO(date)) return showErr('請選擇有效的日期');
    if (date > today()) return showErr('日期不能晚於今天');
    if ((allowedMin && date < allowedMin) || (allowedMax && date > allowedMax)) {
      return showErr('日期需落在這期帳單期間內');
    }

    let rate;
    let rateDate;
    let rateSource;
    let hkd;
    if (cur === 'HKD') {
      rate = 1;
      rateDate = date;
      rateSource = 'fixed';
      hkd = amount;
    } else if (f.mode === 'auto') {
      if (!f.autoRate) return showErr('尚未取得匯率，請稍候或改用手動輸入');
      rate = f.autoRate.rate;
      rateDate = f.autoRate.rateDate;
      rateSource = 'auto';
      hkd = convert(amount, rate);
    } else if (f.mode === 'rate') {
      const r = parseRateInput(rateInput.value);
      if (r === null) return showErr('請輸入有效的匯率');
      rate = r;
      rateDate = date;
      rateSource = 'manual';
      hkd = convert(amount, rate);
    } else {
      const h = parseAmount(hkdInput.value);
      if (h === null) return showErr('請輸入實際扣款 HK$ 金額');
      hkd = h;
      rate = hkd / amount;
      rateDate = date;
      rateSource = 'manual-hkd';
    }

    const nowIso = new Date().toISOString();
    const rec = {
      id: tx?.id || makeId(),
      cardId: f.cardId,
      date,
      currency: cur,
      amount,
      note: noteEl.value.trim().slice(0, 80),
      hkd,
      rate,
      rateDate,
      rateSource,
      type: f.type === 'refund' ? 'refund' : 'purchase',
      createdAt: tx?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    if (editing) {
      const i = state.transactions.findIndex((x) => x.id === tx.id);
      if (i >= 0) state.transactions[i] = rec;
      else state.transactions.push(rec);
    } else {
      state.transactions.push(rec);
    }
    persist();
    dlg.close();
    render();
  });

  syncTypeUI();
  syncConv();
  if (f.mode === 'auto' && curEl.value !== 'HKD' && f.fetchState !== 'ready') fetchAuto();
}

// ---------- 對話框：固定扣費 ----------

function openFixedDialog({ tpl } = {}) {
  if (state.cards.length === 0) {
    promptAddCard('新增固定扣費前，需要先建立卡片。');
    return;
  }
  const editing = !!tpl;
  const f = tpl
    ? { ...tpl, amountStr: String(tpl.amount) }
    : {
        name: '',
        cardId: state.cards[0].id,
        amountStr: '',
        currency: 'HKD',
        cycle: 'monthly',
        day: 1,
        month: 1,
        startMonth: D.monthOf(today()),
        endMonth: null,
        active: true,
      };

  const cardChips = state.cards
    .map(
      (c) =>
        `<button type="button" class="chip ${c.id === f.cardId ? 'on' : ''}" data-card="${esc(c.id)}" style="--c:${esc(c.color || COLORS[0])}">${esc(c.name)}</button>`,
    )
    .join('');

  const dlg = openSheet(`
    <form id="fx-form" class="sheet-inner" novalidate>
      <h2>${editing ? '編輯固定扣費' : '新增固定扣費'}</h2>
      <div class="field"><label for="fx-name">名稱</label><input id="fx-name" type="text" maxlength="40" autocomplete="off" placeholder="例如：月費分期、Netflix" value="${esc(f.name)}"></div>
      <div class="field"><span class="label">卡片</span><div class="chips" id="fx-cards">${cardChips}</div></div>
      <div class="frow">
        <div class="field grow"><label for="fx-amount">每期金額</label><input id="fx-amount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(f.amountStr)}"></div>
        <div class="field"><label for="fx-currency">幣別</label><select id="fx-currency">${currencyOptions(f.currency)}</select></div>
      </div>
      <div class="frow">
        <div class="field grow"><label for="fx-cycle">週期</label><select id="fx-cycle"><option value="monthly" ${f.cycle === 'monthly' ? 'selected' : ''}>每月</option><option value="yearly" ${f.cycle === 'yearly' ? 'selected' : ''}>每年</option></select></div>
        <div class="field" id="fx-month-wrap" ${f.cycle === 'yearly' ? '' : 'hidden'}><label for="fx-month">月份</label><select id="fx-month">${monthOptions(f.month || 1)}</select></div>
        <div class="field"><label for="fx-day">扣款日</label><select id="fx-day">${dayOptions(f.day)}</select></div>
      </div>
      <p class="hint" id="fx-hint"></p>
      <div class="field"><label for="fx-start">開始年月</label><input id="fx-start" type="month" value="${esc(f.startMonth || '')}"></div>
      <label class="check"><input id="fx-has-end" type="checkbox" ${f.endMonth ? 'checked' : ''}> 設定結束年月</label>
      <div class="field" id="fx-end-wrap" ${f.endMonth ? '' : 'hidden'}><label for="fx-end">結束年月</label><input id="fx-end" type="month" value="${esc(f.endMonth || '')}"></div>
      <label class="check"><input id="fx-active" type="checkbox" ${f.active ? 'checked' : ''}> 啟用（停用後不會列入帳單）</label>
      <p class="hint" id="fx-preview"></p>
      <div id="fx-overrides"></div>
      <p id="fx-error" class="error" hidden></p>
      <div class="actions">
        ${editing ? '<button type="button" class="btn danger-text" id="fx-delete">刪除</button><span class="spacer"></span>' : '<span class="spacer"></span>'}
        <button type="button" class="btn ghost" id="fx-cancel">取消</button>
        <button type="submit" class="btn primary">儲存</button>
      </div>
    </form>`);

  const el = (sel) => $(sel, dlg);
  const errEl = el('#fx-error');

  function readForm() {
    const hasEnd = el('#fx-has-end').checked;
    return {
      name: el('#fx-name').value.trim(),
      cardId: f.cardId,
      amountStr: el('#fx-amount').value,
      currency: el('#fx-currency').value,
      cycle: el('#fx-cycle').value,
      day: Number(el('#fx-day').value),
      month: Number(el('#fx-month').value),
      startMonth: el('#fx-start').value,
      hasEnd,
      endMonth: hasEnd ? el('#fx-end').value || null : null,
      active: el('#fx-active').checked,
    };
  }

  function updatePreview() {
    const v = readForm();
    el('#fx-month-wrap').hidden = v.cycle !== 'yearly';
    el('#fx-end-wrap').hidden = !v.hasEnd;
    el('#fx-hint').textContent =
      v.cycle === 'yearly'
        ? '每年這個月份與日期扣款；若該月沒有這一天，以月底計算。'
        : '每月固定這一天扣款；若當月沒有這一天，以月底計算。';
    const prev = el('#fx-preview');
    if (!v.startMonth) {
      prev.textContent = '請選擇開始年月。';
      return;
    }
    if (v.hasEnd && !v.endMonth) {
      prev.textContent = '請選擇結束年月。';
      return;
    }
    if (v.endMonth && v.endMonth < v.startMonth) {
      prev.textContent = '結束年月不能早於開始年月。';
      return;
    }
    const cand = {
      cycle: v.cycle,
      day: v.day,
      month: v.month,
      startMonth: v.startMonth,
      endMonth: v.endMonth,
      active: true,
    };
    const rangeEnd = v.endMonth
      ? D.endOfMonthISO(v.endMonth)
      : D.endOfMonthISO(D.addMonths(v.startMonth, v.cycle === 'yearly' ? 60 : 12));
    const occ = B.occurrencesBetween(cand, `${v.startMonth}-01`, rangeEnd);
    if (!occ.length) {
      prev.textContent = '這段期間內沒有符合的扣款日。';
      return;
    }
    if (v.endMonth) {
      prev.textContent = `共 ${occ.length} 期：首次 ${D.formatSlash(occ[0])}，最後一期 ${D.formatSlash(occ[occ.length - 1])}`;
    } else {
      prev.textContent = `首次 ${D.formatSlash(occ[0])}，之後${v.cycle === 'yearly' ? `每年 ${v.month} 月 ${v.day} 號` : `每月 ${v.day} 號`}自動列入帳單。`;
    }
  }

  function renderOverrides() {
    const box = el('#fx-overrides');
    if (!editing) {
      box.innerHTML = '';
      return;
    }
    const entries = Object.entries(state.overrides)
      .filter(([k]) => k.startsWith(tpl.id + '|'))
      .sort((a, b) => a[0].localeCompare(b[0]));
    if (!entries.length) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = `<h3 class="sub-title">已調整的期數</h3><div class="list mini">${entries
      .map(([k, ov]) => {
        const date = k.split('|')[1];
        const desc = ov.skipped ? '略過本期' : `金額改為 ${formatOriginal(ov.amount, tpl.currency)}`;
        return `<div class="row"><span class="row-main"><span class="row-title">${D.formatSlash(date)}</span><span class="row-sub">${esc(desc)}</span></span><button type="button" class="btn small soft" data-key="${esc(k)}">還原</button></div>`;
      })
      .join('')}</div>`;
    $$('button[data-key]', box).forEach((btn) => {
      btn.onclick = () => {
        delete state.overrides[btn.dataset.key];
        persist();
        renderOverrides();
      };
    });
  }

  $$('#fx-cards .chip', dlg).forEach((b) => {
    b.onclick = () => {
      f.cardId = b.dataset.card;
      $$('#fx-cards .chip', dlg).forEach((x) => x.classList.toggle('on', x === b));
    };
  });

  ['#fx-name', '#fx-amount', '#fx-currency', '#fx-cycle', '#fx-day', '#fx-month', '#fx-start', '#fx-has-end', '#fx-end'].forEach((sel) => {
    const node = el(sel);
    node.addEventListener('input', updatePreview);
    node.addEventListener('change', updatePreview);
  });

  el('#fx-cancel').onclick = () => dlg.close();

  el('#fx-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const showErr = (m) => {
      errEl.textContent = m;
      errEl.hidden = false;
    };
    const v = readForm();
    if (!v.name) return showErr('請輸入名稱');
    const amount = parseAmount(v.amountStr);
    if (amount === null) return showErr('請輸入大於 0 的金額（最多 2 位小數）');
    if (!isSupported(v.currency)) return showErr('不支援的幣別');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v.startMonth)) return showErr('請選擇開始年月');
    if (v.hasEnd) {
      if (!v.endMonth || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v.endMonth)) return showErr('請選擇結束年月');
      if (v.endMonth < v.startMonth) return showErr('結束年月不能早於開始年月');
    }
    const rec = {
      id: tpl?.id || makeId(),
      name: v.name,
      cardId: v.cardId,
      amount,
      currency: v.currency,
      cycle: v.cycle,
      day: v.day,
      ...(v.cycle === 'yearly' ? { month: v.month } : {}),
      startMonth: v.startMonth,
      endMonth: v.hasEnd ? v.endMonth : null,
      active: v.active,
    };
    if (editing) {
      const i = state.fixed.findIndex((x) => x.id === tpl.id);
      if (i >= 0) state.fixed[i] = rec;
      else state.fixed.push(rec);
    } else {
      state.fixed.push(rec);
    }
    persist();
    dlg.close();
    render();
  });

  if (editing) {
    el('#fx-delete').onclick = () => {
      if (!confirm(`刪除固定扣費「${tpl.name}」？已套用的修改或略過紀錄也會一併移除。`)) return;
      state.fixed = state.fixed.filter((x) => x.id !== tpl.id);
      for (const k of Object.keys(state.overrides)) {
        if (k.startsWith(tpl.id + '|')) delete state.overrides[k];
      }
      persist();
      dlg.close();
      render();
    };
  }

  updatePreview();
  renderOverrides();
}

// ---------- 對話框：單期固定扣費調整 ----------

function openOccurrenceDialog(tpl, date) {
  const key = `${tpl.id}|${date}`;
  const ov = state.overrides[key];
  const current = ov && typeof ov.amount === 'number' ? ov.amount : tpl.amount;
  const dlg = openSheet(`
    <form id="occ-form" class="sheet-inner" novalidate>
      <h2>固定扣費</h2>
      <p class="occ-head"><strong>${esc(tpl.name)}</strong><br><span class="muted">${D.formatSlash(date)}（${D.weekdayZh(date)}）</span></p>
      <div class="field"><label for="occ-amount">本期金額（${esc(tpl.currency)}）</label><input id="occ-amount" inputmode="decimal" autocomplete="off" value="${esc(current)}"></div>
      <p class="hint">只影響這一期。想改往後每期，請到「固定」分頁編輯範本。</p>
      <p id="occ-error" class="error" hidden></p>
      <div class="actions">
        ${ov ? '<button type="button" class="btn ghost" id="occ-reset">還原預設</button>' : ''}
        <span class="spacer"></span>
        <button type="button" class="btn ghost" id="occ-cancel">取消</button>
        <button type="button" class="btn soft" id="occ-skip">略過本期</button>
        <button type="submit" class="btn primary">儲存</button>
      </div>
    </form>`);

  el0('#occ-cancel', dlg).onclick = () => dlg.close();
  if (ov) {
    el0('#occ-reset', dlg).onclick = () => {
      delete state.overrides[key];
      persist();
      dlg.close();
      render();
    };
  }
  el0('#occ-skip', dlg).onclick = () => {
    state.overrides[key] = { skipped: true };
    persist();
    dlg.close();
    render();
  };
  el0('#occ-form', dlg).addEventListener('submit', (e) => {
    e.preventDefault();
    const amount = parseAmount(el0('#occ-amount', dlg).value);
    if (amount === null) {
      const err = el0('#occ-error', dlg);
      err.textContent = '請輸入大於 0 的金額（最多 2 位小數）';
      err.hidden = false;
      return;
    }
    if (Math.abs(amount - tpl.amount) < 1e-9) delete state.overrides[key];
    else state.overrides[key] = { amount };
    persist();
    dlg.close();
    render();
  });
}

function el0(sel, root) {
  return root.querySelector(sel);
}

// ---------- 主畫面切換 ----------

function tabTitle(tab) {
  switch (tab) {
    case 'bills':
      return '卡費追蹤';
    case 'tx':
      return '消費紀錄';
    case 'fixed':
      return '固定扣費';
    case 'settings':
      return '設定';
    default:
      return '卡費追蹤';
  }
}

function render() {
  const isStatement = ui.route.name === 'statement';
  const topbar = $('#topbar');
  topbar.innerHTML = isStatement
    ? `<button type="button" class="iconbtn" data-action="back" aria-label="返回">${ICON_BACK}</button><h1>帳單明細</h1>`
    : `<h1>${esc(tabTitle(ui.tab))}</h1>`;

  if (isStatement) renderStatementPage();
  else if (ui.tab === 'bills') renderBills();
  else if (ui.tab === 'tx') renderTx();
  else if (ui.tab === 'fixed') renderFixed();
  else renderSettings();

  $$('#tabbar button').forEach((b) => {
    b.classList.toggle('on', !isStatement && b.dataset.tab === ui.tab);
  });

  const fab = $('#fab');
  fab.hidden = isStatement || !(ui.tab === 'bills' || ui.tab === 'tx');
}

// ---------- 事件 ----------

document.addEventListener('click', (e) => {
  const node = e.target.closest('[data-action]');
  if (!node) return;
  const action = node.dataset.action;
  switch (action) {
    case 'tab':
      ui.tab = node.dataset.tab;
      ui.route = { name: 'tab' };
      window.scrollTo(0, 0);
      render();
      break;
    case 'back':
      ui.route = { name: 'tab' };
      render();
      break;
    case 'open-statement':
      ui.route = { name: 'statement', cardId: node.dataset.cardId, cutoff: node.dataset.cutoff };
      window.scrollTo(0, 0);
      render();
      break;
    case 'add-tx':
      openTxDialog();
      break;
    case 'add-refund': {
      const card = cardById(node.dataset.cardId);
      if (!card) break;
      const stmt = B.statementFromCutoff(card, node.dataset.cutoff);
      const t = today();
      let date = t;
      if (date > stmt.periodEnd) date = stmt.periodEnd;
      if (date < stmt.periodStart) date = stmt.periodStart;
      const maxDate = stmt.periodEnd < t ? stmt.periodEnd : t;
      openTxDialog({
        preset: {
          type: 'refund',
          cardId: card.id,
          date,
          minDate: stmt.periodStart,
          maxDate,
          lockCard: true,
          lockType: true,
        },
      });
      break;
    }
    case 'edit-tx': {
      const tx = state.transactions.find((t) => t.id === node.dataset.id);
      if (tx) openTxDialog({ tx });
      break;
    }
    case 'add-card':
      openCardDialog();
      break;
    case 'edit-card': {
      const card = cardById(node.dataset.id);
      if (card) openCardDialog({ card });
      break;
    }
    case 'add-fixed':
      openFixedDialog();
      break;
    case 'edit-fixed': {
      const tpl = state.fixed.find((x) => x.id === node.dataset.id);
      if (tpl) openFixedDialog({ tpl });
      break;
    }
    case 'edit-occ': {
      const tpl = state.fixed.find((x) => x.id === node.dataset.fixedId);
      if (tpl) openOccurrenceDialog(tpl, node.dataset.date);
      break;
    }
    case 'export':
      exportBackup();
      break;
    case 'import':
      $('#import-file')?.click();
      break;
    default:
      break;
  }
});

render();

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // 離線功能註冊失敗不影響主要功能
    });
  });
}

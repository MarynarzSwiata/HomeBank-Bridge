import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';
import { parseCsv } from './csv.js';

export function parseAmount(v) {
  if (typeof v === 'number') return Math.round(v * 100) / 100;
  let s = String(v ?? '').replace(/[\s ]/g, '');
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot !== -1 && lastComma !== -1) {
    const dec = lastDot > lastComma ? '.' : ',';
    s = s.split(dec === '.' ? ',' : '.').join('').replace(',', '.');
  } else if (lastComma !== -1) {
    s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  }
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`Invalid amount: ${v}`);
  return Math.round(n * 100) / 100;
}

const dmy = (s) => {
  const m = String(s).trim().match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})/);
  if (!m) throw new Error(`Invalid date: ${s}`);
  return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
};

// Stable fingerprint of a statement line, so the same line is recognised in later uploads.
function withIds(format, accountKey, rows) {
  const seen = new Map();
  return rows.map((r) => {
    const base = JSON.stringify([format, accountKey, r.date, r.amount, r.rawPayee, r.source]);
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    const id = createHash('sha1').update(`${base}#${n}`).digest('hex').slice(0, 20);
    const { source, ...rest } = r;
    return { id, ...rest };
  });
}

function period(rows) {
  const dates = rows.map((r) => r.date).sort();
  return { periodFrom: dates[0] || null, periodTo: dates.at(-1) || null };
}

const fmtPl = (n) => Math.abs(n).toFixed(2).replace('.', ',');

function parseRevolut(rows) {
  const out = [];
  let closing = null;
  let lastDone = '';
  let key = null;
  let currency = null;
  for (const c of rows.slice(1)) {
    const [type, product, started, completed, desc, amount, fee, cur, state, balance] = c;
    if (!/^(ZAKOŃCZONO|COMPLETED)$/i.test(state)) continue;
    // shortcut: one Revolut file = one product+currency (how Revolut exports); a mixed file keeps the first key
    key ??= `revolut:${product}:${cur}`;
    currency ??= cur;
    if (`revolut:${product}:${cur}` !== key) continue;
    if (completed >= lastDone) { lastDone = completed; closing = parseAmount(balance); }
    const kind = /^(wymiana|exchange)$/i.test(type) ? 'exchange'
      : /^(przelew|transfer)$/i.test(type) ? 'transfer_hint' : 'normal';
    out.push({
      date: started.slice(0, 10), amount: parseAmount(parseAmount(amount) - parseAmount(fee || 0)), currency: cur,
      rawPayee: desc, payee: desc.replace(/^Przelew od:\s*/i, ''), memo: '', ts: started, kind,
      source: [started, completed, balance],
    });
  }
  return { accountKey: key, currency, closingBalance: closing, rows: withIds('revolut', key, out) };
}

const SABADELL_PREFIX = /^(?:(ANNUL PRUCHASE|ANNUL PURCHASE|PURCHASE|RETURN)(?: WITH CARD)? (?:TAR\.)?\S+\s+|(TRANSFER PAYMENT FROM|TRANSFER A|TRANSFER TO|TRANSFER)\s+|(?:SALARY PAYMENT|DIRECT DEBIT|BUSINESS INSURANCE POLICIES)\s+)/i;

function parseSabadell(aoa) {
  const acc = aoa.find((r) => /^Account/i.test(String(r[0] ?? '')));
  const cur = aoa.find((r) => /^Currency/i.test(String(r[0] ?? '')));
  const h = aoa.findIndex((r) => /^Operation date/i.test(String(r[0] ?? '')));
  if (!acc || h === -1) throw new Error('Unrecognised statement format');
  const key = `sabadell:${String(acc[1]).replace(/\s/g, '')}`;
  const currency = String(cur?.[1] ?? 'EUR').trim();
  const data = aoa.slice(h + 1).filter((r) => r[0] && r[3] !== undefined && r[3] !== '');
  const rows = data.map((r) => {
    const item = String(r[1]).trim();
    const m = item.match(SABADELL_PREFIX);
    let payee = m ? item.slice(m[0].length) : item;
    if (m?.[1]) payee = payee.replace(/^\d{2}\.\d{2}\s+/, '').replace(/-[^-]*$/, '').replace(/^www\./i, '');
    return {
      date: dmy(r[0]), amount: parseAmount(r[3]), currency, rawPayee: item, payee: payee.trim(), memo: '',
      ts: null, kind: m?.[2] ? 'transfer_hint' : 'normal', card: /WITH CARD/i.test(m?.[0] || '') ? item.slice(m[0].indexOf(' WITH CARD')) : null,
      annul: /^ANNUL/i.test(item), source: [r[2], r[4]],
    };
  });
  // Charge + refund of the same card purchase inside the file cancel out.
  let pair = 0;
  for (const a of rows.filter((r) => r.annul)) {
    const buy = rows.find((b) => !b.annul && b.kind === 'normal' && b.card === a.card && b.amount === -a.amount);
    if (buy) { pair++; a.kind = buy.kind = 'refund_pair'; a.pairId = buy.pairId = `refund-${pair}`; }
  }
  rows.forEach((r) => { delete r.card; delete r.annul; });
  return { accountKey: key, currency, closingBalance: data.length ? parseAmount(data[0][4]) : null, rows: withIds('sabadell', key, rows) };
}

function parsePaypal(rows) {
  const [head, ...body] = rows;
  const col = (name) => head.findIndex((h) => h.trim() === name);
  const I = { date: col('Date'), type: col('Description'), cur: col('Currency'), net: col('Net'), bal: col('Balance'),
    id: col('Transaction ID'), name: col('Name'), ref: col('Reference Txn ID') };
  const currency = 'EUR';
  const out = [];
  let closing = null;
  for (const r of body) {
    const type = r[I.type];
    if (r[I.cur] === currency) closing = parseAmount(r[I.bal]);
    if (/hold|currency conversion/i.test(type)) continue;
    let amount = parseAmount(r[I.net]);
    let memo = '';
    if (r[I.cur] !== currency) {
      const conv = body.find((x) => x[I.cur] === currency && /currency conversion/i.test(x[I.type]) && x[I.ref] === r[I.id]);
      if (!conv) continue;
      memo = `${fmtPl(amount)} ${r[I.cur]}`;
      amount = parseAmount(conv[I.net]);
    }
    out.push({ date: dmy(r[I.date]), amount, currency, rawPayee: r[I.name] || type, payee: r[I.name] || type, memo,
      ts: null, kind: 'normal', source: [r[I.id]] });
  }
  return { accountKey: `paypal:${currency}`, currency, closingBalance: closing, rows: withIds('paypal', `paypal:${currency}`, out) };
}

export function parseStatement(filename, buffer) {
  let result;
  let format;
  if (buffer[0] === 0xd0 && buffer[1] === 0xcf || buffer[0] === 0x50 && buffer[1] === 0x4b) {
    const wb = XLSX.read(buffer, { type: 'buffer' });
    format = 'sabadell';
    result = parseSabadell(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' }));
  } else {
    const rows = parseCsv(buffer.toString('utf8'));
    const head = (rows[0] || []).map((h) => h.trim());
    if (head[0] === 'Rodzaj' && head[1] === 'Produkt' || head[0] === 'Type' && head[1] === 'Product') {
      format = 'revolut'; result = parseRevolut(rows);
    } else if (head.includes('Transaction ID') && head.includes('Reference Txn ID')) {
      format = 'paypal'; result = parsePaypal(rows);
    } else throw new Error(`Unrecognised statement format: ${filename}`);
  }
  if (!result.accountKey) throw new Error(`No completed transactions in ${filename}`);
  result.rows.sort((a, b) => a.date.localeCompare(b.date));
  return { format, filename, ...result, ...period(result.rows) };
}

import { findRule } from '../ruleMatch.js';

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const daysBetween = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
const round2 = (n) => Math.round(n * 100) / 100;

export function guessAccountName(accountKey, accounts, currency) {
  const [bank, product, cur = currency] = accountKey.split(':');
  const want = bank === 'revolut'
    ? (/^pro$/i.test(product) ? `Revolut PRO ${cur}` : /^(bieżące|current)$/i.test(product) ? `Revolut ${cur}` : null)
    : bank === 'paypal' ? 'PayPal'
    : bank === 'sabadell' ? `Sabadell ${cur}` : null;
  return accounts.find((a) => want && a.name.toLowerCase() === want.toLowerCase())?.name ?? null;
}

const words = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(Boolean);

// Known payee inside the bank text: exact (ignoring punctuation), as a prefix ("McDonald" in "McDonalds 724"),
// or as whole words when long enough ("Pizza" in "Grupo Ejemplo Pizza"), never inside a word ("Unidad" ≠ "Comunidad").
function payeeScore(bank, known) {
  const b = words(bank);
  const k = words(known);
  const bj = b.join('');
  const kj = k.join('');
  if (!kj) return 0;
  if (bj === kj) return 3000 + kj.length;
  if (kj.length >= 3 && bj.startsWith(kj) && b[0].startsWith(k[0])) return 2000 + kj.length;
  if (kj.length >= 5 && ` ${b.join(' ')} `.includes(` ${k.join(' ')} `)) return 1000 + kj.length;
  return 0;
}

function resolvePayee(row, ctx) {
  const alias = ctx.aliases.get(row.payee.toLowerCase()) || ctx.aliases.get(String(row.rawPayee).toLowerCase());
  if (alias) return alias;
  let best = null;
  let bestScore = 0;
  for (const p of ctx.payees) {
    const sc = payeeScore(row.payee, p.name);
    if (sc > bestScore) { best = p; bestScore = sc; }
  }
  return best?.name ?? row.payee;
}

function suggestCategory(payee, memo, ctx) {
  const rule = findRule(ctx.rules, { payee, memo });
  if (rule?.category_id) return rule.category_id;
  const p = ctx.payees.find((x) => x.name.toLowerCase() === payee.toLowerCase());
  return p?.default_category_id || ctx.history.get(payee.toLowerCase()) || null;
}

/**
 * statements: output of parseStatement; ctx: data read from the DB (see routes/statements.js).
 * Returns per-file summaries and review rows with a status:
 * new | saved | gone | dup | older | pair | transfer | transfer_in | exchange.
 * saved = exported and still in Bridge (locked), gone = exported, but its transaction was deleted in Bridge,
 * dup = looks like an existing transaction. `warn` (dup | gone) stays when the row is turned into a transfer.
 */
export function matchStatements(statements, ctx) {
  const byName = new Map(ctx.accounts.map((a) => [a.name, a]));
  const seen = new Set();
  const rows = [];
  const files = statements.map((s) => {
    const name = ctx.accountMap[s.accountKey] ?? guessAccountName(s.accountKey, ctx.accounts, s.currency);
    const account = byName.get(name) ?? null;
    const fileRows = [];
    for (const r of s.rows) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      const rr = { ...r, bankPayee: r.payee, accountKey: s.accountKey, accountId: account?.id ?? null,
        categoryId: null, transferAccountId: null, status: 'new', include: true };
      fileRows.push(rr);
      rows.push(rr);
    }
    return { s, account, fileRows };
  });

  // Duplicates: each existing transaction is taken by one statement line at most. Exported lines take theirs first,
  // otherwise a second identical purchase would look like a duplicate.
  const pool = ctx.existing.map((e) => ({ ...e, used: false }));
  const linked = new Set([...ctx.known.values()].map((k) => k.txId).filter(Boolean));
  const take = (r, accountId, exclude = new Set(), days = 3) => {
    const hit = accountId && pool.find((e) => !e.used && e.account_id === accountId && !exclude.has(e.id)
      && Math.abs(e.amount - r.amount) < 0.005 && daysBetween(e.date, r.date) <= days);
    if (hit) hit.used = true;
    return !!hit;
  };
  const mark = (r, status) => { r.status = status; r.include = false; delete r.warn; if (status !== 'saved') r.warn = status; };
  const unlinked = [];
  for (const r of rows.filter((x) => ctx.known.has(x.id))) {
    const { txId } = ctx.known.get(r.id);
    if (!txId) { unlinked.push(r); continue; }
    const own = pool.find((e) => e.id === txId);
    if (own) own.used = true;
    mark(r, 'saved');
  }
  // Current account first: old fingerprints of incoming transfer sides carry the outgoing account
  const claim = (list, found, days) => {
    for (const r of list) mark(r, take(r, r.accountId, linked, days) ? found : 'gone');
    for (const r of list.filter((x) => x.status === 'gone')) {
      if (take(r, byName.get(ctx.known.get(r.id).accountName)?.id, linked, days)) mark(r, found);
    }
  };
  const isDeleted = (r) => ctx.known.get(r.id).deleted;
  const kept = unlinked.filter((r) => !isDeleted(r));
  claim(kept, 'saved', 0); // same day only: a near date may belong to a new line
  for (const r of rows.filter((x) => !ctx.known.has(x.id))) {
    if (take(r, r.accountId)) { mark(r, 'dup'); continue; }
    const last = r.accountId && ctx.lastDateByAccount[r.accountId];
    if (last && r.date < last) { r.status = 'older'; r.include = false; }
  }
  claim(kept.filter((r) => r.status === 'gone'), 'saved');
  // Last: a look-alike of a deleted transaction may be another purchase, so it asks instead of locking the row
  claim(unlinked.filter(isDeleted), 'dup');
  // Charge + refund inside one file cancel out, unless one side was saved earlier: then the other is a normal row.
  const fresh = (r) => !['saved', 'gone', 'dup'].includes(r.status);
  for (const { fileRows } of files) {
    for (const r of fileRows.filter((x) => x.kind === 'refund_pair')) {
      const other = fileRows.find((x) => x !== r && x.pairId === r.pairId);
      if (!other) continue;
      if (fresh(r) && fresh(other)) { r.status = 'pair'; r.include = false; r.refundOf = other.id; }
      else if (r.status === 'gone' && other.status === 'gone') r.refundOf = other.id;
    }
  }

  // Transfers and exchanges pair two new rows, or two rows deleted in Bridge (those stay unticked).
  const open = (r) => ['new', 'gone'].includes(r.status) && r.accountId;
  // Currency exchange: both sides stay normal rows (HomeBank cannot import a cross-currency transfer from QIF).
  for (const a of rows.filter((r) => r.kind === 'exchange' && open(r))) {
    const b = rows.find((x) => x !== a && x.kind === 'exchange' && x.ts === a.ts && x.currency !== a.currency && x.status === a.status && open(x));
    if (!b) continue;
    for (const [x, y] of [[a, b], [b, a]]) {
      x.status = 'exchange';
      x.categoryId = ctx.exchangeCategoryId;
      x.payee = ctx.accounts.find((acc) => acc.id === y.accountId)?.name ?? x.payee;
    }
  }
  // Same-currency transfer: written once on the outgoing side, the incoming side is created by Bridge/HomeBank.
  // A charge or refund stays with its pair.
  for (const a of rows.filter((r) => open(r) && !r.refundOf && r.amount < 0)) {
    const b = rows.find((x) => x.accountId && !x.refundOf && x.accountId !== a.accountId && x.currency === a.currency
      && Math.abs(x.amount + a.amount) < 0.005 && daysBetween(x.date, a.date) <= 2
      && x.status === a.status && (a.kind === 'transfer_hint' || x.kind === 'transfer_hint'));
    if (!b) continue;
    a.status = 'transfer';
    a.transferAccountId = b.accountId;
    b.status = 'transfer_in';
    b.pairOf = a.id;
  }

  for (const r of rows) {
    if (!['transfer', 'transfer_in', 'exchange'].includes(r.status)) {
      r.payee = resolvePayee(r, ctx);
      r.categoryId = suggestCategory(r.payee, r.memo, ctx);
    }
  }

  return {
    rows,
    files: files.map(({ s, account, fileRows }) => {
      const created = fileRows.filter((r) => r.include).reduce((t, r) => t + r.amount, 0);
      const expected = account && s.closingBalance !== null ? round2(ctx.balanceAt(account.id, s.periodTo) + created) : null;
      return {
        filename: s.filename, format: s.format, accountKey: s.accountKey, accountId: account?.id ?? null,
        accountName: account?.name ?? null, currency: s.currency, periodFrom: s.periodFrom, periodTo: s.periodTo,
        count: s.rows.length, newCount: fileRows.filter((r) => r.include).length, closingBalance: s.closingBalance,
        expectedBalance: expected, balanceDiff: expected === null ? null : round2(s.closingBalance - expected),
      };
    }),
  };
}

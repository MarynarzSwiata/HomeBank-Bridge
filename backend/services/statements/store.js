import db from '../../db/index.js';
import { loadRules } from '../rules.js';
import { createTransaction } from '../transactionWriter.js';
import { buildQif } from './qif.js';

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });
const round2 = (n) => Math.round(n * 100) / 100;
const STATUSES = new Set(['new', 'gone', 'dup', 'older', 'pair', 'transfer', 'transfer_in', 'exchange']);

/** Exported statement lines: row id → account it was saved to, its transaction (null when unknown or deleted), deleted or not. */
async function loadKnown() {
  const rows = await db.all(`SELECT s.row_id, s.account_name, s.transaction_id, t.id AS tx_id
    FROM statement_rows s LEFT JOIN transactions t ON t.id = s.transaction_id`);
  return new Map(rows.map((r) => [r.row_id, { accountName: r.account_name, txId: r.tx_id, deleted: !!r.transaction_id && !r.tx_id }]));
}

/** Everything matchStatements needs from the database, for the dates covered by the statements. */
export async function loadContext(statements) {
  const dates = [...new Set(statements.map((s) => s.periodTo).filter(Boolean))];
  const from = statements.map((s) => s.periodFrom).filter(Boolean).sort()[0] || '0000-00-00';
  const [accounts, mapRows, existing, lastRows, known, aliasRows, payees, historyRows, rules, exch] = await Promise.all([
    db.all('SELECT id, name, currency, initial_balance FROM accounts ORDER BY name'),
    db.all('SELECT key, account_name FROM statement_accounts'),
    db.all("SELECT id, account_id, date, amount FROM transactions WHERE date >= date(?, '-5 days')", from),
    db.all("SELECT account_id, MAX(date) AS last FROM transactions WHERE date <= date('now') GROUP BY account_id"),
    loadKnown(),
    db.all('SELECT raw, payee FROM payee_aliases'),
    db.all('SELECT name, default_category_id FROM payees'),
    db.all(`SELECT lower(payee) AS p, category_id, COUNT(*) AS n FROM transactions
            WHERE category_id IS NOT NULL AND payee <> '' GROUP BY lower(payee), category_id ORDER BY n`),
    loadRules(),
    db.get("SELECT id FROM categories WHERE name = 'Transfer środków' LIMIT 1"),
  ]);
  const balances = new Map();
  for (const d of dates) {
    const sums = await db.all('SELECT account_id, SUM(amount) AS s FROM transactions WHERE date <= ? GROUP BY account_id', d);
    for (const a of accounts) balances.set(`${a.id}|${d}`, round2((a.initial_balance || 0) + (sums.find((x) => x.account_id === a.id)?.s || 0)));
  }
  return {
    accounts,
    accountMap: Object.fromEntries(mapRows.map((r) => [r.key, r.account_name])),
    existing,
    lastDateByAccount: Object.fromEntries(lastRows.map((r) => [r.account_id, r.last])),
    known,
    aliases: new Map(aliasRows.map((r) => [r.raw, r.payee])),
    payees,
    history: new Map(historyRows.map((r) => [r.p, r.category_id])), // ordered by count: most frequent wins
    rules,
    exchangeCategoryId: exch?.id ?? null,
    balanceAt: (accountId, date) => balances.get(`${accountId}|${date}`) ?? 0,
  };
}

function validate(rows) {
  if (!Array.isArray(rows) || rows.length > 5000) throw badRequest('rows must be an array');
  for (const r of rows.filter((x) => x?.include)) {
    if (typeof r.id !== 'string' || !Number.isInteger(r.accountId) || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)
      || !Number.isFinite(r.amount) || !STATUSES.has(r.status)) throw badRequest('Invalid row');
    if (r.status === 'transfer' && !Number.isInteger(r.transferAccountId)) throw badRequest('Transfer without target account');
  }
  const included = new Set(rows.filter((x) => x?.include).map((x) => x.id));
  if (rows.some((r) => r?.include && r.refundOf && !included.has(r.refundOf))) throw badRequest('Charge and refund must be saved together');
}

let lastCommit = Promise.resolve();

/**
 * Save the accepted rows in Bridge and return the QIF for HomeBank. Rows saved earlier are skipped; one whose
 * transaction was deleted is saved again only when the user saw a warning (`warn`). A transfer whose other side seems
 * to be entered already returns { needsConfirm: n } and saves nothing, until called with `confirmed`.
 * One commit at a time: a double submit must see the rows of the first one.
 */
export function commitRows(input) {
  const run = lastCommit.then(() => commit(input));
  lastCommit = run.catch(() => {});
  return run;
}

async function commit({ rows, accountMap = {}, confirmed = false }) {
  validate(rows);
  const known = await loadKnown();
  const canSave = (r) => !known.has(r.id) || (!known.get(r.id).txId && !!r.warn);
  const todo = rows.filter((r) => r.include && r.status !== 'transfer_in' && canSave(r));
  if (todo.some((r) => r.status === 'transfer' && rows.some((x) => x.pairOf === r.id && !canSave(x)))) {
    throw badRequest('The other side of a transfer was saved meanwhile. Open another page and come back to refresh the review.');
  }
  if (!confirmed) {
    let needsConfirm = 0;
    for (const r of todo.filter((x) => x.status === 'transfer' && x.warn !== 'dup' && !rows.some((y) => y.pairOf === x.id))) {
      if (await db.get(`SELECT 1 FROM transactions WHERE account_id = ? AND ABS(amount + ?) < 0.005
        AND ABS(julianday(date) - julianday(?)) <= 2`, r.transferAccountId, r.amount, r.date)) needsConfirm++;
    }
    if (needsConfirm) return { qif: '', filename: '', count: 0, needsConfirm };
  }
  const accounts = await db.all('SELECT id, name FROM accounts');
  const accName = (id) => accounts.find((a) => a.id === id)?.name ?? '';
  const now = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
  const filename = `statements-${now}.qif`;
  const qif = buildQif(todo, accounts, await db.all('SELECT id, name, parent_id FROM categories'));

  await db.exec('BEGIN TRANSACTION');
  try {
    const txIds = [];
    for (const r of todo) {
      const fp = []; // [row id, account id, transaction id]
      if (r.status === 'transfer') {
        const [from, to] = r.amount < 0 ? [r.accountId, r.transferAccountId] : [r.transferAccountId, r.accountId];
        const { transferId } = await createTransaction({ type: 'transfer', accountId: from, targetAccountId: to,
          amount: Math.abs(r.amount), date: r.date, memo: r.memo || '' }, { useDbTransaction: false });
        const sides = await db.all('SELECT id, account_id FROM transactions WHERE transfer_id = ?', transferId);
        txIds.push(...sides.map((t) => t.id));
        const incoming = rows.find((x) => x.pairOf === r.id);
        for (const x of incoming ? [r, incoming] : [r]) fp.push([x.id, x.accountId, sides.find((t) => t.account_id === x.accountId)?.id ?? null]);
      } else {
        const { id } = await createTransaction({ type: r.amount < 0 ? 'expense' : 'income', accountId: r.accountId,
          amount: Math.abs(r.amount), date: r.date, payee: r.payee || '', memo: r.memo || '', categoryId: r.categoryId || null },
        { useDbTransaction: false });
        txIds.push(id);
        fp.push([r.id, r.accountId, id]);
        if (r.status !== 'exchange' && r.kind !== 'exchange' && r.bankPayee && r.payee && r.bankPayee !== r.payee) {
          await db.run('INSERT INTO payee_aliases (raw, payee) VALUES (?, ?) ON CONFLICT(raw) DO UPDATE SET payee = excluded.payee',
            r.bankPayee.toLowerCase(), r.payee);
        }
      }
      for (const [rowId, accountId, txId] of fp) {
        await db.run(`INSERT INTO statement_rows (row_id, account_name, transaction_id) VALUES (?, ?, ?)
          ON CONFLICT(row_id) DO UPDATE SET account_name = excluded.account_name, transaction_id = excluded.transaction_id,
            exported_at = CURRENT_TIMESTAMP`, rowId, accName(accountId), txId);
      }
    }
    for (const [key, name] of Object.entries(accountMap)) {
      if (typeof name === 'string' && name) {
        await db.run('INSERT INTO statement_accounts (key, account_name) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET account_name = excluded.account_name', key, name);
      }
    }
    if (todo.length) {
      const { lastID } = await db.run('INSERT INTO export_log (filename, count, csv_content) VALUES (?, ?, ?)', filename, todo.length, qif);
      await db.run(`UPDATE transactions SET exported = 1, export_log_id = ? WHERE id IN (${txIds.map(() => '?').join(',')})`, lastID, ...txIds);
    }
    await db.exec('COMMIT');
  } catch (err) {
    await db.exec('ROLLBACK');
    throw err;
  }
  return { qif, filename, count: todo.length };
}

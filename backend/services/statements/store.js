import db from '../../db/index.js';
import { loadRules } from '../rules.js';
import { createTransaction } from '../transactionWriter.js';
import { buildQif } from './qif.js';

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });
const round2 = (n) => Math.round(n * 100) / 100;
const STATUSES = new Set(['new', 'dup', 'older', 'pair', 'transfer', 'transfer_in', 'exchange']);

/** Everything matchStatements needs from the database, for the dates covered by the statements. */
export async function loadContext(statements) {
  const dates = [...new Set(statements.map((s) => s.periodTo).filter(Boolean))];
  const from = statements.map((s) => s.periodFrom).filter(Boolean).sort()[0] || '0000-00-00';
  const [accounts, mapRows, existing, lastRows, known, aliasRows, payees, historyRows, rules, exch] = await Promise.all([
    db.all('SELECT id, name, currency, initial_balance FROM accounts ORDER BY name'),
    db.all('SELECT key, account_name FROM statement_accounts'),
    db.all("SELECT account_id, date, amount FROM transactions WHERE date >= date(?, '-5 days')", from),
    db.all("SELECT account_id, MAX(date) AS last FROM transactions WHERE date <= date('now') GROUP BY account_id"),
    db.all('SELECT row_id FROM statement_rows'),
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
    knownRowIds: new Set(known.map((r) => r.row_id)),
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
}

/** Save the accepted rows in Bridge and return the QIF for HomeBank. Rows already saved earlier are skipped. */
export async function commitRows({ rows, accountMap = {} }) {
  validate(rows);
  const known = new Set((await db.all('SELECT row_id FROM statement_rows')).map((r) => r.row_id));
  const todo = rows.filter((r) => r.include && !known.has(r.id) && r.status !== 'transfer_in'
    && !['dup', 'pair'].includes(r.status));
  const accounts = await db.all('SELECT id, name FROM accounts');
  const accName = (id) => accounts.find((a) => a.id === id)?.name ?? '';
  const now = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
  const filename = `statements-${now}.qif`;
  const qif = buildQif(todo, accounts, await db.all('SELECT id, name, parent_id FROM categories'));

  await db.exec('BEGIN TRANSACTION');
  try {
    const txIds = [];
    for (const r of todo) {
      const fp = [r.id];
      if (r.status === 'transfer') {
        const [from, to] = r.amount < 0 ? [r.accountId, r.transferAccountId] : [r.transferAccountId, r.accountId];
        const { transferId } = await createTransaction({ type: 'transfer', accountId: from, targetAccountId: to,
          amount: Math.abs(r.amount), date: r.date, memo: r.memo || '' }, { useDbTransaction: false });
        txIds.push(...(await db.all('SELECT id FROM transactions WHERE transfer_id = ?', transferId)).map((t) => t.id));
        const incoming = rows.find((x) => x.pairOf === r.id);
        if (incoming) fp.push(incoming.id);
      } else {
        const { id } = await createTransaction({ type: r.amount < 0 ? 'expense' : 'income', accountId: r.accountId,
          amount: Math.abs(r.amount), date: r.date, payee: r.payee || '', memo: r.memo || '', categoryId: r.categoryId || null },
        { useDbTransaction: false });
        txIds.push(id);
        if (['new', 'older'].includes(r.status) && r.bankPayee && r.payee && r.bankPayee !== r.payee) {
          await db.run('INSERT INTO payee_aliases (raw, payee) VALUES (?, ?) ON CONFLICT(raw) DO UPDATE SET payee = excluded.payee',
            r.bankPayee.toLowerCase(), r.payee);
        }
      }
      for (const id of fp) await db.run('INSERT OR IGNORE INTO statement_rows (row_id, account_name) VALUES (?, ?)', id, accName(r.accountId));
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

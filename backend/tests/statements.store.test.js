import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hbb-test-'));
process.env.DB_PATH = path.join(dir, 'test.db');
const { default: db, closeDb } = await import('../db/index.js');
const { default: runMigrations } = await import('../db/migrate.js');
const { commitRows, loadContext } = await import('../services/statements/store.js');

before(async () => {
  await runMigrations();
  await db.exec(`
    INSERT INTO accounts (id, name, currency, initial_balance) VALUES (2, 'Revolut EUR', 'EUR', 100), (3, 'Revolut PRO EUR', 'EUR', 0);
    INSERT INTO categories (id, name, type, parent_id) VALUES (10, '2. Zakupy', '-', NULL), (11, 'Spożywcze', '-', 10);
    INSERT INTO transactions (account_id, date, payee, amount) VALUES (2, '2026-11-01', 'Old', -10), (2, '2026-12-01', 'Later', -50),
      (2, date('now', '+30 days'), 'Planned rent', -700);
  `);
});
after(async () => { await closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });

const rows = () => [
  { id: 'a1', accountId: 3, date: '2026-11-30', amount: -126.6, payee: 'To EUR Personal', bankPayee: 'To EUR Personal', memo: '', status: 'transfer', transferAccountId: 2, include: true },
  { id: 'a2', accountId: 2, date: '2026-11-30', amount: 126.6, payee: 'To EUR Personal', bankPayee: 'To EUR Personal', memo: '', status: 'transfer_in', pairOf: 'a1', include: true },
  { id: 'a3', accountId: 3, date: '2026-11-02', amount: -24.8, payee: 'Mercadona', bankPayee: 'MERCADONA CENTRO', memo: 'note', categoryId: 11, status: 'new', include: true },
  { id: 'a4', accountId: 3, date: '2026-11-03', amount: -1, payee: 'Skip', bankPayee: 'Skip', memo: '', status: 'dup', include: false },
];

test('commit writes transactions, transfer pair, fingerprints, alias, mapping and export log', async () => {
  const res = await commitRows({ rows: rows(), accountMap: { 'revolut:Pro:EUR': 'Revolut PRO EUR' } });
  assert.equal(res.count, 2);
  assert.match(res.qif, /L\[Revolut EUR\]/);
  assert.match(res.filename, /^statements-\d{4}-\d{2}-\d{2}.*\.qif$/);
  const tx = await db.all("SELECT account_id, amount, payee, memo, category_id, exported, export_log_id, transfer_id FROM transactions WHERE date >= '2026-11-02' AND date <= '2026-11-30' ORDER BY id");
  assert.equal(tx.length, 3);
  assert.ok(tx.every((t) => t.exported === 1 && t.export_log_id));
  assert.equal(tx.filter((t) => t.transfer_id).length, 2);
  const merc = tx.find((t) => t.payee === 'Mercadona');
  assert.deepEqual([merc.amount, merc.memo, merc.category_id], [-24.8, 'note', 11]);
  assert.deepEqual((await db.all('SELECT row_id FROM statement_rows ORDER BY row_id')).map((r) => r.row_id), ['a1', 'a2', 'a3']);
  assert.equal((await db.get("SELECT payee FROM payee_aliases WHERE raw = 'mercadona centro'")).payee, 'Mercadona');
  assert.equal((await db.get("SELECT account_name FROM statement_accounts WHERE key = 'revolut:Pro:EUR'")).account_name, 'Revolut PRO EUR');
  assert.equal((await db.get('SELECT count(*) n FROM export_log')).n, 1);
});

test('second commit of the same rows writes nothing (double click / second tab)', async () => {
  const before = (await db.get('SELECT count(*) n FROM transactions')).n;
  const res = await commitRows({ rows: rows(), accountMap: {} });
  assert.equal(res.count, 0);
  assert.equal((await db.get('SELECT count(*) n FROM transactions')).n, before);
});

test('a failing row rolls back the whole batch', async () => {
  const before = (await db.get('SELECT count(*) n FROM transactions')).n;
  const bad = [
    { id: 'b1', accountId: 3, date: '2026-11-04', amount: -2, payee: 'Ok', bankPayee: 'Ok', memo: '', status: 'new', include: true },
    { id: 'b2', accountId: 999, date: '2026-11-04', amount: -3, payee: 'Bad', bankPayee: 'Bad', memo: '', status: 'new', include: true },
  ];
  await assert.rejects(commitRows({ rows: bad, accountMap: {} }));
  assert.equal((await db.get('SELECT count(*) n FROM transactions')).n, before);
  assert.equal((await db.get("SELECT count(*) n FROM statement_rows WHERE row_id = 'b1'")).n, 0);
});

test('invalid input is rejected with 400', async () => {
  await assert.rejects(commitRows({ rows: [{ id: 'c1', accountId: 3, date: '30/11/2026', amount: -1, status: 'new', include: true }] }), (e) => e.status === 400);
  await assert.rejects(commitRows({ rows: 'x' }), (e) => e.status === 400);
});

test('context: balances on a date, last dates, known ids, aliases', async () => {
  const ctx = await loadContext([{ periodTo: '2026-11-30', periodFrom: '2026-11-01' }]);
  assert.equal(ctx.balanceAt(2, '2026-11-30'), round(100 - 10 + 126.6));
  assert.equal(ctx.lastDateByAccount[2], '2026-12-01'); // future-dated entries do not count
  assert.ok(ctx.knownRowIds.has('a3'));
  assert.equal(ctx.aliases.get('mercadona centro'), 'Mercadona');
  assert.ok(ctx.existing.some((e) => e.account_id === 2 && e.amount === -10));
});
const round = (n) => Math.round(n * 100) / 100;

test('manual transfer on an incoming row moves money INTO the statement account', async () => {
  await commitRows({ rows: [{ id: 'd1', accountId: 2, date: '2026-11-20', amount: 40, payee: 'From PRO', bankPayee: 'From PRO', memo: '', status: 'transfer', transferAccountId: 3, include: true }] });
  const tx = await db.all("SELECT account_id, amount FROM transactions WHERE date = '2026-11-20' AND transfer_id IS NOT NULL ORDER BY account_id");
  assert.deepEqual(tx.map((t) => [t.account_id, t.amount]), [[2, 40], [3, -40]]);
});

test('exchange rows do not store a payee alias', async () => {
  await commitRows({ rows: [{ id: 'e1', accountId: 3, date: '2026-11-21', amount: 50, payee: 'Revolut EUR', bankPayee: 'Wymiana na EUR', memo: '', status: 'exchange', include: true }] });
  assert.equal(await db.get("SELECT payee FROM payee_aliases WHERE raw = 'wymiana na eur'"), undefined);
});

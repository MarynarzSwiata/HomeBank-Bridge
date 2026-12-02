import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hbb-test-'));
process.env.DB_PATH = path.join(dir, 'test.db');
const { default: db, closeDb } = await import('../db/index.js');
const { default: runMigrations } = await import('../db/migrate.js');
const { default: exportLogRouter } = await import('../routes/export-log.js');
const { default: transactionsRouter } = await import('../routes/transactions.js');

let server;
let base;
before(async () => {
  await runMigrations();
  await db.exec(`
    INSERT INTO accounts (id, name, currency) VALUES (1, 'Sabadell', 'EUR');
    INSERT INTO export_log (id, filename, count, csv_content) VALUES (1, 'statements-x.QIF', 1, 'STORED'), (2, 'payees_2026-11-30.csv', 3, 'a;b');
    INSERT INTO transactions (account_id, date, payee, amount, export_log_id) VALUES (1, '2026-11-02', 'Mercadona', -24.8, 1);
  `);
  const app = express();
  app.use(express.json());
  app.use('/api/export-log', exportLogRouter);
  app.use('/api/transactions', transactionsRouter);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); await closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });

const files = (id, qs) => fetch(`${base}/export-log/${id}/files?${qs}`);

test('list marks entries with linked transactions', async () => {
  const logs = await (await fetch(`${base}/export-log`)).json();
  assert.deepEqual(logs.map((l) => [l.id, l.has_transactions]), [[2, 0], [1, 1]]);
});

test('original format (extension in any case) returns the stored file', async () => {
  const res = await files(1, 'format=qif');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { files: [{ filename: 'statements-x.QIF', content: 'STORED' }] });
});

test('other format is generated with the requested settings', async () => {
  const res = await files(1, 'format=csv&dateFormat=YYYY-MM-DD&decimalSeparator=.');
  assert.deepEqual(await res.json(), { files: [{ filename: 'statements-x-Sabadell.csv', content: '2026-11-02;0;;Mercadona;;-24.80;;' }] });
});

test('other format without linked transactions is 404', async () => {
  assert.equal((await files(2, 'format=qif')).status, 404);
});

test('unknown entry is 404', async () => {
  assert.equal((await files(99, 'format=qif')).status, 404);
});

test('bad parameters are 400', async () => {
  for (const qs of ['format=xls', '', 'format=csv&dateFormat=DD.MM.YYYY', 'format=csv&decimalSeparator=%3B',
    'format=csv&decimalSeparator=.&decimalSeparator=,', 'format=qif&format=csv']) {
    assert.equal((await files(1, qs)).status, 400, qs);
  }
});

test('transactions export rejects a decimal separator other than , or .', async () => {
  const res = await fetch(`${base}/transactions/export`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decimalSeparator: ';' }) });
  assert.equal(res.status, 400);
});

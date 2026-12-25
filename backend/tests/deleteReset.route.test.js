import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hbb-test-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.chdir(dir); // the system router creates uploads/ in the working directory
const { default: db, closeDb } = await import('../db/index.js');
const { default: runMigrations } = await import('../db/migrate.js');
const { default: transactionsRouter } = await import('../routes/transactions.js');
const { default: systemRouter } = await import('../routes/system.js');

let server;
let base;
before(async () => {
  await runMigrations();
  await db.exec(`
    INSERT INTO accounts (id, name, currency) VALUES (1, 'A', 'EUR'), (2, 'B', 'EUR');
    INSERT INTO transactions (id, account_id, date, amount, transfer_id) VALUES
      (1, 1, '2026-11-02', -5, 'tr-1'), (2, 2, '2026-11-02', 5, 'tr-1'), (3, 1, '2026-11-02', -6, 'tr-2'), (4, 2, '2026-11-02', 6, 'tr-2'),
      (5, 1, '2026-11-03', -1, NULL), (6, 1, '2026-11-03', -2, NULL);
    INSERT INTO statement_rows (row_id, account_name, transaction_id) VALUES ('x', 'A', 5);
    INSERT INTO statement_accounts VALUES ('k', 'A');
    INSERT INTO payee_aliases VALUES ('raw', 'Payee');
  `);
  const app = express();
  app.use(express.json());
  app.use('/api/transactions', transactionsRouter);
  app.use('/api/system', systemRouter);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); await closeDb(); process.chdir(os.tmpdir()); fs.rmSync(dir, { recursive: true, force: true }); });

const ids = async () => (await db.all('SELECT id FROM transactions ORDER BY id')).map((r) => r.id);

test('deleting one side of a transfer deletes both, and nothing else', async () => {
  assert.equal((await fetch(`${base}/transactions/2`, { method: 'DELETE' })).status, 204);
  assert.deepEqual(await ids(), [3, 4, 5, 6]);
  assert.equal((await fetch(`${base}/transactions/5`, { method: 'DELETE' })).status, 204);
  assert.deepEqual(await ids(), [3, 4, 6]);
});

test('hard reset clears the statement import memory', async () => {
  assert.equal((await fetch(`${base}/system/reset`, { method: 'POST' })).status, 200);
  for (const t of ['statement_rows', 'statement_accounts', 'payee_aliases']) {
    assert.equal((await db.get(`SELECT count(*) n FROM ${t}`)).n, 0, t);
  }
});

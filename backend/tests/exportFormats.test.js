import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hbb-test-'));
process.env.DB_PATH = path.join(dir, 'test.db');
const { default: db, closeDb } = await import('../db/index.js');
const { default: runMigrations } = await import('../db/migrate.js');
const { formatCsvRow, buildLogFiles } = await import('../services/exportFormats.js');

const statementLog = { id: 1, filename: 'statements-2026-12-02_10-41-17.qif', csv_content: 'STORED QIF' };
const csvLog = { id: 2, filename: 'Sabadell-2026-11-28.csv', csv_content: 'STORED CSV' };
const emptyLog = { id: 4, filename: 'categories_2026-11-30.csv', csv_content: 'a;b' };

before(async () => {
  await runMigrations();
  await db.exec(`
    INSERT INTO accounts (id, name, currency) VALUES (1, 'Sabadell', 'EUR'), (2, 'Revolut EUR/PRO', 'EUR'),
      (5, 'Savings', 'EUR'), (6, 'Savings', 'EUR');
    INSERT INTO categories (id, name, type, parent_id) VALUES (10, '2. Zakupy', '-', NULL), (11, 'Spożywcze', '-', 10),
      (20, 'Internal Transfer', ' ', NULL);
    INSERT INTO transactions (id, account_id, date, payee, amount, category_id, payment_type, memo, transfer_id, export_log_id) VALUES
      (100, 1, '2026-11-02', 'Mercadona', -24.8, 11, 0, 'note', NULL, 1),
      (101, 1, '2026-11-30', 'Transfer to Revolut EUR/PRO', -126.6, 20, 5, '', 'u1', 1),
      (102, 2, '2026-11-30', 'Transfer from Sabadell', 126.6, 20, 5, '', 'u1', 1),
      (103, 1, '2026-11-20', 'Lone transfer', -50, 20, 5, '', 'u2', 2),
      (104, 2, '2026-11-20', 'Transfer from Sabadell', 50, 20, 5, '', 'u2', 3),
      (110, 5, '2026-11-05', 'Zero out', 0, 20, 5, '', 'u3', 5),
      (111, 6, '2026-11-05', 'Zero in', 0, 20, 5, '', 'u3', 5),
      (120, 1, '2026-10-01', 'Old', -5, NULL, 0, '', NULL, 6);
  `);
});
after(async () => { await closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });

test('formatCsvRow keeps the transactions export format', () => {
  const row = formatCsvRow({ date: '2026-11-02', payment_type: 0, payee: 'Mercadona', memo: 'note', amount: -24.8,
    tags: '', category_name: 'Spożywcze', parent_category_name: '2. Zakupy' }, { dateFormat: 'DD-MM-YYYY', decimalSeparator: ',' });
  assert.equal(row, '02-11-2026;0;;Mercadona;note;-24,80;2. Zakupy:Spożywcze;');
});

test('original format returns the stored file unchanged', async () => {
  assert.deepEqual(await buildLogFiles(statementLog, 'qif'), [{ filename: statementLog.filename, content: 'STORED QIF' }]);
  assert.deepEqual(await buildLogFiles(csvLog, 'csv'), [{ filename: csvLog.filename, content: 'STORED CSV' }]);
});

test('QIF writes a transfer with both sides once, on the outgoing side', async () => {
  const [file] = await buildLogFiles({ ...statementLog, filename: 'all.csv' }, 'qif');
  assert.equal(file.filename, 'all.qif');
  assert.equal(file.content, [
    '!Account', 'NSabadell', 'TBank', '^', '!Type:Bank',
    'D02/11/2026', 'T-24.80', 'PMercadona', 'Mnote', 'L2. Zakupy:Spożywcze', '^',
    'D30/11/2026', 'T-126.60', 'PTransfer to Revolut EUR/PRO', 'L[Revolut EUR/PRO]', '^',
  ].join('\n') + '\n');
});

test('QIF writes a lone transfer side as a plain row with its category', async () => {
  const [file] = await buildLogFiles(csvLog, 'qif');
  assert.equal(file.filename, 'Sabadell-2026-11-28.qif');
  assert.match(file.content, /D20\/11\/2026\nT-50.00\nPLone transfer\nLInternal Transfer\n\^/);
  assert.doesNotMatch(file.content, /L\[/);
});

test('CSV is one file per account, in the transactions export format', async () => {
  const files = await buildLogFiles(statementLog, 'csv', { dateFormat: 'YYYY-MM-DD', decimalSeparator: '.' });
  assert.deepEqual(files.map((f) => f.filename), [
    'statements-2026-12-02_10-41-17-Revolut EUR-PRO.csv',
    'statements-2026-12-02_10-41-17-Sabadell.csv',
  ]);
  assert.equal(files[0].content, '2026-11-30;5;;Transfer from Sabadell;;126.60;Internal Transfer;');
  assert.equal(files[1].content, [
    '2026-11-30;5;;Transfer to Revolut EUR/PRO;;-126.60;Internal Transfer;',
    '2026-11-02;0;;Mercadona;note;-24.80;2. Zakupy:Spożywcze;',
  ].join('\r\n'));
});

test('other format of an entry without linked transactions is empty', async () => {
  assert.deepEqual(await buildLogFiles(emptyLog, 'qif'), []);
});

test('a transfer pair without opposite signs stays as two plain rows', async () => {
  const [file] = await buildLogFiles({ id: 5, filename: 'z.csv', csv_content: 'x' }, 'qif');
  assert.match(file.content, /PZero out/);
  assert.match(file.content, /PZero in/);
  assert.doesNotMatch(file.content, /L\[/);
});

test('CSV keeps two accounts with the same name in separate files', async () => {
  const files = await buildLogFiles({ id: 5, filename: 'z.qif', csv_content: 'x' }, 'csv');
  assert.equal(files.length, 2);
  assert.notEqual(files[0].filename, files[1].filename);
});

test('an old entry without a stored file is generated in its own format too', async () => {
  const files = await buildLogFiles({ id: 6, filename: 'old.csv', csv_content: null }, 'csv');
  assert.deepEqual(files, [{ filename: 'old-Sabadell.csv', content: '01-10-2026;0;;Old;;-5,00;;' }]);
});

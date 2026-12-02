// Run: node --test src/components/import/statementRows.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepEdits, setRowCategory } from './statementRows.ts';
import type { StatementRow } from '../../api/services';

const row = (o: Partial<StatementRow>): StatementRow => ({
  id: 'x', date: '2026-11-30', amount: -1, currency: 'EUR', rawPayee: '', bankPayee: '', payee: '', memo: '', ts: null,
  kind: 'normal', accountKey: 'k', accountId: 1, categoryId: null, transferAccountId: null, status: 'new', include: true, ...o,
} as StatementRow);

test('keepEdits carries the user changes over a re-parse and takes fresh suggestions elsewhere', () => {
  const suggested = [row({ id: 'a', categoryId: 5, payee: 'Shop' }), row({ id: 'b', accountId: null })];
  const current = [row({ id: 'a', categoryId: 7, payee: 'Shop', memo: 'note', include: false }), row({ id: 'b', accountId: null })];
  const next = [row({ id: 'a', categoryId: 5, payee: 'Shop' }), row({ id: 'b', accountId: 2, categoryId: 9 }), row({ id: 'c' })];
  const out = keepEdits(suggested, current, next);
  assert.deepEqual([out[0].categoryId, out[0].memo, out[0].include], [7, 'note', false]);
  assert.equal(out[1].categoryId, 9);
  assert.equal(out[2].id, 'c');
});

test('manual transfer hides the matching row of the other account; changing it back restores it', () => {
  const out = row({ id: 'out', accountId: 1, amount: -50 });
  const inn = row({ id: 'in', accountId: 2, amount: 50, date: '2026-12-01' });
  const other = row({ id: 'o', accountId: 2, amount: 50, date: '2026-12-20' });
  let rows = setRowCategory([out, inn, other], out, 'acc:2');
  assert.deepEqual([rows[0].status, rows[0].transferAccountId], ['transfer', 2]);
  assert.deepEqual([rows[1].status, rows[1].pairOf], ['transfer_in', 'out']);
  assert.equal(rows[2].status, 'new');
  rows = setRowCategory(rows, rows[0], '11');
  assert.deepEqual([rows[0].status, rows[0].categoryId, rows[1].status], ['new', 11, 'new']);
});

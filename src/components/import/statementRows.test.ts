// Run: node --test src/components/import/statementRows.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doubleRisk, dropMissing, keepEdits, releaseOrphans, setRowCategory, toggleRow } from './statementRows.ts';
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

test('keepEdits: a row saved meanwhile is locked whatever the user ticked', () => {
  const s = [row({ id: 'a', status: 'dup', warn: 'dup', include: false })];
  const out = keepEdits(s, [{ ...s[0], include: true, payee: 'Mine' }], [row({ id: 'a', status: 'saved', include: false })]);
  assert.deepEqual([out[0].status, out[0].include, out[0].payee], ['saved', false, '']);
});

test('toggleRow moves charge + refund and both transfer sides together', () => {
  const rows = [row({ id: 'a', status: 'pair', refundOf: 'b', include: false }), row({ id: 'b', status: 'pair', refundOf: 'a', include: false }),
    row({ id: 't', status: 'transfer' }), row({ id: 'i', status: 'transfer_in', pairOf: 't' }), row({ id: 'z' })];
  assert.deepEqual(toggleRow(rows, rows[1]).map((r) => r.include), [true, true, true, true, true]);
  assert.deepEqual(toggleRow(rows, rows[2]).map((r) => r.include), [false, false, false, false, true]);
});

test('a warned row turned into a transfer and back keeps its warning and status', () => {
  const out = row({ id: 'out', amount: -50, status: 'gone', warn: 'gone' });
  const inn = row({ id: 'in', accountId: 2, amount: 50, status: 'gone', warn: 'gone', include: false });
  let rows = setRowCategory([out, inn], out, 'acc:2');
  assert.deepEqual(rows.map((r) => [r.status, r.warn, r.include]), [['transfer', 'gone', true], ['transfer_in', 'gone', true]]);
  rows = setRowCategory(rows, rows[0], '11');
  assert.deepEqual(rows.map((r) => [r.status, r.include]), [['gone', true], ['gone', false]]);
});

test('releaseOrphans: transfers that lost their other side or point at their own account become ordinary rows', () => {
  const rows = releaseOrphans([
    row({ id: 'self', status: 'transfer', transferAccountId: 1 }),
    row({ id: 'selfIn', accountId: 2, status: 'transfer_in', pairOf: 'self' }),
    row({ id: 'noOut', status: 'transfer_in', pairOf: 'removed' }),
    row({ id: 'ok', status: 'transfer', transferAccountId: 2 }),
    row({ id: 'okIn', accountId: 2, status: 'transfer_in', pairOf: 'ok' }),
    row({ id: 'moved', accountId: 3, status: 'transfer_in', pairOf: 'ok' }),
  ]);
  assert.deepEqual(rows.map((r) => r.status), ['new', 'new', 'new', 'transfer', 'transfer_in', 'new']);
  assert.equal(rows[0].transferAccountId, null);
  assert.equal(rows[2].pairOf, undefined);
});

test('doubleRisk: a transfer onto an entry that is already there needs consent too', () => {
  const out = row({ id: 'out', amount: -50 });
  for (const status of ['dup', 'saved'] as const) {
    const inn = row({ id: 'in', accountId: 2, amount: 50, status, include: false });
    const rows = setRowCategory([out, inn], out, 'acc:2');
    assert.equal(doubleRisk(rows, rows[0]), 'dup');
    assert.equal(doubleRisk(rows, setRowCategory(rows, rows[0], '11')[0]), undefined);
  }
  assert.equal(doubleRisk([], row({ status: 'transfer', transferAccountId: 2, warn: 'gone' })), 'gone');
});

test('a deleted other side joins the transfer and passes its warning on, also after a re-parse', () => {
  const out = row({ id: 'out', amount: -50 });
  const gone = row({ id: 'in', accountId: 2, amount: 50, status: 'gone', warn: 'gone', include: false });
  const rows = setRowCategory([out, gone], out, 'acc:2');
  assert.deepEqual([rows[1].status, rows[1].include, doubleRisk(rows, rows[0])], ['transfer_in', true, 'gone']);

  const fresh = [out, row({ id: 'in', accountId: 2, amount: 50 })];
  const next = keepEdits(fresh, setRowCategory(fresh, out, 'acc:2'), [out, { ...fresh[1], status: 'dup', warn: 'dup', include: false }]);
  assert.equal(doubleRisk(next, next[0]), 'dup');
});

test('releaseOrphans: the incoming side follows the tick of the outgoing one', () => {
  const rows = releaseOrphans([row({ id: 'o', status: 'transfer', transferAccountId: 2, include: false }), row({ id: 'i', accountId: 2, status: 'transfer_in', pairOf: 'o' })]);
  assert.equal(rows[1].include, false);
});

test('dropMissing clears a category or transfer account deleted meanwhile', () => {
  const rows = dropMissing([row({ id: 'a', categoryId: 5 }), row({ id: 'b', categoryId: 6 }), row({ id: 't', status: 'transfer', transferAccountId: 9 })], new Set([1, 2]), new Set([5]));
  assert.deepEqual(rows.map((r) => [r.categoryId, r.transferAccountId]), [[5, null], [null, null], [null, null]]);
});

test('a deleted refund does not leave its charge to join a transfer, but the transfer warns', () => {
  const out = row({ id: 'out', amount: -50 });
  const refund = row({ id: 'in', accountId: 2, amount: 50, status: 'gone', warn: 'gone', include: false, refundOf: 'charge' });
  const rows = setRowCategory([out, refund], out, 'acc:2');
  assert.deepEqual([rows[1].status, rows[1].include, doubleRisk(rows, rows[0])], ['gone', false, 'gone']);
});

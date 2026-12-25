import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchStatements, guessAccountName } from '../services/statements/match.js';

const accounts = [
  { id: 1, name: 'Sabadell EUR', currency: 'EUR' },
  { id: 2, name: 'Revolut EUR', currency: 'EUR' },
  { id: 3, name: 'Revolut PRO EUR', currency: 'EUR' },
  { id: 4, name: 'Revolut PRO USD', currency: 'USD' },
  { id: 5, name: 'PayPal', currency: 'EUR' },
];

let n = 0;
const row = (o) => ({ id: `r${++n}`, currency: 'EUR', memo: '', ts: null, kind: 'normal', rawPayee: o.payee, ...o });
const stmt = (accountKey, rows, extra = {}) => ({
  filename: `${accountKey}.csv`, format: 'x', accountKey, currency: rows[0]?.currency || 'EUR', rows,
  periodFrom: rows[0]?.date, periodTo: rows.at(-1)?.date, closingBalance: null, ...extra,
});
const ctx = (o = {}) => ({
  accounts, accountMap: {}, existing: [], lastDateByAccount: {}, known: new Map(), aliases: new Map(),
  payees: [], history: new Map(), rules: [], exchangeCategoryId: 99, balanceAt: () => 0, ...o,
});
const byPayee = (rows, p) => rows.find((r) => r.payee === p);

test('guessAccountName maps statement keys to account names', () => {
  assert.equal(guessAccountName('revolut:Pro:EUR', accounts), 'Revolut PRO EUR');
  assert.equal(guessAccountName('revolut:Pro:USD', accounts), 'Revolut PRO USD');
  assert.equal(guessAccountName('revolut:Bieżące:EUR', accounts), 'Revolut EUR');
  assert.equal(guessAccountName('revolut:Current:EUR', accounts), 'Revolut EUR');
  assert.equal(guessAccountName('revolut:Oszczędności:EUR', accounts), null);
  assert.equal(guessAccountName('paypal:EUR', accounts), 'PayPal');
  assert.equal(guessAccountName('sabadell:ES00', accounts, 'EUR'), 'Sabadell EUR');
  assert.equal(guessAccountName('revolut:Pro:PLN', accounts), null);
});

test('saved mapping wins over the guess; unmapped file keeps its rows', () => {
  const { files, rows } = matchStatements([stmt('revolut:Pro:PLN', [row({ date: '2026-11-10', amount: -5, payee: 'Shop' })])], ctx());
  assert.equal(files[0].accountId, null);
  assert.equal(rows.length, 1);
  const m = matchStatements([stmt('paypal:EUR', [row({ date: '2026-11-10', amount: -5, payee: 'Shop' })])],
    ctx({ accountMap: { 'paypal:EUR': 'Revolut EUR' } }));
  assert.equal(m.files[0].accountId, 2);
});

test('known fingerprint → dup; heuristic match consumes one existing transaction only', () => {
  const a = row({ date: '2026-11-10', amount: -3.5, payee: 'Cafe' });
  const b = row({ date: '2026-11-11', amount: -3.5, payee: 'Cafe' });
  const c = row({ date: '2026-11-12', amount: -9, payee: 'Known' });
  const { rows } = matchStatements([stmt('paypal:EUR', [a, b, c])], ctx({
    existing: [{ account_id: 5, date: '2026-11-12', amount: -3.5 }],
    known: new Map([[c.id, { accountName: '', txId: 1 }]]),
  }));
  assert.deepEqual(rows.map((r) => r.status), ['dup', 'new', 'saved']);
  assert.deepEqual(rows.map((r) => r.include), [false, true, false]);
});

test('same line in two overlapping files is kept once', () => {
  const a = row({ date: '2026-11-10', amount: -3.5, payee: 'Cafe' });
  const { rows } = matchStatements([stmt('paypal:EUR', [a]), stmt('paypal:EUR', [{ ...a }])], ctx());
  assert.equal(rows.length, 1);
});

test('row before the last entry of the account is "older" and unticked', () => {
  const { rows } = matchStatements([stmt('paypal:EUR', [row({ date: '2026-11-01', amount: -1, payee: 'Old' }), row({ date: '2026-11-20', amount: -2, payee: 'Fresh' })])],
    ctx({ lastDateByAccount: { 5: '2026-11-15' } }));
  assert.equal(byPayee(rows, 'Old').status, 'older');
  assert.equal(byPayee(rows, 'Old').include, false);
  assert.equal(byPayee(rows, 'Fresh').status, 'new');
});

test('same-currency transfer between two files: one outgoing transfer row + hidden incoming side', () => {
  const out = row({ date: '2026-11-30', amount: -126.6, payee: 'To EUR Personal', kind: 'transfer_hint' });
  const inn = row({ date: '2026-11-30', amount: 126.6, payee: 'To EUR Personal', kind: 'transfer_hint' });
  const { rows } = matchStatements([stmt('revolut:Pro:EUR', [out]), stmt('revolut:Bieżące:EUR', [inn])], ctx());
  const o = rows.find((r) => r.id === out.id);
  const i = rows.find((r) => r.id === inn.id);
  assert.equal(o.status, 'transfer');
  assert.equal(o.transferAccountId, 2);
  assert.equal(o.include, true);
  assert.equal(i.status, 'transfer_in');
  assert.equal(i.pairOf, o.id);
});

test('no pairing without a transfer hint or across currencies', () => {
  const a = row({ date: '2026-11-30', amount: -10, payee: 'Shop' });
  const b = row({ date: '2026-11-30', amount: 10, payee: 'Friend' });
  const { rows } = matchStatements([stmt('revolut:Pro:EUR', [a]), stmt('paypal:EUR', [b])], ctx());
  assert.deepEqual(rows.map((r) => r.status), ['new', 'new']);
});

test('USD→EUR exchange: two normal rows with the transfer category', () => {
  const usd = row({ date: '2026-11-30', amount: -3354.06, currency: 'USD', payee: 'Wymiana na EUR', kind: 'exchange', ts: '2026-11-30 18:21:09' });
  const eur = row({ date: '2026-11-30', amount: 3081.74, payee: 'Wymiana na EUR', kind: 'exchange', ts: '2026-11-30 18:21:09' });
  const { rows } = matchStatements([stmt('revolut:Pro:USD', [usd]), stmt('revolut:Pro:EUR', [eur])], ctx());
  for (const r of rows) {
    assert.equal(r.status, 'exchange');
    assert.equal(r.categoryId, 99);
    assert.equal(r.include, true);
  }
  assert.equal(rows.find((r) => r.currency === 'USD').payee, 'Revolut PRO EUR');
  assert.equal(rows.find((r) => r.currency === 'EUR').payee, 'Revolut PRO USD');
});

test('charge + refund pair is shown but not exported', () => {
  const { rows } = matchStatements([stmt('sabadell:X', [
    row({ date: '2026-11-30', amount: -15.34, payee: 'KFC', kind: 'refund_pair', pairId: 'refund-1' }),
    row({ date: '2026-11-30', amount: 15.34, payee: 'KFC', kind: 'refund_pair', pairId: 'refund-1' }),
  ])], ctx());
  assert.ok(rows.every((r) => r.status === 'pair' && r.include === false));
});

test('payee: alias, then known payee contained in the bank text', () => {
  const { rows } = matchStatements([stmt('sabadell:X', [
    row({ date: '2026-11-30', amount: -1, payee: 'MERCADONA CENTRO', rawPayee: 'PURCHASE ... MERCADONA CENTRO-CIUDAD' }),
    row({ date: '2026-11-30', amount: -2, payee: 'Grupo Ejemplo Pizza' }),
    row({ date: '2026-11-30', amount: -3, payee: 'McDonalds 12345678' }),
    row({ date: '2026-11-30', amount: -4, payee: 'Nowhere Ltd' }),
  ])], ctx({
    payees: [{ name: 'Mercadona' }, { name: 'McDonald' }, { name: 'Dominos Pizza' }, { name: 'Bar' }],
    aliases: new Map([['grupo ejemplo pizza', 'Dominos Pizza']]),
  }));
  assert.deepEqual(rows.map((r) => r.payee), ['Mercadona', 'Dominos Pizza', 'McDonald', 'Nowhere Ltd']);
});

test('payee match uses whole words: no "Unidad" in "Comunidad", short names only as prefix or exact', () => {
  const { rows } = matchStatements([stmt('sabadell:X', [
    row({ date: '2026-11-30', amount: -1, payee: 'Comunidad Ejemplo 1' }),
    row({ date: '2026-11-30', amount: -2, payee: 'REX Game Studios, LLC' }),
    row({ date: '2026-11-30', amount: -3, payee: 'H M' }),
    row({ date: '2026-11-30', amount: -4, payee: 'AMAZON' }),
  ])], ctx({ payees: [{ name: 'Unidad' }, { name: 'Game' }, { name: 'H&M' }, { name: 'Amazon' }] }));
  assert.deepEqual(rows.map((r) => r.payee), ['Comunidad Ejemplo 1', 'REX Game Studios, LLC', 'H&M', 'Amazon']);
});

test('category: rule, then payee default, then history; none → null', () => {
  const { rows } = matchStatements([stmt('sabadell:X', [
    row({ date: '2026-11-30', amount: -1, payee: 'Netflix' }),
    row({ date: '2026-11-30', amount: -2, payee: 'Mercadona' }),
    row({ date: '2026-11-30', amount: -3, payee: 'Zara' }),
    row({ date: '2026-11-30', amount: -4, payee: 'Unknown' }),
  ])], ctx({
    rules: [{ field: 'payee', match_type: 'contains', pattern: 'netflix', category_id: 7 }],
    payees: [{ name: 'Mercadona', default_category_id: 8 }, { name: 'Zara' }],
    history: new Map([['zara', 9]]),
  }));
  assert.deepEqual(rows.map((r) => r.categoryId), [7, 8, 9, null]);
});

test('file summary: counts and balance check on the statement end date', () => {
  const s = stmt('paypal:EUR', [row({ date: '2026-11-20', amount: -2, payee: 'A' }), row({ date: '2026-11-25', amount: 5, payee: 'B' })], { closingBalance: 103 });
  let asked;
  const { files } = matchStatements([s], ctx({ balanceAt: (id, d) => { asked = [id, d]; return 100; } }));
  assert.deepEqual(asked, [5, '2026-11-25']);
  assert.equal(files[0].count, 2);
  assert.equal(files[0].newCount, 2);
  assert.equal(files[0].expectedBalance, 103);
  assert.equal(files[0].balanceDiff, 0);
});

test('transfer partner already in Bridge (dup): outgoing row stays an ordinary expense', () => {
  const out = row({ date: '2026-11-30', amount: -126.6, payee: 'To EUR Personal', kind: 'transfer_hint' });
  const inn = row({ date: '2026-11-30', amount: 126.6, payee: 'To EUR Personal', kind: 'transfer_hint' });
  const { rows } = matchStatements([stmt('revolut:Pro:EUR', [out]), stmt('revolut:Bieżące:EUR', [inn])], ctx({ known: new Map([[inn.id, { accountName: '', txId: 1 }]]) }));
  assert.equal(rows.find((r) => r.id === out.id).status, 'new');
  assert.equal(rows.find((r) => r.id === inn.id).status, 'saved');
});

test('refund pair whose purchase is already saved: the refund is a normal new row', () => {
  const buy = row({ date: '2026-11-30', amount: -15.34, payee: 'KFC', kind: 'refund_pair', pairId: 'refund-1' });
  const annul = row({ date: '2026-11-30', amount: 15.34, payee: 'KFC', kind: 'refund_pair', pairId: 'refund-1' });
  const { rows } = matchStatements([stmt('sabadell:X', [buy, annul])], ctx({ known: new Map([[buy.id, { accountName: '', txId: 1 }]]) }));
  assert.equal(rows.find((r) => r.id === buy.id).status, 'saved');
  assert.equal(rows.find((r) => r.id === annul.id).status, 'new');
  assert.equal(rows.find((r) => r.id === annul.id).include, true);
});

test('exchange partner already imported keeps its dup status', () => {
  const usd = row({ date: '2026-11-30', amount: -100, currency: 'USD', payee: 'Wymiana na EUR', kind: 'exchange', ts: '2026-11-30 18:21:09' });
  const eur = row({ date: '2026-11-30', amount: 92, payee: 'Wymiana na EUR', kind: 'exchange', ts: '2026-11-30 18:21:09' });
  const { rows } = matchStatements([stmt('revolut:Pro:USD', [usd]), stmt('revolut:Pro:EUR', [eur])], ctx({ known: new Map([[usd.id, { accountName: '', txId: 1 }]]) }));
  assert.equal(rows.find((r) => r.id === usd.id).status, 'saved');
  assert.equal(rows.find((r) => r.id === eur.id).status, 'new');
});

test('saved row takes its own transaction, so a second identical purchase is new', () => {
  const first = row({ date: '2026-11-12', amount: -3.5, payee: 'Cafe' });
  const second = row({ date: '2026-11-10', amount: -3.5, payee: 'Cafe' });
  const { rows } = matchStatements([stmt('paypal:EUR', [second, first])], ctx({
    existing: [{ id: 7, account_id: 5, date: '2026-11-12', amount: -3.5 }],
    known: new Map([[first.id, { accountName: 'PayPal', txId: 7 }]]),
  }));
  assert.deepEqual(rows.map((r) => [r.status, r.include]), [['new', true], ['saved', false]]);
});

test('exported row without its transaction is "gone": unticked, with a warning and suggestions', () => {
  const a = row({ date: '2026-11-12', amount: -3.5, payee: 'Cafe' });
  const { rows } = matchStatements([stmt('paypal:EUR', [a])], ctx({
    known: new Map([[a.id, { accountName: 'PayPal', txId: null }]]), history: new Map([['cafe', 9]]),
  }));
  assert.deepEqual([rows[0].status, rows[0].warn, rows[0].include, rows[0].categoryId], ['gone', 'gone', false, 9]);
});

test('fingerprint without a link is matched on the account it was saved to or the current one', () => {
  const a = row({ date: '2026-11-12', amount: -3.5, payee: 'Cafe' });
  const known = new Map([[a.id, { accountName: 'Revolut EUR', txId: null }]]);
  for (const account_id of [2, 5]) {
    const { rows } = matchStatements([stmt('paypal:EUR', [a])], ctx({ known, existing: [{ id: 1, account_id, date: '2026-11-13', amount: -3.5 }] }));
    assert.equal(rows[0].status, 'saved');
  }
});

test('possible duplicate carries a warning and category suggestion', () => {
  const { rows } = matchStatements([stmt('paypal:EUR', [row({ date: '2026-11-12', amount: -3.5, payee: 'Cafe' })])],
    ctx({ existing: [{ id: 1, account_id: 5, date: '2026-11-12', amount: -3.5 }], history: new Map([['cafe', 9]]) }));
  assert.deepEqual([rows[0].status, rows[0].warn, rows[0].categoryId], ['dup', 'dup', 9]);
});

test('charge and refund point at each other', () => {
  const a = row({ date: '2026-11-30', amount: -15.34, payee: 'KFC', kind: 'refund_pair', pairId: 'refund-1' });
  const b = row({ date: '2026-11-30', amount: 15.34, payee: 'KFC', kind: 'refund_pair', pairId: 'refund-1' });
  for (const known of [new Map(), new Map([a, b].map((r) => [r.id, { accountName: '', txId: null }]))]) {
    const { rows } = matchStatements([stmt('sabadell:X', [a, b])], ctx({ known }));
    assert.deepEqual(rows.map((r) => r.refundOf), [b.id, a.id]);
  }
});

test('both sides of a deleted transfer pair up again, unticked', () => {
  const out = row({ date: '2026-11-30', amount: -126.6, payee: 'To EUR Personal', kind: 'transfer_hint' });
  const inn = row({ date: '2026-11-30', amount: 126.6, payee: 'To EUR Personal', kind: 'transfer_hint' });
  const { rows } = matchStatements([stmt('revolut:Pro:EUR', [out]), stmt('revolut:Bieżące:EUR', [inn])],
    ctx({ known: new Map([out, inn].map((r) => [r.id, { accountName: '', txId: null }])) }));
  assert.deepEqual(rows.map((r) => [r.status, r.warn, r.include]), [['transfer', 'gone', false], ['transfer_in', 'gone', false]]);
});

test('a deleted row does not claim a transaction that belongs to another exported row', () => {
  const mon = row({ date: '2026-12-07', amount: -3.5, payee: 'Cafe' });
  const { rows } = matchStatements([stmt('paypal:EUR', [mon])], ctx({
    existing: [{ id: 8, account_id: 5, date: '2026-12-09', amount: -3.5 }],
    known: new Map([[mon.id, { accountName: 'PayPal', txId: null }], ['wednesday', { accountName: 'PayPal', txId: 8 }]]),
  }));
  assert.equal(rows[0].status, 'gone');
});

test('old fingerprints: the current account is searched before the saved one, in any file order', () => {
  // before HBB-1 the incoming side of a transfer was stored with the outgoing account
  const inn = row({ date: '2026-12-08', amount: 100, payee: 'Transfer' });
  const salary = row({ date: '2026-12-07', amount: 100, payee: 'Salary' });
  const x = stmt('paypal:EUR', [inn]);
  const y = stmt('revolut:Pro:EUR', [salary]);
  for (const files of [[x, y], [y, x]]) {
    const { rows } = matchStatements(files, ctx({
      existing: [{ id: 1, account_id: 3, date: '2026-12-07', amount: 100 }, { id: 2, account_id: 5, date: '2026-12-08', amount: 100 }],
      known: new Map([inn, salary].map((r) => [r.id, { accountName: 'Revolut PRO EUR', txId: null }])),
    }));
    assert.deepEqual(rows.map((r) => r.status), ['saved', 'saved']);
  }
});

test('deleted transaction with a similar one nearby is a possible duplicate, not locked', () => {
  const a = row({ date: '2026-12-07', amount: -1.5, payee: 'Cafe' });
  const { rows } = matchStatements([stmt('paypal:EUR', [a])], ctx({
    existing: [{ id: 8, account_id: 5, date: '2026-12-08', amount: -1.5 }],
    known: new Map([[a.id, { accountName: 'PayPal', txId: null, deleted: true }]]),
  }));
  assert.deepEqual([rows[0].status, rows[0].warn], ['dup', 'dup']);
});

test('a new line takes its look-alike before a line whose transaction was deleted', () => {
  const old = row({ date: '2026-12-07', amount: -1.5, payee: 'Cafe' });
  const fresh = row({ date: '2026-12-08', amount: -1.5, payee: 'Cafe' });
  const { rows } = matchStatements([stmt('paypal:EUR', [old, fresh])], ctx({
    existing: [{ id: 8, account_id: 5, date: '2026-12-08', amount: -1.5 }],
    known: new Map([[old.id, { accountName: 'PayPal', txId: null, deleted: true }]]),
  }));
  assert.deepEqual(rows.map((r) => [r.status, r.include]), [['gone', false], ['dup', false]]);
});

test('after .xhb replace a new line with the exact date takes its entry before an old line from another day', () => {
  const old = row({ date: '2026-12-07', amount: -1.5, payee: 'Cafe' });
  const fresh = row({ date: '2026-12-08', amount: -1.5, payee: 'Cafe' });
  const { rows } = matchStatements([stmt('paypal:EUR', [old, fresh])], ctx({
    existing: [{ id: 8, account_id: 5, date: '2026-12-08', amount: -1.5 }],
    known: new Map([[old.id, { accountName: 'PayPal', txId: null, deleted: false }]]),
  }));
  assert.deepEqual(rows.map((r) => [r.status, r.include]), [['gone', false], ['dup', false]]);
});

test('a deleted refund is not taken as the other side of a transfer', () => {
  const charge = row({ date: '2026-11-30', amount: -50, payee: 'Shop', kind: 'refund_pair', pairId: 'p' });
  const refund = row({ date: '2026-11-30', amount: 50, payee: 'Shop', kind: 'refund_pair', pairId: 'p' });
  const out = row({ date: '2026-11-30', amount: -50, payee: 'Transfer', kind: 'transfer_hint' });
  const { rows } = matchStatements([stmt('sabadell:X', [charge, refund]), stmt('revolut:Pro:EUR', [out])],
    ctx({ accountMap: { 'sabadell:X': 'Sabadell EUR' }, known: new Map([charge, refund, out].map((r) => [r.id, { accountName: '', txId: null, deleted: true }])) }));
  assert.deepEqual(rows.map((r) => r.status), ['gone', 'gone', 'gone']);
});

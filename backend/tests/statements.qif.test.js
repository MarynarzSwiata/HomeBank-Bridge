import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQif } from '../services/statements/qif.js';

const accounts = [{ id: 2, name: 'Revolut EUR' }, { id: 3, name: 'Revolut PRO EUR' }];
const categories = [{ id: 1, name: '2. Zakupy', parent_id: null }, { id: 2, name: 'Spożywcze', parent_id: 1 }, { id: 3, name: 'Inne', parent_id: null }];

test('one block per account, transfers on the outgoing side only, incoming side and excluded rows skipped', () => {
  const rows = [
    { accountId: 3, date: '2026-11-30', amount: -126.6, payee: 'To EUR Personal', memo: '', status: 'transfer', transferAccountId: 2, include: true },
    { accountId: 2, date: '2026-11-30', amount: 126.6, payee: 'To EUR Personal', memo: '', status: 'transfer_in', include: true },
    { accountId: 3, date: '2026-11-02', amount: -24.8, payee: 'Mercadona', memo: 'line1\nline2 ^x', categoryId: 2, status: 'new', include: true },
    { accountId: 2, date: '2026-11-03', amount: 10, payee: 'Anna', memo: '', categoryId: 3, status: 'new', include: true },
    { accountId: 2, date: '2026-11-04', amount: -1, payee: 'Skip', memo: '', categoryId: null, status: 'dup', include: false },
  ];
  assert.equal(buildQif(rows, accounts, categories), [
    '!Account', 'NRevolut PRO EUR', 'TBank', '^', '!Type:Bank',
    'D02/11/2026', 'T-24.80', 'PMercadona', 'Mline1 line2 x', 'L2. Zakupy:Spożywcze', '^',
    'D30/11/2026', 'T-126.60', 'PTo EUR Personal', 'L[Revolut EUR]', '^',
    '!Account', 'NRevolut EUR', 'TBank', '^', '!Type:Bank',
    'D03/11/2026', 'T10.00', 'PAnna', 'LInne', '^', '',
  ].join('\n'));
});

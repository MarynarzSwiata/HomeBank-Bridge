import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import { parseCsv } from '../services/statements/csv.js';
import { parseStatement, parseAmount } from '../services/statements/parsers.js';

const fx = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

test('parseCsv handles quoted commas, escaped quotes and CRLF', () => {
  assert.deepEqual(parseCsv('a,"b,c","d ""x"""\r\n1,2,3\r\n'), [['a', 'b,c', 'd "x"'], ['1', '2', '3']]);
});

test('parseAmount reads dot, comma and thousands separators', () => {
  assert.equal(parseAmount('-46.49'), -46.49);
  assert.equal(parseAmount('1.234,56'), 1234.56);
  assert.equal(parseAmount('-2,500.00'), -2500);
  assert.equal(parseAmount('12,5'), 12.5);
  assert.equal(parseAmount(76664.38), 76664.38);
});

test('Revolut: completed rows only, start date, fee deducted, kinds', () => {
  const s = parseStatement('account-statement.csv', fx('revolut-pro-eur.csv'));
  assert.equal(s.format, 'revolut');
  assert.equal(s.accountKey, 'revolut:Pro:EUR');
  assert.equal(s.currency, 'EUR');
  assert.equal(s.rows.length, 6);
  assert.equal(s.closingBalance, 177.97);
  assert.equal(s.periodFrom, '2026-10-31');
  assert.equal(s.periodTo, '2026-11-30');
  const hotel = s.rows.find((r) => r.rawPayee.startsWith('Example Hotel'));
  assert.equal(hotel.date, '2026-10-31');
  const pizza = s.rows.find((r) => r.rawPayee === 'Grupo Ejemplo, Pizza');
  assert.equal(pizza.amount, -46.99);
  const fx1 = s.rows.find((r) => r.rawPayee === 'Wymiana na EUR');
  assert.equal(fx1.kind, 'exchange');
  assert.equal(fx1.ts, '2026-11-09 15:37:03');
  assert.equal(s.rows.find((r) => r.rawPayee === 'To EUR Pro').kind, 'transfer_hint');
  assert.equal(s.rows.find((r) => r.rawPayee === 'To Jan Testowy').kind, 'transfer_hint');
  assert.equal(s.rows.find((r) => r.rawPayee === 'Cashback z Pro').kind, 'normal');
  assert.ok(s.rows.every((r) => r.id && r.currency === 'EUR'));
});

test('Revolut: rows get stable ids across parses', () => {
  const a = parseStatement('x.csv', fx('revolut-pro-eur.csv'));
  const b = parseStatement('y.csv', fx('revolut-pro-eur.csv'));
  assert.deepEqual(a.rows.map((r) => r.id), b.rows.map((r) => r.id));
  assert.equal(new Set(a.rows.map((r) => r.id)).size, a.rows.length);
});

function sabadellXls() {
  const aoa = [
    ['Transactions query'], ['02/12/2026 11:17:16'], [],
    ['Account: ', 'ES00 0000 0000 0000 0000 0000'], ['Currency: ', 'EUR'], ['Holder:', 'TEST*HOLDER'],
    ['Selection:', 'From 13/11/2026 to 02/12/2026'], [],
    ['Operation date', 'Item', 'Value date', 'Amount', 'Balance', 'Reference 1', 'Reference 2'],
    ['02/12/2026', 'TRANSFER A Comunidad Ejemplo 1', '02/12/2026', -19, 1000, '', ''],
    ['01/12/2026', 'PURCHASE WITH CARD 4000XXXXXXXX0001 MERCADONA CENTRO-CIUDAD', '04/12/2026', -24.8, 1019, '', '4000__1011'],
    ['30/11/2026', 'ANNUL PRUCHASE WITH CARD 4000XXXXXXXX0002 KFC-Pueblo', '03/12/2026', 15.34, 1043.8, '', ''],
    ['30/11/2026', 'PURCHASE WITH CARD 4000XXXXXXXX0002 KFC-Pueblo', '03/12/2026', -15.34, 1028.46, '', ''],
    ['30/11/2026', 'TRANSFER PAYMENT FROM Jan Testowy', '30/11/2026', 2500, 1043.8, '', ''],
    ['30/11/2026', 'ANNUL PRUCHASE WITH CARD 4000XXXXXXXX0002 25.11 H M-Ciudad ES', '28/11/2026', 52.5, -1456.2, '', ''],
    ['28/11/2026', 'RETURN TAR.4000XXXXXXXX0002 17.11 Zara.com-Ciudad', '28/11/2026', 15.99, -1492.71, '', ''],
    ['28/11/2026', 'PURCHASE WITH CARD 4000XXXXXXXX0001 WWW.AMAZON-LUXEMBOURG', '28/11/2026', -7.58, -1508.7, '', ''],
    ['27/11/2026', 'SALARY PAYMENT ACME SL', '27/11/2026', 1905.75, -1508.7, '', ''],
    ['27/11/2026', 'DIRECT DEBIT EXAMPLE TELECOM SA', '27/11/2026', -42.55, -3414.45, '', ''],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Hoja1');
  return XLSX.write(wb, { type: 'buffer', bookType: 'biff8' });
}

test('Sabadell XLS: account, balance, cleaned payees, refund pair', () => {
  const s = parseStatement('02122026_1462.xls', sabadellXls());
  assert.equal(s.format, 'sabadell');
  assert.equal(s.accountKey, 'sabadell:ES0000000000000000000000');
  assert.equal(s.currency, 'EUR');
  assert.equal(s.closingBalance, 1000);
  assert.equal(s.periodFrom, '2026-11-27');
  assert.equal(s.periodTo, '2026-12-02');
  assert.equal(s.rows.length, 10);
  assert.equal(s.rows.find((r) => r.rawPayee.startsWith('RETURN')).payee, 'Zara.com');
  assert.equal(s.rows.find((r) => r.rawPayee.includes('AMAZON')).payee, 'AMAZON');
  const p = (raw) => s.rows.find((r) => r.rawPayee === raw);
  assert.equal(p('PURCHASE WITH CARD 4000XXXXXXXX0001 MERCADONA CENTRO-CIUDAD').payee, 'MERCADONA CENTRO');
  assert.equal(p('PURCHASE WITH CARD 4000XXXXXXXX0001 MERCADONA CENTRO-CIUDAD').date, '2026-12-01');
  assert.equal(p('SALARY PAYMENT ACME SL').payee, 'ACME SL');
  assert.equal(p('DIRECT DEBIT EXAMPLE TELECOM SA').payee, 'EXAMPLE TELECOM SA');
  assert.equal(p('TRANSFER PAYMENT FROM Jan Testowy').payee, 'Jan Testowy');
  assert.equal(p('TRANSFER PAYMENT FROM Jan Testowy').kind, 'transfer_hint');
  assert.equal(p('TRANSFER A Comunidad Ejemplo 1').payee, 'Comunidad Ejemplo 1');
  const annul = p('ANNUL PRUCHASE WITH CARD 4000XXXXXXXX0002 KFC-Pueblo');
  const buy = p('PURCHASE WITH CARD 4000XXXXXXXX0002 KFC-Pueblo');
  assert.equal(annul.kind, 'refund_pair');
  assert.equal(buy.kind, 'refund_pair');
  assert.equal(annul.pairId, buy.pairId);
  const hm = p('ANNUL PRUCHASE WITH CARD 4000XXXXXXXX0002 25.11 H M-Ciudad ES');
  assert.equal(hm.kind, 'normal');
  assert.equal(hm.payee, 'H M');
});

test('Sabadell: two identical purchases and refunds make two separate pairs', () => {
  const card = 'WITH CARD 4000XXXXXXXX0002 SHOP-Pueblo';
  const aoa = [['Account: ', 'ES00 0000'], ['Currency: ', 'EUR'], ['Operation date', 'Item', 'Value date', 'Amount', 'Balance'],
    ['02/12/2026', `ANNUL PRUCHASE ${card}`, '', 20, 100], ['02/12/2026', `ANNUL PRUCHASE ${card}`, '', 20, 80],
    ['01/12/2026', `PURCHASE ${card}`, '', -20, 60], ['01/12/2026', `PURCHASE ${card}`, '', -20, 80]];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Hoja1');
  const s = parseStatement('x.xls', XLSX.write(wb, { type: 'buffer', bookType: 'biff8' }));
  assert.ok(s.rows.every((r) => r.kind === 'refund_pair'));
  assert.equal(new Set(s.rows.map((r) => r.pairId)).size, 2);
});

test('PayPal: holds skipped, net amounts, foreign payment merged with conversion', () => {
  const s = parseStatement('PAYPAL.CSV', fx('paypal.csv'));
  assert.equal(s.format, 'paypal');
  assert.equal(s.accountKey, 'paypal:EUR');
  assert.equal(s.closingBalance, 57.36);
  assert.equal(s.rows.length, 3);
  const [anna, k4g, verifone] = s.rows;
  assert.equal(anna.payee, 'Anna Example');
  assert.equal(anna.amount, 10.37);
  assert.equal(k4g.payee, 'K4G LTD');
  assert.equal(k4g.amount, -21.7);
  assert.equal(k4g.memo, '23,29 USD');
  assert.equal(k4g.date, '2026-11-05');
  assert.equal(verifone.amount, -67.75);
  assert.equal(verifone.date, '2026-11-29');
});

test('unknown file is rejected with a clear message', () => {
  assert.throws(() => parseStatement('x.csv', Buffer.from('foo,bar\n1,2\n')), /Unrecognised statement format/);
});

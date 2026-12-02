import db from '../db/index.js';
import { buildQif } from './statements/qif.js';

const escapeCSV = (val) => {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (s.includes(';') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
};

/** One HomeBank CSV row: Date;Payment;Number;Payee;Memo;Amount;Category;Tags */
export function formatCsvRow(t, { dateFormat = 'DD-MM-YYYY', decimalSeparator = ',' } = {}) {
  let dateFormatted = t.date || '';
  if (t.date && t.date.includes('-')) {
    const [y, m, d] = t.date.substring(0, 10).split('-');
    if (dateFormat === 'MM-DD-YYYY') dateFormatted = `${m}-${d}-${y}`;
    else if (dateFormat === 'YYYY-MM-DD') dateFormatted = `${y}-${m}-${d}`;
    else dateFormatted = `${d}-${m}-${y}`;
  }
  const amountVal = (t.amount || 0).toFixed(2).replace('.', decimalSeparator);
  const fullCategory = t.parent_category_name ? `${t.parent_category_name}:${t.category_name}` : (t.category_name || '');
  return [dateFormatted, t.payment_type || 0, '', escapeCSV(t.payee), escapeCSV(t.memo), amountVal,
    escapeCSV(fullCategory), escapeCSV(t.tags || '')].join(';');
}

/** Transactions linked to an export log entry; other_account_id is set only when the transfer's other side is in the same entry. */
function logTransactions(logId) {
  return db.all(`
    SELECT t.id, t.account_id, a.name AS account_name, t.date, t.payee, t.memo, t.amount, t.payment_type, t.tags,
      t.category_id, c.name AS category_name, pc.name AS parent_category_name, o.account_id AS other_account_id,
      o.amount AS other_amount
    FROM transactions t
    JOIN accounts a ON t.account_id = a.id
    LEFT JOIN categories c ON t.category_id = c.id
    LEFT JOIN categories pc ON c.parent_id = pc.id
    LEFT JOIN transactions o ON t.transfer_id IS NOT NULL AND o.transfer_id = t.transfer_id AND o.id <> t.id
      AND o.export_log_id = t.export_log_id
    WHERE t.export_log_id = ?
    ORDER BY a.name ASC, a.id ASC, t.date DESC, t.id DESC`, logId);
}

export const originalFormat = (filename) => (/\.qif$/i.test(filename) ? 'qif' : 'csv');
const baseName = (filename) => filename.replace(/\.(qif|csv)$/i, '');
const safeName = (s) => s.replace(/[/\\?%*:|"<>]/g, '-');

/**
 * Files to download for an export history entry: the stored file in its own format, otherwise generated
 * from the linked transactions (QIF: one file; CSV: one file per account, as HomeBank imports CSV into one account).
 */
export async function buildLogFiles(log, format, opts = {}) {
  // Entries from before migration 002 have no stored file: generate those like the other format.
  if (format === originalFormat(log.filename) && log.csv_content != null) return [{ filename: log.filename, content: log.csv_content }];
  const rows = await logTransactions(log.id);
  if (!rows.length) return [];

  if (format === 'qif') {
    // A transfer is written once, on the outgoing side, only when both sides are in this entry (CL-133 decision);
    // a lone side stays a plain row, as in the CSV, or HomeBank would create the other side again.
    const qifRows = rows.map((t) => {
      // Sides with the same sign (bad data, zero amounts) cannot be told apart: keep both as plain rows.
      const paired = t.other_account_id != null && t.amount * t.other_amount < 0;
      return {
        include: true, accountId: t.account_id, date: t.date.substring(0, 10), amount: t.amount, payee: t.payee,
        memo: t.memo, categoryId: t.category_id,
        status: !paired ? 'new' : t.amount < 0 ? 'transfer' : 'transfer_in', transferAccountId: t.other_account_id,
      };
    });
    const accounts = await db.all('SELECT id, name FROM accounts');
    const categories = await db.all('SELECT id, name, parent_id FROM categories');
    return [{ filename: `${baseName(log.filename)}.qif`, content: buildQif(qifRows, accounts, categories) }];
  }

  const byAccount = new Map();
  for (const t of rows) {
    if (!byAccount.has(t.account_id)) byAccount.set(t.account_id, { name: t.account_name, lines: [] });
    byAccount.get(t.account_id).lines.push(formatCsvRow(t, opts));
  }
  const used = new Set();
  return [...byAccount.values()].map(({ name, lines }) => {
    let filename = `${baseName(log.filename)}-${safeName(name)}.csv`;
    for (let n = 2; used.has(filename); n++) filename = `${baseName(log.filename)}-${safeName(name)}-${n}.csv`;
    used.add(filename);
    return { filename, content: lines.join('\r\n') };
  });
}

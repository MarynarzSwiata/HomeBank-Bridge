import type { StatementRow } from '../../api/services';

const EDITABLE = ['payee', 'memo', 'categoryId', 'include', 'status', 'transferAccountId', 'pairOf'] as const;

/** After a re-parse: keep what the user changed (current vs. the previous suggestion), take the new suggestions for the rest. */
export function keepEdits(suggested: StatementRow[], current: StatementRow[], next: StatementRow[]): StatementRow[] {
  const sug = new Map(suggested.map((r) => [r.id, r]));
  const cur = new Map(current.map((r) => [r.id, r]));
  return next.map((r) => {
    const s = sug.get(r.id);
    const c = cur.get(r.id);
    if (!s || !c) return r;
    return { ...r, ...Object.fromEntries(EDITABLE.filter((k) => c[k] !== s[k]).map((k) => [k, c[k]])) };
  });
}

const TWO_DAYS = 2 * 86400000;

/** Category select: "acc:ID" makes a transfer and hides the matching row of that account, a category id undoes it. */
export function setRowCategory(rows: StatementRow[], row: StatementRow, value: string): StatementRow[] {
  const target = value.startsWith('acc:') ? Number(value.slice(4)) : null;
  const twin = target === null ? undefined : rows.find((r) => r.accountId === target && r.status === 'new' && r.currency === row.currency
    && Math.abs(r.amount + row.amount) < 0.005 && Math.abs(Date.parse(r.date) - Date.parse(row.date)) <= TWO_DAYS);
  return rows.map((r) => {
    if (r.id === row.id) {
      return target === null
        ? { ...r, categoryId: value ? Number(value) : null, transferAccountId: null, status: row.status === 'transfer' ? 'new' : r.status }
        : { ...r, status: 'transfer', transferAccountId: target, categoryId: null };
    }
    if (r === twin) return { ...r, status: 'transfer_in', pairOf: row.id };
    // the previous incoming side of this row's transfer becomes an ordinary row again
    if (r.pairOf === row.id) return { ...r, status: 'new', pairOf: undefined };
    return r;
  });
}

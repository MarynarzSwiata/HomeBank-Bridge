import type { StatementRow } from '../../api/services';

const EDITABLE = ['payee', 'memo', 'categoryId', 'include', 'status', 'transferAccountId', 'pairOf'] as const;

/** Status of a row that is not part of a transfer. */
const plainStatus = (r: StatementRow): StatementRow['status'] => r.warn ?? (r.refundOf ? 'pair' : 'new');
const release = (r: StatementRow): StatementRow => ({ ...r, status: plainStatus(r), pairOf: undefined, include: plainStatus(r) === 'new' });

/** After a re-parse: keep what the user changed (current vs. the previous suggestion), take the new suggestions for the rest. */
export function keepEdits(suggested: StatementRow[], current: StatementRow[], next: StatementRow[]): StatementRow[] {
  const sug = new Map(suggested.map((r) => [r.id, r]));
  const cur = new Map(current.map((r) => [r.id, r]));
  return next.map((r) => {
    const s = sug.get(r.id);
    const c = cur.get(r.id);
    if (!s || !c || r.status === 'saved') return r;
    return { ...r, ...Object.fromEntries(EDITABLE.filter((k) => c[k] !== s[k]).map((k) => [k, c[k]])) };
  });
}

/** Edits kept from before a visit to another tab may point at a category or account deleted there. */
export const dropMissing = (rows: StatementRow[], accountIds: Set<number>, categoryIds: Set<number>): StatementRow[] => rows.map((r) => ({
  ...r,
  categoryId: r.categoryId && categoryIds.has(r.categoryId) ? r.categoryId : null,
  transferAccountId: r.transferAccountId && accountIds.has(r.transferAccountId) ? r.transferAccountId : null,
}));

/** After an account change or a removed file: transfers without a valid other side become ordinary rows again. */
export function releaseOrphans(rows: StatementRow[]): StatementRow[] {
  const outs = rows.map((r) => r.status === 'transfer' && (!r.transferAccountId || r.transferAccountId === r.accountId)
    ? { ...r, status: plainStatus(r), transferAccountId: null } : r);
  const byId = new Map(outs.map((r) => [r.id, r]));
  return outs.map((r) => {
    if (r.status !== 'transfer_in') return r;
    const out = byId.get(r.pairOf ?? '');
    return out?.status === 'transfer' && out.transferAccountId === r.accountId ? { ...r, include: out.include } : release(r);
  });
}

/** Tick or untick a row together with its refund or the other side of its transfer. */
export const toggleRow = (rows: StatementRow[], row: StatementRow): StatementRow[] => rows.map((r) =>
  r.id === row.id || r.id === row.refundOf || (row.status === 'transfer' && r.pairOf === row.id) ? { ...r, include: !row.include } : r);

const TWO_DAYS = 2 * 86400000;

/** The other side of a transfer from `row` to the target account. */
const isOtherSide = (r: StatementRow, row: StatementRow, target: number | null) => r.accountId === target && r.currency === row.currency
  && Math.abs(r.amount + row.amount) < 0.005 && Math.abs(Date.parse(r.date) - Date.parse(row.date)) <= TWO_DAYS;

/** Why saving this row may double an entry: its own warning, or a transfer whose other side already exists. */
export const doubleRisk = (rows: StatementRow[], row: StatementRow): StatementRow['warn'] => {
  if (row.warn || row.status !== 'transfer') return row.warn;
  const incoming = rows.find((r) => r.pairOf === row.id);
  if (incoming) return incoming.warn;
  const others = rows.filter((r) => isOtherSide(r, row, row.transferAccountId));
  if (others.some((r) => r.status === 'dup' || r.status === 'saved')) return 'dup';
  return others.some((r) => r.status === 'gone') ? 'gone' : undefined;
};

/** Category select: "acc:ID" makes a transfer and hides the matching row of that account, a category id undoes it. */
export function setRowCategory(rows: StatementRow[], row: StatementRow, value: string): StatementRow[] {
  const target = value.startsWith('acc:') ? Number(value.slice(4)) : null;
  const otherSide = (status: StatementRow['status']) => rows.find((r) => r.status === status && !r.refundOf && isOtherSide(r, row, target));
  const twin = target === null ? undefined : otherSide('new') ?? otherSide('gone');
  return rows.map((r) => {
    if (r.id === row.id) {
      return target === null
        ? { ...r, categoryId: value ? Number(value) : null, transferAccountId: null, status: row.status === 'transfer' ? plainStatus(r) : r.status }
        : { ...r, status: 'transfer', transferAccountId: target, categoryId: null };
    }
    if (r === twin) return { ...r, status: 'transfer_in', pairOf: row.id, include: row.include };
    // the previous incoming side of this row's transfer becomes an ordinary row again
    if (r.pairOf === row.id) return release(r);
    return r;
  });
}

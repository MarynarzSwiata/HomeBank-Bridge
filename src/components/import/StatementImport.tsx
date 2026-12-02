import React, { useMemo, useRef, useState } from 'react';
import type { Account, Category } from '../../types';
import { statementsService, type StatementFile, type StatementRow, type StatementParseResult } from '../../api/services';

/**
 * Weekly bank statements (Sabadell .xls, Revolut .csv, PayPal .csv) -> review -> QIF for HomeBank desktop.
 * Files stay in the browser; the server only parses them in memory.
 */

interface StatementImportProps {
  accounts: Account[];
  categories: Category[];
  onSaved: () => Promise<void>;
  notify: (message: string, type: 'success' | 'error') => void;
}

type Filter = 'all' | 'needcat' | 'transfers' | 'skipped';

const STATUS: Record<StatementRow['status'], [string, string]> = {
  new: ['New', 'bg-indigo-500/10 text-indigo-400'],
  transfer: ['Transfer', 'bg-violet-500/10 text-violet-400'],
  transfer_in: ['Other side of transfer', 'bg-slate-800 text-slate-500'],
  exchange: ['Exchange', 'bg-violet-500/10 text-violet-400'],
  dup: ['Already in HomeBank', 'bg-slate-800 text-slate-500'],
  older: ['Before last entry', 'bg-slate-800 text-slate-500'],
  pair: ['Charge + refund', 'bg-slate-800 text-slate-500'],
};

const money = (n: number, currency: string) =>
  `${n > 0 ? '+' : ''}${n.toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency === 'EUR' ? '' : ` ${currency}`}`;
const day = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

const flatCategoryOptions = (cats: Category[]) => {
  const out: { id: number; label: string }[] = [];
  const walk = (list: Category[], parent?: string) => list.forEach((c) => {
    const label = parent ? `${parent}:${c.name}` : c.name;
    out.push({ id: c.id, label });
    if (c.children?.length) walk(c.children, label);
  });
  walk(cats);
  return out.sort((a, b) => a.label.localeCompare(b.label, 'pl'));
};

const needsCategory = (r: StatementRow) => r.include && !r.categoryId && r.status !== 'transfer' && r.status !== 'transfer_in';

export const StatementImport: React.FC<StatementImportProps> = ({ accounts, categories, onSaved, notify }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [accountMap, setAccountMap] = useState<Record<string, string>>({});
  const [result, setResult] = useState<StatementParseResult | null>(null);
  const [rows, setRows] = useState<StatementRow[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState<'parse' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const catOptions = useMemo(() => flatCategoryOptions(categories), [categories]);
  const openAccounts = accounts.filter((a) => !a.closed);
  const accountName = (id: number | null) => accounts.find((a) => a.id === id)?.name ?? '—';

  const parse = async (list: File[], map: Record<string, string>) => {
    if (!list.length) return;
    setBusy('parse');
    setError(null);
    try {
      const res = await statementsService.parse(list, map);
      setResult(res);
      setRows(res.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the files');
    } finally {
      setBusy(null);
    }
  };

  const addFiles = (picked: FileList | null) => {
    if (!picked?.length) return;
    const next = [...files.filter((f) => ![...picked].some((p) => p.name === f.name)), ...picked];
    setFiles(next);
    parse(next, accountMap);
    if (inputRef.current) inputRef.current.value = '';
  };

  const reset = () => {
    setFiles([]); setAccountMap({}); setResult(null); setRows([]); setFilter('all'); setError(null);
  };

  const setAccountFor = (file: StatementFile, name: string) => {
    const map = { ...accountMap, [file.accountKey]: name };
    setAccountMap(map);
    parse(files, map);
  };

  const update = (id: string, patch: Partial<StatementRow>) => setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const toggle = (row: StatementRow) => setRows((prev) => prev.map((r) =>
    r.id === row.id || (row.status === 'transfer' && r.pairOf === row.id) ? { ...r, include: !row.include } : r));

  const setCategory = (row: StatementRow, value: string) => setRows((prev) => prev.map((r) => {
    if (value.startsWith('acc:')) {
      if (r.id === row.id) return { ...r, status: 'transfer', transferAccountId: Number(value.slice(4)), categoryId: null };
      return r;
    }
    const categoryId = value ? Number(value) : null;
    if (r.id === row.id) return { ...r, categoryId, transferAccountId: null, status: row.status === 'transfer' ? 'new' : r.status };
    // the hidden incoming side of a transfer becomes an ordinary row again
    if (row.status === 'transfer' && r.pairOf === row.id) return { ...r, status: 'new', pairOf: undefined };
    return r;
  }));

  const visible = rows.filter((r) => filter === 'all' ? true
    : filter === 'needcat' ? needsCategory(r)
    : filter === 'transfers' ? ['transfer', 'transfer_in', 'exchange'].includes(r.status)
    : !r.include);
  const toExport = rows.filter((r) => r.include && r.status !== 'transfer_in');
  const missingCat = rows.filter(needsCategory).length;
  const missingAccount = rows.some((r) => r.include && !r.accountId);

  const save = async () => {
    setBusy('save');
    setError(null);
    try {
      const fullMap = Object.fromEntries((result?.files || []).filter((f) => f.accountName).map((f) => [f.accountKey, f.accountName as string]));
      const res = await statementsService.commit(rows.filter((r) => r.include), fullMap);
      if (res.count) {
        const url = URL.createObjectURL(new Blob([res.qif], { type: 'application/qif' }));
        const a = document.createElement('a');
        a.href = url; a.download = res.filename; a.click();
        URL.revokeObjectURL(url);
      }
      notify(res.count ? `Saved ${res.count} transactions – QIF downloaded` : 'Nothing new to save', 'success');
      reset();
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Saving failed');
    } finally {
      setBusy(null);
    }
  };

  const categorySelect = (r: StatementRow, cls: string) => (
    <select
      aria-label="Category"
      value={r.status === 'transfer' ? `acc:${r.transferAccountId}` : r.categoryId ?? ''}
      onChange={(e) => setCategory(r, e.target.value)}
      disabled={!r.include || r.status === 'transfer_in'}
      className={`${cls} ${needsCategory(r) ? 'border-amber-500 text-amber-400' : 'border-slate-800 text-slate-100'}`}
    >
      <option value="">Choose category…</option>
      <optgroup label="Transfer to account">
        {openAccounts.filter((a) => a.id !== r.accountId).map((a) => <option key={a.id} value={`acc:${a.id}`}>[{a.name}]</option>)}
      </optgroup>
      <optgroup label="Categories">
        {catOptions.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
      </optgroup>
    </select>
  );

  const field = 'w-full h-9 bg-slate-950 border border-slate-800 rounded-lg px-2.5 text-sm text-slate-100 disabled:opacity-60';
  const chip = (id: Filter, label: string, count: number, warn = false) => (
    <button
      key={id}
      onClick={() => setFilter(id)}
      aria-pressed={filter === id}
      className={`h-10 px-4 rounded-xl text-sm font-semibold border ${filter === id ? 'bg-indigo-600 border-indigo-600 text-white'
        : warn && count ? 'bg-slate-900 border-amber-500 text-amber-400' : 'bg-slate-900 border-slate-800 text-slate-300'}`}
    >
      {label} {count}
    </button>
  );

  return (
    <div className="space-y-5 pb-4">
      <div>
        <h2 className="text-2xl font-semibold text-slate-100">Import statements</h2>
        <p className="text-sm text-slate-400 mt-1">Bank files → check → QIF for HomeBank</p>
      </div>

      <div className="bg-slate-900 p-4 md:p-5 rounded-xl border border-slate-800 space-y-3">
        <label
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
          className={`block border-2 border-dashed rounded-xl p-4 text-center text-sm text-slate-400 cursor-pointer ${dragging ? 'border-indigo-500' : 'border-slate-700'}`}
        >
          <input ref={inputRef} type="file" multiple accept=".csv,.xls,.xlsx" className="sr-only" onChange={(e) => addFiles(e.target.files)} disabled={!!busy} />
          Drop statement files here or <span className="text-indigo-400 font-semibold">choose files</span>
          <span className="block text-xs mt-1">Sabadell .xls · Revolut .csv · PayPal .csv</span>
        </label>

        {busy === 'parse' && <p className="text-sm text-slate-400">Reading files…</p>}
        {error && <p role="alert" className="text-sm font-bold text-rose-400">{error}</p>}
        {result?.errors.map((e) => <p key={e.filename} role="alert" className="text-sm text-rose-400">{e.filename}: {e.error}</p>)}

        {result?.files.map((f) => (
          <div key={f.filename} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 border-t border-slate-800 text-sm">
            <span className="flex-[1_1_200px] min-w-0 truncate text-slate-400">{f.filename}</span>
            {f.accountId ? <b className="flex-[0_0_150px] text-slate-100">{f.accountName}</b> : (
              <select aria-label={`Account for ${f.filename}`} value="" onChange={(e) => setAccountFor(f, e.target.value)}
                className={`${field} flex-[0_0_180px] w-auto border-amber-500`}>
                <option value="">Choose account…</option>
                {openAccounts.map((a) => <option key={a.id} value={a.name}>{a.name}</option>)}
              </select>
            )}
            <span className="flex-[0_0_100px] text-slate-400">{f.periodFrom && day(f.periodFrom)}–{f.periodTo && day(f.periodTo)}</span>
            <span className="flex-[0_0_90px] text-slate-300">{f.count} / {f.newCount} new</span>
            {f.balanceDiff === null ? <span className="text-slate-500">balance not checked</span>
              : f.balanceDiff === 0 ? <span className="text-emerald-400 whitespace-nowrap">✓ balance {money(f.closingBalance ?? 0, f.currency).replace('+', '')}</span>
              : <span className="text-amber-400 whitespace-nowrap">balance differs by {money(f.balanceDiff, f.currency)}</span>}
          </div>
        ))}
      </div>

      {rows.length > 0 && (
        <>
          <div className="flex flex-wrap gap-2">
            {chip('all', 'All', rows.length)}
            {chip('needcat', 'Pick category', missingCat, true)}
            {chip('transfers', 'Transfers', rows.filter((r) => ['transfer', 'transfer_in', 'exchange'].includes(r.status)).length)}
            {chip('skipped', 'Skipped', rows.filter((r) => !r.include).length)}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block bg-slate-900 rounded-xl border border-slate-800 px-4 py-2 overflow-x-auto">
            <table className="w-full text-sm table-fixed min-w-[1000px]">
              <colgroup>
                <col className="w-9" /><col className="w-14" /><col className="w-32" /><col className="w-44" />
                <col className="w-56" /><col className="w-40" /><col className="w-28" /><col className="w-40" />
              </colgroup>
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th /><th className="p-2">Date</th><th className="p-2">Account</th><th className="p-2">Payee</th>
                  <th className="p-2">Category</th><th className="p-2">Note</th><th className="p-2 text-right">Amount</th><th className="p-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.id} className={`border-t border-slate-800 ${r.include ? '' : 'opacity-50'}`}>
                    <td className="p-2"><input type="checkbox" aria-label="Export this row" checked={r.include} disabled={r.status === 'transfer_in'} onChange={() => toggle(r)} className="w-4 h-4" /></td>
                    <td className="p-2 whitespace-nowrap text-slate-200">{day(r.date)}</td>
                    <td className="p-2 truncate text-slate-200">{accountName(r.accountId)}</td>
                    <td className="p-2"><input aria-label="Payee" title={r.bankPayee} value={r.payee} onChange={(e) => update(r.id, { payee: e.target.value })} className={field} /></td>
                    <td className="p-2">{categorySelect(r, field)}</td>
                    <td className="p-2"><input aria-label="Note" placeholder="Note" value={r.memo} onChange={(e) => update(r.id, { memo: e.target.value })} className={field} /></td>
                    <td className={`p-2 text-right tabular-nums whitespace-nowrap ${r.amount > 0 ? 'text-emerald-400' : 'text-slate-100'}`}>{money(r.amount, r.currency)}</td>
                    <td className="p-2"><span className={`px-2.5 py-1 rounded-full text-xs whitespace-nowrap ${needsCategory(r) ? 'bg-amber-500/10 text-amber-400' : STATUS[r.status][1]}`}>{needsCategory(r) ? 'Pick category' : STATUS[r.status][0]}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-2.5">
            {visible.map((r) => (
              <div key={r.id} className={`bg-slate-900 border border-slate-800 rounded-xl p-3 space-y-2 ${r.include ? '' : 'opacity-50'}`}>
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs text-slate-400">
                    <input type="checkbox" checked={r.include} disabled={r.status === 'transfer_in'} onChange={() => toggle(r)} className="w-4 h-4" />
                    {day(r.date)} · {accountName(r.accountId)}
                  </label>
                  <b className={`tabular-nums whitespace-nowrap ${r.amount > 0 ? 'text-emerald-400' : 'text-slate-100'}`}>{money(r.amount, r.currency)}</b>
                </div>
                <input aria-label="Payee" value={r.payee} onChange={(e) => update(r.id, { payee: e.target.value })} className={`${field} h-10`} />
                {categorySelect(r, `${field} h-10`)}
                <input aria-label="Note" placeholder="Note" value={r.memo} onChange={(e) => update(r.id, { memo: e.target.value })} className={`${field} h-10`} />
                <span className={`inline-block px-2.5 py-1 rounded-full text-xs ${needsCategory(r) ? 'bg-amber-500/10 text-amber-400' : STATUS[r.status][1]}`}>{needsCategory(r) ? 'Pick category' : STATUS[r.status][0]}</span>
              </div>
            ))}
          </div>

          <div className="sticky bottom-2 md:bottom-0 z-20 bg-slate-900 border border-slate-800 rounded-xl p-3 flex flex-wrap gap-3 items-center justify-between shadow-lg">
            <span className="text-sm text-slate-200">
              <b>{toExport.length} to export</b>
              {missingCat > 0 && <span className="text-amber-400"> · {missingCat} need a category</span>}
              {missingAccount && <span className="text-amber-400"> · choose an account for every file</span>}
            </span>
            <span className="flex gap-2">
              <button onClick={reset} disabled={!!busy} className="h-10 px-4 rounded-xl bg-slate-800 text-slate-200 text-sm font-semibold">Discard</button>
              <button onClick={save} disabled={!!busy || missingCat > 0 || missingAccount || !toExport.length}
                className="h-10 px-4 rounded-xl bg-indigo-600 text-white text-sm font-semibold disabled:opacity-40">
                {busy === 'save' ? 'Saving…' : 'Save and download QIF'}
              </button>
            </span>
          </div>
        </>
      )}
    </div>
  );
};

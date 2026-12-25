import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Account, Category } from '../../types';
import { statementsService, type StatementFile, type StatementRow, type StatementParseResult } from '../../api/services';
import { ConfirmModal } from '../common';
import { doubleRisk, dropMissing, keepEdits, releaseOrphans, setRowCategory, toggleRow } from './statementRows';

/**
 * Weekly bank statements (Sabadell .xls, Revolut .csv, PayPal .csv) -> review -> QIF for HomeBank desktop.
 * Files stay in the browser; the server only parses them in memory.
 */

interface StatementImportProps {
  /** false while another tab is shown; the review is kept */
  active: boolean;
  accounts: Account[];
  categories: Category[];
  onSaved: () => Promise<void>;
  notify: (message: string, type: 'success' | 'error') => void;
}

type Filter = 'all' | 'needcat' | 'transfers' | 'skipped';

const STATUS: Record<StatementRow['status'], [string, string]> = {
  new: ['New', 'bg-indigo-500/10 text-indigo-400'],
  transfer: ['Transfer', 'bg-violet-500/10 text-violet-400'],
  transfer_in: ['Other side of transfer', 'bg-slate-800 text-slate-400'],
  exchange: ['Exchange', 'bg-violet-500/10 text-violet-400'],
  saved: ['Already saved', 'bg-slate-800 text-slate-400'],
  gone: ['Exported before', 'bg-slate-800 text-slate-400'],
  dup: ['Possible duplicate', 'bg-slate-800 text-slate-400'],
  older: ['Before last entry', 'bg-slate-800 text-slate-400'],
  pair: ['Charge + refund', 'bg-slate-800 text-slate-400'],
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
const locked = (r: StatementRow) => r.status === 'saved' || r.status === 'transfer_in';
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const StatusPill = ({ r, risk }: { r: StatementRow; risk: StatementRow['warn'] }) => {
  const [label, tone] = risk && r.include ? ['Will be added again', 'bg-amber-500/10 text-amber-400']
    : needsCategory(r) ? ['Pick category', 'bg-amber-500/10 text-amber-400']
    : STATUS[r.warn ?? r.status];
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span className={`px-2.5 py-1 rounded-full whitespace-nowrap ${tone}`}>{label}</span>
      {r.warn === 'gone' && !r.include && <span className="text-slate-400">not in Bridge</span>}
    </span>
  );
};

/** Payee input with the bank's own text under it, when that differs or does not fit in the field. */
const PayeeField = ({ r, className, onChange }: { r: StatementRow; className: string; onChange: (payee: string) => void }) => {
  const ref = useRef<HTMLInputElement>(null);
  const [clipped, setClipped] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setClipped(el.scrollWidth > el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, [r.payee]);
  return (
    <>
      <input ref={ref} aria-label="Payee" value={r.payee} disabled={!r.include} onChange={(e) => onChange(e.target.value)} className={className} />
      {r.bankPayee && (clipped || r.bankPayee.toLowerCase() !== r.payee.toLowerCase()) && <p className="mt-1 text-xs text-slate-400 break-words">Bank: {r.bankPayee}</p>}
    </>
  );
};

export const StatementImport: React.FC<StatementImportProps> = ({ active, accounts, categories, onSaved, notify }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [accountMap, setAccountMap] = useState<Record<string, string>>({});
  const [result, setResult] = useState<StatementParseResult | null>(null);
  const [rows, setRows] = useState<StatementRow[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState<'parse' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: 'discard' | 'save' } | { kind: 'transfers'; count: number } | { kind: 'remove'; filename: string } | null>(null);

  const catOptions = useMemo(() => flatCategoryOptions(categories), [categories]);
  const openAccounts = accounts.filter((a) => !a.closed);
  const accountName = (id: number | null) => accounts.find((a) => a.id === id)?.name ?? '—';

  const parse = async (list: File[], map: Record<string, string>) => {
    if (!list.length) return;
    setBusy('parse');
    setError(null);
    try {
      const res = await statementsService.parse(list, map);
      const suggested = result?.rows ?? [];
      setFiles(list);
      setAccountMap(map);
      setResult(res);
      setRows((prev) => releaseOrphans(dropMissing(keepEdits(suggested, prev, res.rows),
        new Set(accounts.map((a) => a.id)), new Set(catOptions.map((c) => c.id)))));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the files');
    } finally {
      setBusy(null);
    }
  };

  const addFiles = (picked: FileList | null) => {
    if (busy || !picked?.length) return;
    parse([...files.filter((f) => ![...picked].some((p) => p.name === f.name)), ...picked], accountMap);
    if (inputRef.current) inputRef.current.value = '';
  };

  // Transactions may have changed while another tab was open
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) {
      setConfirm(null); // asked while hidden: the refreshed rows decide again
      if (!busy) parse(files, accountMap);
    }
    wasActive.current = active;
  }, [active]);

  const reset = () => {
    setFiles([]); setAccountMap({}); setResult(null); setRows([]); setFilter('all'); setError(null);
  };

  const setAccountFor = (file: StatementFile, name: string) => parse(files, { ...accountMap, [file.accountKey]: name });

  const removeFile = (filename: string) => {
    const rest = files.filter((f) => f.name !== filename);
    if (rest.length) parse(rest, accountMap);
    else reset();
  };

  const update = (id: string, patch: Partial<StatementRow>) => setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const toggle = (row: StatementRow) => setRows((prev) => toggleRow(prev, row));

  const setCategory = (row: StatementRow, value: string) => setRows((prev) => setRowCategory(prev, row, value));

  const visible = rows.filter((r) => filter === 'all' ? true
    : filter === 'needcat' ? needsCategory(r)
    : filter === 'transfers' ? ['transfer', 'transfer_in', 'exchange'].includes(r.status)
    : !r.include);
  const toExport = rows.filter((r) => r.include && r.status !== 'transfer_in');
  const duplicates = toExport.filter((r) => doubleRisk(rows, r) === 'dup').length;
  const exportedBefore = toExport.filter((r) => doubleRisk(rows, r) === 'gone').length;
  const missingCat = rows.filter(needsCategory).length;
  const missingAccount = rows.some((r) => r.include && !r.accountId);

  const save = async (confirmed = false) => {
    setBusy('save');
    setError(null);
    try {
      const fullMap = Object.fromEntries((result?.files || []).filter((f) => f.accountName).map((f) => [f.accountKey, f.accountName as string]));
      const res = await statementsService.commit(rows.filter((r) => r.include).map((r) => ({ ...r, warn: doubleRisk(rows, r) })), fullMap, confirmed);
      if (res.needsConfirm) return setConfirm({ kind: 'transfers', count: res.needsConfirm });
      if (res.count) {
        const url = URL.createObjectURL(new Blob([res.qif], { type: 'application/qif' }));
        const a = document.createElement('a');
        a.href = url; a.download = res.filename; a.click();
        URL.revokeObjectURL(url);
      }
      const skipped = toExport.length - res.count;
      notify(!skipped ? `Saved ${plural(res.count, 'transaction', 'transactions')} – QIF downloaded`
        : res.count ? `Saved ${res.count} of ${toExport.length} – ${skipped} already saved earlier. QIF downloaded`
        : `Nothing saved – all ${toExport.length} already saved earlier`, skipped ? 'error' : 'success');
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
      disabled={!r.include || locked(r)}
      className={`${cls} ${needsCategory(r) ? '!border-amber-500 !text-amber-400' : ''}`}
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

  const removeButton = (filename: string, onClick: () => void) => (
    <button type="button" aria-label={`Remove ${filename}`} title="Remove file" disabled={!!busy} onClick={onClick}
      className="shrink-0 w-10 h-10 rounded-lg bg-slate-800 text-slate-200 disabled:opacity-40">✕</button>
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
        {result?.errors.map((e) => (
          <div key={e.filename} className="flex items-center gap-3">
            <p role="alert" className="flex-1 min-w-0 break-words text-sm text-rose-400">{e.filename}: {e.error}</p>
            {removeButton(e.filename, () => removeFile(e.filename))}
          </div>
        ))}

        {result?.files.map((f) => (
          <div key={f.filename} className="py-3 border-t border-slate-800 text-sm space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <b title={f.filename} className="basis-full md:basis-0 md:flex-1 min-w-0 truncate text-slate-100">{f.filename}</b>
              <select aria-label={`Account for ${f.filename}`} value={f.accountName ?? ''} disabled={!!busy} onChange={(e) => setAccountFor(f, e.target.value)}
                className={`h-10 flex-1 md:flex-none md:w-60 min-w-0 bg-slate-950 border rounded-lg px-2.5 text-sm ${f.accountId ? 'border-slate-800 text-slate-100' : 'border-amber-500 text-amber-400'}`}>
                {!f.accountId && <option value="">Choose account…</option>}
                {accounts.filter((a) => !a.closed || a.id === f.accountId).map((a) => <option key={a.id} value={a.name}>{a.name}</option>)}
              </select>
              {removeButton(f.filename, () => setConfirm({ kind: 'remove', filename: f.filename }))}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-400">
              <span>{f.periodFrom && day(f.periodFrom)}–{f.periodTo && day(f.periodTo)}</span>
              <span>{f.newCount} of {f.count} new</span>
              {f.balanceDiff === null ? <span>balance not checked</span>
                : f.balanceDiff === 0 ? <span className="text-emerald-400">✓ balance {money(f.closingBalance ?? 0, f.currency).replace('+', '')}</span>
                : <span className="text-amber-400">balance differs by {money(f.balanceDiff, f.currency)}</span>}
            </div>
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

          {/* Table from 1280 px, cards below */}
          <div className="hidden xl:block bg-slate-900 rounded-xl border border-slate-800 px-4 py-2">
            <table className="w-full text-sm table-fixed">
              <colgroup>
                <col className="w-9" /><col className="w-[7.5rem]" /><col /><col /><col className="w-[6.5rem]" /><col className="w-28" /><col className="w-[10.5rem]" />
              </colgroup>
              <thead>
                <tr className="text-left text-xs text-slate-400">
                  <th /><th className="p-2">Date / Account</th><th className="p-2">Payee</th><th className="p-2">Category</th>
                  <th className="p-2">Note</th><th className="p-2 text-right">Amount</th><th className="p-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.id} className={`border-t border-slate-800 align-top ${r.include ? '' : 'bg-slate-950'}`}>
                    <td className="p-2"><input type="checkbox" aria-label="Export this row" checked={r.include} disabled={locked(r)} onChange={() => toggle(r)} className="w-4 h-4 mt-2.5" /></td>
                    <td className="p-2 pt-3 text-slate-200">{day(r.date)}<span className="block text-xs text-slate-400 break-words">{accountName(r.accountId)}</span></td>
                    <td className="p-2"><PayeeField r={r} onChange={(payee) => update(r.id, { payee })} className={field} /></td>
                    <td className="p-2">{categorySelect(r, field)}</td>
                    <td className="p-2"><input aria-label="Note" placeholder="Note" value={r.memo} disabled={!r.include} onChange={(e) => update(r.id, { memo: e.target.value })} className={field} /></td>
                    <td className={`p-2 pt-3 text-right tabular-nums ${r.amount > 0 ? 'text-emerald-400' : 'text-slate-100'}`}>{money(r.amount, r.currency)}</td>
                    <td className="p-2 pt-3"><StatusPill r={r} risk={doubleRisk(rows, r)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="xl:hidden space-y-2.5">
            {visible.map((r) => (
              <div key={r.id} className={`border border-slate-800 rounded-xl p-3 space-y-2 ${r.include ? 'bg-slate-900' : 'bg-slate-950'}`}>
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs text-slate-400">
                    <input type="checkbox" checked={r.include} disabled={locked(r)} onChange={() => toggle(r)} className="w-4 h-4" />
                    {day(r.date)} · {accountName(r.accountId)}
                  </label>
                  <b className={`tabular-nums whitespace-nowrap ${r.amount > 0 ? 'text-emerald-400' : 'text-slate-100'}`}>{money(r.amount, r.currency)}</b>
                </div>
                <StatusPill r={r} risk={doubleRisk(rows, r)} />
                <div><PayeeField r={r} onChange={(payee) => update(r.id, { payee })} className={`${field} h-10`} /></div>
                {categorySelect(r, `${field} h-10`)}
                <input aria-label="Note" placeholder="Note" value={r.memo} disabled={!r.include} onChange={(e) => update(r.id, { memo: e.target.value })} className={`${field} h-10`} />
              </div>
            ))}
          </div>

          <div className="sticky bottom-2 md:bottom-0 z-20 bg-slate-900 border border-slate-800 rounded-xl p-3 flex flex-wrap gap-3 items-center justify-between shadow-lg">
            <span className="text-sm text-slate-200">
              <b>{toExport.length} to export</b>
              {duplicates > 0 && <span className="text-amber-400"> · {plural(duplicates, 'possible duplicate', 'possible duplicates')}</span>}
              {exportedBefore > 0 && <span className="text-amber-400"> · {exportedBefore} exported before</span>}
              {missingCat > 0 && <span className="text-amber-400"> · {missingCat} need a category</span>}
              {missingAccount && <span className="text-amber-400"> · choose an account for every file</span>}
            </span>
            <span className="flex gap-2">
              <button onClick={() => setConfirm({ kind: 'discard' })} disabled={!!busy} className="h-10 px-4 rounded-xl bg-slate-800 text-slate-200 text-sm font-semibold">Discard</button>
              <button onClick={() => (duplicates + exportedBefore ? setConfirm({ kind: 'save' }) : save())} disabled={!!busy || missingCat > 0 || missingAccount || !toExport.length}
                className="h-10 px-4 rounded-xl bg-indigo-600 text-white text-sm font-semibold disabled:opacity-40">
                {busy === 'save' ? 'Saving…' : 'Save and download QIF'}
              </button>
            </span>
          </div>
        </>
      )}

      <ConfirmModal
        isOpen={active && (confirm?.kind === 'save' || confirm?.kind === 'transfers')}
        title="Add possible duplicates?"
        message={confirm?.kind === 'transfers' ? <p>{plural(confirm.count, 'transfer seems', 'transfers seem')} to be entered already on the other account. If so, the entry will appear twice and the balance will be wrong.</p> : <>
          {duplicates > 0 && <p>{plural(duplicates, 'ticked row', 'ticked rows')} may already be in HomeBank. If so, the entry will appear twice and the balance will be wrong.</p>}
          {exportedBefore > 0 && <p className={duplicates ? 'mt-3' : ''}>{plural(exportedBefore, 'ticked row was', 'ticked rows were')} exported before. Delete the old entry in HomeBank first, otherwise it will appear twice.</p>}
        </>}
        confirmLabel="Save anyway"
        cancelLabel="Go back"
        onConfirm={() => { const confirmed = confirm?.kind === 'transfers'; setConfirm(null); save(confirmed); }}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmModal
        isOpen={confirm?.kind === 'discard'}
        title="Discard this review?"
        message={`All files and your changes to ${plural(rows.length, 'row', 'rows')} will be lost. Nothing has been saved yet.`}
        confirmLabel="Discard"
        cancelLabel="Go back"
        onConfirm={() => { setConfirm(null); reset(); }}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmModal
        isOpen={confirm?.kind === 'remove'}
        title="Remove this file?"
        message={<span className="break-words">{confirm?.kind === 'remove' && confirm.filename} and your changes to its rows will be removed. Other files stay as they are.</span>}
        confirmLabel="Remove"
        cancelLabel="Go back"
        onConfirm={() => { if (confirm?.kind === 'remove') removeFile(confirm.filename); setConfirm(null); }}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
};

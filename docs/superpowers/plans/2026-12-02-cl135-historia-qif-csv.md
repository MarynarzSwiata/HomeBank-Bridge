# CL-135 Export history QIF + CSV Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** every export history entry downloads as QIF and as CSV.
**Architecture:** original format = stored file; other format generated from transactions linked by `export_log_id`.
**Tech Stack:** Express + sqlite (backend, `node --test`), React + TS (frontend).
**Spec:** `docs/superpowers/specs/2026-12-02-cl135-historia-qif-csv-design.md`

## Global Constraints
- CSV row format identical to `POST /transactions/export` (same function).
- Transfers in QIF: both sides linked -> once, outgoing side, `L[other]`; one side linked -> plain row with category.
- Generated CSV: one file per account, `<stored name without extension>-<account>.csv`.
- `format` in {qif, csv}; `dateFormat` in {DD-MM-YYYY, MM-DD-YYYY, YYYY-MM-DD}; `decimalSeparator` in {",", "."}.

## Review Focus
- Entry with no linked transactions asking for the other format -> 404, button hidden (test in Task 2).
- Entry whose stored name already ends in another extension (`.CSV`, `.QIF` uppercase) -> original detected case-insensitively (Task 2).
- Account name with `/` or `:` -> file name sanitised like the grouped export (Task 1).
- Multi-account statement entry -> CSV split per account, no transfer duplicated within one file (Task 1).

---

### Task 1: `backend/services/exportFormats.js`

**Files:** Create `backend/services/exportFormats.js`; Modify `backend/routes/transactions.js` (use `formatCsvRow`, add `decimalSeparator` isIn); Test `backend/tests/exportFormats.test.js`

**Interfaces (produces):**
- `formatCsvRow(t, { dateFormat, decimalSeparator })` -> string (moved, unchanged output)
- `logTransactions(logId)` -> rows `{ id, account_id, account_name, date, payee, memo, amount, payment_type, tags, transfer_id, category_id, category_name, parent_category_name, other_account_id }`
- `buildLogFiles(log, format, opts)` -> `[{ filename, content }]` (empty array when no linked transactions)

- [ ] Test: QIF of a log with expense + both transfer sides has one `!Account` per account, the transfer once with `L[Target]` only under the source account; a log with one transfer side has it as a plain row with `L<category>`.
- [ ] Test: CSV of a two-account log returns two files named `<base>-<account>.csv`, rows equal `formatCsvRow` output.
- [ ] Run, see FAIL; implement; run, see PASS; existing tests still pass; commit.

### Task 2: route `GET /api/export-log/:id/files` + `has_transactions`

**Files:** Modify `backend/routes/export-log.js`; Test `backend/tests/exportLog.route.test.js` (calls the handler through an express app on an ephemeral port)

- [ ] Tests: original format returns stored content and name; other format generated; 404 without linked transactions; 400 on bad `format`/`dateFormat`/`decimalSeparator`; list has `has_transactions`.
- [ ] Implement, PASS, commit.

### Task 3: frontend

**Files:** Modify `src/api/services.ts` (`exportLogService.getFiles`), `src/types/index.ts` (`has_transactions`), `src/components/export/ExportHistoryView.tsx` (QIF/CSV buttons per mockup, `triggerDownload` per file), `App.tsx` (pass `dateFormat`, `decimalSeparator`).

- [ ] `npx tsc --noEmit` clean for touched files; live check on phone 390 px, tablet 768 px, desktop; downloaded files compared to stored/generated content; commit.

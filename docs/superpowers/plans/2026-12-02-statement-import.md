# Statement import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Upload Sabadell/Revolut/PayPal statements in Bridge, review rows, download a QIF of new transactions for HomeBank.
**Architecture:** Pure parsing/matching/QIF modules in `backend/services/statements/`, thin Express routes, one React page.
**Tech Stack:** Node 18+ ESM, Express, sqlite3, SheetJS 0.20.3 (cdn tarball), React 19 + Tailwind, `node:test`.
**Spec:** docs/superpowers/specs/2026-12-02-statement-import-design.md

## Global Constraints
- No new dependency except `xlsx` from https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz.
- Uploaded files never touch disk (multer memoryStorage), max 10 files × 5 MB.
- Cross-currency exchange → two normal rows, category "Transfer środków"; same-currency transfer → one row `L[Target]` on the outgoing side.
- QIF dates DD/MM/YYYY, amounts with dot and 2 decimals, UTF-8.
- UI copy in English (rest of the app is English).

## Review Focus
1. Same statement uploaded twice / overlapping weeks → second time all rows "already" (dup test in match).
2. Amount strings with comma decimals or thousands ("1.234,56", "-2,500.00") → parsed exactly (parser tests).
3. Statement for an unknown account (new IBAN / Revolut product) → file shown with account select, rows not lost.
4. Commit fails midway → nothing written (single DB transaction; test with a failing row).
5. Payee/memo containing newline or "^" → QIF stays valid (qif test strips them).

---

### Task 1: CSV reader + parsers
**Files:** Create `backend/services/statements/csv.js`, `backend/services/statements/parsers.js`, `backend/tests/statements.parsers.test.js`, fixtures `backend/tests/fixtures/` (anonymised samples). Modify `backend/package.json` (script `"test": "node --test tests/"`, dep `xlsx`).
**Produces:** `parseCsv(text) -> string[][]`; `parseStatement(filename, buffer) -> {format, accountKey, currency, periodFrom, periodTo, closingBalance, rows: Row[]}` where `Row = {id, date, amount, currency, rawPayee, payee, memo, ts, kind: 'normal'|'exchange'|'transfer_hint'|'refund_pair', pairId?}`.
- [ ] Tests: Revolut PRO EUR fixture → skips non-ZAKOŃCZONO, `Wymiana na EUR` kind exchange, closingBalance 504.71; Sabadell → accountKey `sabadell:ES1100811462470001466354`, payee "MERCADONA CENTRO" from card line, ANNUL + purchase pair marked refund_pair; PayPal → holds skipped, K4G row amount -21.70 memo "23,29 USD", fee net 10.37.
- [ ] Implement, run `npm test`, commit.

### Task 2: Matching (payee/category/duplicates/transfers)
**Files:** Create `backend/services/statements/match.js`, `backend/tests/statements.match.test.js`.
**Consumes:** Row. **Produces:** `matchRows(files, ctx) -> ReviewRow[]` with `ctx = {accountsByKey, existing: [{account_id,date,amount}], lastDateByAccount, payees, history: Map<normPayee, categoryId>, rules, aliases}`; ReviewRow adds `accountId, categoryId|null, transferAccountId|null, status: 'new'|'dup'|'older'|'pair'|'transfer'|'exchange', include: boolean`.
- [ ] Tests: dup by amount ±3 days; older before last date unticked; Revolut "To EUR Personal" −126.60 + other file +126.60 → one transfer row on outgoing side; USD→EUR exchange → two rows status exchange category "Transfer środków"; category from alias → rule → history.
- [ ] Implement, test, commit.

### Task 3: QIF builder
**Files:** Create `backend/services/statements/qif.js`, `backend/tests/statements.qif.test.js`.
**Produces:** `buildQif(rows, accountsById, categoriesById) -> string`.
- [ ] Test exact output for 2 accounts incl. transfer `L[Revolut EUR]`, memo sanitising.
- [ ] Implement, test, commit.

### Task 4: Migration + routes
**Files:** Create `backend/migrations/011_statement_import.js`, `backend/routes/statements.js`, `backend/tests/statements.routes.test.js` (in-memory db helper if feasible, else service-level `commitRows(db, rows)` test). Modify `backend/server.js` (mount behind requireAuth).
- [ ] `POST /api/statements/parse` → `{files:[{name,format,accountKey,accountId|null,period,count,newCount,closingBalance,balanceDiff}], rows: ReviewRow[]}`; `POST /api/statements/commit {rows, accountMap}` → writes in one transaction, saves aliases + mapping, export_log row with QIF, returns `{qif, filename, count}`.
- [ ] Test commit rollback on bad row; commit, then same parse → all dup.

### Task 5: Page
**Files:** Create `src/components/import/StatementImport.tsx`; modify `src/api/services.ts`, `App.tsx` (tab `statements` after Transactions, mobile More link).
- [ ] Build per approved mockup; live check 390/768/1440 on the preview copy.

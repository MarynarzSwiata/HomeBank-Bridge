# Statement import → QIF for HomeBank (CL-133)

## Why
Every week the owner downloads bank statements (Sabadell XLS, Revolut CSV in Polish, PayPal CSV) and retypes
them into HomeBank desktop. Goal: drop the files into Bridge, check/fix payee, category and note, download one QIF
and import it in HomeBank (File → Import). HomeBank stays the master file; Bridge prepares the import.

Anti-goals: double entries in HomeBank, wrong balances, statements left on the server.

## Decisions (owner)
- Output: QIF with only the new transactions (not a full .xhb).
- Categories suggested automatically (history + rules + learning from corrections).
- Internal transfers paired and written once.
- Web page in Bridge; statement files are never stored (parsed in memory, discarded).
- Bridge remembers what was exported (no duplicates from overlapping statements).
- One-time: replace Bridge data with the current HomeBank .xhb (existing import, automatic backup).
- Mockup approved 2026-12-02 (card CL-133 attachments): page "Import statements", file list with account,
  period, new count, balance check; filter chips; editable table / mobile cards; sticky "Save and download QIF".

## HomeBank QIF facts (read from HomeBank 5.10.4 source)
- Multi-account QIF: `!Account` / `N<name>` / `TBank` / `^`, then `!Type:Bank` transactions. Account matched by name
  (substring), confirmable in the import assistant.
- `L[Account]` = internal transfer; HomeBank creates the other side or links an existing one (±xfer day gap).
  Both sides in one file → duplicates. **Write a transfer only on one side.**
- Different-currency transfer: child amount = xferamount, which QIF cannot carry → 0. **Cross-currency exchanges are
  exported as two normal transactions with category "Transfer środków".**
- `Lparent:child` categories created/matched by name; `P` payee by name; `M` memo; no tags; UTF-8 ok.
- Date order chosen in the assistant; we write DD/MM/YYYY like the owner's existing QIF.
- HomeBank's assistant also flags duplicates (same account, amount, date ± gap).

## Design
Backend (`backend/services/statements/`):
- `csv.js` – small RFC4180 CSV reader (quotes, commas). No dependency.
- `parsers.js` – detect format by header; normalise to rows
  `{source, accountKey, date(YYYY-MM-DD), amount, currency, rawPayee, memo, balance, ts, kind}`.
  - Revolut: only `ZAKOŃCZONO`; amount − fee; date = start date (matches existing HomeBank entries);
    accountKey `revolut:<Produkt>:<Waluta>`; `Wymiana` = exchange; `To EUR …`/`Przelew` own transfers.
  - Sabadell XLS (SheetJS 0.20.3 from cdn.sheetjs.com; npm 0.18.5 has known CVEs): header row "Operation date";
    accountKey `sabadell:<IBAN>`; payee cleanup ("PURCHASE WITH CARD 4000XXXXXXXX0001 MERCADONA X-CITY" → "MERCADONA X");
    "ANNUL PRUCHASE" + matching purchase → pair "charge + refund" (unticked).
  - PayPal: skip holds/reversals; foreign-currency payment + its EUR conversion → one EUR row, memo "9,43 USD";
    amount = Net; accountKey `paypal:EUR`.
- `match.js` – per row: suggested payee (alias table → known payee by normalised contains), category
  (rules → payee default → most frequent historical category for that payee), duplicate status against Bridge
  transactions of the mapped account (amount equal, date ±3 days) else `older` when before the account's last entry,
  else `new`; transfer pairing inside the batch (opposite amount, same currency, ±2 days, own-transfer hint) and
  exchange pairing (same timestamp, different currency).
- `qif.js` – build QIF from accepted rows (one block per account, transfer only on the outgoing side).
- Routes `backend/routes/statements.js` (requireAuth): `POST /api/statements/parse` (multer memory, max 10 files,
  5 MB each) → files summary + rows; `POST /api/statements/commit` (rows edited by the user) → writes transactions via
  transactionWriter in one DB transaction, stores payee aliases + account mapping, saves export_log with QIF,
  returns QIF.
- Migration 011: `statement_accounts(key PK, account_id)`, `payee_aliases(raw PK, payee)`.
- Balance check per file: Bridge balance of the account + new rows = statement closing balance → ✓ or difference.

Frontend: `src/components/import/StatementImport.tsx`, new tab `statements` ("Import statements") after
Transactions in sidebar and in the mobile More page; account select per file when the key is unmapped.

Tests: `node --test backend/tests` (built-in, no framework), fixtures = anonymised copies of the sample statements.

## Left to the builder
Exact payee normalisation heuristics, UI component reuse, error texts.

## Changes after architect review (2026-12-02)
- Every parsed row has a stable fingerprint `id` (hash of source + account key + raw fields). New table
  `statement_rows(row_id PK, account_name, transaction_id, exported_at)`; a row whose id is there → `dup`.
- Rows from HomeBank (no fingerprint) are matched heuristically (same account, amount, date ±3 days), and each existing
  transaction can absorb at most one statement row (two real identical coffees stay two rows).
- Same row twice in one batch (overlapping files) → kept once (by id).
- Mapping and fingerprints store the account **name**, not id, and have no foreign keys: a later "replace with .xhb"
  re-creates accounts with new ids and must not break them.
- Commit re-checks fingerprints server-side and skips known ones (idempotent on double click / second tab).
- Commit sets `transactions.exported = 1, export_log_id` like the existing export flow.
- transactionWriter is called with `{ useDbTransaction: false }` inside one outer BEGIN/COMMIT.
- Balance check uses the Bridge balance on the statement's last date, not today's.
- One-sided transfer: written in Bridge as a full transfer pair, so next week's statement of the other account
  matches it heuristically as `dup`.

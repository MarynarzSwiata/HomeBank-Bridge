# CL-135: Export history - download every entry as QIF and as CSV

## Intent
Patryk imports Bridge exports into HomeBank. Since CL-133 statement imports log a QIF, plain exports log a CSV.
He wants either format from any history entry. Done when each entry has QIF and CSV buttons and both files
import into HomeBank with the same transactions.

## Behaviour (approved mockup, 2026-12-02)
- The "Download" button becomes two buttons, "QIF" and "CSV". Preview and delete stay.
- The entry's original format returns the stored file byte for byte (`export_log.csv_content`).
- The other format is generated from the transactions linked to the entry (`transactions.export_log_id`),
  in their current state (edits since the export show up; deleted ones are missing).
- Entries without linked transactions (category and payee exports, or all transactions deleted) show only
  the original-format button.

## Approaches
1. **Regenerate the other format from linked transactions (chosen).** Uses the data Bridge already keeps,
   reuses `buildQif` (CL-133) and the existing CSV row formatter. Edited transactions show their current state.
2. Convert the stored text (CSV -> QIF, QIF -> CSV). Rejected: the stored CSV's date format and decimal
   separator are not recorded (DD-MM vs MM-DD is ambiguous), category paths would be re-parsed from text.
3. Store both formats at export time. Rejected: does not cover existing entries, doubles storage.

## Design
- Backend service `backend/services/exportFormats.js`:
  - `formatCsvRow(t, { dateFormat, decimalSeparator })` moved out of `routes/transactions.js` (unchanged output),
    used by `POST /transactions/export` and the history download.
  - `logTransactions(logId)`: linked transactions with account, category, parent category, transfer_id and the
    other transfer side's account id.
  - `buildLogQif(rows, accounts, categories)`: maps rows to `buildQif` input. A transfer whose both sides are
    linked is written once on the outgoing side (`L[other account]`, CL-133 decision). A single linked side
    (grouped CSV exports log each account separately) is a plain row with its category, exactly as the CSV has it;
    `L[...]` there would make HomeBank create the other side and duplicate it when both entries are imported.
  - CSV has no account column and HomeBank imports a CSV into one account, so a generated CSV is one file per
    account (same as the grouped transactions export): `<stored name without extension>-<account>.csv`.
- `GET /api/export-log`: adds `has_transactions` (0/1).
- `GET /api/export-log/:id/files?format=qif|csv&dateFormat=&decimalSeparator=` -> `{ files: [{ filename, content }] }`.
  Original format -> the stored file. Other format -> generated; 404 when no linked transactions.
  Original format = extension of `filename` (`.qif` -> qif, else csv). `format`, `dateFormat` and
  `decimalSeparator` (`,` `.`) validated against fixed lists; the same `decimalSeparator` check is added to
  `POST /transactions/export`. The old `/download` route stays unchanged.
- Frontend: `exportLogService.getFiles(id, format, opts)`; `ExportHistoryView` renders the buttons per the mockup,
  saves every returned file with `triggerDownload` (names kept) and gets `dateFormat` / `decimalSeparator` from
  App (same settings as the transactions export).
- Known limit: re-exporting a transaction moves its `export_log_id` to the newer entry, so an older entry's
  generated file no longer has it (same as "current state" above).

## Non-goals
Converting category/payee exports to QIF; changing what gets logged at export time; preview of the other format.

## Builder's calls
Content-Type `text/plain` for QIF; CSV rows ordered like `/transactions/export` (account, date desc).

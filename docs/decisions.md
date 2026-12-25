# Decisions

## 2026-12-02 CL-133: statement import writes QIF of new transactions only
HomeBank desktop stays the master file; Bridge parses Sabadell/Revolut/PayPal statements, saves accepted rows and
returns a QIF with only those rows. Rejected: full .xhb round-trip (overwrites changes made in HomeBank meanwhile),
a separate Python app (would duplicate rules, payees and UI that Bridge already has).

## 2026-12-02 CL-133: SheetJS 0.20.3 from cdn.sheetjs.com
Needed for Sabadell .xls (BIFF8). The npm registry copy (0.18.5) has known CVEs; SheetJS publishes fixes only on its CDN.

## 2026-12-02 CL-133: cross-currency exchange is two normal rows, not a transfer
HomeBank's QIF import creates the other side of a different-currency transfer with amount 0 (xferamount is not in QIF).
Same-currency transfers are written once (L[Account]) on the outgoing side; both sides in one file would duplicate.

## 2026-12-02 CL-133: statement fingerprints and account mapping keyed by account name
`statement_rows` / `statement_accounts` have no foreign keys and store names, so "replace with .xhb" (new account ids)
does not break them.

## 2026-12-25 HBB-1: a statement fingerprint is linked to its transaction, and never deleted with it
`statement_rows.transaction_id` tells "already saved" (locked) from "exported before, not in Bridge" (can be ticked again).
No foreign key and no backfill: rows from before the link are matched by account, amount and date. Rejected: deleting the
fingerprint with the transaction (the next overlapping statement would import the row again without asking).

## 2026-12-25 HBB-1: a row that looks like an existing transaction asks, even when that one came from another statement line
A Revolut file exported in another language has different fingerprints for the same lines, so skipping the question could
double entries. Cost: a second real purchase of the same amount within 3 days has to be ticked by hand.

## 2026-12-25 HBB-1: ConfirmModal is a native <dialog>
The browser handles the focus trap, Escape and focus return. Rejected: hand-written focus handling.

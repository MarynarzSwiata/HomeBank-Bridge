# HBB-1: statement import fixes

Behaviour and mockup approved by the owner on the card (comment "Założenia", 2026-12-25). This file covers the how.

**Intent:** what is ticked is exactly what reaches HomeBank; a double entry only after explicit consent.
**Non-goals:** deleting in HomeBank desktop, storing statements/reviews on the server, Spanish Sabadell export,
repairing rows saved earlier to a wrong account. Import .xhb with replace still keeps the import memory (CL-133).

## Approaches
1. **Link each fingerprint to its transaction (picked).** `statement_rows.transaction_id`, no foreign key; "saved" vs
   "exported before, not in Bridge" is decided at parse time by looking the transaction up.
2. Delete the fingerprint together with the transaction: smaller, but next week's overlapping statement would silently
   import the row again. Rejected on the card.
3. Heuristics only (account + amount + date): no migration, but an edited transaction looks deleted. Rejected.

## Backend
- Migration 012: `ALTER TABLE statement_rows ADD COLUMN transaction_id INTEGER` (NULL for old rows, no backfill).
  `transactions.id` is AUTOINCREMENT, so a deleted id is never reused.
- Match order; every existing transaction is consumed at most once:
  1. fingerprint with a live linked transaction -> `saved`, consumes that transaction;
  2. fingerprint without one -> heuristic on the current, then the saved account, skipping transactions
     linked to another fingerprint: hit -> `saved` (old rows, after .xhb replace), or `dup` when the linked transaction
     was deleted (the look-alike may be another purchase; these lines are matched last), miss -> `gone`;
     without a link (NULL) only a same-day entry is taken here, one up to 3 days away after step 3;
  3. no fingerprint -> heuristic hit -> `dup` (possible duplicate). Kept on purpose even when that transaction belongs to
     another exported row: a Revolut file in another language has other fingerprints for the same lines.
- `warn: 'dup' | 'gone'` stays on the row when the user turns it into a transfer, so the confirmation is not lost.
- `refundOf` links charge and refund both ways. Transfers and exchanges pair within one class (both new or both gone).
- Commit: skips fingerprints with a live transaction; a known fingerprint without one needs a `warn`; charge and
  refund only together (400); a transfer whose other side was saved meanwhile is rejected (400). Commits run one after another. Fingerprint upsert refreshes the link. The incoming
  side of a transfer is linked to its own transaction and account.
- A transfer without its other side among the rows, while an opposite entry exists on the target account (2 days), returns
  `{ needsConfirm: n }` and saves nothing until called with `confirmed`.
- `DELETE /transactions/:id` removes both sides of a transfer in one statement.
- Reset also clears the three statement tables. Import .xhb with replace unlinks the transactions it recreates.
- Revolut guess: Pro, Bieżące/Current only; other products ask.

## Frontend
- `StatementImport` stays mounted (hidden) after leaving the tab and re-parses when shown again, because transactions may
  have changed meanwhile. Payee changes and currency rename use the quiet refresh, because `refreshAll()` shows the
  loading screen and would drop the review. Reset, restore and .xhb import remount it (ids change).
- Files and account map change only after a successful parse.
- Orphaned transfers are released after every re-parse (`releaseOrphans`).
- Table from 1280 px, cards below. Bank text under Payee when different or clipped (measured).
- `ConfirmModal` on native `<dialog>`: focus trap, Escape, focus return; Cancel is focused first. Toasts are a manual popover, so they stay
  above an open dialog.

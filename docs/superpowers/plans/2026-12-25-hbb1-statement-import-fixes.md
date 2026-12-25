# HBB-1 Statement import fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** the ticked rows are exactly the saved rows, and the review survives normal use.
**Spec:** `docs/superpowers/specs/2026-12-25-hbb1-statement-import-fixes-design.md`

## Global Constraints
- No new dependency. Old fingerprints are not backfilled or deleted. UI texts in English, as in the mockup.

## Review Focus
- Two identical purchases, one saved: the other must not look like a duplicate (Task 1).
- Double submit, stale second tab (Task 2).
- Delete both selected sides of one transfer (Tasks 3, 5).
- Account change or file removal with manual transfers in the review (Task 4).

### Task 1: match.js, migration 012
- [ ] Tests: saved/gone/dup order, old null link, pair both ways, gone transfer pairing, unknown Revolut product -> null.
- [ ] Implement, PASS, commit.
### Task 2: store.js commit
- [ ] Tests: dup and pair rows are saved, lone pair -> 400, delete -> gone -> commit again -> saved, parallel double commit -> one entry, transfer sides linked.
- [ ] Implement, PASS, commit.
### Task 3: DELETE transfer, reset
- [ ] Route tests, implement, commit.
### Task 4: statementRows.ts
- [ ] Tests: `keepEdits` (saved wins), `releaseOrphans`, `toggleRow`, `setRowCategory` with warn. Implement, commit.
### Task 5: UI
- [ ] ConfirmModal, StatementImport, App wiring, TransactionsView delete text and bulk. Live check 390/768/1280/1366/1440.
### Task 6: docs/decisions.md, draft PR, full tests, review.

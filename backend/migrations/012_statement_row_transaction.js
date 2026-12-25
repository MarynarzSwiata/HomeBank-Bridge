// Links a statement fingerprint to the transaction it created (HBB-1), so a deleted transaction can be told apart
// from a saved one. No foreign key and no backfill: old rows stay NULL and are matched by account, amount and date.
export const up = async (db) => {
  await db.exec('ALTER TABLE statement_rows ADD COLUMN transaction_id INTEGER');
};

export const down = async (db) => {
  await db.exec('ALTER TABLE statement_rows DROP COLUMN transaction_id');
};

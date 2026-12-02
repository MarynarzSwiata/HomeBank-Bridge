// Statement import (CL-133). Account names instead of ids, no foreign keys: a "replace with .xhb" import
// re-creates accounts with new ids and must not break the mapping or the fingerprints.
export const up = async (db) => {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS statement_accounts (
      key TEXT PRIMARY KEY,
      account_name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS statement_rows (
      row_id TEXT PRIMARY KEY,
      account_name TEXT NOT NULL,
      exported_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS payee_aliases (
      raw TEXT PRIMARY KEY,
      payee TEXT NOT NULL
    );
  `);
};

export const down = async (db) => {
  await db.exec(`
    DROP TABLE IF EXISTS payee_aliases;
    DROP TABLE IF EXISTS statement_rows;
    DROP TABLE IF EXISTS statement_accounts;
  `);
};

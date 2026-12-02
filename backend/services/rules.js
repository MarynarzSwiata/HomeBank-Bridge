import db from '../db/index.js';

/**
 * Assignment rules (HomeBank "Assignment rules"): when the payee and/or memo match,
 * suggest a category, payment type and tags. First matching rule wins (by position, then id).
 */
export const loadRules = () => db.all('SELECT * FROM rules ORDER BY position, id');

export { findRule } from './ruleMatch.js';

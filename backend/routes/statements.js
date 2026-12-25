import express from 'express';
import multer from 'multer';
import { parseStatement } from '../services/statements/parsers.js';
import { matchStatements } from '../services/statements/match.js';
import { loadContext, commitRows } from '../services/statements/store.js';

const router = express.Router();
// Statements are parsed in memory and never written to disk.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 10 } });

// POST /api/statements/parse - files[] (+ accountMap JSON {statementKey: accountName}) → summaries + review rows
router.post('/parse', (req, res, next) => {
  upload.array('files', 10)(req, res, (err) => {
    if (!err) return next();
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'A file is too large (max 5 MB)'
      : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? 'Up to 10 files at once' : 'Upload failed';
    res.status(400).json({ error: msg });
  });
}, async (req, res, next) => {
  try {
    if (!req.files?.length) return res.status(400).json({ error: 'No files uploaded' });
    let override = {};
    try { override = JSON.parse(req.body.accountMap || '{}'); } catch { return res.status(400).json({ error: 'Invalid accountMap' }); }
    const statements = [];
    const errors = [];
    for (const f of req.files) {
      try { statements.push(parseStatement(f.originalname, f.buffer)); } catch (e) { errors.push({ filename: f.originalname, error: e.message }); }
    }
    const ctx = await loadContext(statements);
    for (const [k, v] of Object.entries(override)) if (typeof v === 'string' && v) ctx.accountMap[k] = v;
    res.json({ ...matchStatements(statements, ctx), errors });
  } catch (err) {
    next(err);
  }
});

// POST /api/statements/commit - { rows, accountMap, confirmed } → saves in Bridge and returns the QIF
router.post('/commit', async (req, res, next) => {
  try {
    res.json(await commitRows({ rows: req.body?.rows, accountMap: req.body?.accountMap || {}, confirmed: req.body?.confirmed === true }));
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    next(err);
  }
});

export default router;

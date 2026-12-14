import { db, initialize, seedDemo } from './db.ts';
const pool = db();
try { await initialize(pool); await seedDemo(pool); console.log('Demo records ready. Existing order state was preserved.'); }
finally { await pool.end(); }

import pg from 'pg';
import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';

export function db() {
  return new pg.Pool({connectionString: process.env.DATABASE_URL ??
    'postgres://inventory:inventory@127.0.0.1:55432/inventory', max: 12});
}

export async function initialize(pool: Pool) {
  await pool.query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
}

export async function seedDemo(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("INSERT INTO inventory(sku,label,on_hand) VALUES ('ST-104','Field Notebook',1), ('ST-220','Desk Tray',12) ON CONFLICT DO NOTHING");
    await client.query("INSERT INTO orders(id,customer,sku,quantity) VALUES ('SO-1041','Northline Studio','ST-104',1),('SO-1042','Westward Supply','ST-104',1),('SO-1043','Oak & State','ST-220',2) ON CONFLICT DO NOTHING");
    await client.query('COMMIT');
  } catch (err) { await client.query('ROLLBACK'); throw err; }
  finally { client.release(); }
}

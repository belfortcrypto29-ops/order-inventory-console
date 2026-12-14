import {after,before,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
import {initialize,seedDemo} from '../server/db.ts';
import {createApp} from '../server/index.ts';
import {changeOrder} from '../server/orders.ts';

const name='stockroom_'+randomUUID().replaceAll('-','');
const cfg={connectionString:process.env.TEST_DATABASE_URL ??
  'postgres://inventory:inventory@127.0.0.1:55432/inventory'};
const admin=new pg.Pool(cfg);
const pool=new pg.Pool({...cfg,max:8,options:`-c search_path=${name}`,application_name:name});
const app=createApp(pool);
let url: string;

before(async()=>{
  await admin.query(`CREATE SCHEMA "${name}"`);
  await initialize(pool);
  await new Promise<void>((resolve,reject)=>{app.once('error',reject);app.listen(0,'127.0.0.1',resolve);});
  const addr=app.address();
  assert.ok(addr && typeof addr!=='string');
  url=`http://127.0.0.1:${addr.port}`;
});
beforeEach(async()=>{await pool.query('TRUNCATE audit, orders, inventory RESTART IDENTITY');await seedDemo(pool);});
after(async()=>{
  if(app.listening) await new Promise<void>((r,j)=>app.close(e=>e?j(e):r()));
  await pool.end();
  try {await admin.query(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);} finally {await admin.end();}
});
const action=(id:string,verb:'reserve'|'cancel')=>fetch(`${url}/api/orders/${id}/${verb}`,{method:'POST'});
const snapshot=async()=>{const r=await fetch(`${url}/api/snapshot`);assert.equal(r.status,200);return await r.json();};

test('two API requests block on the same stock row; exactly one gets the final unit',async()=>{
  const locker=await pool.connect();
  let requests:Promise<Response>[]=[];
  try{
    await locker.query('BEGIN');
    await locker.query("SELECT sku FROM inventory WHERE sku='ST-104' FOR UPDATE");
    requests=[action('SO-1041','reserve'),action('SO-1042','reserve')];
    // Make the test actually contend: confirm both API updates are waiting
    // before allowing either to finish. This is not an assertion about speed.
    const deadline=Date.now()+5000;
    for(;;){
      const {rows:[row]}=await admin.query(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE 'UPDATE inventory SET reserved=%'`,[name]);
      if(row.n===2) break;
      assert.ok(Date.now()<deadline,'both requests must reach the held stock lock');
      await delay(15);
    }
  }finally{await locker.query('ROLLBACK');locker.release();}
  const responses=await Promise.all(requests);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  const rejected=await responses.find(r=>r.status===409)?.json();
  assert.equal(rejected.code,'INSUFFICIENT_STOCK');
  const state=await snapshot();
  assert.equal(state.inventory.find((i:{sku:string})=>i.sku==='ST-104').available,0);
  assert.equal(state.orders.filter((o:{status:string})=>o.status==='reserved').length,1);
  assert.deepEqual(state.audit.map((e:{result:string})=>e.result).sort(),['rejected','reserved']);
});

test('same-order retries are idempotent; cancellation releases once and another order can reserve',async()=>{
  const [a,b]=await Promise.all([action('SO-1041','reserve'),action('SO-1041','reserve')]);
  assert.equal(a.status,200);assert.equal(b.status,200);
  for(let i=0;i<2;i++) assert.equal((await action('SO-1041','cancel')).status,200);
  assert.equal((await action('SO-1042','reserve')).status,200);
  const state=await snapshot();
  assert.equal(state.inventory.find((i:{sku:string})=>i.sku==='ST-104').reserved,1);
  assert.equal(state.audit.length,3);
  assert.equal((await action('SO-1041','reserve')).status,409);
  assert.equal((await action('SO-9999','cancel')).status,404);
});

test('audit failure rolls back both the reservation and order status',async()=>{
  await pool.query(`CREATE FUNCTION reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'intentional audit error'; END$$;
    CREATE TRIGGER reject_audit BEFORE INSERT ON audit FOR EACH ROW EXECUTE FUNCTION reject_audit();`);
  try{
    await assert.rejects(changeOrder(pool,'SO-1041','reserve'),/intentional audit error/);
    const state=await snapshot();
    assert.equal(state.inventory.find((i:{sku:string})=>i.sku==='ST-104').available,1);
    assert.equal(state.orders.find((o:{id:string})=>o.id==='SO-1041').status,'open');
    assert.equal(state.audit.length,0);
  }finally {await pool.query('DROP TRIGGER reject_audit ON audit; DROP FUNCTION reject_audit();');}
});

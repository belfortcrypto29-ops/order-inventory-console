import type { Pool, PoolClient } from 'pg';

export type Action = 'reserve' | 'cancel';
export type Order = {id:string; customer:string; sku:string; quantity:number; status:'open'|'reserved'|'cancelled'};
export type Outcome = {ok:true; status:Order['status']; unchanged?:boolean} |
  {ok:false; code:'NOT_FOUND'|'INSUFFICIENT_STOCK'|'ORDER_CANCELLED'; message:string};

async function audit(c: PoolClient, orderId: string, result: string, detail: string) {
  await c.query('INSERT INTO audit(order_id,result,detail) VALUES ($1,$2,$3)', [orderId,result,detail]);
}

export async function changeOrder(pool: Pool, id: string, action: Action): Promise<Outcome> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    // Lock the order first: same-order retries are serialized and can't double-reserve.
    const {rows:[order]} = await c.query<Order>('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [id]);
    let outcome: Outcome;
    if (!order) {
      outcome = {ok:false,code:'NOT_FOUND',message:'This order does not exist.'};
    } else if (action === 'reserve') {
      if (order.status === 'reserved') {
        outcome = {ok:true,status:'reserved',unchanged:true};
      } else if (order.status === 'cancelled') {
        outcome = {ok:false,code:'ORDER_CANCELLED',message:'A cancelled order cannot be reserved.'};
      } else {
        // The conditional UPDATE takes a stock row lock. PostgreSQL rechecks its
        // predicate against the committed row after a concurrent updater releases it.
        const {rowCount} = await c.query(
          'UPDATE inventory SET reserved=reserved+$2 WHERE sku=$1 AND on_hand-reserved >= $2 RETURNING sku',
          [order.sku,order.quantity],
        );
        if (rowCount === 0) {
          await audit(c, id, 'rejected', 'Insufficient available stock');
          outcome = {ok:false,code:'INSUFFICIENT_STOCK',message:'Not enough stock is available. Another order may have reserved it first.'};
        } else {
          await c.query("UPDATE orders SET status='reserved' WHERE id=$1",[id]);
          await audit(c, id, 'reserved', `Reserved ${order.quantity} unit(s) of ${order.sku}`);
          outcome = {ok:true,status:'reserved'};
        }
      }
    } else if (order.status === 'cancelled') {
      outcome = {ok:true,status:'cancelled',unchanged:true};
    } else {
      if (order.status === 'reserved') {
        await c.query('UPDATE inventory SET reserved=reserved-$2 WHERE sku=$1',[order.sku,order.quantity]);
      }
      await c.query("UPDATE orders SET status='cancelled' WHERE id=$1",[id]);
      await audit(c,id,'cancelled',order.status === 'reserved' ? `Released ${order.quantity} unit(s) of ${order.sku}` : 'Cancelled unreserved order');
      outcome = {ok:true,status:'cancelled'};
    }
    await c.query('COMMIT');
    return outcome;
  } catch (err) { await c.query('ROLLBACK'); throw err; }
  finally { c.release(); }
}

export async function snapshot(pool: Pool) {
  const {rows:[row]} = await pool.query(
    `SELECT
      (SELECT COALESCE(json_agg(o ORDER BY o.id),'[]') FROM orders o) AS orders,
      (SELECT COALESCE(json_agg(i ORDER BY i.sku),'[]') FROM
          (SELECT *, on_hand-reserved AS available FROM inventory) i) AS inventory,
      (SELECT COALESCE(json_agg(a ORDER BY a.id DESC),'[]') FROM
          (SELECT * FROM audit ORDER BY id DESC LIMIT 30) a) AS audit`,
  );
  return row;
}

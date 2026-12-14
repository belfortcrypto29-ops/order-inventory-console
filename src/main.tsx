import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';

type Order = {id:string; customer:string; sku:string; quantity:number; status:'open'|'reserved'|'cancelled'};
type Item = {sku:string; label:string; on_hand:number; reserved:number; available:number};
type Event = {id:number; order_id:string; result:'reserved'|'cancelled'|'rejected'; detail:string; at:string};
type Snapshot = {orders:Order[]; inventory:Item[]; audit:Event[]};
type Action = 'reserve'|'cancel';

async function getSnapshot(): Promise<Snapshot> {
  const r = await fetch('/api/snapshot');
  if (!r.ok) throw new Error('Could not load the inventory console.');
  return await r.json() as Snapshot;
}
async function submit(id:string, action:Action):Promise<{ok:boolean;message?:string;unchanged?:boolean}> {
  const res = await fetch(`/api/orders/${encodeURIComponent(id)}/${action}`,{method:'POST'});
  const body: {ok?:boolean;message?:string;unchanged?:boolean}=await res.json();
  return {...body,ok:res.ok && body.ok === true};
}

function App(){
  const [data,setData]=useState<Snapshot|null>(null);
  const [selected,setSelected]=useState('SO-1041');
  const [pending,setPending]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const refresh=async()=>{ try { setData(await getSnapshot()); setError(''); } catch(err){ setError(err instanceof Error?err.message:'Load failed.'); }};
  useEffect(()=>{void refresh();},[]);
  const order=data?.orders.find(o=>o.id===selected);
  const item=data?.inventory.find(i=>i.sku===order?.sku);
  const contenders=data?.orders.filter(o=>o.sku==='ST-104' && o.status==='open') ?? [];
  const fieldAvailable=data?.inventory.find(i=>i.sku==='ST-104')?.available ?? 0;
  const canRace=contenders.length===2 && fieldAvailable===1;
  async function act(action:Action){
    if(!order) return;
    setPending(true);setMessage('');
    try {
      const result=await submit(order.id,action);
      setMessage(result.ok ? (result.unchanged? 'No change; this request was already applied.' : `${order.id}: ${action==='reserve'?'stock reserved':'order cancelled'}.`) : result.message??'The request did not complete.');
    } catch {setMessage('Could not reach the service. Refresh before trying again.');}
    finally {await refresh();setPending(false);}
  }
  async function runRace(){
    if(!canRace) return;
    setPending(true);setMessage('');
    try {
      const results=await Promise.all(contenders.map(async o=>[o.id,await submit(o.id,'reserve')] as const));
      setMessage(results.map(([id,r])=>`${id}: ${r.ok ? 'reserved' : (r.message ?? 'request failed')}`).join(' · '));
    } catch {setMessage('Could not complete the concurrent requests. Refresh to check their state.');}
    finally {await refresh();setPending(false);}
  }
  return <div className="app">
    <header className="topbar">
      <div className="brand"><span className="logo" aria-hidden="true">S</span><div><strong>Stockroom</strong><span>Order operations</span></div></div>
      <div className="system"><i aria-hidden="true"/> Demo workspace</div>
    </header>
    <main className="shell">
      <div className="context"><span className="context-line"/> WAREHOUSE CONTROL <span>/</span> 01</div>
      <div className="hero"><div><h1>Inventory console<span>.</span></h1><p>Reserve stock, resolve conflicts and see exactly what changed.</p></div><button className="button secondary" disabled={pending} onClick={()=>void refresh()}>Refresh data</button></div>
      {error&&<p role="alert" className="feedback error">{error}</p>}
      <div className="metrics">
        <section><p>Orders</p><strong>{data?.orders.length??'–'}</strong><small>Across all statuses</small></section>
        <section><p>Reserved units</p><strong>{data?.inventory.reduce((n,x)=>n+x.reserved,0)??'–'}</strong><small>Allocated to orders</small></section>
        <section><p>Notebook availability</p><strong>{data?fieldAvailable:'–'}</strong><small>Field Notebook · ST-104</small></section>
      </div>
      <section className="demo">
        <div><span>CUSTOM SCENARIO</span><h2>The last notebook</h2><p>Two open orders want the same final unit. Send both requests together and see which order gets it.</p></div>
        <button className="button primary" onClick={()=>void runRace()} disabled={pending || !canRace} aria-describedby={!canRace&&data ? "demo-status" : undefined}>Run concurrent demo <span aria-hidden="true">↗</span></button>
        {!canRace&&data&&<small id="demo-status">This scenario requires both seeded orders to be open and one unit available.</small>}
      </section>
      {message&&<p role="status" className="feedback">{message}</p>}
      <div className="work">
        <section className="panel"><div className="panel-header"><h2>Orders</h2><code>01 / QUEUE</code></div>
          <div className="table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Status</th></tr></thead><tbody>
             {data?.orders.map(o=><tr key={o.id} className={selected===o.id?'chosen':''}>
               <td><button className="order-link" onClick={()=>{setSelected(o.id);setMessage('')}} aria-pressed={selected===o.id}>{o.id}</button></td>
               <td>{o.customer}</td><td><span className={`badge ${o.status}`}>{o.status}</span></td>
             </tr>)}
          </tbody></table></div>
        </section>
        <section className="panel details"><div className="panel-header"><h2>Order details</h2><code>02 / ACTIONS</code></div>
          {order && item ? <div className="details-body">
            <div className="id">{order.id}</div><h3>{order.customer}</h3><p>{order.quantity} × {item.label} <code>{item.sku}</code></p>
            <div className="stock-info"><span>Available now</span><strong>{item.available}</strong></div>
            <div className="actions">
              <button className="button primary" disabled={pending||order.status!=='open'} onClick={()=>void act('reserve')}>Reserve stock</button>
              <button className="button secondary" disabled={pending||order.status==='cancelled'} onClick={()=>void act('cancel')}>Cancel order</button>
            </div>
          </div>:<p className="empty">Select an order to inspect its stock.</p>}
        </section>
      </div>
      <section className="panel audit"><div className="panel-header"><h2>Audit log</h2><code>03 / HISTORY</code></div>
        {!data?.audit.length?<p className="empty">There are no order events yet. Run the scenario above to create an audit trail.</p>:
          <div className="table-wrap"><table><thead><tr><th>Event</th><th>Order</th><th>Details</th><th>Time</th></tr></thead><tbody>
            {data.audit.map(e=><tr key={e.id}><td><span className={`badge ${e.result}`}>{e.result}</span></td><td><code>{e.order_id}</code></td><td>{e.detail}</td><td><time dateTime={e.at}>{new Date(e.at).toLocaleTimeString()}</time></td></tr>)}
          </tbody></table></div>}
      </section>
      <footer>Stockroom <span>Portfolio demo · Fictional orders & data</span></footer>
    </main>
  </div>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);

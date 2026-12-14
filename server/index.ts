import { createServer } from 'node:http';
import type { Pool } from 'pg';
import { db } from './db.ts';
import { changeOrder, snapshot } from './orders.ts';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';

export function createApp(pool: Pool) {
  return createServer(async (req,res) => {
    function json(status:number, body:unknown) {
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      res.end(JSON.stringify(body));
    }
    const path = req.url?.split('?')[0] ?? '/';
    try {
      if (path === '/api/health' && req.method === 'GET') {
        await pool.query('SELECT 1');
        return json(200,{ok:true});
      }
      if (path === '/api/snapshot' && req.method === 'GET') return json(200,await snapshot(pool));
      const match = path.match(/^\/api\/orders\/([A-Z0-9-]{1,24})\/(reserve|cancel)$/);
      if (match && req.method === 'POST') {
        const result = await changeOrder(pool, match[1], match[2] === 'reserve' ? 'reserve' : 'cancel');
        return json(result.ok ? 200 : result.code === 'NOT_FOUND' ? 404 : 409,result);
      }
      // Only serve the generated entrypoint and its inert, hashed assets.
      if (req.method === 'GET' && (path === '/' || /^\/assets\/[A-Za-z0-9_-]+\.(?:js|css)$/.test(path))) {
        const file = path === '/' ? 'index.html' : path.slice(1);
        const contentType = path === '/' ? 'text/html' : file.endsWith('.js') ? 'text/javascript' : 'text/css';
        const body = await readFile(new URL('../dist/'+file,import.meta.url)).catch((err:NodeJS.ErrnoException)=>{
          if(err.code === 'ENOENT') return null;
          throw err;
        });
        if(body === null) return json(404,{message:'Build the frontend with npm run build, or open the Vite dev server.'});
        res.writeHead(200,{
          'Content-Type':contentType+'; charset=utf-8',
          'X-Content-Type-Options':'nosniff',
          'Cache-Control':path==='/'?'no-store':'public, max-age=31536000, immutable',
        });
        return res.end(body);
      }
      return json(404,{message:'Endpoint not found.'});
    } catch (err) {
      console.error('Request failed:', err);
      return json(500,{message:'Unexpected server error.'});
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pool = db();
  const server = createApp(pool);
  const port = Number(process.env.PORT ?? '8787');
  const host=process.env.BIND_HOST ?? '127.0.0.1';
  server.listen(port,host,() => console.log(`Inventory console on http://${host}:${port}`));
  const stop = () => server.close(() => { void pool.end(); });
  process.on('SIGINT',stop);
  process.on('SIGTERM',stop);
}

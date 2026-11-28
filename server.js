import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStore } from './store.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(ROOT, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(data),
  });
  res.end(data);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 16_384) {
        reject(Object.assign(new Error('Anfrage ist zu groß'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Ungültiges JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

async function serveStatic(res, pathname) {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = normalize(join(PUBLIC_DIR, relative));
  if (!file.startsWith(PUBLIC_DIR)) {
    send(res, 404, { error: 'Nicht gefunden' });
    return;
  }
  try {
    const data = await readFile(file);
    const type = TYPES[extname(file)] || 'application/octet-stream';
    res.writeHead(200, {
      'content-type': type,
      'cache-control': 'no-cache',
      'content-length': data.length,
    });
    res.end(data);
  } catch {
    send(res, 404, { error: 'Nicht gefunden' });
  }
}

export async function startServer({
  port = 0,
  host = '127.0.0.1',
  dataPath,
} = {}) {
  const store = createStore(dataPath);
  const clients = new Set();

  function broadcast() {
    const payload = `data: ${JSON.stringify(store.getState())}\n\n`;
    for (const client of clients) {
      try {
        client.write(payload);
      } catch {
        clients.delete(client);
      }
    }
  }

  function publish(result) {
    broadcast();
    return result;
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    try {
      if (req.method === 'GET' && url.pathname === '/api/health') {
        send(res, 200, { ok: true });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        send(res, 200, store.getState());
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });
        res.write(`data: ${JSON.stringify(store.getState())}\n\n`);
        clients.add(res);
        const ping = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {
            clearInterval(ping);
          }
        }, 20_000);
        req.on('close', () => {
          clearInterval(ping);
          clients.delete(res);
        });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/items') {
        const body = await readJson(req);
        send(res, 201, publish(store.addItem(body.label ?? '')));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/checkout') {
        send(res, 200, publish(store.checkout()));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/trash/restore-all') {
        send(res, 200, publish(store.restoreAll()));
        return;
      }
      if (req.method === 'DELETE' && url.pathname === '/api/trash') {
        send(res, 200, publish(store.emptyTrash()));
        return;
      }
      const trashMatch = url.pathname.match(/^\/api\/trash\/([^/]+)\/restore$/);
      if (req.method === 'POST' && trashMatch) {
        send(res, 200, publish(store.restoreItem(decodeURIComponent(trashMatch[1]))));
        return;
      }
      const trashDelete = url.pathname.match(/^\/api\/trash\/([^/]+)$/);
      if (req.method === 'DELETE' && trashDelete) {
        send(res, 200, publish(store.destroyItem(decodeURIComponent(trashDelete[1]))));
        return;
      }

      const tripMatch = url.pathname.match(/^\/api\/trips\/([^/]+)$/);
      if (req.method === 'DELETE' && tripMatch) {
        const id = decodeURIComponent(tripMatch[1]);
        send(res, 200, publish(store.deleteTrip(id)));
        return;
      }

      const moveMatch = url.pathname.match(/^\/api\/items\/([^/]+)\/move$/);
      if (req.method === 'POST' && moveMatch) {
        const body = await readJson(req);
        const id = decodeURIComponent(moveMatch[1]);
        send(res, 200, publish(store.moveItem(id, body.index)));
        return;
      }

      const placeMatch = url.pathname.match(/^\/api\/items\/([^/]+)\/place$/);
      if (req.method === 'POST' && placeMatch) {
        const body = await readJson(req);
        const id = decodeURIComponent(placeMatch[1]);
        send(res, 200, publish(store.setPlace(id, body.place)));
        return;
      }

      const itemMatch = url.pathname.match(/^\/api\/items\/([^/]+)$/);
      if (itemMatch) {
        const id = decodeURIComponent(itemMatch[1]);
        if (req.method === 'PATCH') {
          const body = await readJson(req);
          send(res, 200, publish(store.updateLabel(id, body.label ?? '', body.quantity)));
          return;
        }
        if (req.method === 'DELETE') {
          send(res, 200, publish(store.deleteItem(id)));
          return;
        }
      }

      if (req.method === 'GET') {
        await serveStatic(res, url.pathname);
        return;
      }

      send(res, 405, { error: 'Nicht erlaubt' });
    } catch (error) {
      if (res.headersSent) return;
      const status = error.status || 500;
      send(res, status, { error: status === 500 ? 'Interner Fehler' : error.message });
    }
  });

  const purgeTimer = setInterval(() => {
    try {
      if (store.purgeExpired()) broadcast();
    } catch {
      // The next read purges again.
    }
  }, 60_000);
  if (typeof purgeTimer.unref === 'function') purgeTimer.unref();

  await new Promise((resolve) => server.listen(port, host, resolve));
  const address = server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;

  return {
    port: boundPort,
    url: `http://127.0.0.1:${boundPort}`,
    store,
    async close() {
      for (const client of clients) {
        try {
          client.end();
        } catch {
          // Already gone.
        }
      }
      clients.clear();
      clearInterval(purgeTimer);
      await new Promise((resolve) => server.close(resolve));
      store.close();
    },
  };
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const port = Number(process.env.PORT || 8741);
  const host = process.env.HOST || '0.0.0.0';
  const dataPath = process.env.DATA_PATH || join(ROOT, 'data', 'list.sqlite');
  const running = await startServer({ port, host, dataPath });
  console.log(`Einkaufsliste listening on http://${host}:${running.port}`);
}

// Vilniaus transporto svetainė: statiniai failai + tarpinis serveris (CORS apeiti)
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const PORT = process.env.PORT || 3000;
const GPS_URL = 'https://stops.lt/vilnius/gps_full.txt';
const GTFS_URLS = [
  'https://www.stops.lt/vilnius/vilnius/gtfs.zip',
  'https://files.mobilitydatabase.org/mdb-1044/mdb-1044-202612200015/mdb-1044-202612200015.zip'
];
const GPS_TTL = 8 * 1000, GTFS_TTL = 12 * 3600 * 1000;
const cache = { gps: { buf: null, t: 0, p: null }, gtfs: { buf: null, t: 0, p: null } };

async function grab(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(60000), headers: { 'user-agent': 'vilnius-transportas/1.0' } });
  if (!r.ok) throw new Error(url + ' -> ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}
function refresh(k, ttl, loader) {
  const c = cache[k];
  if (c.buf && Date.now() - c.t < ttl) return Promise.resolve(c.buf);
  if (!c.p) c.p = loader().then(b => { c.buf = b; c.t = Date.now(); return b; })
    .catch(e => { console.error(k, e.message); if (c.buf) return c.buf; throw e; })
    .finally(() => { c.p = null; });
  return c.p;
}
const getGps = () => refresh('gps', GPS_TTL, () => grab(GPS_URL));
const getGtfs = () => refresh('gtfs', GTFS_TTL, async () => {
  let err; for (const u of GTFS_URLS) { try { return await grab(u); } catch (e) { err = e; } } throw err;
});

// index.html ieškomas ir šaknyje, ir public/ aplanke
const INDEX = [path.join(__dirname, 'index.html'), path.join(__dirname, 'public', 'index.html')].find(f => fs.existsSync(f));

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/health') { res.end('ok'); return; }
    if (url.pathname === '/api/gps') {
      const buf = await getGps();
      const h = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' };
      if (/gzip/.test(req.headers['accept-encoding'] || '')) { h['content-encoding'] = 'gzip'; res.writeHead(200, h); res.end(zlib.gzipSync(buf)); }
      else { res.writeHead(200, h); res.end(buf); }
      return;
    }
    if (url.pathname === '/api/gtfs.zip') {
      const buf = await getGtfs();
      res.writeHead(200, { 'content-type': 'application/zip', 'cache-control': 'public, max-age=3600' });
      res.end(buf); return;
    }
    if ((url.pathname === '/' || url.pathname === '/index.html') && INDEX) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      fs.createReadStream(INDEX).pipe(res); return;
    }
    res.writeHead(404); res.end('Nerasta');
  } catch (e) { res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Šaltinis nepasiekiamas: ' + e.message); }
}).listen(PORT, () => { console.log('Veikia: ' + PORT); getGtfs().catch(() => {}); });

// Vilniaus transportas: GPS tarpininkas + GTFS duomenų bazė atmintyje (be priklausomybių)
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const PORT = process.env.PORT || 3000;
const GPS_URL = 'https://stops.lt/vilnius/gps_full.txt';
const GTFS_URLS = ['https://www.stops.lt/vilnius/vilnius/gtfs.zip',
  'https://files.mobilitydatabase.org/mdb-1044/mdb-1044-202612200015/mdb-1044-202612200015.zip'];
const cache = { gps: { buf: null, t: 0, p: null } };
async function grab(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(90000), headers: { 'user-agent': 'vilnius-transportas/2.0' } });
  if (!r.ok) throw new Error(url + ' -> ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}
function getGps() {
  const c = cache.gps;
  if (c.buf && Date.now() - c.t < 8000) return Promise.resolve(c.buf);
  if (!c.p) c.p = grab(GPS_URL).then(b => { c.buf = b; c.t = Date.now(); return b; })
    .catch(e => { if (c.buf) return c.buf; throw e; }).finally(() => { c.p = null; });
  return c.p;
}
// ---- minimalus ZIP skaitytuvas ----
function unzip(buf, want) {
  const out = {}; let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16);
  for (let i = 0; i < n; i++) {
    const m = buf.readUInt16LE(p + 10), cs = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28),
      el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl).split('/').pop(); p += 46 + nl + el + cl;
    if (!want.includes(name)) continue;
    const ds = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), raw = buf.subarray(ds, ds + cs);
    out[name] = (m === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
  }
  return out;
}
function cells(l) {
  if (l.indexOf('"') < 0) return l.split(',');
  const o = []; let c = '', q = 0;
  for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { o.push(c); c = ''; } else c += ch; }
  o.push(c); return o;
}
function each(t, f) {
  if (!t) return;
  let p = t.indexOf('\n'); const ix = {};
  cells(t.slice(0, p).replace(/^\ufeff|\r/g, '')).forEach((k, i) => ix[k.trim()] = i);
  while (p < t.length - 1) {
    let q = t.indexOf('\n', p + 1); if (q < 0) q = t.length;
    const l = t.slice(p + 1, q).replace(/\r$/, ''); p = q;
    if (l) f(cells(l), ix);
  }
}
const sec = s => { if (!s) return -1; const a = s.trim().split(':'); return +a[0] * 3600 + +a[1] * 60 + (+a[2] || 0); };
// ---- GTFS duomenų bazė ----
let D = null, building = false;
async function build() {
  if (building) return; building = true;
  try {
    let buf, err; for (const u of GTFS_URLS) { try { buf = await grab(u); break; } catch (e) { err = e; } }
    if (!buf) throw err;
    const z = unzip(buf, ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt', 'calendar_dates.txt', 'shapes.txt']);
    const d = { stops: [], sIx: {}, routes: {}, trips: [], tIx: {}, cal: {}, exc: {}, shapes: {}, rTrips: {} };
    each(z['stops.txt'], (c, x) => { d.sIx[c[x.stop_id]] = d.stops.length; d.stops.push([c[x.stop_id], c[x.stop_code] || '', c[x.stop_name], +c[x.stop_lat], +c[x.stop_lon]]); });
    each(z['routes.txt'], (c, x) => { d.routes[c[x.route_id]] = [c[x.route_id], c[x.route_short_name] || '', c[x.route_long_name] || '', +c[x.route_type], c[x.route_color] || '']; });
    each(z['trips.txt'], (c, x) => {
      const i = d.trips.length; d.tIx[c[x.trip_id]] = i;
      d.trips.push({ id: c[x.trip_id], r: c[x.route_id], h: c[x.trip_headsign] || '', s: c[x.service_id], sh: x.shape_id === undefined ? '' : c[x.shape_id] });
      (d.rTrips[c[x.route_id]] = d.rTrips[c[x.route_id]] || []).push(i);
    });
    each(z['calendar.txt'], (c, x) => { d.cal[c[x.service_id]] = { s: c[x.start_date], e: c[x.end_date], d: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map(k => c[x[k]] === '1') }; });
    each(z['calendar_dates.txt'], (c, x) => { (d.exc[c[x.date]] = d.exc[c[x.date]] || {})[c[x.service_id]] = c[x.exception_type]; });
    const sp = {};
    each(z['shapes.txt'], (c, x) => { (sp[c[x.shape_id]] = sp[c[x.shape_id]] || []).push([+c[x.shape_pt_sequence], +c[x.shape_pt_lat], +c[x.shape_pt_lon]]); });
    for (const k in sp) { const a = sp[k].sort((p, q) => p[0] - q[0]), f = []; for (const r of a) f.push(+r[1].toFixed(5), +r[2].toFixed(5)); d.shapes[k] = f; }
    const A = [], B = [], C = [], tS = new Int32Array(d.trips.length).fill(-1), tE = new Int32Array(d.trips.length);
    let last = -1;
    each(z['stop_times.txt'], (c, x) => {
      const ti = d.tIx[c[x.trip_id]], si = d.sIx[c[x.stop_id]]; if (ti === undefined || si === undefined) return;
      let t = sec(c[x.departure_time]); if (t < 0) t = sec(c[x.arrival_time]);
      const i = A.length; A.push(ti); B.push(si); C.push(t);
      if (ti !== last) { if (last >= 0) tE[last] = i; if (tS[ti] < 0) tS[ti] = i; last = ti; }
    });
    if (last >= 0) tE[last] = A.length;
    const N = A.length, cnt = new Int32Array(d.stops.length + 1);
    for (let i = 0; i < N; i++) cnt[B[i] + 1]++;
    for (let i = 0; i < d.stops.length; i++) cnt[i + 1] += cnt[i];
    const pos = cnt.slice(), dT = new Int32Array(N), dM = new Int32Array(N);
    for (let i = 0; i < N; i++) { const k = pos[B[i]]++; dT[k] = A[i]; dM[k] = C[i]; }
    Object.assign(d, { cnt, dT, dM, sB: Int32Array.from(B), sC: Int32Array.from(C), tS, tE });
    D = d; console.log('GTFS paruoštas:', d.stops.length, 'stotelių,', d.trips.length, 'reisų,', N, 'stojimų');
  } catch (e) { console.error('GTFS klaida:', e.message); setTimeout(build, 60000); }
  finally { building = false; }
}
function services(date) {
  const k = date.replace(/-/g, ''), dow = new Date(date + 'T12:00:00Z').getUTCDay(), S = new Set();
  for (const sid in D.cal) { const c = D.cal[sid]; if (k >= c.s && k <= c.e && c.d[dow]) S.add(sid); }
  const ex = D.exc[k] || {}; for (const sid in ex) ex[sid] === '1' ? S.add(sid) : S.delete(sid);
  return S;
}
function tripInfo(ti) {
  const T = D.trips[ti], R = D.routes[T.r] || [], stops = [];
  for (let i = D.tS[ti]; i < D.tE[ti]; i++) { const s = D.stops[D.sB[i]]; stops.push([s[0], s[2], s[3], s[4], D.sC[i]]); }
  return { id: T.id, rid: T.r, r: R[1] || T.r, h: T.h, color: R[4], stops, shape: D.shapes[T.sh] || [] };
}
function api(url) {
  if (!D) return { code: 503, body: { loading: true } };
  const p = url.pathname, q = url.searchParams;
  if (p === '/api/stops') return { body: D.stops };
  if (p === '/api/routes') return { body: Object.values(D.routes) };
  if (p === '/api/stop') {
    const si = D.sIx[q.get('id')]; if (si === undefined) return { code: 404, body: [] };
    const S = services(q.get('date') || new Date().toISOString().slice(0, 10)), out = [];
    for (let k = D.cnt[si]; k < D.cnt[si + 1]; k++) {
      const T = D.trips[D.dT[k]]; if (!S.has(T.s)) continue;
      const R = D.routes[T.r] || []; out.push([D.dM[k], R[1] || T.r, T.h, T.id, T.r]);
    }
    return { body: out.sort((a, b) => a[0] - b[0]) };
  }
  if (p === '/api/trip') { const ti = D.tIx[q.get('id')]; return ti === undefined ? { code: 404, body: null } : { body: tripInfo(ti) }; }
  if (p === '/api/route') {
    const list = D.rTrips[q.get('id')] || [], g = {};
    for (const ti of list) { const T = D.trips[ti], k = (T.sh || '') + '|' + T.h; (g[k] = g[k] || []).push(ti); }
    const vars = Object.values(g).sort((a, b) => b.length - a.length).slice(0, 4).map(a => {
      let best = a[0]; for (const ti of a.slice(0, 40)) if (D.tE[ti] - D.tS[ti] > D.tE[best] - D.tS[best]) best = ti; return tripInfo(best);
    });
    return { body: vars };
  }
  return { code: 404, body: null };
}
const INDEX = [path.join(__dirname, 'index.html'), path.join(__dirname, 'public', 'index.html')].find(f => fs.existsSync(f));
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/health') { res.end(D ? 'ok gtfs' : 'ok'); return; }
    if (url.pathname === '/api/gps') {
      const buf = await getGps(), h = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' };
      if (/gzip/.test(req.headers['accept-encoding'] || '')) { h['content-encoding'] = 'gzip'; res.writeHead(200, h); res.end(zlib.gzipSync(buf)); }
      else { res.writeHead(200, h); res.end(buf); }
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const r = api(url); res.writeHead(r.code || 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' });
      res.end(JSON.stringify(r.body)); return;
    }
    if ((url.pathname === '/' || url.pathname === '/index.html') && INDEX) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); fs.createReadStream(INDEX).pipe(res); return;
    }
    res.writeHead(404); res.end('Nerasta');
  } catch (e) { res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Šaltinis nepasiekiamas: ' + e.message); }
}).listen(PORT, () => { console.log('Veikia: ' + PORT); build(); setInterval(build, 12 * 3600 * 1000); });

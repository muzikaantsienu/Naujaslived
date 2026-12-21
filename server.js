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
    out[name] = { m, raw };
  }
  return out;
}
function cells(l) {
  if (l.indexOf('"') < 0) return l.split(',');
  const o = []; let c = '', q = 0;
  for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { o.push(c); c = ''; } else c += ch; }
  o.push(c); return o;
}
const text = e => e ? (e.m === 8 ? zlib.inflateRawSync(e.raw) : e.raw).toString('utf8') : '';
// didelius failus skaitome dalimis, kad neužimtų visos atminties
async function eachBig(e, f) {
  if (!e) return;
  let src = [e.raw];
  if (e.m === 8) { src = zlib.createInflateRaw(); src.end(e.raw); }
  const dec = new (require('string_decoder').StringDecoder)('utf8'); let rest = '', ix = null;
  const line = l => {
    l = l.replace(/\r$/, ''); if (!l) return;
    if (!ix) { ix = {}; cells(l.replace(/^\ufeff/, '')).forEach((k, i) => ix[k.trim()] = i); return; }
    f(cells(l), ix);
  };
  for await (const chunk of src) {
    const a = (rest + dec.write(chunk)).split('\n'); rest = a.pop();
    for (const l of a) line(l);
  }
  line(rest + dec.end());
}
function ints() { // augantis Int32 masyvas
  let a = new Int32Array(65536), n = 0;
  return { push(v) { if (n === a.length) { const b = new Int32Array(n * 2); b.set(a); a = b; } a[n++] = v; }, get length() { return n; }, get: () => a.subarray(0, n) };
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
const SRC = {
  v: { urls: GTFS_URLS, db: null },
  n: { urls: ['https://www.visimarsrutai.lt/gtfs/gtfs_all.zip', 'https://visimarsrutai.lt/gtfs'], db: null },
  l: { urls: ['https://stops.lt/LVA/lva/gtfs.zip'], db: null },
  t: { urls: ['https://jbb.ghsq.de/gtfs/lt-ltglink.gtfs.zip'], db: null }
};
let chain = Promise.resolve();
function ensure(k) { // GTFS kraunamas pagal poreikį, po vieną, kad neišsekti atminties
  const S = SRC[k]; if (!S || S.db || S.q) return; S.q = 1;
  chain = chain.then(() => build(k)).finally(() => { S.q = 0; });
}
const INTERCITY_URLS = (process.env.INTERCITY_URLS || 'https://trcapi.dutrys.com/api/v3/buckets/1/legacy/realtime/vehicles,https://trcapi.dutrys.com/api/v3/buckets/2/legacy/realtime/vehicles').split(',');
const LVA_URL = 'https://stops.lt/LVA/gps.txt';
const live = {};
function cachedLive(k, fn, ttl) {
  const c = live[k] = live[k] || { v: null, t: 0, p: null };
  if (c.v && Date.now() - c.t < ttl) return Promise.resolve(c.v);
  if (!c.p) c.p = fn().then(v => { c.v = v; c.t = Date.now(); return v; }).catch(e => { if (c.v) return c.v; throw e; }).finally(() => { c.p = null; });
  return c.p;
}
const getInter = () => cachedLive('m', async () => {
  const out = []; let ok = 0, err;
  for (const u of INTERCITY_URLS) {
    try { const r = await fetch(u, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(u + ' -> ' + r.status); const j = await r.json(); if (Array.isArray(j)) { out.push(...j); ok++; } }
    catch (e) { err = e; }
  }
  if (!ok) throw err; return JSON.stringify(out);
}, 8000);
const getLva = () => cachedLive('l', async () => (await grab(LVA_URL)).toString('utf8'), 8000);
async function build(k) {
  try {
    let buf, err; for (const u of SRC[k].urls) { try { buf = await grab(u); break; } catch (e) { err = e; } }
    if (!buf) throw err;
    const z = unzip(buf, ['agency.txt', 'stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt', 'calendar_dates.txt', 'shapes.txt']);
    const d = { stops: [], sIx: {}, routes: {}, trips: [], tIx: {}, cal: {}, exc: {}, shapes: {}, rTrips: {} };
    each(text(z['stops.txt']), (c, x) => { d.sIx[c[x.stop_id]] = d.stops.length; d.stops.push([c[x.stop_id], c[x.stop_code] || '', c[x.stop_name], +c[x.stop_lat], +c[x.stop_lon]]); });
    const ag = {}; each(text(z['agency.txt']), (c, x) => { ag[c[x.agency_id] || ''] = c[x.agency_name] || ''; });
    each(text(z['routes.txt']), (c, x) => { d.routes[c[x.route_id]] = [c[x.route_id], c[x.route_short_name] || '', c[x.route_long_name] || '', +c[x.route_type], c[x.route_color] || '', ag[c[x.agency_id] || ''] || '']; });
    each(text(z['trips.txt']), (c, x) => {
      const i = d.trips.length; d.tIx[c[x.trip_id]] = i;
      d.trips.push({ id: c[x.trip_id], r: c[x.route_id], h: c[x.trip_headsign] || '', s: c[x.service_id], sh: x.shape_id === undefined ? '' : c[x.shape_id] });
      (d.rTrips[c[x.route_id]] = d.rTrips[c[x.route_id]] || []).push(i);
    });
    each(text(z['calendar.txt']), (c, x) => { d.cal[c[x.service_id]] = { s: c[x.start_date], e: c[x.end_date], d: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map(k => c[x[k]] === '1') }; });
    each(text(z['calendar_dates.txt']), (c, x) => { (d.exc[c[x.date]] = d.exc[c[x.date]] || {})[c[x.service_id]] = c[x.exception_type]; });
    const sp = {};
    await eachBig(z['shapes.txt'], (c, x) => { (sp[c[x.shape_id]] = sp[c[x.shape_id]] || []).push([+c[x.shape_pt_sequence], +c[x.shape_pt_lat], +c[x.shape_pt_lon]]); });
    for (const k in sp) { const a = sp[k].sort((p, q) => p[0] - q[0]), f = []; for (const r of a) f.push(+r[1].toFixed(5), +r[2].toFixed(5)); d.shapes[k] = f; }
    const A = ints(), B = ints(), C = ints(), tS = new Int32Array(d.trips.length).fill(-1), tE = new Int32Array(d.trips.length);
    let last = -1;
    await eachBig(z['stop_times.txt'], (c, x) => {
      const ti = d.tIx[c[x.trip_id]], si = d.sIx[c[x.stop_id]]; if (ti === undefined || si === undefined) return;
      let t = sec(c[x.departure_time]); if (t < 0) t = sec(c[x.arrival_time]);
      const i = A.length; A.push(ti); B.push(si); C.push(t);
      if (ti !== last) { if (last >= 0) tE[last] = i; if (tS[ti] < 0) tS[ti] = i; last = ti; }
    });
    if (last >= 0) tE[last] = A.length;
    const a = A.get(), b = B.get(), c = C.get(), N = a.length, cnt = new Int32Array(d.stops.length + 1);
    for (let i = 0; i < N; i++) cnt[b[i] + 1]++;
    for (let i = 0; i < d.stops.length; i++) cnt[i + 1] += cnt[i];
    const pos = cnt.slice(), dT = new Int32Array(N), dM = new Int32Array(N);
    for (let i = 0; i < N; i++) { const k = pos[b[i]]++; dT[k] = a[i]; dM[k] = c[i]; }
    Object.assign(d, { cnt, dT, dM, sB: b, sC: c, tS, tE });
    SRC[k].db = d; console.log('GTFS ' + k + ' paruoštas:', d.stops.length, 'stotelių,', d.trips.length, 'reisų,', N, 'stojimų');
  } catch (e) { console.error('GTFS ' + k + ' klaida:', e.message); if (!SRC[k].db) setTimeout(() => ensure(k), 60000); }
}
function services(D, date) {
  const k = date.replace(/-/g, ''), dow = new Date(date + 'T12:00:00Z').getUTCDay(), S = new Set();
  for (const sid in D.cal) { const c = D.cal[sid]; if (k >= c.s && k <= c.e && c.d[dow]) S.add(sid); }
  const ex = D.exc[k] || {}; for (const sid in ex) ex[sid] === '1' ? S.add(sid) : S.delete(sid);
  return S;
}
function tripInfo(D, ti) {
  const T = D.trips[ti], R = D.routes[T.r] || [], stops = [];
  for (let i = D.tS[ti]; i < D.tE[ti]; i++) { const s = D.stops[D.sB[i]]; stops.push([s[0], s[2], s[3], s[4], D.sC[i]]); }
  return { id: T.id, rid: T.r, r: R[1] || T.r, h: T.h, color: R[4], stops, shape: D.shapes[T.sh] || [] };
}
const GR = /^[AT](.+)-(\d+)-\d+-\d{6}-[a-z0-9]+-\d{4}$/i; // reiso ID -> grafiko nr.
function api(url) {
  const p = url.pathname, q = url.searchParams, key = SRC[q.get('src')] ? q.get('src') : 'v', D = SRC[key].db;
  if (!D) { ensure(key); return { code: 503, body: { loading: true } }; }
  if (p === '/api/stops') return { body: D.stops };
  if (p === '/api/routes') return { body: Object.values(D.routes) };
  if (p === '/api/stop') {
    const si = D.sIx[q.get('id')]; if (si === undefined) return { code: 404, body: [] };
    const S = services(D, q.get('date') || new Date().toISOString().slice(0, 10)), out = [];
    for (let k = D.cnt[si]; k < D.cnt[si + 1]; k++) {
      const T = D.trips[D.dT[k]]; if (!S.has(T.s)) continue;
      const R = D.routes[T.r] || []; out.push([D.dM[k], R[1] || T.r, T.h, T.id, T.r]);
    }
    return { body: out.sort((a, b) => a[0] - b[0]) };
  }
  if (p === '/api/grafikai') {
    const S = services(D, q.get('date') || new Date().toISOString().slice(0, 10)), g = {};
    for (const ti of D.rTrips[q.get('id')] || []) {
      const T = D.trips[ti]; if (!S.has(T.s) || D.tS[ti] < 0) continue;
      const m = GR.exec(T.id), k = m ? m[2] : '—';
      (g[k] = g[k] || []).push([D.sC[D.tS[ti]], D.sC[D.tE[ti] - 1], T.h, T.id]);
    }
    return { body: Object.keys(g).sort((a, b) => (+a || 9999) - (+b || 9999)).map(k => [k, g[k].sort((a, b) => a[0] - b[0])]) };
  }
  if (p === '/api/grid') {
    const S = services(D, q.get('date') || new Date().toISOString().slice(0, 10)), h = q.get('h') || '', trips = [];
    for (const ti of D.rTrips[q.get('id')] || []) { const T = D.trips[ti]; if (T.h === h && S.has(T.s) && D.tS[ti] >= 0) trips.push(ti); }
    if (!trips.length) return { body: { stops: [], cols: [] } };
    trips.sort((a, b) => D.sC[D.tS[a]] - D.sC[D.tS[b]]);
    let rep = trips[0]; for (const ti of trips) if (D.tE[ti] - D.tS[ti] > D.tE[rep] - D.tS[rep]) rep = ti;
    const order = [], pos = new Map();
    for (let i = D.tS[rep]; i < D.tE[rep]; i++) { if (!pos.has(D.sB[i])) pos.set(D.sB[i], order.length); order.push(D.sB[i]); }
    const cols = trips.slice(0, 160).map(ti => {
      const row = new Array(order.length).fill(-1);
      for (let i = D.tS[ti]; i < D.tE[ti]; i++) { const j = pos.get(D.sB[i]); if (j !== undefined && row[j] < 0) row[j] = D.sC[i]; }
      const m = GR.exec(D.trips[ti].id); return [D.trips[ti].id, m ? m[2] : '', row];
    });
    return { body: { stops: order.map(si => [D.stops[si][0], D.stops[si][2]]), cols } };
  }
  if (p === '/api/trip') { const ti = D.tIx[q.get('id')]; return ti === undefined ? { code: 404, body: null } : { body: tripInfo(D, ti) }; }
  if (p === '/api/route') {
    const list = D.rTrips[q.get('id')] || [], g = {};
    for (const ti of list) { const T = D.trips[ti], k = (T.sh || '') + '|' + T.h; (g[k] = g[k] || []).push(ti); }
    const vars = Object.values(g).sort((a, b) => b.length - a.length).slice(0, 4).map(a => {
      let best = a[0]; for (const ti of a.slice(0, 40)) if (D.tE[ti] - D.tS[ti] > D.tE[best] - D.tS[best]) best = ti; return tripInfo(D, best);
    });
    return { body: vars };
  }
  return { code: 404, body: null };
}
const INDEX = [path.join(__dirname, 'index.html'), path.join(__dirname, 'public', 'index.html')].find(f => fs.existsSync(f));
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/health') { res.end('ok ' + Object.keys(SRC).filter(k => SRC[k].db).join(',')); return; }
    if (url.pathname === '/api/gps') {
      const buf = await getGps(), h = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' };
      if (/gzip/.test(req.headers['accept-encoding'] || '')) { h['content-encoding'] = 'gzip'; res.writeHead(200, h); res.end(zlib.gzipSync(buf)); }
      else { res.writeHead(200, h); res.end(buf); }
      return;
    }
    if (url.pathname === '/api/intercity') { const b = await getInter(); res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(b); return; }
    if (url.pathname === '/api/lva') { const b = await getLva(); res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); res.end(b); return; }
    if (url.pathname.startsWith('/api/')) {
      const r = api(url); res.writeHead(r.code || 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': r.code ? 'no-store' : 'public, max-age=300' });
      res.end(JSON.stringify(r.body)); return;
    }
    if ((url.pathname === '/' || url.pathname === '/index.html') && INDEX) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); fs.createReadStream(INDEX).pipe(res); return;
    }
    res.writeHead(404); res.end('Nerasta');
  } catch (e) { res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Šaltinis nepasiekiamas: ' + e.message); }
}).listen(PORT, () => { console.log('Veikia: ' + PORT); ensure('v'); setInterval(() => { for (const k in SRC) if (SRC[k].db) { if (k === 'v') chain = chain.then(() => build(k)); else SRC[k].db = null; } /* kitus perkraus, kai prireiks */ }, 12 * 3600 * 1000); });

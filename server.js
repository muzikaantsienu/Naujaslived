const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const GPS_URL = 'https://stops.lt/vilnius/gps_full.txt';
const GTFS_URL = 'https://www.stops.lt/vilnius/vilnius/gtfs.zip';
const MOBILITY_URL = 'https://files.mobilitydatabase.org/mdb-1044/mdb-1044-202612200015/mdb-1044-202612200015.zip';
let mobilityCache = {at:0, body:null};
const MIME = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json; charset=utf-8','.svg':'image/svg+xml','.txt':'text/plain; charset=utf-8'};
let gpsCache = {at:0, body:''};
let gtfsCache = {at:0, body:null};
async function fetchWithTimeout(url, ms=15000) {
  return fetch(url, {headers:{'user-agent':'VilniusTransportWeb/2.0 (public transport data viewer)'}, signal:AbortSignal.timeout(ms), cache:'no-store'});
}
const server = http.createServer(async (req,res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  res.setHeader('X-Content-Type-Options','nosniff');
  if (url.pathname === '/api/health') {
    res.writeHead(200, {'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
    return res.end(JSON.stringify({ok:true, service:'Vilnius Transport', gpsSource:GPS_URL, gtfsSource:GTFS_URL}));
  }
  if (url.pathname === '/api/gps') {
    try {
      if (gpsCache.body && Date.now()-gpsCache.at < 7000) {
        res.writeHead(200, {'content-type':'text/plain; charset=utf-8','cache-control':'no-store','x-data-cache':'hit'});
        return res.end(gpsCache.body);
      }
      const upstream = await fetchWithTimeout(GPS_URL);
      if (!upstream.ok) throw new Error(`GPS šaltinis grąžino HTTP ${upstream.status}`);
      const body = await upstream.text();
      if (!body.includes('MasinosNumeris') || !body.includes('Platuma')) throw new Error('GPS šaltinio formatas neatpažintas');
      gpsCache = {at:Date.now(), body};
      res.writeHead(200, {'content-type':'text/plain; charset=utf-8','cache-control':'no-store'});
      return res.end(body);
    } catch (e) {
      res.writeHead(502, {'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
      return res.end(JSON.stringify({error:e.message || 'Nepavyko pasiekti GPS šaltinio'}));
    }
  }
  if (url.pathname === '/api/mobility.zip') {
    try {
      if (mobilityCache.body && Date.now()-mobilityCache.at < 6*60*60*1000) {
        res.writeHead(200, {'content-type':'application/zip','cache-control':'public, max-age=300','x-data-cache':'hit'});
        return res.end(mobilityCache.body);
      }
      const upstream = await fetchWithTimeout(MOBILITY_URL, 30000);
      if (!upstream.ok) throw new Error(`Mobility Database šaltinis grąžino HTTP ${upstream.status}`);
      const buffer = Buffer.from(await upstream.arrayBuffer());
      if (buffer.length < 100 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw new Error('Mobility Database atsisiuntimas nėra ZIP archyvas');
      mobilityCache = {at:Date.now(), body:buffer};
      res.writeHead(200, {'content-type':'application/zip','cache-control':'public, max-age=300'});
      return res.end(buffer);
    } catch (e) {
      res.writeHead(502, {'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
      return res.end(JSON.stringify({error:e.message || 'Nepavyko gauti Mobility Database duomenų'}));
    }
  }
  if (url.pathname === '/api/gtfs.zip') {
    try {
      if (gtfsCache.body && Date.now()-gtfsCache.at < 6*60*60*1000) {
        res.writeHead(200, {'content-type':'application/zip','cache-control':'public, max-age=300','x-data-cache':'hit'});
        return res.end(gtfsCache.body);
      }
      const upstream = await fetchWithTimeout(GTFS_URL, 30000);
      if (!upstream.ok) throw new Error(`GTFS šaltinis grąžino HTTP ${upstream.status}`);
      const buffer = Buffer.from(await upstream.arrayBuffer());
      if (buffer.length < 100 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw new Error('GTFS atsisiuntimas nėra ZIP archyvas');
      gtfsCache = {at:Date.now(), body:buffer};
      res.writeHead(200, {'content-type':'application/zip','cache-control':'public, max-age=300'});
      return res.end(buffer);
    } catch (e) {
      res.writeHead(502, {'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
      return res.end(JSON.stringify({error:e.message || 'Nepavyko gauti GTFS duomenų'}));
    }
  }
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end('Bad request'); }
  if (pathname === '/') pathname = '/index.html';
  const file = path.resolve(ROOT, '.' + pathname);
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err,data) => {
    if (err) { res.writeHead(404, {'content-type':'text/plain; charset=utf-8'}); return res.end('Not found'); }
    res.writeHead(200, {'content-type':MIME[path.extname(file)] || 'application/octet-stream'});
    res.end(data);
  });
});
server.listen(PORT, () => console.log(`Vilnius Transport veikia per ${PORT}`));

# Vilniaus viešasis transportas – entuziastams

Grafiko numeriai, intervalai, vėlavimas sekundėmis, grafikų ir reisų lentelės, tarpmiestiniai bei regioniniai autobusai.

Autobusų ir troleibusų žemėlapis, garažo numeriai, maršrutai, stotelės ir tvarkaraščiai.
Duomenys: stops.lt (`gps_full.txt` kas 10 s, `gtfs.zip` kartą per parą; atsarginis GTFS – Mobility Database) ir visimarsrutai.lt `gtfs_all.zip` (tarpmiestinių tvarkaraščiai).

Šaltiniai:
- Vilnius: `stops.lt/vilnius/gps_full.txt` + `gtfs.zip`
- Tarpmiestiniai (gyvai): `trcapi.dutrys.com/api/v3/buckets/1|2/legacy/realtime/vehicles`; tvarkaraščiai: `visimarsrutai.lt` GTFS
- Regioniniai: `stops.lt/LVA/gps.txt` + `stops.lt/LVA/lva/gtfs.zip`
- Traukiniai (tik tvarkaraščiai): `jbb.ghsq.de/gtfs/lt-ltglink.gtfs.zip`

Papildomi GTFS (tarpmiestiniai, regioniniai, traukiniai) užkraunami tik pirmą kartą atidarius skyrių „Tvarkaraščiai“ arba spustelėjus tarpmiestinį autobusą.

## Paleisti lokaliai
Reikia Node 18+. Jokių priklausomybių diegti nereikia.

    node server.js
    # http://localhost:3000

## Diegimas į Render
1. Įkelkite šį aplankalą į GitHub.
2. Render: **New → Blueprint** (jis perskaitys `render.yaml`) arba **New → Web Service**: Runtime `Node`, Build `echo no build`, Start `node server.js`.
3. Būtinai Web Service, o ne Static Site – serveris pasiima duomenis iš stops.lt vietoj naršyklės.

Nemokamas Render planas užmiega po ~15 min be lankytojų, pirmas atidarymas tada trunka ~30 s.

## Struktūra
- `server.js` – `/api/gps`, `/api/gtfs.zip`, `/api/health` ir statiniai failai
- `public/index.html` – visa svetainė

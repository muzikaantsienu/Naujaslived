# Vilniaus viešasis transportas – entuziastams

Autobusų ir troleibusų žemėlapis, garažo numeriai, maršrutai, stotelės ir tvarkaraščiai.
Duomenys: stops.lt (`gps_full.txt` kas 10 s, `gtfs.zip` kartą per parą; atsarginis GTFS – Mobility Database).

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

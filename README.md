# VT Radaras – Vilniaus viešojo transporto PWA

Android ir kompiuteriui pritaikyta svetainė: GPS žemėlapis, garažinių numerių paieška, stotelės, maršrutai ir GTFS tvarkaraščiai.

## Duomenų šaltiniai
- GPS realiuoju laiku: `https://stops.lt/vilnius/gps_full.txt`
- Vilniaus GTFS: `https://www.stops.lt/vilnius/vilnius/gtfs.zip`
- Mobility Database GTFS: `https://files.mobilitydatabase.org/mdb-1044/mdb-1044-202612200015/mdb-1044-202612200015.zip`
- JUDU atviri duomenys: `https://judu.lt/atviri-duomenys/`

## Funkcijos
- Gyvas autobusų ir troleibusų žemėlapis, garažinis numeris, greitis, kryptis ir GPS atnaujinimas kas 15 s.
- Stotelių paieška, stotelės išvykimų sąrašas ir atvykimai paspaudus žemėlapio stotelę.
- Maršrutų katalogas, vieno reiso stotelių seka ir suplanuoti laikai.
- Tvarkaraščių paieška pagal maršrutą, stotelę ir savaitės dieną.
- PWA įdiegimas Android telefone per Chrome.

## Paleidimas
Reikia Node.js 20+. Paleisti `npm start`, tada atidaryti `http://localhost:3000`.

## Diegimas Render
1. Įkelk VISUS šio aplanko failus į GitHub saugyklos pagrindinį katalogą.
2. Render svetainėje pasirink **New → Blueprint**, prijunk GitHub saugyklą.
3. Render aptiks `render.yaml` ir sukurs svetainę. Atidaryk suteiktą HTTPS adresą.
4. Android Chrome meniu pasirink **Add to Home screen / Įtraukti į pagrindinį ekraną**.

Serverio tarpininkai `/api/gps`, `/api/gtfs.zip`, `/api/mobility.zip` išsprendžia naršyklės CORS apribojimus. GTFS tvarkaraščių tikslumas priklauso nuo šaltinio failų, jų galiojimo datų ir reisų kalendoriaus.

// Tests : node tests/test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const G = require('../gtfs.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
(async () => {
  // 1. Extraction depuis le GTFS de test
  const buf = fs.readFileSync(path.join(__dirname, 'fixture.zip'));
  const d = await G.fromZip(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  ok(d.trips.length === 3, 'lignes 5/19 seulement, sens gare uniquement : ' + d.trips.length);
  ok(d.origin === 'P+R Simone Veil' && d.destination === 'Gare La Rochelle - Jean Moulin', 'noms des arrêts');
  ok(d.feed_start === '20261123' && d.feed_end === '20270702', 'validité');
  ok(d.services.WK.rem.includes('20261225') && d.services.SA.add.includes('20261224'), 'exceptions calendrier');
  const php = JSON.parse(fs.readFileSync(process.argv[2] || require('os').devNull, 'utf8') || 'null');
  if (php) {
    const strip = x => JSON.stringify(Object.assign({}, x, { generated_at: 0 }));
    ok(strip(php) === strip(d), 'PHP et JS produisent le même horaires.json');
  }

  // 2. Calendrier
  const mon = new Date(2026, 11, 14), sat = new Date(2026, 11, 19), xmas = new Date(2026, 11, 25), thu24 = new Date(2026, 11, 24);
  ok(G.serviceRuns(d.services.WK, mon) && !G.serviceRuns(d.services.WK, sat), 'semaine vs samedi');
  ok(!G.serviceRuns(d.services.WK, xmas), 'jour supprimé');
  ok(G.serviceRuns(d.services.SA, thu24), 'jour ajouté');
  ok(!G.serviceRuns(d.services.WK, new Date(2027, 6, 5)), 'après la fin');

  // 3. Calcul sur les vraies données
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'horaires.json'), 'utf8'));
  const s = G.toSec;
  // Mercredi 16/12/2026, train 08:10 -> limite 08:00 -> bus 5 de 07:55 (arrivée 07:58:18)
  let p = G.plan(real, new Date(2026, 11, 16), s('08:10:00'), 600);
  ok(p.options[0].dep === '07:55:00' && p.options[0].line === '5', 'semaine 08:10 -> ' + p.options[0].dep);
  ok(p.nextTooLate.dep === '08:10:00', 'bus suivant trop juste');
  // Limite exacte : train 08:08:18 impossible (minutes), train 08:09 -> limite 07:59:00 >= 07:58:18 -> 07:55
  p = G.plan(real, new Date(2026, 11, 16), s('08:08:00'), 600);
  ok(p.options[0].dep === '07:52:00' && p.options[0].line === '19', 'train 08:08 -> limite 07:58:00 < 07:58:18 -> 19 de 07:52');
  // Samedi 19/12/2026, train 09:00 -> limite 08:50 -> bus 5 de 08:42 (arr 08:44:38)
  p = G.plan(real, new Date(2026, 11, 19), s('09:00:00'), 600);
  ok(p.options[0].dep === '08:42:00', 'samedi -> ' + p.options[0].dep);
  // Dimanche : aucun bus
  p = G.plan(real, new Date(2026, 11, 20), s('09:00:00'), 600);
  ok(p.busesToday === 0, 'dimanche sans bus');
  // 25 décembre : aucun bus
  p = G.plan(real, new Date(2026, 11, 25), s('09:00:00'), 600);
  ok(p.busesToday === 0, 'Noël sans bus');
  // 24 décembre (service spécial X) : pas de doublons
  p = G.plan(real, new Date(2026, 11, 24), s('09:00:00'), 600);
  const keys = p.options.map(t => t.line + t.dep);
  ok(new Set(keys).size === keys.length && p.options[0].dep === '08:41:00', '24/12 sans doublon -> ' + p.options[0].dep);
  // Train trop tôt
  p = G.plan(real, new Date(2026, 11, 16), s('06:10:00'), 600);
  ok(p.options.length === 0 && p.nextTooLate.dep === '06:04:00', 'train trop tôt');
  console.log(n + ' tests OK');
})().catch(e => { console.error('ÉCHEC :', e.message); process.exit(1); });

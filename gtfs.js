/*
 * gtfs.js — lecture d'un GTFS (.zip) et extraction des passages utiles.
 * Fonctionne dans le navigateur (import manuel d'un GTFS) et sous Node (tests).
 * Aucune dépendance : le zip est décompressé avec DecompressionStream.
 */
(function (root) {
  'use strict';

  const CONFIG = {
    // Arrêt de départ : P+R Simone Veil (nom officiel dans le GTFS Yélo)
    originPattern: /sim(one?)?\s*veil/i,
    // Arrêt d'arrivée
    destinationPattern: /^gare la rochelle\s*-\s*jean moulin$/i,
    // Lignes retenues (route_short_name)
    lines: ['5', '19'],
    source: 'https://transport.data.gouv.fr/datasets/arrets-horaires-et-parcours-theoriques-des-reseaux-naq-lro-nva-m-1',
  };

  // ---------- ZIP ----------
  async function unzip(buffer, wanted) {
    const dv = new DataView(buffer);
    let eocd = -1;
    for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("Ce fichier n'est pas un zip valide.");
    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const out = {};
    const dec = new TextDecoder('utf-8');
    for (let k = 0; k < count; k++) {
      if (dv.getUint32(off, true) !== 0x02014b50) throw new Error('Zip corrompu.');
      const method = dv.getUint16(off + 10, true);
      const csize = dv.getUint32(off + 20, true);
      const nl = dv.getUint16(off + 28, true), el = dv.getUint16(off + 30, true), cl = dv.getUint16(off + 32, true);
      const lho = dv.getUint32(off + 42, true);
      const name = dec.decode(new Uint8Array(buffer, off + 46, nl)).split('/').pop();
      off += 46 + nl + el + cl;
      if (!wanted.includes(name)) continue;
      const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
      const data = new Uint8Array(buffer, start, csize);
      if (method === 0) out[name] = dec.decode(data);
      else if (method === 8) {
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        out[name] = await new Response(stream).text();
      } else throw new Error('Méthode de compression non gérée : ' + method);
    }
    return out;
  }

  // ---------- CSV ----------
  function splitLine(line) {
    const out = [];
    let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
      else if (c === ',' && !q) { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out;
  }
  // Itère sur les lignes d'un CSV GTFS sans tout charger en objets.
  function eachRow(text, fn) {
    const lines = text.replace(/^﻿/, '').split(/\r?\n/);
    const header = splitLine(lines[0]).map(s => s.trim());
    const idx = {};
    header.forEach((h, i) => { idx[h] = i; });
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i]) continue;
      fn(splitLine(lines[i]), idx);
    }
  }
  function rows(text) {
    const res = [];
    eachRow(text, (v, idx) => {
      const o = {};
      for (const k in idx) o[k] = v[idx[k]];
      res.push(o);
    });
    return res;
  }

  // ---------- Extraction ----------
  function extract(files, config) {
    const cfg = Object.assign({}, CONFIG, config || {});
    for (const f of ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt']) {
      if (!files[f]) throw new Error('Fichier manquant dans le GTFS : ' + f);
    }
    const stops = rows(files['stops.txt']);
    const parentOf = {};
    stops.forEach(s => { parentOf[s.stop_id] = s.parent_station || s.stop_id; });
    const originIds = new Set(), destIds = new Set();
    let originName = null, destName = null;
    stops.forEach(s => {
      const name = (s.stop_name || '').trim();
      if (cfg.originPattern.test(name)) { originIds.add(parentOf[s.stop_id]); originName = originName || name; }
      if (cfg.destinationPattern.test(name)) { destIds.add(parentOf[s.stop_id]); destName = destName || name; }
    });
    if (!originIds.size) throw new Error("Arrêt de départ introuvable dans le GTFS (Simone Veil).");
    if (!destIds.size) throw new Error("Arrêt d'arrivée introuvable dans le GTFS (Gare La Rochelle - Jean Moulin).");

    const routeLine = {};
    rows(files['routes.txt']).forEach(r => { routeLine[r.route_id] = (r.route_short_name || '').trim(); });
    const tripInfo = {};
    rows(files['trips.txt']).forEach(t => {
      const line = routeLine[t.route_id];
      if (cfg.lines.includes(line)) tripInfo[t.trip_id] = { line, service: t.service_id, headsign: t.trip_headsign || '' };
    });

    const seen = {};
    eachRow(files['stop_times.txt'], (v, idx) => {
      const tid = v[idx.trip_id];
      if (!tripInfo[tid]) return;
      const p = parentOf[v[idx.stop_id]] || v[idx.stop_id];
      const isO = originIds.has(p), isD = destIds.has(p);
      if (!isO && !isD) return;
      const rec = seen[tid] || (seen[tid] = {});
      const seq = +v[idx.stop_sequence];
      if (isO && (!rec.o || seq < rec.o.seq)) rec.o = { seq, t: v[idx.departure_time] || v[idx.arrival_time] };
      if (isD && (!rec.d || seq > rec.d.seq)) rec.d = { seq, t: v[idx.arrival_time] || v[idx.departure_time] };
    });

    const trips = [];
    const usedServices = new Set();
    for (const tid in seen) {
      const r = seen[tid];
      if (r.o && r.d && r.o.seq < r.d.seq) {
        const ti = tripInfo[tid];
        trips.push({ line: ti.line, dep: r.o.t.trim(), arr: r.d.t.trim(), service: ti.service, headsign: ti.headsign });
        usedServices.add(ti.service);
      }
    }
    trips.sort((a, b) => toSec(a.dep) - toSec(b.dep) || a.line.localeCompare(b.line));

    const services = {};
    usedServices.forEach(s => { services[s] = { start: null, end: null, days: '0000000', add: [], rem: [] }; });
    let feedStart = null, feedEnd = null;
    const bump = d => { if (!d) return; if (!feedStart || d < feedStart) feedStart = d; if (!feedEnd || d > feedEnd) feedEnd = d; };
    if (files['calendar.txt']) {
      rows(files['calendar.txt']).forEach(c => {
        bump(c.start_date); bump(c.end_date);
        const s = services[c.service_id];
        if (!s) return;
        s.start = c.start_date; s.end = c.end_date;
        s.days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(d => c[d] === '1' ? '1' : '0').join('');
      });
    }
    if (files['calendar_dates.txt']) {
      rows(files['calendar_dates.txt']).forEach(c => {
        bump(c.date);
        const s = services[c.service_id];
        if (!s) return;
        (c.exception_type === '1' ? s.add : s.rem).push(c.date);
      });
    }
    let feedVersion = null;
    if (files['feed_info.txt']) {
      const fi = rows(files['feed_info.txt'])[0] || {};
      if (fi.feed_start_date) feedStart = fi.feed_start_date;
      if (fi.feed_end_date) feedEnd = fi.feed_end_date;
      feedVersion = fi.feed_version || null;
    }
    if (!trips.length) throw new Error('Aucun passage des lignes ' + cfg.lines.join(' / ') + ' trouvé entre les deux arrêts.');

    return {
      format: 1,
      generated_at: new Date().toISOString(),
      source: cfg.source,
      feed_start: feedStart,
      feed_end: feedEnd,
      feed_version: feedVersion,
      origin: originName,
      destination: destName,
      lines: cfg.lines,
      services,
      trips,
    };
  }

  async function fromZip(buffer, config) {
    const files = await unzip(buffer, ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt', 'calendar.txt', 'calendar_dates.txt', 'feed_info.txt']);
    return extract(files, config);
  }

  // ---------- Calcul ----------
  function toSec(hms) {
    const p = String(hms).split(':').map(Number);
    return p[0] * 3600 + (p[1] || 0) * 60 + (p[2] || 0);
  }
  function ymd(date) {
    return date.getFullYear() + String(date.getMonth() + 1).padStart(2, '0') + String(date.getDate()).padStart(2, '0');
  }
  function serviceRuns(svc, date) {
    if (!svc) return false;
    const d = ymd(date);
    if (svc.rem.includes(d)) return false;
    if (svc.add.includes(d)) return true;
    if (!svc.start || d < svc.start || d > svc.end) return false;
    const dow = (date.getDay() + 6) % 7; // lundi = 0
    return svc.days[dow] === '1';
  }
  // Renvoie les bus du jour arrivant au plus tard à trainSec - marginSec, du plus tardif au plus tôt.
  function plan(data, date, trainSec, marginSec) {
    const deadline = trainSec - marginSec;
    const today = data.trips.filter(t => serviceRuns(data.services[t.service], date));
    const seen = new Set();
    const uniq = today.filter(t => { const k = t.line + t.dep + t.arr; if (seen.has(k)) return false; seen.add(k); return true; });
    const ok = uniq.filter(t => toSec(t.arr) <= deadline)
      .sort((a, b) => toSec(b.dep) - toSec(a.dep) || toSec(a.arr) - toSec(b.arr));
    const tooLate = uniq.filter(t => toSec(t.arr) > deadline).sort((a, b) => toSec(a.dep) - toSec(b.dep));
    return { deadline, options: ok, nextTooLate: tooLate[0] || null, busesToday: uniq.length };
  }

  const api = { CONFIG, unzip, extract, fromZip, plan, serviceRuns, toSec, ymd, rows };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BusGTFS = api;
})(typeof self !== 'undefined' ? self : this);

/* app.js — interface de la webapp « Bus vers la gare » */
(function () {
  'use strict';
  const G = window.BusGTFS;
  const $ = s => document.querySelector(s);
  const LS_SETTINGS = 'busgare.settings';
  const LS_IMPORTED = 'busgare.importedData';
  const LS_AUTOUPDATE = 'busgare.lastAutoUpdate';
  const WARN_DAYS_BEFORE_END = 21;
  const OLD_DATA_DAYS = 120;

  let serverData = null;   // data/horaires.json
  let importedData = null; // GTFS importé sur cet appareil
  let data = null;         // données utilisées
  let lastGenerated = null;

  // ---------- Réglages ----------
  const defaults = { margin: 10, walk: 0, lines: ['5', '19'] };
  function loadSettings() {
    try { return Object.assign({}, defaults, JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}')); }
    catch (e) { return Object.assign({}, defaults); }
  }
  function saveSettings() {
    const s = {
      margin: clampInt($('#margin').value, 0, 60, 10),
      walk: clampInt($('#walk').value, 0, 60, 0),
      lines: [...document.querySelectorAll('input[name=line]:checked')].map(i => i.value),
    };
    localStorage.setItem(LS_SETTINGS, JSON.stringify(s));
    return s;
  }
  function clampInt(v, min, max, dflt) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
  }

  // ---------- Dates / heures ----------
  const pad = n => String(n).padStart(2, '0');
  function fmtSec(sec, roundUp) {
    let m = roundUp ? Math.ceil(sec / 60) : Math.floor(sec / 60);
    m = ((m % 1440) + 1440) % 1440;
    return pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  }
  function parseYmd(s) { return s ? new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) : null; }
  function fmtDate(d) { return d ? d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '?'; }
  function fmtShort(d) { return d ? d.toLocaleDateString('fr-FR') : '?'; }
  function todayLocal() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
  function inputDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function daysBetween(a, b) { return Math.round((b - a) / 86400000); }

  // ---------- Chargement des données ----------
  async function loadServerData() {
    const r = await fetch('data/horaires.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  function loadImported() {
    try { return JSON.parse(localStorage.getItem(LS_IMPORTED) || 'null'); } catch (e) { return null; }
  }
  // Données importées prioritaires seulement si plus récentes que celles du serveur.
  function pickData() {
    if (importedData && (!serverData || (importedData.feed_end || '') > (serverData.feed_end || '') ||
        ((importedData.feed_end || '') === (serverData.feed_end || '') && importedData.generated_at > serverData.generated_at))) {
      data = importedData; data._origin = 'import';
    } else if (serverData) {
      data = serverData; data._origin = 'serveur';
    } else data = null;
  }

  // ---------- Contrôles de cohérence ----------
  function checkData(date) {
    const issues = [];
    if (!data) { issues.push({ level: 'err', msg: "Aucune donnée horaire disponible. Importe un fichier GTFS dans « Données horaires »." }); return issues; }
    const today = todayLocal();
    const end = parseYmd(data.feed_end), start = parseYmd(data.feed_start);
    if (end && today > end) {
      issues.push({ level: 'err', update: true, msg: `Les horaires ont expiré le ${fmtShort(end)}. Mets-les à jour.` });
    } else if (end && daysBetween(today, end) <= WARN_DAYS_BEFORE_END) {
      issues.push({ level: 'warn', update: true, msg: `Les horaires ne sont valables que jusqu'au ${fmtShort(end)}. Pense à les mettre à jour.` });
    }
    if (date && end && date > end) issues.push({ level: 'err', update: true, msg: `Pas d'horaires pour le ${fmtShort(date)} : les données s'arrêtent au ${fmtShort(end)}.` });
    if (date && start && date < start) issues.push({ level: 'warn', msg: `Le ${fmtShort(date)} est avant le début des données (${fmtShort(start)}).` });
    const gen = data.generated_at ? new Date(data.generated_at) : null;
    if (gen && daysBetween(gen, today) > OLD_DATA_DAYS) {
      issues.push({ level: 'warn', update: true, msg: `Les données datent du ${fmtShort(gen)}. Le réseau a pu changer ses horaires depuis.` });
    }
    const settings = loadSettings();
    const missing = settings.lines.filter(l => !data.trips.some(t => t.line === l));
    if (missing.length) issues.push({ level: 'warn', update: true, msg: `Aucun passage trouvé pour la ligne ${missing.join(', ')} dans les données : ligne renommée ou modifiée ?` });
    if (date && (!end || date <= end) && (!start || date >= start)) {
      const n = data.trips.filter(t => settings.lines.includes(t.line) && G.serviceRuns(data.services[t.service], date)).length;
      const dow = date.getDay();
      if (n === 0 && dow !== 0) issues.push({ level: 'warn', msg: `Aucun bus ${settings.lines.join('/')} prévu le ${fmtDate(date)} (jour férié ?). Vérifie sur le site Yélo.` });
    }
    return issues;
  }
  function showBanner(issues) {
    const b = $('#banner');
    if (!issues.length) { b.hidden = true; return; }
    const worst = issues.some(i => i.level === 'err') ? 'err' : 'warn';
    b.className = 'banner ' + worst;
    b.innerHTML = issues.map(i => '⚠️ ' + escapeHtml(i.msg)).join('<br>') +
      (issues.some(i => i.update) ? '<br><button type="button" class="secondary" id="banner-update">Mettre à jour les horaires</button>' : '');
    b.hidden = false;
    const btn = $('#banner-update');
    if (btn) btn.onclick = () => { $('#data-panel').open = true; $('#data-panel').scrollIntoView({ behavior: 'smooth' }); };
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  // ---------- Calcul ----------
  function badge(line) { return `<span class="badge l${escapeHtml(line)}">${escapeHtml(line)}</span>`; }
  function compute() {
    const settings = saveSettings();
    const dateStr = $('#date').value, trainStr = $('#train').value;
    const date = dateStr ? new Date(dateStr + 'T00:00:00') : null;
    showBanner(checkData(date));
    const res = $('#result');
    if (!data || !date || !trainStr) { res.hidden = true; return; }
    const trainSec = G.toSec(trainStr + ':00');
    const marginSec = settings.margin * 60;
    const filtered = Object.assign({}, data, { trips: data.trips.filter(t => settings.lines.includes(t.line)) });
    const p = G.plan(filtered, date, trainSec, marginSec);
    let html = '';
    if (!settings.lines.length) {
      html = '<p>Choisis au moins une ligne dans les réglages.</p>';
    } else if (p.busesToday === 0) {
      html = `<p class="big">Aucun bus ${settings.lines.join(' / ')} ne circule le ${fmtDate(date)} d'après les horaires.</p>` +
        (date.getDay() === 0 ? '<p class="note">Le dimanche, les lignes 5 et 19 ne circulent pas (réseau du dimanche « D »).</p>' : '');
    } else if (!p.options.length) {
      html = `<p class="big">Aucun bus ne permet d'arriver à la gare avant ${fmtSec(p.deadline)} (train ${trainStr} − ${settings.margin} min).</p>`;
      if (p.nextTooLate) html += `<p class="note">Premier bus du jour : ${badge(p.nextTooLate.line)} ${fmtSec(G.toSec(p.nextTooLate.dep))}, arrivée ${fmtSec(G.toSec(p.nextTooLate.arr), true)}.</p>`;
    } else {
      const best = p.options[0];
      const dep = G.toSec(best.dep), arr = G.toSec(best.arr);
      const spare = Math.floor((trainSec - arr) / 60);
      html += settings.walk > 0
        ? `<p class="big">Pars de chez toi à</p><div class="time">${fmtSec(dep - settings.walk * 60)}</div>
           <p class="detail">pour prendre le ${badge(best.line)} de <strong>${fmtSec(dep)}</strong> à ${escapeHtml(data.origin || 'Simone Veil')}</p>`
        : `<p class="big">Prends le bus à</p><div class="time">${fmtSec(dep)}</div>
           <p class="detail">${badge(best.line)} direction ${escapeHtml(best.headsign)}, arrêt ${escapeHtml(data.origin || 'Simone Veil')}</p>`;
      html += `<p class="detail">Arrivée ${escapeHtml(data.destination || 'Gare')} à <strong>${fmtSec(arr, true)}</strong>, soit ${spare} min avant ton train de ${trainStr}.</p>`;
      const alts = p.options.slice(1, 3);
      if (alts.length) {
        html += '<p class="note">Pour plus de marge :</p><ul class="alts">' + alts.map(t =>
          `<li>${badge(t.line)} <span class="h">${fmtSec(G.toSec(t.dep))}</span><span class="m">→ arrivée ${fmtSec(G.toSec(t.arr), true)} · ${Math.floor((trainSec - G.toSec(t.arr)) / 60)} min avant le train</span></li>`).join('') + '</ul>';
      }
      if (p.nextTooLate) {
        html += `<p class="note">Le bus suivant (${badge(p.nextTooLate.line)} ${fmtSec(G.toSec(p.nextTooLate.dep))}, arrivée ${fmtSec(G.toSec(p.nextTooLate.arr), true)}) serait trop juste.</p>`;
      }
    }
    html += '<p class="note">Horaires théoriques : un retard du bus n\'est pas pris en compte.</p>';
    res.innerHTML = html;
    res.hidden = false;
  }

  // ---------- Panneau données ----------
  function renderDataInfo() {
    const el = $('#data-info');
    if (!data) { el.innerHTML = '<p>Aucune donnée chargée.</p>'; }
    else {
      el.innerHTML = `<dl>
        <dt>Données utilisées</dt><dd>${data._origin === 'import' ? 'GTFS importé sur cet appareil' : 'Fichier du serveur (data/horaires.json)'}</dd>
        <dt>Validité</dt><dd>du ${fmtShort(parseYmd(data.feed_start))} au ${fmtShort(parseYmd(data.feed_end))}</dd>
        <dt>Générées le</dt><dd>${data.generated_at ? new Date(data.generated_at).toLocaleString('fr-FR') : '?'}</dd>
        <dt>Passages trouvés</dt><dd>${data.trips.length} (lignes ${escapeHtml(data.lines.join(', '))})</dd>
      </dl>`;
    }
    $('#btn-reset').hidden = !importedData;
    $('#btn-download').hidden = !data;
  }
  function msg(text) { $('#data-msg').textContent = text; }

  async function serverUpdate(auto) {
    const btn = $('#btn-server-update');
    btn.disabled = true;
    if (!auto) msg('Mise à jour en cours…');
    try {
      const r = await fetch('update.php' + (auto ? '?auto=1' : ''), { cache: 'no-store' });
      const ct = r.headers.get('content-type') || '';
      if (!ct.includes('json')) throw new Error("update.php n'est pas disponible sur ce serveur (PHP requis). Utilise l'import manuel.");
      const j = await r.json();
      if (!j.ok) throw new Error(j.message || 'échec');
      serverData = await loadServerData();
      pickData(); renderDataInfo(); compute();
      msg(j.message || 'Horaires mis à jour.');
    } catch (e) {
      if (!auto) msg('Mise à jour impossible : ' + e.message);
    } finally { btn.disabled = false; }
  }

  async function importFile(file) {
    msg('Lecture du GTFS…');
    try {
      const buf = await file.arrayBuffer();
      const d = await G.fromZip(buf);
      importedData = d;
      try { localStorage.setItem(LS_IMPORTED, JSON.stringify(d)); }
      catch (e) { msg('Attention : impossible de mémoriser l\'import sur cet appareil.'); }
      pickData();
      if (data !== importedData) {
        msg(`GTFS lu (${d.trips.length} passages, valable jusqu'au ${fmtShort(parseYmd(d.feed_end))}), mais les données du serveur sont plus récentes : elles restent utilisées.`);
      } else {
        msg(`GTFS importé : ${d.trips.length} passages, valable jusqu'au ${fmtShort(parseYmd(d.feed_end))}. Télécharge horaires.json pour mettre à jour le serveur.`);
      }
      renderDataInfo(); compute();
    } catch (e) {
      msg('Import impossible : ' + e.message);
    }
  }

  function download() {
    const copy = Object.assign({}, data); delete copy._origin;
    const blob = new Blob([JSON.stringify(copy, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'horaires.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- Démarrage ----------
  async function init() {
    const s = loadSettings();
    $('#margin').value = s.margin;
    $('#walk').value = s.walk;
    document.querySelectorAll('input[name=line]').forEach(i => { i.checked = s.lines.includes(i.value); });
    $('#date').value = inputDate(new Date());
    // Liens directs possibles : index.html?train=08:10&date=2026-12-16
    const q = new URLSearchParams(location.search);
    if (/^\d{2}:\d{2}$/.test(q.get('train') || '')) $('#train').value = q.get('train');
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.get('date') || '')) $('#date').value = q.get('date');

    $('#form').addEventListener('submit', e => { e.preventDefault(); compute(); });
    ['#train', '#date', '#margin', '#walk'].forEach(sel => $(sel).addEventListener('input', compute));
    document.querySelectorAll('input[name=line]').forEach(i => i.addEventListener('change', compute));
    $('#btn-server-update').addEventListener('click', () => serverUpdate(false));
    $('#gtfs-file').addEventListener('change', e => { if (e.target.files[0]) importFile(e.target.files[0]); e.target.value = ''; });
    $('#btn-download').addEventListener('click', download);
    $('#btn-reset').addEventListener('click', () => {
      localStorage.removeItem(LS_IMPORTED); importedData = null; pickData(); renderDataInfo(); compute();
      msg('Données importées supprimées de cet appareil.');
    });

    importedData = loadImported();
    try { serverData = await loadServerData(); } catch (e) { serverData = null; }
    pickData(); renderDataInfo(); compute();

    // Mise à jour automatique (une fois par jour max) si les données expirent bientôt.
    const needs = checkData(null).some(i => i.update);
    const last = +localStorage.getItem(LS_AUTOUPDATE) || 0;
    if (needs && Date.now() - last > 86400000) {
      localStorage.setItem(LS_AUTOUPDATE, String(Date.now()));
      serverUpdate(true);
    }

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }
  init();
})();

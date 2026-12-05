'use strict';
/*
 * Gutschein-App „Islandpferde erleben“ – Islandpferdehof Hestur og Maður.
 * Alle Daten bleiben im Speicher dieses Geräts (localStorage). Nichts wird ins Internet geschickt.
 * Das PDF entsteht aus der Vorlage gutschein-app-vorlage.pdf (siehe pdf.js).
 */
const VERSION = '1.0';
const HOF = { name: 'Hestur og Maður', inhaberin: 'Anne Margraf', strasse: 'Tanger Hauptstraße 82', ort: '26689 Apen' };
// Farben des Entwurfs (aus dem Hoflogo abgeleitet)
const FARBE = { blau: '#013088', text: '#2E3747', stein: '#878B93', sand: '#BFAB85', rot: '#D20F3B', tinte: '#1F2638' };
const LEISTUNGEN = ['Islandpferde erleben', '50 Euro', '100 Euro'];
const KUERZEL = [['A', 'Anne'], ['M', 'Matthias']];
const FELDNAMEN = { nummer: 'Nr.', fuer: 'Für', leistung: 'Leistung oder Wert', von: 'Von', gueltig: 'Gültig bis', widmung: 'Widmung', kontakt: 'Kontaktzeile' };

/* ================= Start-Protokoll ================= */
// Im Heimnetz-Betrieb meldet die App dem Mac, wie weit der Start ist (nur Schritte und Fehler, keine Daten).
const MELDEN = location.protocol === 'http:' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
function melden(text) {
  if (!MELDEN) return;
  try { fetch('protokoll', { method: 'POST', body: String(text).slice(0, 600), keepalive: true }).catch(() => {}); } catch (_) { /* egal */ }
}
let startSchritt = 'Start';
function schritt(name) { startSchritt = name; melden(`Schritt: ${name}`); }
function mitZeitlimit(versprechen, ms, text) {
  return Promise.race([versprechen, new Promise((_, fehl) => setTimeout(() => fehl(new Error(text || 'Zeitüberschreitung')), ms))]);
}

/* ================= Helfer ================= */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad2 = (n) => String(n).padStart(2, '0');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const heute = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
function datumDE(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const [j, m, t] = iso.split('-');
  return `${t}.${m}.${j}`;
}
function plusJahre(iso, n) {
  const [j, m, t] = (iso || heute()).split('-').map(Number);
  const d = new Date(j + n, m - 1, t);
  if (d.getMonth() !== m - 1) d.setDate(0); // 29. Februar abfangen
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/* ================= Speicher (localStorage) ================= */
const K = { einst: 'gutschein.einstellungen', liste: 'gutschein.liste', entwurf: 'gutschein.entwurf' };
function lade(key, fallback) {
  try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : fallback; } catch (_) { return fallback; }
}
function sichere(key, wert) {
  try { localStorage.setItem(key, JSON.stringify(wert)); return true; } catch (e) { fehler(new Error(`Speichern nicht möglich: ${e.message}`)); return false; }
}

const STANDARD_EINST = { kuerzel: '', naechsteNr: 1, telefon: '', email: '', vorbelegungErledigt: false };
const S = {
  einst: { ...STANDARD_EINST },
  liste: [],          // ausgestellte Gutscheine
  entwurf: null,      // der Gutschein im Reiter „Neu“
  tab: 'neu',
  V: null,            // vorlage-felder.json
  vorlageBytes: null, // gutschein-app-vorlage.pdf
};

function neuerEntwurf() {
  return { id: uid(), nr: '', nrAuto: true, fuer: '', von: '', leistung: LEISTUNGEN[0], gueltig: '', widmung: '', ausgestellt: heute(), gespeichert: false };
}
const einstSichern = () => sichere(K.einst, S.einst);
const listeSichern = () => sichere(K.liste, S.liste);
let entwurfTimer = null;
function entwurfSichern(sofort) {
  clearTimeout(entwurfTimer);
  if (sofort) { sichere(K.entwurf, S.entwurf); return; }
  entwurfTimer = setTimeout(() => sichere(K.entwurf, S.entwurf), 300);
}
const entwurfLeer = (e) => !e.fuer && !e.von && !e.widmung && (!e.leistung || e.leistung === LEISTUNGEN[0]) && !e.gueltig;

/* ================= Nummern ================= */
function nummer(einst, datumISO) {
  const jahr = (datumISO || heute()).slice(0, 4);
  return `${(einst.kuerzel || 'G').toUpperCase()}-${jahr}-${String(parseInt(einst.naechsteNr, 10) || 1).padStart(3, '0')}`;
}
const entwurfNr = (e) => (e.nrAuto ? nummer(S.einst, e.ausgestellt) : e.nr);
// Hat jemand eine höhere Nummer von Hand eingetragen, zählt der Zähler weiter
function zaehlerNachziehen(nr) {
  const m = /^(.+)-(\d{4})-(\d+)$/.exec(nr || '');
  if (!m || m[1].toUpperCase() !== (S.einst.kuerzel || 'G').toUpperCase()) return;
  const n = parseInt(m[3], 10);
  if (n >= (parseInt(S.einst.naechsteNr, 10) || 1)) { S.einst.naechsteNr = n + 1; einstSichern(); }
}

/* ================= Werte für Vorschau und PDF ================= */
function kontaktZeile(einst) {
  const t = [];
  if (einst.telefon && einst.telefon.trim()) t.push(`Mobil ${einst.telefon.trim()}`);
  if (einst.email && einst.email.trim()) t.push(einst.email.trim());
  return t.join(' · ');
}
function werteFuer(e) {
  return {
    nummer: entwurfNr(e), fuer: e.fuer || '', leistung: e.leistung || '', von: e.von || '',
    gueltig: e.gueltig ? datumDE(e.gueltig) : '', widmung: e.widmung || '', kontakt: kontaktZeile(S.einst),
  };
}
const layoutFuer = (e) => (S.V ? PDF.layout(S.V, werteFuer(e)) : null);

/* ================= Meldungen ================= */
let toastTimer = null;
function toast(text, ms = 2600) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
function fehler(e) {
  console.error(e);
  versteckeLaden();
  toast(`Fehler: ${e && e.message ? e.message : e}`, 5000);
}
function zeigeLaden(text) { $('#laden-text').textContent = text || 'Bitte warten …'; $('#laden').hidden = false; }
function versteckeLaden() { $('#laden').hidden = true; }
function oeffneOverlay(html) {
  const ov = $('#overlay');
  ov.innerHTML = html;
  ov.hidden = false;
  ov.onclick = null;
  document.documentElement.classList.add('gesperrt');
  return ov;
}
function schliesseOverlay() {
  const ov = $('#overlay');
  ov.hidden = true;
  ov.innerHTML = '';
  ov.onclick = null;
  document.documentElement.classList.remove('gesperrt');
}
function setzeKopf(titel, unter) { $('#titel').textContent = titel; $('#untertitel').textContent = unter || ''; }

/* ================= Der Gutschein als Bild (SVG) =================
 * Maße in Millimetern wie im Entwurf (gutschein_hof.py): A5 quer, 210 × 148 mm.
 * Die Feldtexte kommen aus dem gleichen Layout wie im PDF (pdf.js), damit beides übereinstimmt. */
const PT = 25.4 / 72; // 1 pt in mm
const BESCHREIBUNG = [
  'Auf unserem Hof erfährst Du einiges über',
  'Islandpferde: wie sie nach Island gekommen sind,',
  'warum sie sich so entwickelt haben – und warum sie',
  'so besondere Pferde geworden sind. Nach einer',
  'Vorführung der verschiedenen Gänge kannst Du eins',
  'der Pferde selbst putzen, satteln und reiten und auch',
  'selbst den Tölt erleben. Wir freuen uns auf Dich.',
];
// Beschriftungen und ihre Breite in mm (Avenir Next Medium 6,2 pt, gesperrt), aus dem Entwurf
const LABELS = { nummer: ['NR.', 4.517], fuer: ['FÜR', 5.06], leistung: ['LEISTUNG ODER WERT', 31.593], von: ['VON', 5.867], gueltig: ['GÜLTIG BIS', 15.831], widmung: ['PERSÖNLICHE WIDMUNG', 35.059] };
const KLEINGEDRUCKT = ['Einzulösen nach Absprache. Keine Barauszahlung.', 'Ohne eingetragenes Datum gilt der Gutschein drei Jahre ab Ausstellung.'];

function svgGutschein(werte, lay) {
  const n = (v) => Math.round(v * 1000) / 1000;
  const cx = 45.3, RX0 = 92, RX1 = 192;
  const T = (x, y, text, o) => {
    const a = [`x="${n(x)}"`, `y="${n(y)}"`, `font-size="${n(o.pt * PT)}"`, `fill="${o.fill || FARBE.text}"`, `class="${o.cls}"`];
    if (o.anchor) a.push(`text-anchor="${o.anchor}"`);
    if (o.ls) a.push(`letter-spacing="${n(o.ls * PT)}"`);
    return `<text ${a.join(' ')}>${esc(text)}</text>`;
  };
  const linie = (x1, y1, x2, y2, pt = 0.4, farbe = FARBE.sand) => `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${farbe}" stroke-width="${n(pt * PT)}"/>`;
  const raute = (x, y, r = 0.8, farbe = FARBE.sand) => `<polygon points="${n(x)},${n(y - r)} ${n(x + r)},${n(y)} ${n(x)},${n(y + r)} ${n(x - r)},${n(y)}" fill="${farbe}"/>`;
  const label = (x, y, text, anchor) => T(x, y, text, { pt: 6.2, ls: 1.3, fill: FARBE.stein, cls: 'avenir-med', anchor });
  const s = [];
  s.push('<rect x="0" y="0" width="210" height="148" fill="#fff"/>');
  s.push(`<rect x="7" y="7" width="196" height="134" fill="none" stroke="${FARBE.sand}" stroke-width="${n(0.8 * PT)}"/>`);
  s.push(`<rect x="8.6" y="8.6" width="192.8" height="130.8" fill="none" stroke="${FARBE.sand}" stroke-width="${n(0.3 * PT)}"/>`);
  s.push(linie(82, 20, 82, 128, 0.3), raute(82, 20), raute(82, 128));
  // linke Hälfte
  s.push(`<image href="hoflogo.png" x="${n(cx - 19.97)}" y="14" width="39.94" height="50" preserveAspectRatio="xMidYMid meet"/>`);
  s.push(T(cx, 69.5, 'ISLANDPFERDEHOF · TANGE', { pt: 6.4, ls: 1.8, fill: FARBE.stein, cls: 'avenir-med', anchor: 'middle' }));
  s.push(linie(cx - 9, 74.5, cx - 2, 74.5), linie(cx + 2, 74.5, cx + 9, 74.5), raute(cx, 74.5, 0.8, FARBE.rot));
  BESCHREIBUNG.forEach((z, i) => s.push(T(cx, 81.5 + i * 4.45, z, { pt: 9.4, fill: FARBE.text, cls: 'bask-i', anchor: 'middle' })));
  [`${HOF.name} · ${HOF.inhaberin}`, `${HOF.strasse} · ${HOF.ort}`]
    .forEach((z, i) => s.push(T(cx, 122 + i * 3.7, z, { pt: 6.4, ls: 0.15, fill: FARBE.stein, cls: 'avenir', anchor: 'middle' })));
  // rechte Hälfte
  s.push(T(RX0, 17.8, 'GESCHENKGUTSCHEIN', { pt: 6.4, ls: 1.8, fill: FARBE.stein, cls: 'avenir-med' }));
  s.push(label(RX1 - 24 - 2.5, 17.8, LABELS.nummer[0], 'end'), linie(RX1 - 24, 19, RX1, 19));
  s.push(T(RX0 - 0.8, 35.5, 'Islandpferde erleben', { pt: 31, fill: FARBE.blau, cls: 'bask-i' }), linie(RX0, 41, RX0 + 28, 41, 0.5));
  s.push(T(RX0, 48, 'Ein Gutschein für Dich', { pt: 13, fill: FARBE.text, cls: 'bask' }));
  s.push(T(RX0, 53.5, 'Dauer circa zwei Stunden · Termin nach Absprache · wetterabhängig', { pt: 6.8, ls: 0.15, fill: FARBE.stein, cls: 'avenir' }));
  const feldzeile = (x, oben, breite, key) => { const [text, lw] = LABELS[key]; s.push(label(x, oben - 1.3, text), linie(x + lw + 3, oben, x + breite, oben)); };
  feldzeile(RX0, 68, 100, 'fuer');
  feldzeile(RX0, 82, 100, 'leistung');
  feldzeile(RX0, 96, 40, 'von');
  feldzeile(RX1 - 54, 96, 54, 'gueltig');
  s.push(label(RX0, 102.6, LABELS.widmung[0]), linie(RX0, 123.5, RX1, 123.5));
  KLEINGEDRUCKT.forEach((z, i) => s.push(T(RX0, 130.8 + i * 3.3, z, { pt: 6.0, ls: 0.1, fill: FARBE.stein, cls: 'avenir' })));
  // eingetragene Werte, Lage aus dem PDF-Layout (pt → mm, y von unten → von oben)
  if (lay && S.V) {
    S.V.felder.forEach((f) => {
      const L = lay[f.name];
      if (!L) return;
      const helv = f.schrift === 'Helv';
      L.zeilen.forEach((z, i) => {
        if (z) s.push(T((f.rect[0] + L.x) * PT, 148 - (f.rect[1] + L.ys[i]) * PT, z, { pt: L.groesse, fill: helv ? FARBE.stein : FARBE.tinte, cls: helv ? 'helv' : 'feld' }));
      });
    });
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 148" class="gutschein" role="img" aria-label="Vorschau des Gutscheins">${s.join('')}</svg>`;
}

/* ================= Ansicht: Neu ================= */
const IST_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IST_APP = navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
function hinweisWeg() { try { return localStorage.getItem('installHinweisWeg') === '1'; } catch (_) { return false; } }
function htmlInstallHinweis() {
  if (!IST_IOS || IST_APP || hinweisWeg()) return '';
  return `<section class="karte install-hinweis" id="install-hinweis">
    <h2>Als App auf den Home-Bildschirm</h2>
    <ol>
      <li>In Safari auf <b>Teilen</b> tippen (Viereck mit Pfeil nach oben).<br>
        <small>Siehst du es nicht? Erst unten auf <b>•••</b> (drei Punkte) tippen, dann auf <b>Teilen</b>.</small></li>
      <li><b>„Zum Home-Bildschirm“</b> wählen (eventuell etwas nach unten wischen) → <b>Hinzufügen</b>.</li>
      <li>Ab jetzt die App über das neue Symbol starten – nur dort liegen deine Gutscheine.</li>
    </ol>
    <button class="leise" data-aktion="installHinweisWeg">Hinweis ausblenden</button>
  </section>`;
}
function htmlHinweise() {
  const h = [];
  if (!S.einst.kuerzel) h.push(`<div class="banner"><span>Noch kein <b>Kürzel</b> gewählt – damit Anne und Matthias keine doppelten Nummern vergeben.</span><button class="primaer" data-aktion="tab" data-tab="einstellungen">Einstellungen</button></div>`);
  if (!kontaktZeile(S.einst)) h.push(`<div class="banner"><span><b>Telefon und E-Mail</b> des Hofs fehlen noch – die Kontaktzeile unten links bleibt sonst leer.</span><button class="primaer" data-aktion="tab" data-tab="einstellungen">Eintragen</button></div>`);
  return h.join('');
}
function vorschlaege(feld) {
  const werte = [];
  [...S.liste].sort((a, b) => b.geaendert - a.geaendert).forEach((g) => { if (g[feld] && !werte.includes(g[feld])) werte.push(g[feld]); });
  return werte.slice(0, 30);
}
function eing(feld, label, wert, o = {}) {
  const attr = [
    `data-feld="${feld}"`, o.ziel ? `data-ziel="${o.ziel}"` : '', `type="${o.typ || 'text'}"`,
    o.modus ? `inputmode="${o.modus}"` : '', o.liste ? `list="${o.liste}"` : '',
    o.gross ? 'autocapitalize="characters"' : o.woerter ? 'autocapitalize="words"' : '',
    o.klein ? 'autocapitalize="off" spellcheck="false"' : '',
    o.platz ? `placeholder="${esc(o.platz)}"` : '', o.max ? `maxlength="${o.max}"` : '',
    'autocomplete="off"', `value="${esc(wert)}"`,
  ].filter(Boolean).join(' ');
  return `<label>${label}<input ${attr}></label>`;
}
function htmlFormular(e) {
  return `<section class="karte">
    <h2>Gutschein ausfüllen <small id="nr-anzeige">Nr. ${esc(entwurfNr(e))}</small></h2>
    ${eing('fuer', 'Für', e.fuer, { woerter: true, platz: 'Name der beschenkten Person' })}
    ${eing('von', 'Von', e.von, { woerter: true, liste: 'vs-von', platz: 'Wer schenkt? (kann leer bleiben)' })}
    ${eing('leistung', 'Leistung oder Wert', e.leistung, { liste: 'vs-leistung', platz: 'z. B. Islandpferde erleben oder 50 Euro' })}
    <div class="chips">${LEISTUNGEN.map((l) => `<button type="button" class="${e.leistung === l ? 'aktiv' : ''}" data-aktion="leistung" data-wert="${esc(l)}">${esc(l)}</button>`).join('')}</div>
    ${eing('gueltig', 'Gültig bis', e.gueltig, { typ: 'date' })}
    <div class="chips">
      <button type="button" data-aktion="gueltig" data-jahre="3">3 Jahre</button>
      <button type="button" data-aktion="gueltig" data-jahre="1">1 Jahr</button>
      <button type="button" data-aktion="gueltig" data-jahre="0">Kein Datum</button>
    </div>
    <label>Persönliche Widmung<textarea data-feld="widmung" rows="3" placeholder="z. B. Liebe Zora, viel Freude mit den Isländern!">${esc(e.widmung)}</textarea></label>
    <p class="hinweis" id="widmung-info"></p>
    <details>
      <summary>Nummer und Datum ändern</summary>
      <div class="raster2">
        ${eing('nr', 'Gutschein-Nr.', entwurfNr(e), { gross: true, klein: false })}
        ${eing('ausgestellt', 'Ausgestellt am', e.ausgestellt, { typ: 'date' })}
      </div>
      <p class="hinweis">Die Nummer entsteht aus Kürzel, Jahr und laufender Nummer (siehe Einstellungen). Du kannst sie hier überschreiben; leer gelassen zählt die App wieder selbst.</p>
    </details>
    <datalist id="vs-von">${vorschlaege('von').map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
    <datalist id="vs-leistung">${[...new Set([...LEISTUNGEN, ...vorschlaege('leistung')])].map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
  </section>`;
}
function htmlVorschau() {
  return `<section class="karte">
    <h2>Vorschau <small>A5 quer</small></h2>
    <div class="vorschau" id="vorschau"></div>
    <p class="hinweis" id="passt-info"></p>
  </section>`;
}
function htmlFertig(e) {
  return `<section class="karte">
    <h2>Fertig?</h2>
    <button class="riesig" data-aktion="pdf">PDF erstellen<small>Teilen per Mail oder WhatsApp, in „Dateien“ sichern, drucken</small></button>
    <div class="knopfreihe">
      <button data-aktion="drucken">Direkt drucken</button>
      <button data-aktion="neu">Neuer Gutschein</button>
    </div>
    <p class="hinweis">${e.gespeichert
      ? `Gespeichert als <b>Nr. ${esc(e.nr)}</b> unter „Alle“. Änderungen kommen beim nächsten PDF mit.`
      : 'Mit dem ersten PDF (oder Druck) wird der Gutschein unter „Alle“ gespeichert und die Nummer vergeben.'}</p>
  </section>
  <button class="leise gefahr breit" data-aktion="verwerfen">${e.gespeichert ? 'Diesen Gutschein löschen' : 'Eingaben verwerfen'}</button>`;
}
function renderNeu() {
  const e = S.entwurf;
  setzeKopf(e.gespeichert ? `Gutschein Nr. ${e.nr}` : 'Neuer Gutschein', e.gespeichert ? datumDE(e.ausgestellt) : '');
  $('#ansicht').innerHTML = [htmlInstallHinweis(), htmlHinweise(), htmlFormular(e), htmlVorschau(), htmlFertig(e)].join('');
  vorschauAktualisieren();
}
// Nur Vorschau und Hinweise neu zeichnen (Eingabefelder bleiben, damit die Tastatur offen bleibt)
function vorschauAktualisieren() {
  const e = S.entwurf;
  if (!e || S.tab !== 'neu') return;
  const lay = layoutFuer(e);
  const svg = svgGutschein(werteFuer(e), lay);
  const v = $('#vorschau');
  if (v) v.innerHTML = svg;
  $('#druck').innerHTML = svg;
  const nrEl = $('#nr-anzeige');
  if (nrEl) nrEl.textContent = `Nr. ${entwurfNr(e)}`;
  const info = $('#widmung-info');
  if (info) {
    const L = lay && lay.widmung;
    const normal = S.V && S.V.felder.find((f) => f.name === 'widmung').groesse;
    info.innerHTML = !L ? ''
      : L.gekuerzt ? '<span class="warn">Die Widmung ist zu lang und wird abgeschnitten – bitte kürzen.</span>'
        : L.groesse < normal ? `Lange Widmung: die Schrift wird auf ${String(L.groesse).replace('.', ',')} pt verkleinert (${L.zeilen.length} Zeilen).`
          : `${L.zeilen.length} von ${L.maxZeilen} Zeilen belegt.`;
  }
  const passt = $('#passt-info');
  if (passt) {
    const zuLang = lay ? S.V.felder.filter((f) => f.name !== 'widmung' && lay[f.name].gekuerzt).map((f) => FELDNAMEN[f.name]) : [];
    passt.innerHTML = zuLang.length ? `<span class="warn">Zu lang, wird abgeschnitten: ${esc(zuLang.join(', '))}</span>` : 'So sieht der Gutschein aus. Schriften und Abstände wie auf dem Papier.';
  }
}

/* ================= Ansicht: Alle ================= */
function renderListe() {
  const liste = [...S.liste].sort((a, b) => (b.erstellt || 0) - (a.erstellt || 0));
  const offen = liste.filter((g) => g.status !== 'eingeloest').length;
  setzeKopf('Alle Gutscheine', liste.length ? `${offen} offen` : '');
  $('#ansicht').innerHTML = `<button class="riesig" data-aktion="neu">+ Neuer Gutschein</button>
    ${liste.length ? `<div class="liste">${liste.map((g) => `<button class="eintrag${g.status === 'eingeloest' ? ' erledigt' : ''}${S.entwurf && S.entwurf.id === g.id ? ' aktiv' : ''}" data-aktion="eintrag" data-id="${g.id}">
        <span class="e-oben"><b>Nr. ${esc(g.nr)}</b><span>${g.status === 'eingeloest' ? '✓ eingelöst' : 'ausgestellt'}</span></span>
        <span class="e-mitte">${esc(g.fuer || 'ohne Namen')}${g.von ? ` · von ${esc(g.von)}` : ''}</span>
        <span class="e-unten">${esc([g.leistung, g.gueltig ? `gültig bis ${datumDE(g.gueltig)}` : '', `ausgestellt ${datumDE(g.ausgestellt)}`].filter(Boolean).join(' · '))}</span>
      </button>`).join('')}</div>` : '<p class="leer">Noch keine Gutscheine ausgestellt.</p>'}`;
}
function eintragFenster(id) {
  const g = S.liste.find((x) => x.id === id);
  if (!g) return;
  const eingeloest = g.status === 'eingeloest';
  const zeile = (k, v) => (v ? `<b>${k}</b><span>${esc(v)}</span>` : '');
  const ov = oeffneOverlay(`<div class="ov-box">
    <h2>Gutschein Nr. ${esc(g.nr)}</h2>
    <div class="detail">
      ${zeile('Für', g.fuer)}${zeile('Von', g.von)}${zeile('Leistung', g.leistung)}
      ${zeile('Gültig bis', g.gueltig ? datumDE(g.gueltig) : '')}${zeile('Widmung', g.widmung)}
      ${zeile('Ausgestellt', datumDE(g.ausgestellt))}
      ${zeile('Stand', eingeloest ? `eingelöst${g.eingeloestAm ? ` am ${datumDE(g.eingeloestAm)}` : ''}` : 'ausgestellt')}
    </div>
    <div class="knopfreihe senkrecht">
      <button class="primaer" data-x="pdf">PDF erneut erstellen</button>
      <button data-x="status">${eingeloest ? 'Wieder als „ausgestellt“ führen' : '✓ Als eingelöst markieren'}</button>
      <button data-x="bearbeiten">Bearbeiten</button>
    </div>
    <div class="knopfreihe">
      <button class="gefahr" data-x="loeschen">Löschen</button>
      <button data-x="zu">Schließen</button>
    </div></div>`);
  ov.onclick = async (e) => {
    const x = e.target.closest('[data-x]');
    if (!x && e.target !== ov) return;
    const was = x ? x.dataset.x : 'zu';
    if (was === 'pdf') { await pdfErstellen(g, false); return; }
    if (was === 'status') {
      g.status = eingeloest ? 'ausgestellt' : 'eingeloest';
      g.eingeloestAm = eingeloest ? null : heute();
      g.geaendert = Date.now();
      listeSichern();
      toast(eingeloest ? 'Wieder als ausgestellt geführt' : `Nr. ${g.nr} als eingelöst markiert`);
    } else if (was === 'bearbeiten') {
      if (S.entwurf && !S.entwurf.gespeichert && !entwurfLeer(S.entwurf)
        && !confirm('Im Reiter „Neu“ steht ein noch nicht gespeicherter Gutschein. Soll er verworfen werden?')) return;
      S.entwurf = { ...g, nrAuto: false, gespeichert: true };
      entwurfSichern(true);
      schliesseOverlay();
      zeige('neu');
      return;
    } else if (was === 'loeschen') {
      if (!confirm(`Gutschein Nr. ${g.nr}${g.fuer ? ` für ${g.fuer}` : ''} wirklich löschen?\n\nDas kann man nicht rückgängig machen.`)) return;
      S.liste = S.liste.filter((y) => y.id !== g.id);
      listeSichern();
      if (S.entwurf && S.entwurf.id === g.id) { S.entwurf = neuerEntwurf(); entwurfSichern(true); }
      toast('Gelöscht');
    }
    schliesseOverlay();
    renderListe();
  };
}

/* ================= Ansicht: Einstellungen ================= */
function renderEinstellungen() {
  setzeKopf('Einstellungen', '');
  const e = S.einst;
  const z = (feld, label, o = {}) => eing(feld, label, e[feld], { ...o, ziel: 'einst' });
  $('#ansicht').innerHTML = `
  <section class="karte">
    <h2>Wer stellt aus?</h2>
    <p class="hinweis">Das Kürzel steht vorn in jeder Gutschein-Nummer, z. B. <b>A-2026-001</b>. Anne und Matthias nehmen verschiedene Kürzel – dann gibt es keine doppelten Nummern, auch wenn jeder seine eigene Liste führt.</p>
    <div class="chips">${KUERZEL.map(([k, name]) => `<button type="button" class="${e.kuerzel === k ? 'aktiv' : ''}" data-aktion="kuerzel" data-wert="${k}">${k} – ${name}</button>`).join('')}</div>
    <div class="raster2">
      ${z('kuerzel', 'Kürzel', { gross: true, max: 4, platz: 'A' })}
      ${z('naechsteNr', 'Nächste laufende Nr.', { modus: 'numeric' })}
    </div>
    <p class="hinweis">Nächster Gutschein bekommt: <b id="nr-beispiel">${esc(nummer(e))}</b></p>
  </section>
  <section class="karte">
    <h2>Hofkontakt</h2>
    <p class="hinweis">Steht unten links auf dem Gutschein, unter „${esc(HOF.name)} · ${esc(HOF.inhaberin)}“ und der Anschrift (die sind fest in der Vorlage).</p>
    ${z('telefon', 'Mobil / Telefon', { typ: 'tel', platz: 'z. B. 0152 …' })}
    ${z('email', 'E-Mail', { typ: 'email', klein: true })}
    ${VB ? `<button class="breit" data-aktion="hofdatenEinsetzen">Hofkontakt von ${esc(VB.name)} einsetzen</button>` : ''}
    <button class="breit" data-aktion="dateiLaden">Hofdaten aus Datei laden</button>
    <p class="hinweis">Für die Hofdaten-Datei (.json), die du per AirDrop oder Mail aufs Handy geschickt hast. Telefon und E-Mail stehen absichtlich nicht in der App im Internet.</p>
  </section>
  <section class="karte">
    <h2>Datensicherung</h2>
    <p class="hinweis">Alle Gutscheine liegen nur auf diesem Gerät – nirgendwo sonst. Löschst du die App vom Home-Bildschirm, sind sie weg. Erstelle deshalb ab und zu eine Sicherung und leg sie z. B. in „Dateien“ ab.</p>
    <div class="knopfreihe">
      <button data-aktion="sicherungErstellen">Sicherung erstellen</button>
      <button data-aktion="dateiLaden">Sicherung einspielen</button>
    </div>
    <p class="hinweis">${S.liste.length} Gutschein${S.liste.length === 1 ? '' : 'e'} gespeichert.</p>
  </section>
  <p class="fuss">Gutschein-App Hestur og Maður · Version ${VERSION}</p>`;
}

/* ================= Navigation ================= */
function zeige(tab) {
  clearTimeout(entwurfTimer);
  if (S.entwurf) sichere(K.entwurf, S.entwurf);
  S.tab = tab;
  $$('.tabbar button').forEach((b) => b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false'));
  if (tab === 'neu') renderNeu();
  else if (tab === 'liste') renderListe();
  else renderEinstellungen();
  window.scrollTo(0, 0);
}

/* ================= Eingaben ================= */
function feldGeaendert(el) {
  const feld = el.dataset.feld;
  const wert = el.value;
  if (el.dataset.ziel === 'einst') {
    S.einst[feld] = feld === 'naechsteNr' ? (wert.trim() === '' ? 1 : Math.max(1, parseInt(wert, 10) || 1)) : feld === 'kuerzel' ? wert.toUpperCase() : wert;
    einstSichern();
    const b = $('#nr-beispiel');
    if (b) b.textContent = nummer(S.einst);
    if (feld === 'kuerzel') $$('[data-aktion="kuerzel"]').forEach((x) => x.classList.toggle('aktiv', x.dataset.wert === S.einst.kuerzel));
    return;
  }
  const e = S.entwurf;
  if (!e) return;
  if (feld === 'nr') {
    const w = wert.trim();
    if (w) { e.nr = w; e.nrAuto = false; } else { e.nr = ''; e.nrAuto = true; }
  } else {
    e[feld] = wert;
  }
  if (feld === 'leistung') $$('[data-aktion="leistung"]').forEach((b) => b.classList.toggle('aktiv', b.dataset.wert === wert));
  entwurfSichern();
  vorschauAktualisieren();
}

/* ================= Speichern ================= */
function gutscheinSpeichern() {
  const e = S.entwurf;
  if (e.nrAuto) {
    e.nr = nummer(S.einst, e.ausgestellt);
    e.nrAuto = false;
    S.einst.naechsteNr = (parseInt(S.einst.naechsteNr, 10) || 1) + 1;
    einstSichern();
  } else {
    zaehlerNachziehen(e.nr);
  }
  const alt = S.liste.find((g) => g.id === e.id);
  const eintrag = {
    id: e.id, nr: e.nr, fuer: e.fuer || '', von: e.von || '', leistung: e.leistung || '', gueltig: e.gueltig || '',
    widmung: e.widmung || '', ausgestellt: e.ausgestellt || heute(),
    status: alt ? alt.status : 'ausgestellt', eingeloestAm: alt ? alt.eingeloestAm : null,
    erstellt: alt ? alt.erstellt : Date.now(), geaendert: Date.now(),
  };
  if (alt) Object.assign(alt, eintrag); else S.liste.push(eintrag);
  e.gespeichert = true;
  listeSichern();
  entwurfSichern(true);
  const nrEl = $('#nr-anzeige');
  if (nrEl) nrEl.textContent = `Nr. ${e.nr}`;
}
function pruefeVorDemSpeichern() {
  const e = S.entwurf;
  if (!e.gespeichert && S.liste.some((g) => g.nr === entwurfNr(e))
    && !confirm(`Die Nummer ${entwurfNr(e)} gibt es schon unter „Alle“. Trotzdem noch einmal vergeben?`)) return false;
  if (entwurfLeer(e) && !confirm('Der Gutschein ist noch leer – nur die Vorlage. Trotzdem erstellen?')) return false;
  return true;
}

/* ================= Aktionen (Knöpfe) ================= */
const aktionen = {
  tab: (b) => zeige(b.dataset.tab),

  installHinweisWeg() {
    try { localStorage.setItem('installHinweisWeg', '1'); } catch (_) { /* egal */ }
    const k = $('#install-hinweis');
    if (k) k.remove();
  },

  leistung(b) {
    S.entwurf.leistung = b.dataset.wert;
    const i = $('input[data-feld="leistung"]');
    if (i) i.value = b.dataset.wert;
    $$('[data-aktion="leistung"]').forEach((x) => x.classList.toggle('aktiv', x === b));
    entwurfSichern();
    vorschauAktualisieren();
  },
  gueltig(b) {
    const j = Number(b.dataset.jahre);
    S.entwurf.gueltig = j ? plusJahre(S.entwurf.ausgestellt || heute(), j) : '';
    const i = $('input[data-feld="gueltig"]');
    if (i) i.value = S.entwurf.gueltig;
    entwurfSichern();
    vorschauAktualisieren();
    toast(j ? `Gültig bis ${datumDE(S.entwurf.gueltig)}` : 'Kein Datum – es gilt das Kleingedruckte (drei Jahre)');
  },

  pdf() { if (pruefeVorDemSpeichern()) return pdfErstellen(S.entwurf, true); return null; },

  drucken() {
    if (!pruefeVorDemSpeichern()) return;
    gutscheinSpeichern();
    renderNeu();
    setTimeout(() => {
      try { window.print(); } catch (e) { fehler(e); }
    }, 80);
    toast('Geht das Drucken hier nicht: „PDF erstellen“ und im Teilen-Menü „Drucken“ wählen.', 5000);
  },

  neu() {
    const e = S.entwurf;
    if (e && !e.gespeichert && !entwurfLeer(e) && !confirm('Der aktuelle Gutschein ist noch nicht gespeichert (kein PDF erstellt). Trotzdem neu anfangen?')) return;
    S.entwurf = neuerEntwurf();
    entwurfSichern(true);
    zeige('neu');
    toast(`Neuer Gutschein Nr. ${entwurfNr(S.entwurf)}`);
  },

  verwerfen() {
    const e = S.entwurf;
    if (e.gespeichert) {
      if (!confirm(`Gutschein Nr. ${e.nr}${e.fuer ? ` für ${e.fuer}` : ''} wirklich löschen?\n\nEr verschwindet auch aus „Alle“. Das kann man nicht rückgängig machen.`)) return;
      S.liste = S.liste.filter((g) => g.id !== e.id);
      listeSichern();
    } else if (!entwurfLeer(e) && !confirm('Alle Eingaben verwerfen?')) return;
    S.entwurf = neuerEntwurf();
    entwurfSichern(true);
    zeige('neu');
    toast(e.gespeichert ? 'Gelöscht' : 'Verworfen');
  },

  eintrag: (b) => eintragFenster(b.dataset.id),

  kuerzel(b) {
    S.einst.kuerzel = b.dataset.wert;
    einstSichern();
    renderEinstellungen();
  },
  hofdatenEinsetzen() {
    if (!VB) return;
    if (!confirm(`Hofkontakt von ${VB.name} einsetzen?\nTelefon und E-Mail werden ersetzt.`)) return;
    S.einst.telefon = VB.telefon || '';
    S.einst.email = VB.email || '';
    S.einst.vorbelegungErledigt = true;
    einstSichern();
    renderEinstellungen();
    toast('Hofkontakt eingesetzt');
  },
  dateiLaden() { const i = $('#datei-eingabe'); i.value = ''; i.click(); },
  sicherungErstellen: () => sicherungErstellen(),
};

/* ================= PDF ================= */
async function vorlageLaden() {
  if (!S.V) {
    const r = await fetch(`vorlage-felder.json?v=${VERSION}`);
    if (!r.ok) throw new Error('Die Felddaten der Vorlage fehlen (vorlage-felder.json).');
    S.V = await r.json();
  }
  if (!S.vorlageBytes) {
    const r = await fetch(`gutschein-app-vorlage.pdf?v=${VERSION}`);
    if (!r.ok) throw new Error('Die PDF-Vorlage fehlt (gutschein-app-vorlage.pdf).');
    S.vorlageBytes = new Uint8Array(await r.arrayBuffer());
  }
}
function pdfName(w) {
  const teile = ['Gutschein', w.nummer, w.fuer].filter(Boolean).join('_');
  return `${teile.replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 90)}.pdf`;
}
async function pdfErstellen(g, istEntwurf) {
  // Ist die Vorlage schon da, läuft alles ohne Wartezeit – dann darf Safari das Teilen-Menü direkt öffnen.
  const vorab = !!(S.V && S.vorlageBytes);
  try {
    if (!vorab) { zeigeLaden('Vorlage wird geladen …'); await vorlageLaden(); versteckeLaden(); }
    if (istEntwurf) gutscheinSpeichern();
    const werte = werteFuer(g);
    const bytes = PDF.ausfuellen(S.vorlageBytes, S.V, werte, { titel: `Geschenkgutschein Nr. ${werte.nummer} – Islandpferde erleben – ${HOF.name}` });
    const datei = new File([bytes], pdfName(werte), { type: 'application/pdf' });
    window.__letztesPdf = datei; // für Tests
    if (istEntwurf) renderNeu();
    if (vorab) await teileDatei(datei, 'Gutschein ist fertig');
    else dateiFenster(datei, 'Gutschein ist fertig');
  } catch (e) { fehler(e); }
}
function kannTeilen(datei) {
  try { return !!(navigator.canShare && navigator.canShare({ files: [datei] })); } catch (_) { return false; }
}
async function teileDatei(datei, titel) {
  if (kannTeilen(datei)) {
    try { await navigator.share({ files: [datei], title: datei.name }); return; } catch (e) {
      if (e.name === 'AbortError') return;
      // z. B. wenn das Handy den Tipp „vergessen“ hat – dann mit eigenem Knopf nochmal
    }
  }
  dateiFenster(datei, titel);
}
function dateiFenster(datei, titel) {
  const url = URL.createObjectURL(datei);
  const kb = Math.max(1, Math.round(datei.size / 1024));
  const teilbar = kannTeilen(datei);
  const ov = oeffneOverlay(`<div class="ov-box">
    <h2>${esc(titel)}</h2>
    <p>${esc(datei.name)}<br><small class="hinweis">${kb} KB</small></p>
    <div class="knopfreihe senkrecht">
      ${teilbar ? '<button class="primaer" data-x="teilen">Teilen / Senden / Drucken</button>' : ''}
      ${teilbar ? '' : `<a class="knopf primaer" href="${url}" download="${esc(datei.name)}">Herunterladen</a>
      <a class="knopf" href="${url}" target="_blank" rel="noopener">Ansehen</a>`}
      <button data-x="zu">Schließen</button>
    </div></div>`);
  ov.onclick = async (e) => {
    const x = e.target.closest('[data-x]');
    if (!x) return;
    if (x.dataset.x === 'teilen') {
      try { await navigator.share({ files: [datei], title: datei.name }); } catch (err) { if (err.name !== 'AbortError') fehler(err); }
      return;
    }
    schliesseOverlay();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
}

/* ================= Datensicherung und Hofdaten ================= */
async function sicherungErstellen() {
  clearTimeout(entwurfTimer);
  const daten = { app: 'gutschein-hof', version: 1, erstellt: new Date().toISOString(), einstellungen: S.einst, gutscheine: S.liste, entwurf: S.entwurf };
  const json = JSON.stringify(daten);
  const name = `Gutschein-Sicherung-${heute()}.json`;
  let datei = new File([json], name, { type: 'application/json' });
  if (!kannTeilen(datei)) { const alt = new File([json], name, { type: 'text/plain' }); if (kannTeilen(alt)) datei = alt; }
  await teileDatei(datei, 'Sicherung ist fertig');
}
async function dateiEinlesen(datei) {
  let d;
  try { d = JSON.parse(await datei.text()); } catch (_) { toast('Das ist keine gültige Datei dieser App.'); return; }
  // Hofdaten-Datei: nur Telefon und E-Mail
  if (d && d.app === 'gutschein-hof' && d.art === 'hofdaten' && d.einstellungen) {
    if (!confirm(`Hofkontakt von ${d.name || 'dem Hof'} übernehmen?\n\nTelefon und E-Mail werden ersetzt. Deine Gutscheine und dein Kürzel bleiben.`)) return;
    ['telefon', 'email'].forEach((k) => { if (k in d.einstellungen) S.einst[k] = String(d.einstellungen[k] || ''); });
    S.einst.vorbelegungErledigt = true;
    einstSichern();
    toast(`Hofkontakt von ${d.name || 'dem Hof'} übernommen`);
    zeige(S.tab);
    return;
  }
  if (!d || d.app !== 'gutschein-hof' || !Array.isArray(d.gutscheine)) { toast('Das ist keine Sicherung dieser App.'); return; }
  if (!confirm(`Sicherung vom ${new Date(d.erstellt).toLocaleString('de-DE')} einspielen?\n\n${d.gutscheine.length} Gutschein(e). Gleiche Einträge werden ersetzt, alles andere bleibt.`)) return;
  const map = new Map(S.liste.map((g) => [g.id, g]));
  d.gutscheine.forEach((g) => { if (g && g.id) map.set(g.id, g); });
  S.liste = [...map.values()];
  listeSichern();
  if (d.einstellungen && confirm('Auch die Einstellungen übernehmen (Kürzel, nächste Nummer, Hofkontakt)?')) {
    S.einst = { ...STANDARD_EINST, ...d.einstellungen };
    einstSichern();
  }
  toast('Sicherung eingespielt');
  zeige(S.tab);
}

/* ================= Vorbelegung (Hofkontakt aus vorbelegung.js, nur im Heimnetz) ================= */
let VB = null;
function skriptLaden(src) {
  return new Promise((ok, fehl) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = ok;
    s.onerror = () => fehl(new Error(`${src} nicht geladen`));
    document.head.appendChild(s);
  });
}
async function vorbelegungLaden() {
  if (typeof VORBELEGUNG === 'undefined') {
    try { await mitZeitlimit(skriptLaden(`vorbelegung.js?v=${VERSION}`), 4000, 'vorbelegung.js lädt nicht'); } catch (e) { melden(e.message); }
  }
  VB = typeof VORBELEGUNG === 'object' ? VORBELEGUNG : null;
}
// Einmalig: leere Felder der Einstellungen aus der Vorbelegung füllen
function vorbelegungAnwenden() {
  if (!VB || S.einst.vorbelegungErledigt) return;
  if (!S.einst.telefon && VB.telefon) S.einst.telefon = VB.telefon;
  if (!S.einst.email && VB.email) S.einst.email = VB.email;
  S.einst.vorbelegungErledigt = true;
  einstSichern();
}

/* ================= Start ================= */
function binden() {
  $$('.tabbar button').forEach((b) => b.addEventListener('click', () => zeige(b.dataset.tab)));
  const a = $('#ansicht');
  a.addEventListener('click', (e) => {
    const el = e.target.closest('[data-aktion]');
    if (!el || el.disabled) return;
    const f = aktionen[el.dataset.aktion];
    if (!f) return;
    e.preventDefault();
    Promise.resolve().then(() => f(el, e)).catch(fehler);
  });
  a.addEventListener('input', (e) => { if (e.target.dataset.feld) feldGeaendert(e.target); });
  a.addEventListener('change', (e) => { if (e.target.dataset.feld) feldGeaendert(e.target); });
  $('#datei-eingabe').addEventListener('change', (e) => {
    const f = Array.from(e.target.files || []);
    e.target.value = '';
    if (f.length) dateiEinlesen(f[0]);
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { clearTimeout(entwurfTimer); if (S.entwurf) sichere(K.entwurf, S.entwurf); } });
  window.addEventListener('pagehide', () => { clearTimeout(entwurfTimer); if (S.entwurf) sichere(K.entwurf, S.entwurf); });
  window.addEventListener('error', (e) => { melden(`Fehler: ${e.message}`); fehler(e.error || e.message); });
  window.addEventListener('unhandledrejection', (e) => { melden(`Fehler: ${e.reason && e.reason.message ? e.reason.message : e.reason}`); fehler(e.reason); });
}

function startFehler(e) {
  const text = e && e.message ? e.message : String(e);
  melden(`FEHLER beim Start: ${text}`);
  const a = $('#ansicht');
  if (a) {
    a.innerHTML = `<section class="karte"><h2>Die App startet nicht</h2>
      <p class="hinweis">${esc(text)}</p>
      <p class="hinweis">Bitte einmal neu laden. Hilft das nicht, gib Claude Bescheid – der Mac hat die Meldung mitgeschrieben.</p>
      <button class="riesig" onclick="location.reload()">Neu laden</button></section>`;
  }
}

async function start() {
  melden(`App ${VERSION} startet · ${IST_APP ? 'Home-Bildschirm' : 'Safari'} · ${navigator.userAgent}`);
  // Hat sich das Handy noch eine alte Startseite gemerkt? Dann einmal neu laden.
  if (!document.querySelector('script[src^="app.js?v="]')) {
    let schonVersucht = false;
    try { schonVersucht = sessionStorage.getItem('neuGeladen') === '1'; sessionStorage.setItem('neuGeladen', '1'); } catch (_) { /* egal */ }
    if (!schonVersucht) { melden('Alte Startseite gemerkt – lade neu'); location.reload(); return; }
  }
  const waechter = setTimeout(() => startFehler(new Error(`Der Start hängt beim Schritt „${startSchritt}“.`)), 9000);
  try {
    binden();
    schritt('Einstellungen laden');
    S.einst = { ...STANDARD_EINST, ...(lade(K.einst, null) || {}) };
    S.liste = lade(K.liste, []);
    if (!Array.isArray(S.liste)) S.liste = [];
    S.entwurf = lade(K.entwurf, null) || neuerEntwurf();
    if (!S.entwurf.id) S.entwurf = neuerEntwurf();
    schritt('Hofdaten');
    await vorbelegungLaden();
    vorbelegungAnwenden();
    schritt('Anzeigen');
    zeige('neu');
    clearTimeout(waechter);
    window.appGestartet = true;
    melden('Start fertig');
  } catch (e) {
    clearTimeout(waechter);
    startFehler(e);
    return;
  }
  // Vorlage im Hintergrund holen: dann zeigt die Vorschau die Feldtexte, und das PDF kommt ohne Wartezeit
  vorlageLaden().then(() => { vorschauAktualisieren(); melden('Vorlage geladen'); }).catch((e) => { melden(`Vorlage: ${e.message}`); console.warn(e); });

  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  const lokal = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if ('serviceWorker' in navigator && window.isSecureContext && (!lokal || /[?&]sw\b/.test(location.search))) {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Offline-Speicher nicht aktiv', e));
  }
}

start();

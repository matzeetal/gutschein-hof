'use strict';
/*
 * PDF: füllt die Gutschein-Vorlage (gutschein-app-vorlage.pdf) aus – ohne fremde Bibliothek.
 *
 * Die Vorlage bleibt Byte für Byte erhalten. Angehängt wird ein „inkrementelles Update“, wie es der
 * PDF-Standard vorsieht: neue Fassungen der sieben Formularfelder mit Wert (/V) und eigenem
 * Erscheinungsbild (/AP), ein neues Info-Objekt, eine neue Querverweistabelle und ein Trailer,
 * der mit /Prev auf die alte zeigt. Welche Objektnummern, Maße und Schriften die Vorlage hat,
 * steht in vorlage-felder.json (erzeugt gutschein_hof.py --app im Entwurfsordner).
 *
 * Textbreiten werden mit den Schriftmaßen aus der JSON gerechnet (Times-Italic, Helvetica),
 * nicht mit Browser-Schriften – so passt die Vorschau in der App zum fertigen PDF.
 */
const PDF = (() => {
  const INSET = 2;      // pt: Abstand des Textes vom linken Feldrand
  const BASIS = 3.7;    // pt: Grundlinie einzeiliger Felder über dem Feldboden (Schrift „sitzt“ auf der Linie)
  const ZEILE = 1.22;   // Zeilenabstand mehrzeiliger Felder, Vielfaches der Schriftgröße
  const MIN_GROESSE = 7;

  const zahl = (n) => { const r = Math.round(n * 1000) / 1000; return Object.is(r, -0) ? '0' : String(r); };
  const pad2 = (n) => String(n).padStart(2, '0');

  // Ersatzzeichen, falls eine Schrift ein Zeichen nicht kennt
  const ERSATZ = { 0xA0: 0x20, 0x202F: 0x20, 0x2009: 0x20, 0x2007: 0x20, 0x2008: 0x20, 0x2011: 0x2D, 0x2010: 0x2D,
    0x2012: 0x2013, 0x2015: 0x2014, 0x2032: 0x27, 0x2033: 0x22, 0x02BC: 0x2019, 0x00AD: 0x2D };

  /** Text in die Bytes der Schrift übersetzen; Breite in 1/1000 em */
  function kodiere(text, schrift) {
    const z = schrift.zeichen;
    const codes = [];
    let breite = 0;
    for (const ch of String(text ?? '')) {
      const cp = ch.codePointAt(0);
      let e = z[cp] || (ERSATZ[cp] != null ? z[ERSATZ[cp]] : null);
      if (!e && cp >= 0x300 && cp <= 0x36F) continue; // kombinierende Akzente überspringen
      if (!e) e = z[63]; // ?
      codes.push(e[0]);
      breite += e[1];
    }
    return { codes, breite };
  }
  const breitePt = (text, schrift, groesse) => (kodiere(text, schrift).breite * groesse) / 1000;

  function kuerzen(text, schrift, groesse, maxB) {
    let t = String(text);
    while (t.length > 1 && breitePt(`${t}…`, schrift, groesse) > maxB) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  }
  // Ein einzelnes Wort, das breiter ist als das Feld, zeichenweise brechen
  function wortBrechen(wort, schrift, groesse, maxB) {
    const teile = [];
    let t = '';
    for (const ch of wort) {
      if (t && breitePt(t + ch, schrift, groesse) > maxB) { teile.push(t); t = ch; } else t += ch;
    }
    if (t) teile.push(t);
    return teile;
  }
  function umbrechen(text, schrift, groesse, maxB) {
    const zeilen = [];
    for (const absatz of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
      const woerter = absatz.split(/[ \t ]+/).filter(Boolean);
      if (!woerter.length) { zeilen.push(''); continue; }
      let z = '';
      for (let w of woerter) {
        if (breitePt(w, schrift, groesse) > maxB) {
          if (z) { zeilen.push(z); z = ''; }
          const teile = wortBrechen(w, schrift, groesse, maxB);
          zeilen.push(...teile.slice(0, -1));
          w = teile[teile.length - 1];
        }
        const t = z ? `${z} ${w}` : w;
        if (!z || breitePt(t, schrift, groesse) <= maxB) z = t;
        else { zeilen.push(z); z = w; }
      }
      zeilen.push(z);
    }
    // Leerzeilen am Ende weglassen
    while (zeilen.length > 1 && !zeilen[zeilen.length - 1]) zeilen.pop();
    return zeilen;
  }

  /**
   * Layout eines Feldes: Zeilen, Schriftgröße, Position (pt, vom linken unteren Feldrand).
   * Einzeilige Felder: bei Platzmangel wird die Schrift bis 7 pt kleiner, dann gekürzt.
   * Mehrzeilige Felder: Schrift wird schrittweise kleiner, bis alle Zeilen passen.
   */
  function layoutFeld(f, text, schriften) {
    const schrift = schriften[f.schrift];
    if (!schrift) throw new Error(`Schrift ${f.schrift} fehlt in den Felddaten`);
    const w = f.rect[2] - f.rect[0], h = f.rect[3] - f.rect[1];
    const innen = w - 2 * INSET;
    text = String(text ?? '');
    if (!f.mehrzeilig) {
      text = text.replace(/\s+/g, ' ').trim();
      let groesse = f.groesse;
      let b = breitePt(text, schrift, groesse);
      while (b > innen && groesse - 0.5 >= MIN_GROESSE) { groesse = Math.round((groesse - 0.5) * 10) / 10; b = breitePt(text, schrift, groesse); }
      let gekuerzt = false;
      if (b > innen) { text = kuerzen(text, schrift, groesse, innen); b = breitePt(text, schrift, groesse); gekuerzt = true; }
      const x = f.ausrichtung === 'mitte' ? (w - b) / 2 : INSET;
      return { zeilen: [text], groesse, x, ys: [f.basislinie || BASIS], gekuerzt, w, h, breite: b };
    }
    const groessen = [f.groesse];
    for (let g = Math.floor(f.groesse * 2) / 2; g >= MIN_GROESSE; g -= 0.5) if (g < f.groesse) groessen.push(g);
    const rechne = (g) => {
      const zeilen = umbrechen(text.trim(), schrift, g, innen);
      const abstand = g * ZEILE;
      const y1 = h - INSET - 0.9 * g;
      const maxZeilen = Math.max(1, Math.floor((y1 - INSET) / abstand) + 1);
      return { zeilen, groesse: g, x: INSET, ys: zeilen.map((_, i) => y1 - i * abstand), abstand, maxZeilen, w, h };
    };
    for (const g of groessen) {
      const L = rechne(g);
      if (L.zeilen.length <= L.maxZeilen) return { ...L, gekuerzt: false };
    }
    const L = rechne(groessen[groessen.length - 1]);
    const zeilen = L.zeilen.slice(0, L.maxZeilen);
    zeilen[zeilen.length - 1] = kuerzen(zeilen[zeilen.length - 1], schrift, L.groesse, innen);
    return { ...L, zeilen, ys: L.ys.slice(0, zeilen.length), gekuerzt: true };
  }

  /** Layout aller Felder – nutzt auch die Vorschau in der App */
  function layout(V, werte) {
    const aus = {};
    V.felder.forEach((f) => { aus[f.name] = layoutFeld(f, werte[f.name], V.schriften); });
    return aus;
  }

  /* ---------- PDF-Syntax ---------- */
  function literal(codes) {
    let s = '(';
    for (const c of codes) {
      if (c === 0x28 || c === 0x29 || c === 0x5C) s += `\\${String.fromCharCode(c)}`;
      else if (c < 0x20) s += `\\${c.toString(8).padStart(3, '0')}`;
      else s += String.fromCharCode(c);
    }
    return `${s})`;
  }
  // Text für /V, /T, /TU, /Title: ASCII als Literal, sonst UTF-16BE als Hex-String
  function textString(s) {
    s = String(s ?? '');
    if (/^[\x20-\x7E]*$/.test(s)) return `(${s.replace(/[\\()]/g, (c) => `\\${c}`)})`;
    let hex = 'FEFF';
    for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
    return `<${hex}>`;
  }
  function bytesAus(str) {
    const a = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) a[i] = str.charCodeAt(i) & 0xFF;
    return a;
  }
  function pdfDatum(d) {
    const off = -d.getTimezoneOffset();
    const vz = off >= 0 ? '+' : '-';
    return `D:${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}${vz}${pad2(Math.floor(Math.abs(off) / 60))}'${pad2(Math.abs(off) % 60)}'`;
  }

  /**
   * Vorlage ausfüllen.
   * vorlage: Uint8Array der Vorlage · V: Inhalt von vorlage-felder.json · werte: { feldname: text }
   * meta: { titel } · liefert Uint8Array des fertigen PDFs.
   */
  function ausfuellen(vorlage, V, werte, meta = {}) {
    if (!(vorlage instanceof Uint8Array)) vorlage = new Uint8Array(vorlage);
    if (vorlage.length !== V.bytes || String.fromCharCode(...vorlage.subarray(0, 5)) !== '%PDF-') {
      throw new Error('Die PDF-Vorlage passt nicht zu den Felddaten. Bitte die App einmal neu laden (mit Netz).');
    }
    const lay = layout(V, werte);
    const teile = [];
    let laenge = 0;
    const add = (x) => { const a = typeof x === 'string' ? bytesAus(x) : x; teile.push(a); laenge += a.length; };
    const offsets = new Map(); // Objektnummer -> absolute Position in der fertigen Datei
    const start = vorlage.length + 1; // nach der Vorlage kommt ein Zeilenumbruch
    const obj = (nr, ...inhalt) => {
      offsets.set(nr, start + laenge);
      add(`${nr} 0 obj\n`);
      inhalt.forEach(add);
      add('\nendobj\n');
    };

    let naechste = V.size;
    const apNr = {};
    V.felder.forEach((f) => { apNr[f.name] = naechste++; });

    // 1. Erscheinungsbilder (Form-XObjects) mit dem Text
    V.felder.forEach((f) => {
      const L = lay[f.name];
      const schrift = V.schriften[f.schrift];
      const ops = ['/Tx BMC', 'q', `1 1 1 rg 0 0 ${zahl(L.w)} ${zahl(L.h)} re f`, 'BT', `/${f.schrift} ${zahl(L.groesse)} Tf`, f.farbe];
      L.zeilen.forEach((z, i) => {
        const dx = i === 0 ? L.x : 0, dy = i === 0 ? L.ys[0] : L.ys[i] - L.ys[i - 1];
        ops.push(`${zahl(dx)} ${zahl(dy)} Td ${literal(kodiere(z, schrift).codes)} Tj`);
      });
      ops.push('ET', 'Q', 'EMC');
      const inhalt = bytesAus(ops.join('\n'));
      obj(apNr[f.name],
        `<< /Type /XObject /Subtype /Form /FormType 1 /BBox [0 0 ${zahl(L.w)} ${zahl(L.h)}] /Matrix [1 0 0 1 0 0] ` +
        `/Resources << /ProcSet [/PDF /Text] /Font << /${f.schrift} ${schrift.xref} 0 R >> >> /Length ${inhalt.length} >>\nstream\n`,
        inhalt, '\nendstream');
    });

    // 2. Die Felder selbst (gleiche Objektnummern wie in der Vorlage) mit Wert und Verweis aufs Erscheinungsbild
    V.felder.forEach((f) => {
      const L = lay[f.name];
      const wert = f.mehrzeilig ? String(werte[f.name] ?? '').replace(/\r\n?/g, '\n').trim().replace(/\n/g, '\r') : L.zeilen[0];
      const da = `/${f.schrift} ${zahl(L.groesse)} Tf ${f.farbe}`;
      obj(f.xref,
        `<< /Type /Annot /Subtype /Widget /FT /Tx /T ${textString(f.name)} /TU ${textString(f.tooltip)} ` +
        `/F ${f.annotFlags} /Ff ${f.flags} /P ${f.seite} 0 R /Rect [${f.rect.map(zahl).join(' ')}] /DA (${da}) ` +
        `/MK << /BG ${f.bg} >>${f.ausrichtung === 'mitte' ? ' /Q 1' : ''} /DV () /V ${textString(wert)} /AP << /N ${apNr[f.name]} 0 R >> >>`);
    });

    // 3. Dokument-Info
    const datum = pdfDatum(meta.datum || new Date());
    obj(V.info,
      `<< /Title ${textString(meta.titel || 'Geschenkgutschein „Islandpferde erleben“ – Hestur og Maður')} ` +
      `/Author ${textString('Hestur og Maður · Anne Margraf')} /Subject (Geschenkgutschein) ` +
      `/Creator ${textString('Gutschein-App Hestur og Maður')} /Producer (ReportLab + Gutschein-App) ` +
      `/CreationDate (${datum}) /ModDate (${datum}) >>`);

    // 4. Querverweistabelle (nur die geänderten und neuen Objekte) und Trailer
    const nummern = [...offsets.keys()].sort((a, b) => a - b);
    const xref = start + laenge;
    let tabelle = 'xref\n';
    for (let i = 0; i < nummern.length;) {
      let j = i;
      while (j + 1 < nummern.length && nummern[j + 1] === nummern[j] + 1) j++;
      tabelle += `${nummern[i]} ${j - i + 1}\n`;
      for (let k = i; k <= j; k++) tabelle += `${String(offsets.get(nummern[k])).padStart(10, '0')} 00000 n \n`;
      i = j + 1;
    }
    add(tabelle);
    const id = V.id && V.id.length === 2 ? ` /ID [<${V.id[0]}> <${V.id[1]}>]` : '';
    add(`trailer\n<< /Size ${naechste} /Root ${V.root} 0 R /Info ${V.info} 0 R /Prev ${V.startxref}${id} >>\nstartxref\n${xref}\n%%EOF\n`);

    const out = new Uint8Array(vorlage.length + 1 + laenge);
    out.set(vorlage, 0);
    out[vorlage.length] = 0x0A;
    let p = vorlage.length + 1;
    teile.forEach((a) => { out.set(a, p); p += a.length; });
    return out;
  }

  return { ausfuellen, layout, layoutFeld, breitePt, umbrechen, kodiere };
})();

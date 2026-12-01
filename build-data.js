/**
 * build-data.js — genereert data.json uit de Airtable-base "Opleidingsportfolio KdG V2".
 * Wordt elk uur uitgevoerd door de GitHub Action (.github/workflows/update-data.yml).
 *
 * Vereist env-variabele AIRTABLE_TOKEN (Personal Access Token, scope data.records:read, alleen deze base).
 * Optioneel: AIRTABLE_BASE (default = de base hieronder).
 *
 * Node 18+ (globale fetch). Geen externe dependencies.
 * Tabellen en velden worden op ID aangesproken: een veld hernoemen in Airtable breekt dit script niet.
 */
const fs = require('fs');

const BASE = process.env.AIRTABLE_BASE || 'appBu1JAcv2ArUIDW';

// Alleen het aanbod van dit academiejaar komt in de webapp. Pas dit elk jaar aan.
const ACADEMIEJAAR = '2026-2027';

// Tabel "Opleidingsaanbod website"
const OPL = {
  table: 'tblfUr00XRAeMSW13',
  title: 'fldLMIH0a6oknvB6X',        // title
  url: 'fldYdiM1pOx90tnKw',          // webaddress
  type: 'fldLgafWyLfTeh7JI',         // Opleidingstype (lookup)
  start: 'fldkGsHeipIbM3GMG',        // Startmomenten
  late: 'fldBkjm66w4gOn45c',         // Late inschrijving mogelijk tot
  themas: 'fldVwXFRraRUuxLkA',       // Interessegebied studiekiezers
  slc: 'fldH5ckPLlGxF3vzv',          // SLC'er (link naar _Contactpersonen)
  mail: 'fldkKnd1sLr2JbjJ7',         // SLC - E-mails
  aj: 'fldNeVyoNWE7FxYT4',           // Academiejaar (link naar _Academiejaren)
  webtaal: 'fld7jfCT3Xid5k6LM'       // Website-taal (nl / en)
};
// Tabel "Vooropleidingen"
const VOOR = {
  table: 'tbl3nzwPZ19O2tJOT',
  naam: 'fldpS9POQq9D1VrPx',         // Vooropleiding (officiële naam)
  soort: 'fldkEmdKZvRTM0dsd',        // Soort opleiding
  kdg: 'fldg3QuUQGfdATBaN'           // KdG-opleidingen (koppeling)
};
// Tabel "_Contactpersonen"
const CONTACT = { table: 'tblYOrbjkD6gOFRW6', naam: 'fld186vrjXecnb78Q', mail: 'fldbIqe44sQ9xUNEP' };
// Tabel met de opleidingstypes
const TYPE = { table: 'tblIRCuc7DOz6l3LN', naam: 'fldSPnaKwvKVUG9UX' };
// Tabel "_Academiejaren"
const AJ = { table: 'tbl0bDwPljxxeUKjx', naam: 'fldw8b9pC6XGuwUOk' };

// Welke types komen in de keuzelijsten van de webapp, en met welk label
const TYPE_LABEL = {
  'Professionele bachelor': 'Bachelor', 'Educatieve bachelor': 'Bachelor', 'Academische bachelor': 'Bachelor', 'Graduaat': 'Graduaat'
};
const SOORT_LABEL = {
  'Academisch gerichte bachelor': 'Academische bachelor', 'Professioneel gerichte bachelor': 'Professionele bachelor',
  'Educatieve bachelor': 'Educatieve bachelor', 'Graduaatsopleiding': 'Graduaat'
};

const arr = v => Array.isArray(v) ? v : (v == null ? [] : [v]);
const naamVan = v => (v && typeof v === 'object') ? (v.name || '') : (v || '');
const idVan = v => (v && typeof v === 'object') ? v.id : v;
const plat = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

// Keuzes met een vraagteken zijn interne notities ("nog na te kijken"): die gaan niet naar de website.
const zeker = s => s && !s.includes('?');
/** "Februari MET studietijdverlies" -> { maand: "februari", verlies: true }; "Niet meer mogelijk" -> { dicht: true } */
function leesLate(s) {
  if (/niet meer mogelijk/i.test(s)) return { dicht: true };
  const m = /^(\S+)\s+(MET|ZONDER)\s+studietijdverlies/i.exec(s);
  return m ? { maand: m[1].toLowerCase(), verlies: m[2].toUpperCase() === 'MET' } : null;
}

/** "Van Peteghem Ingrid" -> "Ingrid Van Peteghem". Het mailadres (voornaam.achternaam@) bepaalt waar de voornaam begint. */
function toonNaam(naam, mail) {
  const w = String(naam || '').trim().split(/\s+/);
  if (w.length < 2) return w.join(' ');
  const voor = plat(String(mail || '').split('@')[0].split('.')[0]);
  let n = 1;
  for (let k = 1; k < w.length; k++) if (voor && plat(w.slice(-k).join('')) === voor) { n = k; break; }
  return w.slice(-n).join(' ') + ' ' + w.slice(0, -n).join(' ');
}

/** Zet de ruwe Airtable-records om naar de data voor de webapp. */
function bouw({ opl, voor, contacten, types, jaren }, extraInLijst = []) {
  const jaarNaam = {}; (jaren || []).forEach(r => jaarNaam[r.id] = r.fields[AJ.naam] || '');
  const extra = new Set(extraInLijst.map(s => String(s).trim().toLowerCase()));
  const typeNaam = {}; types.forEach(r => typeNaam[r.id] = r.fields[TYPE.naam] || '');
  const contact = {}; contacten.forEach(r => contact[r.id] = { naam: (r.fields[CONTACT.naam] || '').trim(), mail: (r.fields[CONTACT.mail] || '').trim().toLowerCase() });

  // 1) Elke opleidingspagina omzetten
  const paginas = opl.map(r => {
    const f = r.fields;
    const type = arr(f[OPL.type]).map(v => typeNaam[idVan(v)] || naamVan(v)).filter(Boolean)[0] || '';
    const mail = (f[OPL.mail] || '').trim().toLowerCase();
    let slc = arr(f[OPL.slc]).map(v => contact[idVan(v)]).filter(Boolean);
    // Persoonlijk adres van een van de SLC'ers? Toon dan alleen die persoon. Gedeelde mailbox: toon iedereen.
    const eigenaar = slc.filter(c => c.mail === mail);
    if (eigenaar.length) slc = eigenaar;
    return {
      id: r.id, naam: (f[OPL.title] || '').trim(), soort: type, type: TYPE_LABEL[type] || type,
      url: f[OPL.url] || '', themas: arr(f[OPL.themas]).map(naamVan),
      start: arr(f[OPL.start]).map(naamVan).filter(zeker).map(s => s.toLowerCase()),
      late: arr(f[OPL.late]).map(naamVan).filter(zeker).map(leesLate).filter(Boolean),
      slc: slc.map(c => toonNaam(c.naam, c.mail)), mail,
      // hulpvelden voor de selectie, gaan niet mee naar data.json
      _ditJaar: arr(f[OPL.aj]).some(v => (jaarNaam[idVan(v)] || naamVan(v)) === ACADEMIEJAAR),
      _nlSite: naamVan(f[OPL.webtaal]).toLowerCase() === 'nl'
    };
  }).filter(p => p.naam && p._ditJaar);   // alleen het aanbod van dit academiejaar

  // soort = volledig type (bv. Educatieve bachelor), type = label in de webapp (Bachelor of Graduaat)
  // 2) Dubbele pagina's (bv. Nederlandse en Engelse pagina) samenvoegen tot een opleiding
  const groepen = {};
  paginas.forEach(p => { const k = p.naam + ' | ' + p.type; (groepen[k] = groepen[k] || []).push(p); });
  const kanoniek = {}, opleidingen = {};
  Object.keys(groepen).forEach(k => {
    const g = groepen[k].slice().sort((a, b) =>
      ((b._nlSite ? 1 : 0) - (a._nlSite ? 1 : 0)) || ((b.mail ? 1 : 0) - (a.mail ? 1 : 0)) || (a.url.length - b.url.length));
    const p = g[0];
    p.themas = [...new Set(g.flatMap(x => x.themas))];
    // In de keuzelijsten: alle bachelors en graduaten met een pagina op de Nederlandstalige site
    // (ook Engelstalige opleidingen, verkorte trajecten, trajecten voor werkstudenten en afstudeerstudio's).
    p.lijst = (!!TYPE_LABEL[p.soort] && p._nlSite) || extra.has(p.naam.toLowerCase());
    g.forEach(x => kanoniek[x.id] = p.id);
    opleidingen[p.id] = p;
  });

  // 3) Vooropleidingen met hun KdG-opleidingen
  const gebruikt = new Set();
  const vooropleidingen = voor.map(r => {
    const f = r.fields;
    const kdg = [...new Set(arr(f[VOOR.kdg]).map(v => kanoniek[idVan(v)]).filter(Boolean))];
    kdg.forEach(id => gebruikt.add(id));
    const soort = naamVan(f[VOOR.soort]);
    return { naam: (f[VOOR.naam] || '').trim(), soort: SOORT_LABEL[soort] || soort, kdg };
  }).filter(v => v.naam).sort((a, b) => a.naam.localeCompare(b.naam, 'nl'));

  // 4) Alleen opleidingen bewaren die in een lijst staan of waar een vooropleiding naar verwijst
  const lijst = Object.values(opleidingen).filter(p => p.lijst || gebruikt.has(p.id))
    .sort((a, b) => a.naam.localeCompare(b.naam, 'nl') || a.type.localeCompare(b.type, 'nl'))
    .map(({ _ditJaar, _nlSite, ...p }) => p);

  return { updated: new Date().toISOString(), opleidingen: lijst, vooropleidingen };
}

/** Haalt uit de HTML van een opleidingspagina de titel, het opleidingstype en de gekoppelde opleiding, zoals de website ze zelf kent. */
function leesPagina(html) {
  const t = /"entityTitle":"((?:[^"\\]|\\.)*)"/.exec(html);
  if (!t) return null;
  const e = /"vb_education_type":\{([^}]*)\}/.exec(html);
  const types = e ? [...e[1].matchAll(/"\d+":"((?:[^"\\]|\\.)*)"/g)].map(m => JSON.parse('"' + m[1] + '"')) : [];
  // De opleiding (diploma) waaraan de pagina op de website gekoppeld is, bv. "Bedrijfsmanagement" bij de pagina Marketing
  const d = /"field_ct_diploma":\[([^\]]*)\]/.exec(html);
  const opleiding = d ? [...d[1].matchAll(/"Title":"((?:[^"\\]|\\.)*)"/g)].map(m => JSON.parse('"' + m[1] + '"').trim()) : [];
  return { naam: JSON.parse('"' + t[1] + '"').trim(), type: types.join(', '), opleiding: opleiding.join(', ') };
}

/**
 * Vult bij elke opleiding "web" aan: naam en type zoals op de opleidingspagina zelf (voor Google Analytics).
 * Lukt een pagina niet, dan blijft "web" weg en gebruikt de webapp de waarden uit Airtable.
 */
async function vulWebAan(opleidingen) {
  const rij = opleidingen.filter(o => o.url);
  let ok = 0;
  const een = async o => {
    try {
      const res = await fetch(o.url, { headers: { 'User-Agent': 'KdG late-start-webapp (github.com/KdG-marcom/late-start-webapp)' }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) return;
      const w = leesPagina(await res.text());
      if (w && w.naam) { o.web = w; ok++; }
    } catch (e) { /* pagina niet bereikbaar: Airtable-waarden blijven gelden */ }
  };
  for (let i = 0; i < rij.length; i += 6) await Promise.all(rij.slice(i, i + 6).map(een));
  return { ok, totaal: rij.length };
}

async function fetchAll(table, velden) {
  const TOKEN = process.env.AIRTABLE_TOKEN;
  let records = [], offset;
  do {
    const url = new URL(`https://api.airtable.com/v0/${BASE}/${table}`);
    url.searchParams.set('pageSize', '100');
    url.searchParams.set('returnFieldsByFieldId', 'true');
    velden.forEach(v => url.searchParams.append('fields[]', v));
    if (offset) url.searchParams.set('offset', offset);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
    if (!res.ok) throw new Error(`${table}: HTTP ${res.status} — ${await res.text()}`);
    const json = await res.json();
    records = records.concat(json.records);
    offset = json.offset;
  } while (offset);
  return records;
}

/** Leest inhoud.json (teksten, links, uitzonderingen). Een fout in de vorm laat de Action mislukken, zodat je het merkt. */
function leesInhoud() {
  if (!fs.existsSync('inhoud.json')) return {};
  try { return JSON.parse(fs.readFileSync('inhoud.json', 'utf8')); }
  catch (e) { throw new Error('inhoud.json bevat een fout in de vorm (komma, aanhalingsteken of haakje): ' + e.message); }
}

async function main() {
  const inhoud = leesInhoud();   // eerst: zo valt een fout in inhoud.json meteen op
  if (!process.env.AIRTABLE_TOKEN) { console.error('FOUT: AIRTABLE_TOKEN ontbreekt.'); process.exit(1); }
  const velden = o => Object.keys(o).filter(k => k !== 'table').map(k => o[k]);
  const [opl, voor, contacten, types, jaren] = await Promise.all([
    fetchAll(OPL.table, velden(OPL)), fetchAll(VOOR.table, velden(VOOR)),
    fetchAll(CONTACT.table, velden(CONTACT)), fetchAll(TYPE.table, velden(TYPE)), fetchAll(AJ.table, velden(AJ))
  ]);
  const out = bouw({ opl, voor, contacten, types, jaren }, (inhoud.extraInLijst || {}).opleidingen || []);
  // Naam en type van de opleidingspagina's zelf ophalen (voor Google Analytics). Lukt dat nergens, dan de vorige waarden behouden.
  const web = await vulWebAan(out.opleidingen);
  if (web.ok === 0 && fs.existsSync('data.json')) {
    try { const oud = {}; JSON.parse(fs.readFileSync('data.json', 'utf8')).opleidingen.forEach(o => { if (o.web) oud[o.id] = o.web; });
      out.opleidingen.forEach(o => { if (oud[o.id]) o.web = oud[o.id]; }); } catch (e) { /* geen vorige data */ }
  }
  // Veiligheid: een lege of bijna lege uitkomst wijst op een fout; dan de vorige data.json laten staan.
  if (out.opleidingen.length < 20) throw new Error(`Slechts ${out.opleidingen.length} opleidingen gevonden; data.json niet overschreven.`);
  fs.writeFileSync('data.json', JSON.stringify(out, null, 1));
  const zonderMail = out.opleidingen.filter(o => o.lijst && !o.mail).map(o => o.naam);
  console.log(`data.json geschreven: ${out.opleidingen.length} opleidingen (${out.opleidingen.filter(o => o.lijst).length} in de keuzelijsten), ${out.vooropleidingen.length} vooropleidingen.`);
  if (zonderMail.length) console.log('Zonder SLC-mailadres: ' + zonderMail.join(', '));
  console.log(`Opleidingspagina's gelezen voor Analytics: ${web.ok} van ${web.totaal}.`);
  const zonderOpleiding = out.opleidingen.filter(o => o.web && !o.web.opleiding).map(o => o.naam);
  if (zonderOpleiding.length) console.log('Zonder gekoppelde opleiding op de website (study_area wordt de paginatitel): ' + zonderOpleiding.join('; '));
  const andereNaam = out.opleidingen.filter(o => o.web && o.web.naam !== o.naam).map(o => `${o.naam} -> ${o.web.naam}`);
  if (andereNaam.length) console.log('Titel op de website wijkt af van Airtable: ' + andereNaam.join('; '));
  // Namen in inhoud.json die niet (meer) overeenkomen met een opleiding in Airtable
  const namen = new Set(out.opleidingen.map(o => o.naam.toLowerCase()));
  const onbekend = [...new Set((inhoud.uitzonderingen || []).flatMap(u => u.opleidingen || []).concat((inhoud.extraInLijst || {}).opleidingen || []))].filter(n => !namen.has(String(n).trim().toLowerCase()));
  if (onbekend.length) console.log('LET OP, niet gevonden in Airtable (controleer de schrijfwijze in inhoud.json): ' + onbekend.join(', '));
}

module.exports = { bouw, toonNaam, leesInhoud, leesPagina };
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });

/**
 * MELA-31 — Annuaire de décembre
 * Reçoit les inscriptions du site (GitHub Pages), les revérifie et les écrit dans la feuille.
 * Menu « MELA-31 » dans la feuille : export de toute la liste dans un fichier .txt.
 */

const YEAR = 2026;
const TZ = 'Africa/Kinshasa';
const SHEET_NAME = 'Inscriptions';
const HEADERS = ['Inscrit le', 'Mis à jour le', 'Nom', 'Prénom', 'Téléphone', 'Jours', 'Nombre de jours'];
const MAX_BODY = 2000;          // octets acceptés par envoi
const MAX_PER_MINUTE = 300;     // envois acceptés par minute, tous visiteurs confondus (anti-abus)
const LOCK_WAIT_MS = 25000;     // attente maximale de son tour quand beaucoup de monde envoie en même temps

// ---------------------------------------------------------------- validation

const NAME_RE = /^[\p{L}][\p{L} '’.-]*$/u;

function normalizePhone(raw) {
  let s = String(raw).replace(/[\s.\-()]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (!/^\+?\d+$/.test(s)) return null;
  const digits = s.replace('+', '');
  let local = null;
  if (digits.startsWith('243') && digits.length === 12) local = digits.slice(3);
  else if (!s.startsWith('+') && digits.startsWith('0') && digits.length === 10) local = digits.slice(1);
  else if (!s.startsWith('+') && digits.length === 9) local = digits;
  if (local) return /^[89]\d{8}$/.test(local) ? '+243' + local : null;
  if (s.startsWith('+') && digits.length >= 8 && digits.length <= 15) return '+' + digits;
  return null;
}

function checkName(v, label) {
  if (!v) return 'Indique ton ' + label + '.';
  if (v.length > 50) return 'Ton ' + label + ' est trop long (50 caractères maximum).';
  if (!NAME_RE.test(v)) return 'Ton ' + label + ' ne peut contenir que des lettres, espaces, apostrophes et tirets.';
  return null;
}

/** Dernier jour de décembre qu'on peut cocher aujourd'hui (0 = pas encore ouvert). */
function lastAllowedDay(now) {
  const [y, m, d] = Utilities.formatDate(now || new Date(), TZ, 'yyyy-M-d').split('-').map(Number);
  if (y < YEAR || (y === YEAR && m < 12)) return 0;
  if (y === YEAR && m === 12) return d;
  return 31;
}

const str = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

/** Vérifie un envoi. Renvoie { ok, values, errors }. */
function validate(body, maxDay) {
  const errors = {};
  const nom = str(body.nom);
  const prenom = str(body.prenom);
  const telRaw = str(body.telephone);

  const eNom = checkName(nom, 'nom');
  if (eNom) errors.nom = eNom;
  const ePrenom = checkName(prenom, 'prénom');
  if (ePrenom) errors.prenom = ePrenom;

  const telephone = telRaw.length <= 20 ? normalizePhone(telRaw) : null;
  if (!telRaw) errors.telephone = 'Indique ton numéro de téléphone.';
  else if (!telephone) errors.telephone = 'Veuillez bien écrire votre numéro (ex. : 0812345678 ou +243812345678).';

  let jours = [];
  if (!Array.isArray(body.jours) || body.jours.length > 31) {
    errors.jours = 'Choix des jours invalide.';
  } else {
    const set = new Set();
    for (const j of body.jours) {
      if (!Number.isInteger(j) || j < 1 || j > maxDay) { errors.jours = 'Tu ne peux cocher que des jours entre le 1er décembre et aujourd’hui.'; break; }
      set.add(j);
    }
    jours = [...set].sort((a, b) => a - b);
    if (!errors.jours && !jours.length) errors.jours = 'Coche au moins un jour.';
  }

  const ok = Object.keys(errors).length === 0;
  return { ok, errors, values: ok ? { nom: nom.toUpperCase(), prenom, telephone, jours } : null };
}

// ---------------------------------------------------------------- web app

function doGet() {
  return ContentService.createTextOutput('MELA-31 : service en ligne.');
}

function doPost(e) {
  try {
    const raw = e && e.postData ? e.postData.contents : '';
    if (!raw || raw.length > MAX_BODY) return reply({ ok: false, message: 'Envoi invalide.' });

    let body;
    try { body = JSON.parse(raw); } catch (_) { return reply({ ok: false, message: 'Envoi invalide.' }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({ ok: false, message: 'Envoi invalide.' });

    // champ piège rempli = robot : on fait semblant que tout va bien, sans rien écrire
    if (str(body.site)) return reply({ ok: true, total: 0 });

    if (!allowRate()) return reply({ ok: false, retry: true, message: 'Trop d’envois en ce moment. Réessaie dans une minute.' });

    const maxDay = lastAllowedDay();
    if (maxDay === 0) return reply({ ok: false, message: 'Le formulaire ouvre le 1er décembre.' });

    const res = validate(body, maxDay);
    if (!res.ok) return reply({ ok: false, errors: res.errors, message: 'Vérifie les champs en rouge.' });

    // Une seule écriture à la fois : les envois simultanés font la queue (jusqu'à 25 s) au lieu de se marcher dessus.
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(LOCK_WAIT_MS)) return reply({ ok: false, retry: true, message: 'Beaucoup de monde en ce moment, réessaie dans un instant.' });
    try {
      const out = save(res.values);
      SpreadsheetApp.flush();   // écriture terminée AVANT de laisser passer le suivant (sinon doublons possibles)
      return reply(out);
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    console.error(err);
    return reply({ ok: false, retry: true, message: 'Erreur du serveur, réessaie dans un instant.' });
  }
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function allowRate() {
  const cache = CacheService.getScriptCache();
  const key = 'rate-' + Math.floor(Date.now() / 60000);
  const n = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(n), 120);
  return n <= MAX_PER_MINUTE;
}

function getSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    // tout en texte brut : empêche Sheets d'interpréter « +243… » ou « 1, 2 » comme formule ou nombre
    sh.getRange('A:G').setNumberFormat('@');
  }
  return sh;
}

/**
 * Une ligne par numéro de téléphone. Si le numéro existe déjà, on AJOUTE les nouveaux jours
 * (on n'en retire jamais : personne ne peut effacer les jours de quelqu'un d'autre).
 */
function save(v) {
  const sh = getSheet();
  const now = Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy HH:mm');
  const last = sh.getLastRow();

  if (last > 1) {
    // recherche directe du numéro dans la colonne Téléphone (plus rapide que tout relire)
    const cell = sh.getRange(2, 5, last - 1, 1).createTextFinder(v.telephone).matchEntireCell(true).findNext();
    if (cell) {
      const row = cell.getRow();
      const current = sh.getRange(row, 1, 1, HEADERS.length).getValues()[0];
      const merged = [...new Set(parseDays(current[5]).concat(v.jours))].sort((a, b) => a - b);
      current[1] = now;
      current[5] = merged.join(', ');
      current[6] = String(merged.length);
      sh.getRange(row, 1, 1, HEADERS.length).setValues([current]);
      return { ok: true, updated: true, total: merged.length };
    }
  }

  sh.appendRow([now, now, v.nom, v.prenom, v.telephone, v.jours.join(', '), String(v.jours.length)]);
  return { ok: true, updated: false, total: v.jours.length };
}

function parseDays(s) {
  return String(s).split(',').map((x) => parseInt(x, 10)).filter((n) => n >= 1 && n <= 31);
}

// ---------------------------------------------------------------- export texte

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('MELA-31')
    .addItem('Exporter la liste en fichier texte', 'exportTxt')
    .addToUi();
}

function buildTxt() {
  const sh = getSheet();
  const last = sh.getLastRow();
  const rows = last > 1 ? sh.getRange(2, 1, last - 1, HEADERS.length).getValues() : [];
  rows.sort((a, b) => (String(a[2]) + ' ' + a[3]).localeCompare(String(b[2]) + ' ' + b[3], 'fr'));

  const perDay = {};
  const out = [];
  out.push('ANNUAIRE MELA-31 — DÉCEMBRE ' + YEAR);
  out.push('Export du ' + Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy à HH:mm') + ' (heure de Kinshasa)');
  out.push(rows.length + ' personne' + (rows.length > 1 ? 's' : '') + ' inscrite' + (rows.length > 1 ? 's' : ''));
  out.push('');
  out.push('='.repeat(60));

  rows.forEach((r, i) => {
    const days = parseDays(r[5]);
    days.forEach((d) => { perDay[d] = (perDay[d] || 0) + 1; });
    out.push('');
    out.push((i + 1) + '. ' + r[2] + ' ' + r[3]);
    out.push('   Téléphone : ' + r[4]);
    out.push('   Jours     : ' + days.join(', ') + ' (' + days.length + ' jour' + (days.length > 1 ? 's' : '') + ')');
    out.push('   Inscrit le ' + r[0] + (r[1] && r[1] !== r[0] ? ' · mis à jour le ' + r[1] : ''));
  });

  out.push('');
  out.push('='.repeat(60));
  out.push('');
  out.push('NOMBRE DE PERSONNES PAR JOUR');
  for (let d = 1; d <= 31; d++) if (perDay[d]) out.push('  ' + String(d).padStart(2, ' ') + ' déc. : ' + perDay[d]);
  out.push('');
  return out.join('\n');
}

function exportTxt() {
  const name = 'mela31-annuaire-' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd-HHmm') + '.txt';
  const file = DriveApp.createFile(name, buildTxt(), MimeType.PLAIN_TEXT);
  const html = HtmlService.createHtmlOutput(
    '<p style="font-family:sans-serif">Fichier créé dans ton Google Drive :</p>' +
    '<p style="font-family:sans-serif"><a href="' + file.getUrl() + '" target="_blank">' + name + '</a></p>' +
    '<p style="font-family:sans-serif"><a href="https://drive.google.com/uc?export=download&id=' + file.getId() + '" target="_blank">Télécharger directement</a></p>'
  ).setWidth(380).setHeight(160);
  SpreadsheetApp.getUi().showModalDialog(html, 'Export terminé');
}

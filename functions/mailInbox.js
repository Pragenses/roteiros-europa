// 📥 Sběrnice – příjem e-mailů ze schránky reservas21@tour-pragenses.com.
//
// Co to dělá (krok 1, schváleno 2026-12-07):
//   - ze schránky se e-maily jen ČTOU. Nic se v ní nemaže ani neoznačuje
//     jako přečtené – Thunderbird a ostatní programy ji vidí beze změny.
//   - každý nový e-mail se uloží do databáze (kolekce `mails`), přílohy,
//     původní formátování a celý e-mail (.eml pro Thunderbird) do úložiště
//     Firebase do složky mails/<id>/.
//   - u přeposlaného e-mailu se dohledá SKUTEČNÝ odesílatel (hotel),
//     ne ten, kdo ho přeposlal.
//   - když je v předmětu (nebo v textu) číslo nabídky, např. AN-27001,
//     e-mail se rovnou spojí s tou nabídkou. Ostatní zůstanou „Nezařazené“.
//
// Nabídky se tu jen čtou (hledá se číslo), nic se do nich nezapisuje.
//
// Nastavení (zapnuto/vypnuto, interval, server, uživatel):  settings/mailInbox
// Heslo ke schránce:                                         mailboxPrivate/credentials
//   – zapisuje ho jen tento program (tlačítko v Nastavení), aplikace ho
//     nikdy nečte ani nezobrazuje.

import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import crypto from 'node:crypto';

export const MAIL_SETTINGS_PATH = 'settings/mailInbox';
export const MAIL_SECRET_PATH = 'mailboxPrivate/credentials';
export const DEFAULT_MAIL_INTERVAL = 10; // minut
const MAX_PER_RUN = 25;                  // víc najednou ne – zbytek při dalším běhu
const MAX_TEXT = 100000;                 // znaků textu v databázi (limit dokumentu je 1 MB)
const MAX_ATTACHMENT = 40 * 1024 * 1024; // větší přílohy se neuloží (jen se zapíše, že byly)
const LOCK_MINUTES = 10;

// Naše vlastní adresy – kdo z nich píše, ten e-mail jen přeposlal.
// Stejný seznam jako OWN_EMAIL_PATTERNS v src/pages/OfferDetail.js.
const OWN_EMAIL_PATTERNS = [
  /@tour-pragenses\.com$/i,
  /^helena\.maria\.brito@gmail\.com$/i,
  /^filipdlask@gmail\.com$/i,
  /^skorkovska@gmail\.com$/i,
];
export const isOwnEmail = (addr) => OWN_EMAIL_PATTERNS.some(re => re.test(String(addr || '').trim()));

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// Řádky hlavičky v přeposlaném textu – jazyky, ve kterých se u nás píše.
const FROM_LINE_RE = /^\s*[>*\s]*(?:from|de|od|von|da|van|fra|remetente)\s*:\s*(.*)$/i;
const SUBJECT_LINE_RE = /^\s*[>*\s]*(?:subject|assunto|předmět|predmet|asunto|betreff|oggetto|objet|emne)\s*:\s*(.*)$/i;
const DATE_LINE_RE = /^\s*[>*\s]*(?:date|sent|data|datum|enviado|odesláno|fecha|gesendet|inviato|envoyé|dato)\s*:\s*(.*)$/i;

// Číslo nabídky: dvě písmena/číslice, pomlčka, 5 číslic (AN-27001).
const OFFER_NO_RE = /\b([A-Z0-9]{2})-(\d{5})\b/gi;

export function findOfferNumbers(...texts) {
  const out = [];
  for (const t of texts) {
    for (const m of String(t || '').matchAll(OFFER_NO_RE)) {
      const n = (m[1] + '-' + m[2]).toUpperCase();
      if (!out.includes(n)) out.push(n);
    }
  }
  return out;
}

const addrObj = (a) => a ? { address: String(a.address || '').toLowerCase(), name: String(a.name || '') } : null;
const addrList = (field) => {
  if (!field) return [];
  const groups = Array.isArray(field) ? field : [field];
  return groups.flatMap(g => (g.value || [])).map(addrObj).filter(a => a && a.address);
};

// Z přeposlaného textu vytáhne původního odesílatele, předmět a datum.
// Bere první řádek „From:/Od:/De:…“, ve kterém je cizí adresa.
export function forwardedHeaderFromText(text) {
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(FROM_LINE_RE);
    if (!m) continue;
    const found = (m[1].match(EMAIL_RE) || []).filter(a => !isOwnEmail(a));
    if (!found.length) continue;
    const address = found[0].toLowerCase();
    // Jméno = text před <adresou>, bez uvozovek.
    const name = m[1].split('<')[0].replace(/["']/g, '').replace(/\[mailto:.*?\]/i, '').trim();
    let subject = '', date = '';
    // Předmět a datum bývají v okolních řádcích téže hlavičky.
    for (let j = Math.max(0, i - 6); j < Math.min(lines.length, i + 8); j++) {
      if (!subject) { const s = lines[j].match(SUBJECT_LINE_RE); if (s) subject = s[1].trim(); }
      if (!date) { const d = lines[j].match(DATE_LINE_RE); if (d) date = d[1].trim(); }
    }
    return { from: { address, name: name === address ? '' : name }, subject, date };
  }
  return null;
}

const cleanName = (s) => String(s || 'priloha')
  .normalize('NFC')
  .replace(/[\/\\?%*:|"<>\x00-\x1F]/g, '_')
  .slice(0, 120) || 'priloha';

const downloadUrl = (bucketName, path, token) =>
  `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;

// Uloží soubor do úložiště s pevným tajným odkazem (jako kalendáře).
async function saveFile(bucket, path, buffer, contentType, downloadName) {
  const token = crypto.randomUUID();
  await bucket.file(path).save(buffer, {
    resumable: false,
    contentType: contentType || 'application/octet-stream',
    metadata: {
      ...(downloadName ? { contentDisposition: `inline; filename*=UTF-8''${encodeURIComponent(downloadName)}` } : {}),
      metadata: { firebaseStorageDownloadTokens: token },
    },
  });
  return downloadUrl(bucket.name, path, token);
}

// Rozebere jeden e-mail (celý zdroj) a připraví záznam do databáze.
// Soubory rovnou nahraje do úložiště. Vrací dokument k uložení.
export async function buildMailDoc({ source, uid, uidValidity, internalDate, docId, bucket }) {
  const parsed = await simpleParser(source);
  const from = addrList(parsed.from)[0] || null;
  const subject = String(parsed.subject || '');
  const text = String(parsed.text || '');

  // --- Přeposláno? Najdi skutečného odesílatele.
  let forwarded = false, forwardedBy = null, orig = null;
  if (from && isOwnEmail(from.address)) {
    // a) přeposláno jako příloha (celý e-mail uvnitř)
    const inner = (parsed.attachments || []).find(a => /message\/rfc822/i.test(a.contentType || ''));
    if (inner) {
      try {
        const p2 = await simpleParser(inner.content);
        const f2 = addrList(p2.from)[0];
        if (f2 && !isOwnEmail(f2.address)) {
          orig = { from: f2, subject: String(p2.subject || ''), date: p2.date ? p2.date.toISOString() : '', text: String(p2.text || '') };
        }
      } catch (e) { /* pokračuj textem */ }
    }
    // b) přeposláno v textu („---------- Forwarded message ----------“)
    if (!orig) {
      const h = forwardedHeaderFromText(text);
      if (h) orig = { from: h.from, subject: h.subject, date: h.date, text: '' };
    }
    if (orig) { forwarded = true; forwardedBy = from; }
  }

  const fullText = orig && orig.text ? (text + '\n\n' + orig.text) : text;
  const offerNumbers = findOfferNumbers(subject, orig && orig.subject, fullText);

  // --- Soubory do úložiště
  const base = `mails/${docId}`;
  const emlUrl = await saveFile(bucket, `${base}/original.eml`, Buffer.isBuffer(source) ? source : Buffer.from(source), 'message/rfc822', 'email.eml');
  let htmlUrl = '';
  if (parsed.html) {
    htmlUrl = await saveFile(bucket, `${base}/body.html`, Buffer.from(String(parsed.html), 'utf8'), 'text/html; charset=utf-8');
  }
  const attachments = [];
  const usedNames = new Set();
  for (const a of (parsed.attachments || [])) {
    let name = cleanName(a.filename || (/rfc822/i.test(a.contentType || '') ? 'preposlany-email.eml' : 'priloha'));
    // stejné názvy příloh se nesmí přepsat
    let k = 2; const dot = name.lastIndexOf('.');
    while (usedNames.has(name.toLowerCase())) {
      name = dot > 0 ? `${name.slice(0, dot)}-${k}${name.slice(dot)}` : `${name}-${k}`; k++;
    }
    usedNames.add(name.toLowerCase());
    const size = a.size || (a.content ? a.content.length : 0);
    const item = { name, size, contentType: a.contentType || '', inline: a.contentDisposition === 'inline' || !!a.related };
    if (size > MAX_ATTACHMENT) { item.skipped = 'příliš velká'; attachments.push(item); continue; }
    item.path = `${base}/att/${name}`;
    item.url = await saveFile(bucket, item.path, a.content, a.contentType, name);
    attachments.push(item);
  }

  return {
    uid, uidValidity: String(uidValidity),
    messageId: String(parsed.messageId || ''),
    receivedAt: (internalDate ? new Date(internalDate) : new Date()).toISOString(),
    date: parsed.date ? parsed.date.toISOString() : '',
    subject,
    from,
    to: addrList(parsed.to),
    cc: addrList(parsed.cc),
    forwarded,
    forwardedBy,
    origFrom: orig ? orig.from : null,
    origSubject: orig ? orig.subject : '',
    origDate: orig ? orig.date : '',
    // Pro zobrazení: kdo e-mail opravdu napsal.
    sender: orig ? orig.from : from,
    text: fullText.slice(0, MAX_TEXT),
    textTruncated: fullText.length > MAX_TEXT,
    htmlUrl,
    emlUrl,
    attachments,
    offerNumbersFound: offerNumbers,
    offerId: '',
    offerNumber: '',
    offerName: '',
    assignedBy: '',
    createdAt: new Date().toISOString(),
  };
}

// Spojí e-mail s nabídkou podle čísla (první číslo, které v aplikaci existuje).
export async function matchOffer(db, offerNumbers) {
  for (const n of offerNumbers || []) {
    const snap = await db.collection('offers').where('offerNumber', '==', n).limit(2).get();
    if (snap.size === 1) {
      const d = snap.docs[0];
      return { offerId: d.id, offerNumber: n, offerName: String(d.data().name || '') };
    }
  }
  return null;
}

// Zámek, aby dva běhy (plán + tlačítko) nestahovaly současně.
async function takeLock(db) {
  const ref = db.doc(MAIL_SETTINGS_PATH);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const s = snap.exists ? snap.data() : {};
    const since = s.runningSince ? new Date(s.runningSince).getTime() : 0;
    if (since && Date.now() - since < LOCK_MINUTES * 60000) return false;
    tx.set(ref, { runningSince: new Date().toISOString() }, { merge: true });
    return true;
  });
}

// Hlavní běh: stáhne nové e-maily. reason = 'plán' nebo 'tlačítko …'.
export async function fetchNewMail({ db, bucket, logger, reason }) {
  const settingsRef = db.doc(MAIL_SETTINGS_PATH);
  const [sSnap, cSnap] = await Promise.all([settingsRef.get(), db.doc(MAIL_SECRET_PATH).get()]);
  const s = sSnap.exists ? sSnap.data() : {};
  const password = cSnap.exists ? String(cSnap.data().password || '') : '';
  if (!s.host || !s.user || !password) {
    throw new Error('Schránka není nastavená – v Nastavení vyplňte server, uživatele a heslo.');
  }
  if (!(await takeLock(db))) return { ok: true, busy: true, added: 0 };

  const started = new Date();
  const client = new ImapFlow({
    host: s.host, port: Number(s.port) || 993, secure: (Number(s.port) || 993) === 993,
    auth: { user: s.user, pass: password },
    logger: false, socketTimeout: 60000,
  });
  let added = 0, skippedDup = 0, remaining = 0, lastUid = Number(s.lastUid) || 0, uidValidity = String(s.uidValidity || '');
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const box = client.mailbox;
      const nowValidity = String(box.uidValidity);
      if (uidValidity && uidValidity !== nowValidity) {
        // Schránka byla na serveru přečíslována – projdeme ji znovu,
        // duplicity hlídá kontrola podle Message-ID níže.
        logger.warn('Sběrnice: změnila se UIDVALIDITY, prohledávám znovu', { uidValidity, nowValidity });
        lastUid = 0;
      }
      uidValidity = nowValidity;

      // Jen UID novějších e-mailů. („n:*“ vrací vždy aspoň poslední e-mail, proto filtr.)
      const uids = (await client.search({ uid: `${lastUid + 1}:*` }, { uid: true }) || [])
        .filter(u => u > lastUid).sort((a, b) => a - b);
      const batch = uids.slice(0, MAX_PER_RUN);
      remaining = uids.length - batch.length;

      for (const uid of batch) {
        const msg = await client.fetchOne(String(uid), { source: true, internalDate: true, envelope: true }, { uid: true });
        if (!msg || !msg.source) { lastUid = uid; continue; }
        const docId = `${uidValidity}_${uid}`;
        const ref = db.collection('mails').doc(docId);
        const messageId = msg.envelope && msg.envelope.messageId ? String(msg.envelope.messageId) : '';
        let dup = (await ref.get()).exists;
        if (!dup && messageId) {
          dup = !(await db.collection('mails').where('messageId', '==', messageId).limit(1).get()).empty;
        }
        if (dup) { skippedDup++; lastUid = uid; continue; }

        const data = await buildMailDoc({ source: msg.source, uid, uidValidity, internalDate: msg.internalDate, docId, bucket });
        const match = await matchOffer(db, data.offerNumbersFound);
        if (match) Object.assign(data, match, { assignedBy: 'auto-cislo', assignedAt: new Date().toISOString() });
        await ref.set(data);
        added++;
        lastUid = uid;
        // Průběžně, ať se při chybě nezačíná znovu od začátku.
        await settingsRef.set({ lastUid, uidValidity }, { merge: true });
      }
    } finally {
      lock.release();
    }
    await client.logout();
  } catch (e) {
    try { client.close(); } catch (e2) { /* nic */ }
    await settingsRef.set({
      runningSince: '', lastUid, uidValidity,
      lastError: humanError(e), lastErrorAt: new Date().toISOString(),
    }, { merge: true });
    throw new Error(humanError(e));
  }
  const info = {
    runningSince: '', lastUid, uidValidity,
    lastRunAt: started.toISOString(), lastRunReason: reason,
    lastAdded: added, lastRemaining: remaining, lastError: '',
  };
  await settingsRef.set(info, { merge: true });
  logger.info('Sběrnice: hotovo', { reason, added, skippedDup, remaining });
  return { ok: true, added, skippedDup, remaining };
}

// Vyzkouší přihlášení ke schránce a vrátí počet e-mailů v ní.
export async function testConnection({ host, port, user, password }) {
  const client = new ImapFlow({
    host, port: Number(port) || 993, secure: (Number(port) || 993) === 993,
    auth: { user, pass: password }, logger: false, socketTimeout: 30000,
  });
  try {
    await client.connect();
    const st = await client.status('INBOX', { messages: true });
    await client.logout();
    return { ok: true, messages: st.messages };
  } catch (e) {
    try { client.close(); } catch (e2) { /* nic */ }
    throw new Error(humanError(e));
  }
}

// Srozumitelná chybová hláška místo technické.
export function humanError(e) {
  const m = String((e && (e.responseText || e.message)) || e || '');
  if (e && e.authenticationFailed) return 'Přihlášení ke schránce selhalo – zkontrolujte uživatele a heslo.';
  if (/ENOTFOUND|EAI_AGAIN/i.test(m)) return 'Server pošty nebyl nalezen – zkontrolujte adresu serveru.';
  if (/ETIMEDOUT|timeout/i.test(m)) return 'Server pošty neodpovídá (vypršel čas) – zkontrolujte adresu a port.';
  if (/ECONNREFUSED/i.test(m)) return 'Server pošty odmítl spojení – zkontrolujte port (obvykle 993).';
  if (/certificate|self.signed|CERT/i.test(m)) return 'Problém s certifikátem serveru pošty: ' + m;
  return m || 'Neznámá chyba';
}

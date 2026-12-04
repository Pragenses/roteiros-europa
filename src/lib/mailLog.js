// ─────────────────────────────────────────────────────────────────────────────
// E-maily dodavatelům z karty služby: potvrzení (detaily rezervace), storno
// a rooming list. Schváleno 4. 12. 2026.
//
// Data (obojí přímo v nabídce offers/<id>, zapisuje se po jednom řádku přes
// arrayUnion — nabídka ani Realizace tato pole nikdy nepřepisuje celá):
//   roomingLists: [{ v, name, path, size, uploadedAt, uploadedBy }]
//       Verze rooming listu. Nejvyšší v = aktuální. Soubor je ve Storage
//       (offers/<id>/rooming/…). Odkaz ke stažení se v nabídce NEUKLÁDÁ —
//       rooming list obsahuje osobní údaje, odkaz se získá až při použití
//       a jen přihlášeným.
//   sendLog: [{ id, itemId, kind, at, by, how, from, to, subject, version, note }]
//       Záznam o odeslání. kind = 'rooming' | 'forward' | 'cancel'.
//       how = 'app' (odesláno z aplikace) | 'manual' (zapsáno ručně —
//       odesláno jinak, např. odpovědí ve vlákně ve vlastní poště).
// ─────────────────────────────────────────────────────────────────────────────

import { db, storage, auth } from './firebase';
import { doc, updateDoc, arrayUnion, arrayRemove } from 'firebase/firestore';
import { ref as storageRef, uploadBytesResumable, getDownloadURL, getBlob, deleteObject } from 'firebase/storage';
import { codeForEmail } from './people';

export const MAIL_KINDS = {
  rooming: { label: 'Rooming list', icon: '🛏', subject: 'Rooming list' },
  forward: { label: 'Potvrzení / detaily rezervace', icon: '📧', subject: 'Reservation details' },
  cancel:  { label: 'Storno', icon: '🚫', subject: 'Cancellation' },
};

export const SENDERS = [
  { id: 'grupos', label: 'grupos@tour-pragenses.com' },
  { id: 'reservas3', label: 'reservas3@tour-pragenses.com' },
  { id: 'info', label: 'info@tour-pragenses.com' },
];
export const DEFAULT_SENDER = 'grupos';

// Rooming list jen pro hotely (osobní údaje — jiné služby je nepotřebují).
export const isRoomingHotel = (it) => !!it && it.type === 'per_pax' && it.subType === 'hotel';
export const kindsForItem = (it) => (isRoomingHotel(it) ? ['rooming', 'forward', 'cancel'] : ['forward', 'cancel']);

export const myCode = () => {
  const email = (auth.currentUser && auth.currentUser.email) || '';
  return codeForEmail(email) || email.split('@')[0] || '';
};

export const fmtD = (d) => { const s = String(d || '').slice(0, 10); if (s.length < 10) return s; const [y, m, day] = s.split('-'); return `${day}.${m}.${y}`; };
const fmtSlash = (d) => { const s = String(d || '').slice(0, 10); if (s.length < 10) return ''; const [y, m, day] = s.split('-'); return `${day}/${m}/${y}`; };

// ── Rooming list: verze ─────────────────────────────────────────────────────

export const roomingVersions = (offer) => (Array.isArray(offer && offer.roomingLists) ? offer.roomingLists : [])
  .slice().sort((a, b) => (b.v || 0) - (a.v || 0));
export const currentRooming = (offer) => roomingVersions(offer)[0] || null;

export function uploadRoomingList(offerId, offer, file, onProgress) {
  const nextV = roomingVersions(offer).reduce((m, r) => Math.max(m, r.v || 0), 0) + 1;
  const safe = String(file.name || 'rooming').normalize('NFD').replace(/[^a-zA-Z0-9._-]+/g, '_');
  const path = `offers/${offerId}/rooming/v${nextV}_${Date.now()}_${safe}`;
  const task = uploadBytesResumable(storageRef(storage, path), file);
  return new Promise((resolve, reject) => {
    task.on('state_changed',
      s => { if (onProgress) onProgress(Math.round((s.bytesTransferred / s.totalBytes) * 100)); },
      err => reject(new Error(err.code || err.message || 'Nahrání selhalo')),
      async () => {
        try {
          const entry = { v: nextV, name: file.name || safe, path, size: file.size || 0, uploadedAt: new Date().toISOString(), uploadedBy: myCode() };
          await updateDoc(doc(db, 'offers', offerId), { roomingLists: arrayUnion(entry) });
          resolve(entry);
        } catch (e) { reject(e); }
      });
  });
}

export async function removeRoomingVersion(offerId, entry) {
  await updateDoc(doc(db, 'offers', offerId), { roomingLists: arrayRemove(entry) });
  try { await deleteObject(storageRef(storage, entry.path)); }
  catch (e) { console.error('Soubor rooming listu se nepodařilo smazat (pokračuji):', e); }
}

export const roomingUrl = (entry) => getDownloadURL(storageRef(storage, entry.path));
export const roomingBlob = (entry) => getBlob(storageRef(storage, entry.path));

// ── Záznamy o odeslání ──────────────────────────────────────────────────────

export const sendLogOf = (offer) => (Array.isArray(offer && offer.sendLog) ? offer.sendLog : []);

export const itemLog = (offer, itemId, kind) => sendLogOf(offer)
  .filter(e => String(e.itemId) === String(itemId) && (!kind || e.kind === kind))
  .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));

export async function addLogEntry(offerId, entry) {
  const full = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    itemId: String(entry.itemId),
    kind: entry.kind,
    at: entry.at || new Date().toISOString(),
    by: entry.by || myCode(),
    how: entry.how || 'app',
    from: entry.from || '',
    to: Array.isArray(entry.to) ? entry.to : [],
    subject: entry.subject || '',
    version: entry.version || null,
    note: entry.note || '',
    loggedBy: myCode(),
    loggedAt: new Date().toISOString(),
  };
  await updateDoc(doc(db, 'offers', offerId), { sendLog: arrayUnion(full) });
  return full;
}

// Stav rooming listu u hotelu: 'none' | 'old' | 'ok'.
export function roomingState(offer, item) {
  const cur = currentRooming(offer);
  const last = itemLog(offer, item.id, 'rooming')[0] || null;
  if (!last) return { state: 'none', last: null, cur };
  if (cur && last.version && last.version < cur.v) return { state: 'old', last, cur };
  return { state: 'ok', last, cur };
}

// Hotely, kterým patří rooming list: ve výpočtu nebo potvrzené, ne zrušené.
export const roomingHotels = (items) => (items || []).filter(it => isRoomingHotel(it) && !it.cancelled
  && (it.enabled !== false || it.bookingStatus === 'confirmed'));

// ── Předmět a text ──────────────────────────────────────────────────────────

const CITY_LOWER_WORDS = ['am','an','aan','auf','im','zu','der','den','des','de','del','della','di','da','do','dos','la','le','les','el','en','sur','sous','sul','upon','op','on','of','in','na','nad','pod','ob','u','va','vor','and','y','e'];
export function formatCity(raw) {
  if (!raw) return raw;
  return String(raw).split(',')[0].trim().split(/(\s+)/).map((part, idx) => {
    if (/^\s+$/.test(part)) return part;
    return part.split('-').map((chunk, ci) => {
      if (!chunk) return chunk;
      const low = chunk.toLowerCase();
      if ((idx > 0 || ci > 0) && CITY_LOWER_WORDS.includes(low)) return low;
      return low.charAt(0).toUpperCase() + low.slice(1);
    }).join('-');
  }).join('');
}

// Stejný tvar jako u poptávek hotelů (Hotels.js), aby se e-maily v poště
// řadily k sobě: GRP / skupina / číslo nabídky / město — druh.
export function buildSubject(offer, item, kind) {
  let s = 'GRP';
  const group = (offer && (offer.name || offer.clientName)) || '';
  if (group) s += ' / ' + group;
  if (offer && offer.offerNumber) s += ' / ' + String(offer.offerNumber).trim();
  if (item && item.city) s += ' / ' + formatCity(item.city);
  const suffix = (MAIL_KINDS[kind] || {}).subject;
  if (suffix) s += ' — ' + suffix;
  return s;
}

export function buildBody(offer, item, kind) {
  const label = item.name || item.city || 'reservation';
  const dateStr = item.dateFrom ? `${fmtSlash(item.dateFrom)}${item.dateTo ? ' – ' + fmtSlash(item.dateTo) : ''}` : '';
  const priceStr = item.costDbl || item.cost || item.price ? `${item.currency || ''} ${item.costDbl || item.cost || item.price}`.trim() : '';
  const group = (offer && (offer.name || offer.clientName)) || '';
  let lines;
  if (kind === 'rooming') {
    lines = ['Dear colleagues,', '', 'Please find attached the rooming list for our group:', ''];
    if (group) lines.push(`Group: ${group}`);
    lines.push(`Hotel: ${label}`);
    if (dateStr) lines.push(`Dates: ${dateStr}`);
    if (offer && offer.offerNumber) lines.push(`Our reference: ${offer.offerNumber}`);
    lines.push('', 'Kindly check it and confirm receipt. Please let us know if anything is unclear or missing.');
  } else if (kind === 'cancel') {
    lines = ['Dear Sir or Madam,', '', 'We regret to inform you that we need to cancel the following reservation:', '', `Reference: ${label}`];
    if (dateStr) lines.push(`Dates: ${dateStr}`);
    if (priceStr) lines.push(`Price: ${priceStr}`);
    lines.push('', 'Please confirm the cancellation and let us know if any cancellation fee applies according to the booking conditions.',
      '', 'We apologize for any inconvenience and thank you for your understanding.');
  } else {
    lines = ['Dear Sir or Madam,', '', 'Please find below the details of our reservation:', '', `Reference: ${label}`];
    if (dateStr) lines.push(`Dates: ${dateStr}`);
    if (priceStr) lines.push(`Price: ${priceStr}`);
    lines.push('', 'Please find the confirmation document attached.');
  }
  lines.push('', 'Best regards,');
  return lines.join('\n');
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Text z okna + podpis → HTML e-mailu.
export function bodyToHtml(text, sigHtml) {
  return '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">' +
    String(text || '').split('\n').map(l => l.trim() ? `<p style="margin:2px 0">${esc(l)}</p>` : '<p style="margin:6px 0">&nbsp;</p>').join('') +
    (sigHtml ? `<p style="margin:2px 0">--</p><p style="margin:2px 0">${sigHtml}</p>` : '') +
    '</div>';
}

export const parseEmails = (s) => String(s || '').split(/[\s,;]+/).map(x => x.trim()).filter(Boolean);
export const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

// ── Upozornění: chybí rooming list ──────────────────────────────────────────
// Schváleno 4. 12. 2026: dokud rooming list není nahraný, nikde se „chybí“
// neukazuje. Upozornění přijde až zhruba měsíc před příjezdem — u otevřené
// nabídky s aspoň jedním potvrzeným hotelem, kde není nahraná žádná verze
// ani ručně zapsané odeslání rooming listu.
export const ROOMING_ALERT_DAYS = 30;

export const localYmd = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function roomingMissing(offer, todayYmd = localYmd()) {
  if (!offer || offer.declined || offer.status === 'lost') return null;
  const start = String(offer.startDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return null;
  if (!roomingHotels(offer.items).some(it => it.bookingStatus === 'confirmed')) return null;
  if (roomingVersions(offer).length > 0 || sendLogOf(offer).some(e => e.kind === 'rooming')) return null;
  const days = Math.round((Date.parse(start + 'T12:00:00') - Date.parse(todayYmd + 'T12:00:00')) / 86400000);
  if (days < 0 || days > ROOMING_ALERT_DAYS) return null;
  return { days, start };
}

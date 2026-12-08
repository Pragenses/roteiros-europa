import React, { useState } from 'react';
import { auth } from '../lib/firebase';
import { mailerHeaders } from '../lib/mailerAuth';
import { PEOPLE } from '../lib/people';
import { ALL_SIGNATURES, DEFAULT_SIGNATURE, signatureHtml, signatureText } from '../lib/signatures';
import { dragHasFiles, filesFromDrop } from '../lib/dropFiles';
import {
  MAIL_KINDS, SENDERS, DEFAULT_SENDER, kindsForItem, myCode, fmtD, localYmd,
  roomingVersions, currentRooming, uploadRoomingList, removeRoomingVersion, roomingUrl, roomingBlob,
  itemLog, addLogEntry, roomingState, roomingHotels, roomingMissing,
  buildSubject, buildBody, bodyToHtml, parseEmails, isEmail,
} from '../lib/mailLog';

// ─────────────────────────────────────────────────────────────────────────────
// Okna a řádky pro e-maily dodavatelům (potvrzení, storno, rooming list)
// a rooming list v nabídce i v Realizaci. Data a pravidla: lib/mailLog.js.
// ─────────────────────────────────────────────────────────────────────────────

const itemLabel = (it) => [it.city, it.name].filter(Boolean).join(' – ') || 'služba bez názvu';
const personName = (code) => (PEOPLE.find(p => p.code === code) || {}).short || code || '?';

const overlay = { position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.4)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' };
const box = { background: '#fff', borderRadius: 12, padding: '1.5rem', width: 580, maxWidth: '94vw', maxHeight: '88vh', overflowY: 'auto', boxShadow: '0 8px 32px rgba(0,0,0,0.2)' };
const lbl = (colors) => ({ fontSize: 12, color: colors.muted, marginBottom: 4, marginTop: 10 });
const inp = (colors) => ({ width: '100%', boxSizing: 'border-box', padding: 8, border: `1px solid ${colors.border}`, borderRadius: 6, fontSize: 13, fontFamily: 'inherit' });
const btnS = (bg, fg, border) => ({ padding: '9px 12px', background: bg, color: fg, border: `1px solid ${border || bg}`, borderRadius: 7, fontSize: 13, cursor: 'pointer', fontWeight: 600, fontFamily: 'inherit' });

// Podpis předvybraný podle přihlášeného. Když má člověk podpis jen
// připravený (bez textu), nevybere se nic — musí si ho zvolit sám.
const initialSignature = () => {
  const e = String((auth.currentUser && auth.currentUser.email) || '').toLowerCase();
  const hit = ALL_SIGNATURES.find(s => s.logins.includes(e));
  if (!hit) return DEFAULT_SIGNATURE;
  return hit.html ? hit.id : '';
};

const blobToBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onloadend = () => resolve(String(r.result).split(',')[1]);
  r.onerror = reject;
  r.readAsDataURL(blob);
});

const downloadBlob = (blob, name) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name || 'priloha';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
};

// Přílohy karty (potvrzení od dodavatele) — staré jedno pole i nový seznam.
const itemFiles = (it) => [
  ...(it.confirmationFileUrl ? [{ url: it.confirmationFileUrl, name: it.confirmationFileName || 'potvrzeni' }] : []),
  ...(it.attachments || []),
];

// ── Ruční zápis (odesláno mimo aplikaci) ────────────────────────────────────
function ManualLogForm({ offer, offerId, item, kinds, defaultKind, initial, colors, canMarkCancelled, onDone, onCancel }) {
  const versions = roomingVersions(offer);
  const [kind, setKind] = useState(defaultKind || kinds[0]);
  const [who, setWho] = useState(myCode());
  const [date, setDate] = useState(localYmd());
  const [version, setVersion] = useState(versions[0] ? String(versions[0].v) : '');
  const [to, setTo] = useState((initial && initial.to) || '');
  const [note, setNote] = useState((initial && initial.note) || '');
  const [markCancelled, setMarkCancelled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { setError('Vyplňte datum odeslání.'); return; }
    setBusy(true); setError('');
    try {
      const at = date === localYmd() ? new Date().toISOString() : `${date}T12:00:00`;
      const entry = await addLogEntry(offerId, {
        itemId: item.id, kind, at, by: who, how: 'manual',
        to: parseEmails(to), version: kind === 'rooming' && version ? Number(version) : null, note: note.trim(),
      });
      onDone(entry, { markCancelled: kind === 'cancel' && canMarkCancelled && !item.cancelled && markCancelled });
    } catch (e) {
      setError('Zápis se nepodařilo uložit: ' + (e.message || e));
      setBusy(false);
    }
  };

  return (
    <div>
      <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 4, color: colors.text }}>✏️ Zapsat ručně — odesláno mimo aplikaci</div>
      <div style={{ fontSize: 13, color: colors.muted }}>{itemLabel(item)}</div>
      {kinds.length > 1 && (<>
        <div style={lbl(colors)}>Co bylo odesláno:</div>
        <select value={kind} onChange={e => setKind(e.target.value)} style={inp(colors)}>
          {kinds.map(k => <option key={k} value={k}>{MAIL_KINDS[k].icon} {MAIL_KINDS[k].label}</option>)}
        </select>
      </>)}
      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{ flex: 1 }}>
          <div style={lbl(colors)}>Kdo odeslal:</div>
          <select value={who} onChange={e => setWho(e.target.value)} style={inp(colors)}>
            {PEOPLE.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
            {who && !PEOPLE.some(p => p.code === who) && <option value={who}>{who}</option>}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <div style={lbl(colors)}>Kdy:</div>
          <input type="date" value={date} onChange={e => setDate(e.target.value)} style={inp(colors)} />
        </div>
      </div>
      {kind === 'rooming' && (<>
        <div style={lbl(colors)}>Která verze rooming listu:</div>
        <select value={version} onChange={e => setVersion(e.target.value)} style={inp(colors)}>
          {versions.map((r, i) => <option key={r.v} value={String(r.v)}>Verze {r.v} — {r.name}{i === 0 ? ' (aktuální)' : ''}</option>)}
          <option value="">Verze není v aplikaci / nevím</option>
        </select>
      </>)}
      <div style={lbl(colors)}>Komu (nepovinné):</div>
      <input type="text" value={to} onChange={e => setTo(e.target.value)} placeholder="groups@hotel.com" style={inp(colors)} />
      <div style={lbl(colors)}>Poznámka (nepovinné):</div>
      <input type="text" value={note} onChange={e => setNote(e.target.value)} placeholder="např. posláno z grupos@ jako odpověď ve vlákně" style={inp(colors)} />
      {kind === 'cancel' && canMarkCancelled && !item.cancelled && (
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, marginTop: 10, cursor: 'pointer' }}>
          <input type="checkbox" checked={markCancelled} onChange={e => setMarkCancelled(e.target.checked)} />
          Označit kartu jako ZRUŠENO
        </label>
      )}
      {error && <div style={{ color: '#dc2626', fontSize: 13, marginTop: 10 }}>⚠ {error}</div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <button type="button" onClick={save} disabled={busy} style={{ ...btnS(colors.primary, '#fff'), flex: 1 }}>{busy ? '⏳ Ukládám…' : '✓ Zapsat jako odesláno'}</button>
        <button type="button" onClick={onCancel} disabled={busy} style={{ ...btnS('#f7f6f3', colors.text, colors.border), flex: 1 }}>Zrušit</button>
      </div>
    </div>
  );
}

export function ManualLogModal({ offer, offerId, item, defaultKind, kinds, colors, canMarkCancelled, onClose, onCancelCard }) {
  return (
    <div style={overlay}>
      <div style={box}>
        <ManualLogForm offer={offer} offerId={offerId} item={item} kinds={kinds || kindsForItem(item)} defaultKind={defaultKind}
          colors={colors} canMarkCancelled={canMarkCancelled}
          onDone={(entry, { markCancelled }) => { if (markCancelled && onCancelCard) onCancelCard(item); onClose(); }}
          onCancel={onClose} />
      </div>
    </div>
  );
}

// ── Okno odeslání (potvrzení / storno / rooming list) ───────────────────────
export function SendMailModal({ offer, offerId, item, kind, colors, onClose, onCancelCard }) {
  const emails = item.contactEmails || (item.contactEmail ? [item.contactEmail] : []);
  const versions = roomingVersions(offer);
  const [checked, setChecked] = useState([]); // schváleno: nic předem nezaškrtnuto
  const [extra, setExtra] = useState('');
  const [from, setFrom] = useState(DEFAULT_SENDER);
  const [subject, setSubject] = useState(() => buildSubject(offer, item, kind));
  const [sigId, setSigId] = useState(initialSignature);
  const [text, setText] = useState(() => buildBody(offer, item, kind));
  const [rlVersion, setRlVersion] = useState(versions[0] ? String(versions[0].v) : '');
  const [phase, setPhase] = useState('compose'); // 'compose' | 'copied' | 'manual'
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const meta = MAIL_KINDS[kind];
  const isCancel = kind === 'cancel';
  const rlEntry = kind === 'rooming' ? versions.find(r => String(r.v) === rlVersion) || null : null;
  const files = kind === 'rooming' ? (rlEntry ? [{ name: rlEntry.name, rooming: rlEntry }] : []) : itemFiles(item);
  const extraList = parseEmails(extra);
  const recipients = [...checked, ...extraList];
  const sigHtml = signatureHtml(sigId);

  const check = () => {
    if (recipients.length === 0) return 'Zaškrtněte nebo vepište aspoň jednu adresu.';
    const bad = extraList.filter(e => !isEmail(e));
    if (bad.length) return `Neplatná adresa: ${bad.join(', ')}`;
    if (!sigHtml) return 'Vyberte podpis.';
    if (kind === 'rooming' && !rlEntry) return 'Rooming list není nahraný — nahrajte ho v Souhrnu hotelů.';
    return '';
  };

  const getBlob = async (f) => (f.rooming ? roomingBlob(f.rooming) : (await fetch(f.url)).blob());

  const send = async () => {
    const err = check();
    if (err) { setError(err); return; }
    setBusy(true); setError(''); setInfo('');
    try {
      const attachments = [];
      for (const f of files) {
        try { attachments.push({ filename: f.name || 'priloha', content: await blobToBase64(await getBlob(f)) }); }
        catch (e) { throw new Error(`Přílohu „${f.name}“ se nepodařilo načíst — e-mail NEBYL odeslán.`); }
      }
      const res = await fetch('https://tour-pragenses.com/mailer.php', {
        method: 'POST',
        headers: await mailerHeaders(),
        body: JSON.stringify({ recipients: recipients.map(email => ({ email })), subject, body: bodyToHtml(text, sigHtml), from, attachments }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      const results = Array.isArray(data.results) ? data.results : recipients.map(() => ({ ok: true }));
      const okTo = recipients.filter((_, i) => results[i] && results[i].ok);
      const failed = recipients.filter((_, i) => !(results[i] && results[i].ok));
      if (okTo.length > 0) {
        try {
          await addLogEntry(offerId, { itemId: item.id, kind, how: 'app', from, to: okTo, subject, version: rlEntry ? rlEntry.v : null });
        } catch (logErr) {
          // E-mail odešel — chyba zápisu nesmí vypadat jako neodeslaný e-mail.
          console.error('Zápis o odeslání se nepovedl (e-mail odešel):', logErr);
        }
        if (isCancel && onCancelCard) onCancelCard(item);
      }
      if (failed.length > 0) {
        setError(`Nepodařilo se odeslat na: ${failed.join(', ')}${okTo.length ? ` (na ${okTo.join(', ')} odešlo)` : ''}`);
        setBusy(false);
        return;
      }
      onClose();
    } catch (e) {
      setError(e.message || 'Odeslání selhalo');
      setBusy(false);
    }
  };

  // Varianta A: text a přílohu si člověk vloží do odpovědi ve vlastní poště
  // (zůstane tak ve vlákně), potom odeslání zapíše.
  const copyAndDownload = async () => {
    if (!sigHtml) { setError('Vyberte podpis.'); return; }
    if (kind === 'rooming' && !rlEntry) { setError('Rooming list není nahraný.'); return; }
    setError(''); setInfo('');
    const plain = `${text}\n--\n${signatureText(sigId)}`;
    const html = bodyToHtml(text, sigHtml);
    let copied = false;
    try {
      if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
        await navigator.clipboard.write([new window.ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        })]);
        copied = true;
      }
    } catch (e) { console.error('Kopírování jako formátovaný text selhalo, zkouším prostý text:', e); }
    if (!copied) {
      try { await navigator.clipboard.writeText(plain); copied = true; }
      catch (e) { console.error('Kopírování selhalo:', e); }
    }
    setBusy(true);
    const failedFiles = [];
    for (const f of files) {
      try { downloadBlob(await getBlob(f), f.name); }
      catch (e) { console.error('Stažení přílohy selhalo:', e); failedFiles.push(f.name); }
    }
    setBusy(false);
    if (!copied) { setError('Text se nepodařilo zkopírovat — označte ho v poli a zkopírujte ručně.'); return; }
    if (failedFiles.length) setError(`Nepodařilo se stáhnout: ${failedFiles.join(', ')}`);
    setPhase('copied');
  };

  if (phase === 'manual') {
    return (
      <div style={overlay}>
        <div style={box}>
          <ManualLogForm offer={offer} offerId={offerId} item={item} kinds={[kind]} defaultKind={kind}
            initial={{ to: recipients.join(', '), note: 'Odesláno z vlastní pošty (text zkopírován z aplikace)' }}
            colors={colors} canMarkCancelled={!!onCancelCard}
            onDone={(entry, { markCancelled }) => { if (markCancelled && onCancelCard) onCancelCard(item); onClose(); }}
            onCancel={() => setPhase('copied')} />
        </div>
      </div>
    );
  }

  return (
    <div style={overlay}>
      <div style={box}>
        <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 2, color: isCancel ? '#dc2626' : colors.text }}>
          {meta.icon} {kind === 'rooming' ? 'Odeslat rooming list' : isCancel ? 'Zrušit službu — storno' : 'Odeslat potvrzení / detaily rezervace'}
        </div>
        <div style={{ fontSize: 13, color: colors.muted }}>{itemLabel(item)}</div>

        {phase === 'copied' ? (
          <div style={{ marginTop: 14, background: '#ecfdf5', border: '1px solid #2d6a4f', borderRadius: 8, padding: '12px 14px', fontSize: 13, lineHeight: 1.6 }}>
            <b>Text je zkopírovaný{files.length ? ' a příloha stažená (složka Stažené)' : ''}.</b><br />
            Otevřete ve své poště vlákno s dodavatelem, dejte Odpovědět, vložte text a přiložte soubor.
            Až e-mail odešlete, klikněte níže — aplikace si zapíše, že je odesláno.
            {error && <div style={{ color: '#dc2626', marginTop: 8 }}>⚠ {error}</div>}
            <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              <button type="button" onClick={() => setPhase('manual')} style={{ ...btnS('#2d6a4f', '#fff'), flex: 1 }}>✓ Odesláno — zapsat</button>
              <button type="button" onClick={() => { setError(''); setPhase('compose'); }} style={{ ...btnS('#fff', colors.text, colors.border), flex: 1 }}>← Zpět k textu</button>
              <button type="button" onClick={onClose} style={{ ...btnS('#f7f6f3', colors.text, colors.border) }}>Zavřít bez zápisu</button>
            </div>
          </div>
        ) : (<>
          <div style={lbl(colors)}>Komu odeslat (adresy z karty):</div>
          {emails.length === 0 && <div style={{ fontSize: 12, color: colors.muted }}>Karta nemá uložený žádný e-mail — vepište adresu níže.</div>}
          {emails.map((email, ei) => (
            <label key={ei} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, marginBottom: 4, cursor: 'pointer' }}>
              <input type="checkbox" checked={checked.includes(email)}
                onChange={e => setChecked(prev => e.target.checked ? [...prev, email] : prev.filter(x => x !== email))} />
              {email}
            </label>
          ))}
          <input type="text" value={extra} onChange={e => setExtra(e.target.value)} placeholder="+ další adresa jen pro toto odeslání (víc oddělte čárkou)"
            style={{ ...inp(colors), marginTop: 4 }} />

          <div style={{ display: 'flex', gap: 10 }}>
            <div style={{ flex: 1 }}>
              <div style={lbl(colors)}>Odesílat z:</div>
              <select value={from} onChange={e => setFrom(e.target.value)} style={inp(colors)}>
                {SENDERS.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </div>
            <div style={{ flex: 1 }}>
              <div style={lbl(colors)}>Podpis:</div>
              <select value={sigId} onChange={e => setSigId(e.target.value)} style={inp(colors)}>
                {!sigId && <option value="">— vyberte podpis —</option>}
                {ALL_SIGNATURES.map(s => <option key={s.id} value={s.id} disabled={!s.html}>{s.label}{s.html ? '' : ' (zatím bez podpisu)'}</option>)}
              </select>
            </div>
          </div>

          <div style={lbl(colors)}>Předmět:</div>
          <input type="text" value={subject} onChange={e => setSubject(e.target.value)} style={inp(colors)} />

          <div style={lbl(colors)}>Text e-mailu (upravte podle potřeby):</div>
          <textarea value={text} onChange={e => setText(e.target.value)} rows={12}
            style={{ ...inp(colors), padding: 10, lineHeight: 1.5, resize: 'vertical' }} />
          {sigHtml
            ? <div style={{ fontSize: 12, color: colors.muted, border: `1px dashed ${colors.border}`, borderRadius: 6, padding: '6px 10px', marginTop: 4 }}>
                <div style={{ fontSize: 11, marginBottom: 2 }}>Podpis se přidá na konec:</div>
                <div dangerouslySetInnerHTML={{ __html: sigHtml }} />
              </div>
            : <div style={{ fontSize: 12, color: '#9a3412', marginTop: 4 }}>⚠ Vyberte podpis.</div>}

          <div style={lbl(colors)}>Příloha:</div>
          {kind === 'rooming' ? (
            versions.length === 0
              ? <div style={{ fontSize: 13, color: '#9a3412' }}>⚠ Rooming list ještě není nahraný — nahrajte ho v Souhrnu hotelů.</div>
              : <select value={rlVersion} onChange={e => setRlVersion(e.target.value)} style={inp(colors)}>
                  {versions.map((r, i) => <option key={r.v} value={String(r.v)}>📎 Verze {r.v} — {r.name}{i === 0 ? ' (aktuální)' : ' (starší)'}</option>)}
                </select>
          ) : (
            <div style={{ fontSize: 13 }}>
              {files.length === 0 ? <span style={{ color: colors.muted }}>Žádná příloha</span> : files.map((f, i) => <div key={i}>📎 {f.name}</div>)}
            </div>
          )}

          {error && <div style={{ color: '#dc2626', fontSize: 13, marginTop: 12 }}>⚠ {error}</div>}
          {info && <div style={{ color: '#166534', fontSize: 13, marginTop: 12 }}>{info}</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
            <button type="button" onClick={send} disabled={busy}
              style={{ ...btnS(busy ? colors.border : (isCancel ? '#dc2626' : colors.primary), '#fff'), flex: 1 }}>
              {busy ? '⏳ Pracuji…' : isCancel ? '🚫 Odeslat storno' : '✉ Odeslat z aplikace'}
            </button>
            <button type="button" onClick={copyAndDownload} disabled={busy}
              title="Pro odpověď ve vlákně ve vaší poště: zkopíruje text s podpisem a stáhne přílohu"
              style={{ ...btnS('#fff', colors.primary, colors.primary), flex: 1 }}>
              📋 Zkopírovat text a stáhnout přílohu
            </button>
            <button type="button" onClick={onClose} disabled={busy} style={btnS('#f7f6f3', colors.text, colors.border)}>Zavřít</button>
          </div>
        </>)}
      </div>
    </div>
  );
}

// ── Stav odeslání na kartě služby ───────────────────────────────────────────
// Rooming list se ukáže až ve chvíli, kdy je nahraný nebo ručně zapsaný —
// do té doby karta „neodesláno“ neukazuje (schváleno 4. 12. 2026).
export function ItemSendStatus({ offer, item, colors }) {
  const [open, setOpen] = useState(false);
  const all = itemLog(offer, item.id);
  const hasRooming = roomingVersions(offer).length > 0 || all.some(e => e.kind === 'rooming');
  const parts = [];
  if (hasRooming && kindsForItem(item).includes('rooming')) {
    const rs = roomingState(offer, item);
    if (rs.state === 'none') parts.push({ color: '#b91c1c', text: '🛏 Rooming list: neodeslán' });
    else {
      const l = rs.last;
      parts.push({
        color: rs.state === 'old' ? '#c2410c' : '#166534',
        text: `🛏 Rooming list: ${l.version ? 'v' + l.version + ' · ' : ''}${fmtD(l.at)} · ${l.by} · ${l.how === 'manual' ? 'ručně' : 'aplikace'}${rs.state === 'old' ? ` — stará verze (aktuální v${rs.cur.v})` : ''}`,
      });
    }
  }
  ['forward', 'cancel'].forEach(k => {
    const l = all.find(e => e.kind === k);
    if (l) parts.push({ color: k === 'cancel' ? '#b91c1c' : colors.muted, text: `${MAIL_KINDS[k].icon} ${k === 'cancel' ? 'Storno' : 'Potvrzení'}: ${fmtD(l.at)} · ${l.by} · ${l.how === 'manual' ? 'ručně' : 'aplikace'}` });
  });
  if (parts.length === 0) return null;
  return (
    <div style={{ fontSize: 11 }}>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        {parts.map((p, i) => <span key={i} style={{ color: p.color, fontWeight: 600 }}>{p.text}</span>)}
        {all.length > 0 && (
          <span role="button" tabIndex={0} onClick={() => setOpen(o => !o)}
            style={{ color: colors.primary, cursor: 'pointer', textDecoration: 'underline', userSelect: 'none' }}>
            {open ? 'skrýt historii' : `historie (${all.length})`}
          </span>
        )}
      </div>
      {open && (
        <div style={{ marginTop: 4, padding: '4px 8px', background: '#f7f6f3', borderRadius: 6, lineHeight: 1.6 }}>
          {all.map(e => (
            <div key={e.id}>
              {MAIL_KINDS[e.kind] ? MAIL_KINDS[e.kind].icon : '•'} {fmtD(e.at)} · {personName(e.by)} · {e.how === 'manual' ? 'ručně' : `z aplikace (${e.from}@)`}
              {e.version ? ` · verze ${e.version}` : ''}{e.to && e.to.length ? ` · ${e.to.join(', ')}` : ''}{e.note ? ` · ${e.note}` : ''}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Malý štítek do Souhrnu hotelů (jen když rooming list existuje).
export function RoomingChip({ offer, item }) {
  const hasRooming = roomingVersions(offer).length > 0 || itemLog(offer, item.id, 'rooming').length > 0
    || (offer.sendLog || []).some(e => e.kind === 'rooming');
  if (!hasRooming || item.cancelled) return null;
  const rs = roomingState(offer, item);
  const st = rs.state === 'ok'
    ? { bg: '#e8f5e9', color: '#166534', border: '#2d6a4f', text: `🛏 v${(rs.last && rs.last.version) || '?'} ✓`, tip: `Rooming list odeslán ${fmtD(rs.last.at)} · ${rs.last.by}` }
    : rs.state === 'old'
      ? { bg: '#fff7ed', color: '#9a3412', border: '#ea580c', text: '🛏 stará verze', tip: `Hotel má verzi ${rs.last.version}, aktuální je ${rs.cur.v}` }
      : { bg: '#fef2f2', color: '#b91c1c', border: '#dc2626', text: '🛏 neodesláno', tip: 'Rooming list tomuto hotelu ještě neodešel' };
  return (
    <span title={st.tip} style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 10, background: st.bg, color: st.color, border: `1px solid ${st.border}`, whiteSpace: 'nowrap' }}>
      {st.text}
    </span>
  );
}

// ── Rooming list: pole pro nahrání a všechny verze ──────────────────────────
// V nabídce dole v Souhrnu hotelů, v Realizaci jako samostatný blok
// (showHotels = i přehled hotelů s tlačítky pro odeslání).
export function RoomingListPanel({ offer, offerId, items, colors, showHotels, onSend, onManual, embedded, readOnly }) {
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const inputRef = React.useRef(null);
  const versions = roomingVersions(offer);
  const cur = currentRooming(offer);
  const hotels = roomingHotels(items || offer.items);
  const sentOk = hotels.filter(h => roomingState(offer, h).state === 'ok').length;
  const alert = roomingMissing({ ...offer, items: items || offer.items });

  const upload = async (list) => {
    const files = Array.from(list || []);
    if (!files.length || busy) return;
    if (files.length > 1) { setError('Nahrajte prosím jeden soubor — každý soubor je jedna verze.'); return; }
    setBusy(true); setError(''); setProgress(0);
    try { await uploadRoomingList(offerId, offer, files[0], setProgress); }
    catch (e) { setError('Nahrání selhalo: ' + (e.message || e)); }
    setBusy(false);
  };

  const openVersion = async (r) => {
    // Okno se otevře hned (jinak ho prohlížeč zablokuje), adresa se doplní.
    const w = window.open('', '_blank');
    try { const url = await roomingUrl(r); if (w) w.location.href = url; else window.location.href = url; }
    catch (e) { if (w) w.close(); setError('Soubor se nepodařilo otevřít: ' + (e.message || e)); }
  };

  const remove = async (r) => {
    if (!window.confirm(`Smazat rooming list „Verze ${r.v} — ${r.name}“?\n\nSoubor se smaže. Záznamy o tom, komu byla tato verze odeslána, zůstanou.`)) return;
    try { await removeRoomingVersion(offerId, r); }
    catch (e) { setError('Smazání selhalo: ' + (e.message || e)); }
  };

  const wrap = embedded
    ? { borderTop: `1px solid ${colors.border}`, marginTop: 10, paddingTop: 10 }
    : { background: colors.white, border: `1px solid ${colors.border}`, borderRadius: 12, padding: '1rem 1.25rem', marginBottom: '1rem' };

  return (
    <div style={wrap}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: embedded ? 14 : 15, fontWeight: 700, color: colors.primary }}>🛏 Rooming list</span>
        {cur && hotels.length > 0 && (
          <span style={{ marginLeft: 'auto', fontSize: 12, color: sentOk === hotels.length ? '#166534' : colors.muted }}>
            Aktuální verzi má {sentOk} z {hotels.length} {hotels.length === 1 ? 'hotelu' : 'hotelů'}
          </span>
        )}
      </div>

      {alert && (
        <div style={{ fontSize: 12, fontWeight: 600, color: '#9a3412', background: '#fff7ed', border: '1px solid #ea580c', borderRadius: 6, padding: '6px 10px', marginBottom: 8 }}>
          ⚠ Do příjezdu {alert.days === 0 ? 'zbývá méně než den' : `zbývá ${alert.days} ${alert.days === 1 ? 'den' : alert.days < 5 ? 'dny' : 'dní'}`} a rooming list ještě není nahraný.
        </div>
      )}

      {!readOnly && <div
        onClick={() => !busy && inputRef.current && inputRef.current.click()}
        onDragOver={e => { if (!dragHasFiles(e)) return; e.preventDefault(); if (!dragOver) setDragOver(true); }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false); }}
        onDrop={async e => { if (!dragHasFiles(e)) return; e.preventDefault(); e.stopPropagation(); setDragOver(false); upload(await filesFromDrop(e)); }}
        role="button" tabIndex={0}
        style={{ border: `${dragOver ? 2 : 1}px dashed ${dragOver ? colors.primary : '#b8b4aa'}`, background: dragOver ? '#eef5ff' : '#faf9f6', borderRadius: 8,
          padding: '12px', textAlign: 'center', fontSize: 13, color: dragOver ? colors.primary : colors.muted, cursor: busy ? 'default' : 'pointer', marginBottom: 8, fontWeight: dragOver ? 700 : 400 }}>
        {busy ? `⏳ Nahrávám… ${progress}%` : dragOver ? '⬇ Pusťte soubor sem' : (cur ? '⬆ Přetáhněte novou verzi rooming listu sem / klikněte' : '⬆ Přetáhněte rooming list sem / klikněte')}
        <input ref={inputRef} type="file" style={{ display: 'none' }} onChange={e => { const l = e.target.files; upload(l); e.target.value = ''; }} />
      </div>}
      {error && <div style={{ color: '#dc2626', fontSize: 12, marginBottom: 6 }}>⚠ {error}</div>}

      {versions.map((r, i) => (
        <div key={r.v} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderRadius: 6, fontSize: 13, marginBottom: 2,
          background: i === 0 ? '#ecfdf5' : 'transparent', color: i === 0 ? '#166534' : colors.muted }}>
          <span>📄</span>
          <span role="button" tabIndex={0} onClick={() => openVersion(r)} title="Otevřít soubor"
            style={{ flex: 1, cursor: 'pointer', textDecoration: 'underline', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: i === 0 ? 600 : 400 }}>
            Verze {r.v} — {r.name}
          </span>
          <span style={{ whiteSpace: 'nowrap' }}>{fmtD(r.uploadedAt)} · {r.uploadedBy}</span>
          {i === 0
            ? <span style={{ fontSize: 11, border: '1px solid #2d6a4f', borderRadius: 10, padding: '1px 8px', whiteSpace: 'nowrap' }}>aktuální</span>
            : <span style={{ fontSize: 11, whiteSpace: 'nowrap' }}>starší</span>}
          {!readOnly && <button type="button" onClick={() => remove(r)} title="Smazat tuto verzi"
            style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', fontSize: 12, padding: '0 2px' }}>✕</button>}
        </div>
      ))}

      {showHotels && hotels.length > 0 && (cur || (offer.sendLog || []).some(e => e.kind === 'rooming')) && (
        <div style={{ borderTop: `1px solid ${colors.border}`, marginTop: 8, paddingTop: 8 }}>
          {hotels.map(h => (
            <div key={h.id} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '4px 0', fontSize: 13 }}>
              <span style={{ flex: 1, minWidth: 180 }}>{itemLabel(h)}</span>
              <RoomingChip offer={offer} item={h} />
              {onSend && !readOnly && <button type="button" onClick={() => onSend(h)} style={{ ...btnS('#fff', colors.primary, colors.primary), padding: '3px 10px', fontSize: 12 }}>🛏 Odeslat</button>}
              {onManual && !readOnly && <button type="button" onClick={() => onManual(h)} style={{ ...btnS('#fff', colors.text, colors.border), padding: '3px 10px', fontSize: 12 }}>✏️ Zapsat ručně</button>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

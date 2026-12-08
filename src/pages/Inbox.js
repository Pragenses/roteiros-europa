import React, { useEffect, useMemo, useState } from 'react';
import { getApp } from 'firebase/app';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { collection, doc, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '../lib/firebase';

// 📥 Sběrnice — e-maily, které někdo přeposlal do reservas21@tour-pragenses.com.
//
// Krok 1 (2026-12-07): příjem a prohlížení. E-maily stahuje Firebase
// (functions/mailInbox.js) – automaticky podle Nastavení, nebo tlačítkem
// „Načíst nové“. E-mail s číslem nabídky (AN-27001) v předmětu nebo textu
// se k nabídce připojí sám, ostatní jsou „Nezařazené“.
// Ruční přiřazení, e-maily u nabídky a na kartě a AI tlačítka = další kroky.
//
// Tahle stránka nic nezapisuje – jen čte kolekci `mails`.

const fmt = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d) ? String(iso) : d.toLocaleString('cs-CZ', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const fmtSize = (n) => !n ? '' : n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' kB' : (n / 1048576).toFixed(1) + ' MB';
const who = (a) => !a ? '—' : (a.name ? `${a.name} <${a.address}>` : a.address);
const whoShort = (a) => !a ? '—' : (a.name || a.address);

export default function Inbox({ colors, navigate, isMobile }) {
  const [mails, setMails] = useState(null);
  const [settings, setSettings] = useState({});
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState('unassigned');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(null);
  const [showHtml, setShowHtml] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const q = query(collection(db, 'mails'), orderBy('receivedAt', 'desc'), limit(300));
    const un1 = onSnapshot(q,
      snap => setMails(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      err => { setLoadError('E-maily se nepodařilo načíst: ' + (err.message || err)); setMails([]); });
    const un2 = onSnapshot(doc(db, 'settings', 'mailInbox'), s => setSettings(s.exists() ? s.data() : {}), () => {});
    return () => { un1(); un2(); };
  }, []);

  const fetchNow = async () => {
    setBusy(true); setMsg('');
    try {
      const fn = httpsCallable(getFunctions(getApp(), 'europe-west1'), 'mailAction');
      const r = (await fn({ action: 'fetchNow' })).data || {};
      if (r.busy) setMsg('⏳ Stahování už právě běží – za chvíli se nové e-maily objeví samy.');
      else setMsg(r.added ? `✓ Načteno nových e-mailů: ${r.added}` + (r.remaining ? ` (dalších ${r.remaining} se načte při dalším stahování)` : '') : '✓ Žádné nové e-maily.');
    } catch (e) {
      setMsg('❌ ' + (e.message || e));
    }
    setBusy(false);
  };

  const counts = useMemo(() => {
    const all = mails || [];
    return { unassigned: all.filter(m => !m.offerId).length, assigned: all.filter(m => !!m.offerId).length, all: all.length };
  }, [mails]);

  const list = useMemo(() => {
    let all = mails || [];
    if (tab === 'unassigned') all = all.filter(m => !m.offerId);
    if (tab === 'assigned') all = all.filter(m => !!m.offerId);
    const t = search.trim().toLowerCase();
    if (t) {
      all = all.filter(m => [m.subject, m.origSubject, m.sender && m.sender.address, m.sender && m.sender.name, m.offerNumber, m.offerName]
        .some(v => String(v || '').toLowerCase().includes(t)));
    }
    return all;
  }, [mails, tab, search]);

  const btn = (bg, fg = '#fff', border = 'none') => ({ padding: '6px 12px', background: bg, color: fg, border, borderRadius: 6, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' });
  const configured = settings.host && settings.user && settings.hasPassword;

  return (
    <div style={{ maxWidth: 1100 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 6 }}>
        <h1 style={{ fontSize: isMobile ? 20 : 24, fontWeight: 700, color: colors.primary, margin: 0 }}>📥 Sběrnice</h1>
        <button type="button" disabled={busy || !configured} onClick={fetchNow} style={{ ...btn(colors.primary), opacity: busy || !configured ? 0.6 : 1 }}>
          {busy ? '⏳ Načítám…' : '📨 Načíst nové'}
        </button>
      </div>
      <div style={{ fontSize: 13, color: colors.muted, marginBottom: 12, lineHeight: 1.5 }}>
        E-maily přeposlané do <b>reservas21@tour-pragenses.com</b>. Když je v předmětu nebo v textu číslo nabídky (např. AN-27001), připojí se k nabídce samy.
        {' '}Naposledy staženo: <b style={{ color: colors.text }}>{fmt(settings.lastRunAt) || '—'}</b>
        {' · '}{settings.enabled ? `automaticky každých ${Number(settings.intervalMinutes) || 10} minut` : 'automatické stahování je vypnuté'}
      </div>

      {!configured && (
        <div style={{ background: '#FDF3D8', color: '#7A5A00', borderRadius: 8, padding: '8px 12px', fontSize: 13, marginBottom: 12 }}>
          Schránka ještě není nastavená. Nastavte ji v <span style={{ textDecoration: 'underline', cursor: 'pointer' }} onClick={() => navigate('settings')}>Settings → 📥 Sběrnice</span>.
        </div>
      )}
      {settings.lastError && (
        <div style={{ background: '#FCEBEB', color: '#791F1F', borderRadius: 8, padding: '8px 12px', fontSize: 13, marginBottom: 12 }}>
          Poslední stahování se nepodařilo ({fmt(settings.lastErrorAt)}): {settings.lastError}
        </div>
      )}
      {msg && <div style={{ fontSize: 13, marginBottom: 12, color: msg.startsWith('❌') ? '#791F1F' : '#27500A' }}>{msg}</div>}
      {loadError && <div style={{ fontSize: 13, marginBottom: 12, color: '#791F1F' }}>❌ {loadError}</div>}

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        {[['unassigned', 'Nezařazené'], ['assigned', 'Přiřazené k nabídce'], ['all', 'Vše']].map(([id, label]) => (
          <button key={id} type="button" onClick={() => { setTab(id); setOpenId(null); }}
            style={btn(tab === id ? colors.primary : 'transparent', tab === id ? '#fff' : colors.primary, `1px solid ${tab === id ? colors.primary : colors.border}`)}>
            {label} ({counts[id]})
          </button>
        ))}
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Hledat (předmět, odesílatel, číslo nabídky)…"
          style={{ flex: 1, minWidth: 200, padding: '6px 10px', border: `1px solid ${colors.border}`, borderRadius: 6, fontSize: 13, fontFamily: 'inherit' }} />
      </div>

      <div style={{ background: colors.white, border: `1px solid ${colors.border}`, borderRadius: 10, overflow: 'hidden' }}>
        {mails === null && <div style={{ padding: 16, fontSize: 13, color: colors.muted }}>Načítám…</div>}
        {mails !== null && list.length === 0 && (
          <div style={{ padding: 16, fontSize: 13, color: colors.muted }}>
            {tab === 'unassigned' && counts.all > 0 ? 'Všechny e-maily jsou přiřazené.' : 'Zatím tu nic není.'}
          </div>
        )}
        {list.map(m => {
          const open = openId === m.id;
          const files = (m.attachments || []).filter(a => !a.inline);
          return (
            <div key={m.id} style={{ borderTop: `1px solid ${colors.border}` }}>
              <div onClick={() => { setOpenId(open ? null : m.id); setShowHtml(false); }}
                style={{ display: 'flex', gap: 10, alignItems: isMobile ? 'flex-start' : 'center', flexDirection: isMobile ? 'column' : 'row', padding: '9px 12px', cursor: 'pointer', background: open ? '#F7F6F3' : 'transparent' }}>
                <span style={{ fontSize: 12, color: colors.muted, minWidth: 120 }}>{fmt(m.receivedAt)}</span>
                <span style={{ fontSize: 13, fontWeight: 600, color: colors.text, minWidth: 180, maxWidth: isMobile ? '100%' : 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={who(m.sender)}>
                  {whoShort(m.sender)}
                </span>
                <span style={{ flex: 1, fontSize: 13, color: colors.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: isMobile ? 'normal' : 'nowrap' }}>
                  {m.forwarded ? <span title={'Přeposlal(a) ' + who(m.forwardedBy)} style={{ color: colors.muted }}>↪ </span> : null}
                  {m.origSubject || m.subject || '(bez předmětu)'}
                </span>
                {files.length > 0 && <span style={{ fontSize: 12, color: colors.muted }}>📎 {files.length}</span>}
                {m.offerId
                  ? <span style={{ fontSize: 11, fontWeight: 700, background: '#EEF2F7', color: '#334', borderRadius: 4, padding: '2px 6px', whiteSpace: 'nowrap' }}>{m.offerNumber}</span>
                  : <span style={{ fontSize: 11, color: '#7A5A00', background: '#FDF3D8', borderRadius: 4, padding: '2px 6px', whiteSpace: 'nowrap' }}>Nezařazené</span>}
              </div>

              {open && (
                <div style={{ padding: '10px 14px 14px', background: '#FBFAF8', borderTop: `1px dashed ${colors.border}`, fontSize: 13 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '3px 12px', marginBottom: 10 }}>
                    <span style={{ color: colors.muted }}>Od:</span><span>{who(m.sender)}</span>
                    {m.forwarded && <><span style={{ color: colors.muted }}>Přeposlal(a):</span><span>{who(m.forwardedBy)} · {fmt(m.receivedAt)}</span></>}
                    <span style={{ color: colors.muted }}>Datum:</span><span>{m.forwarded ? (m.origDate && !isNaN(new Date(m.origDate)) ? fmt(m.origDate) : (m.origDate || '—')) : fmt(m.date || m.receivedAt)}</span>
                    <span style={{ color: colors.muted }}>Předmět:</span><span>{m.origSubject || m.subject || '(bez předmětu)'}</span>
                    <span style={{ color: colors.muted }}>Nabídka:</span>
                    <span>
                      {m.offerId
                        ? <span style={{ color: colors.primary, textDecoration: 'underline', cursor: 'pointer' }} onClick={() => navigate('offer-detail', { offerId: m.offerId })}>{m.offerNumber} – {m.offerName}</span>
                        : <span style={{ color: '#7A5A00' }}>nezařazeno{(m.offerNumbersFound || []).length ? ` (v e-mailu je číslo ${m.offerNumbersFound.join(', ')}, ale taková nabídka v aplikaci není)` : ''}</span>}
                    </span>
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                    {m.htmlUrl && (
                      <button type="button" onClick={() => setShowHtml(v => !v)} style={btn('transparent', colors.primary, `1px solid ${colors.border}`)}>
                        {showHtml ? '📝 Zobrazit jako text' : '🖼 Zobrazit s původním formátováním'}
                      </button>
                    )}
                    {m.emlUrl && (
                      <a href={m.emlUrl} target="_blank" rel="noopener noreferrer" style={{ ...btn('transparent', colors.primary, `1px solid ${colors.border}`), textDecoration: 'none' }}
                        title="Stáhne celý e-mail i s přílohami. Po otevření se zobrazí v Thunderbirdu nebo v Poště.">
                        ⬇ Stáhnout celý e-mail (otevře se v Thunderbirdu)
                      </a>
                    )}
                  </div>

                  {(m.attachments || []).length > 0 && (
                    <div style={{ marginBottom: 10 }}>
                      <div style={{ fontSize: 12, color: colors.muted, marginBottom: 4 }}>Přílohy:</div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {(m.attachments || []).map((a, i) => a.url ? (
                          <a key={i} href={a.url} target="_blank" rel="noopener noreferrer"
                            style={{ fontSize: 12, padding: '3px 8px', border: `1px solid ${colors.border}`, borderRadius: 5, background: '#fff', color: a.inline ? colors.muted : colors.primary, textDecoration: 'none' }}>
                            📎 {a.name} <span style={{ color: colors.muted }}>{fmtSize(a.size)}{a.inline ? ' · obrázek v textu' : ''}</span>
                          </a>
                        ) : (
                          <span key={i} style={{ fontSize: 12, padding: '3px 8px', border: `1px solid ${colors.border}`, borderRadius: 5, color: '#791F1F' }}>
                            📎 {a.name} – neuloženo ({a.skipped || 'chyba'}), je v celém e-mailu
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {showHtml && m.htmlUrl ? (
                    // sandbox bez povolení = v e-mailu se nespustí žádný skript
                    <iframe title="E-mail" src={m.htmlUrl} sandbox="" style={{ width: '100%', height: 480, border: `1px solid ${colors.border}`, borderRadius: 6, background: '#fff' }} />
                  ) : (
                    <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', background: '#fff', border: `1px solid ${colors.border}`, borderRadius: 6, padding: '10px 12px', maxHeight: 480, overflowY: 'auto', fontFamily: 'inherit', lineHeight: 1.5 }}>
                      {m.text || '(e-mail nemá textovou část – zkuste „Zobrazit s původním formátováním“)'}
                      {m.textTruncated && <div style={{ color: colors.muted, marginTop: 8 }}>… text je zkrácený, celý je ve staženém e-mailu.</div>}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

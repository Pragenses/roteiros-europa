import React, { useEffect, useState } from 'react';
import { getApp } from 'firebase/app';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';

// Nastavení → „📥 Sběrnice“ (schránka reservas21@tour-pragenses.com).
// Heslo se posílá rovnou do Firebase (functions/index.js → mailAction) a uloží
// se, jen když se s ním opravdu podaří přihlásit. Aplikace ho pak už nikdy
// nenačítá ani nezobrazuje. Prázdné pole hesla = ponechat uložené.

const INTERVALS = [5, 10, 15, 30, 60];
const fmt = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d) ? String(iso) : d.toLocaleString('cs-CZ', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export default function MailInboxSettings({ colors, canEdit }) {
  const [s, setS] = useState(null);
  const [host, setHost] = useState('');
  const [port, setPort] = useState('993');
  const [user, setUser] = useState('reservas21@tour-pragenses.com');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');

  const filled = React.useRef(false);
  useEffect(() => onSnapshot(doc(db, 'settings', 'mailInbox'), snap => {
    const d = snap.exists() ? snap.data() : {};
    // Pole formuláře naplníme jen poprvé, ať se nepřepisuje rozepsaný text.
    if (!filled.current) {
      filled.current = true;
      if (d.host) setHost(d.host);
      if (d.port) setPort(String(d.port));
      if (d.user) setUser(d.user);
    }
    setS(d);
  }, err => { setMsg('❌ Nastavení se nepodařilo načíst: ' + (err.message || err)); setS({}); }), []);

  if (s === null) return null;
  const configured = s.host && s.user && s.hasPassword;
  const interval = Number(s.intervalMinutes) || 10;

  const call = async (action) => {
    setBusy(action); setMsg('');
    try {
      const fn = httpsCallable(getFunctions(getApp(), 'europe-west1'), 'mailAction');
      const r = (await fn({ action, host, port: Number(port) || 993, user, password })).data || {};
      if (action === 'saveAccess') { setPassword(''); setMsg(`✓ Přístup je uložený. Ve schránce je teď ${r.messages} e-mailů.`); }
      else setMsg(`✓ Spojení funguje. Ve schránce je ${r.messages} e-mailů.`);
    } catch (e) {
      setMsg('❌ ' + (e.message || e));
    }
    setBusy('');
  };

  const save = async (patch, okText) => {
    setMsg('');
    try { await setDoc(doc(db, 'settings', 'mailInbox'), patch, { merge: true }); setMsg('✓ ' + okText); }
    catch (e) { setMsg('❌ ' + (e.message || e)); }
  };

  const input = { padding: '6px 9px', border: `1px solid ${colors.border}`, borderRadius: 6, fontSize: 13, fontFamily: 'inherit' };
  const btn = (bg, fg = '#fff', border = 'none') => ({ padding: '6px 12px', background: bg, color: fg, border, borderRadius: 6, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' });

  return (
    <div style={{ background: colors.white, border: `1px solid ${colors.border}`, borderRadius: 12, padding: '1.5rem', maxWidth: 1000, marginTop: '1.5rem' }}>
      <div style={{ fontSize: 15, fontWeight: 600, color: colors.primary, marginBottom: 8 }}>📥 Sběrnice (e-maily z reservas21@)</div>
      <div style={{ fontSize: 13, color: colors.muted, marginBottom: '1rem', lineHeight: 1.5 }}>
        E-maily přeposlané do schránky se stahují do stránky „📥 Sběrnice“. Ze schránky se jen čtou – nic se v ní nemaže ani neoznačuje jako přečtené.
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center', fontSize: 13, marginBottom: '1rem' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: canEdit && configured ? 'pointer' : 'default', color: colors.text }}>
          <input type="checkbox" checked={!!s.enabled} disabled={!canEdit || !configured}
            onChange={e => save({ enabled: e.target.checked }, e.target.checked ? `Automatické stahování je zapnuté (každých ${interval} minut).` : 'Automatické stahování je vypnuté. Načítat jde dál tlačítkem na stránce Sběrnice.')} />
          <b>Stahovat automaticky</b>
        </label>
        <label style={{ color: colors.muted, display: 'flex', alignItems: 'center', gap: 6 }}>
          každých
          <select value={interval} disabled={!canEdit} onChange={e => save({ intervalMinutes: Number(e.target.value) }, `Interval: každých ${e.target.value} minut.`)} style={input}>
            {INTERVALS.map(m => <option key={m} value={m}>{m} minut</option>)}
          </select>
        </label>
        <span style={{ color: colors.muted }}>Naposledy staženo: <b style={{ color: colors.text }}>{fmt(s.lastRunAt)}</b></span>
      </div>
      {!configured && <div style={{ fontSize: 12, color: '#7A5A00', marginBottom: 10 }}>Automatické stahování půjde zapnout, až bude uložený přístup ke schránce.</div>}

      {canEdit ? (
        <div style={{ borderTop: `1px solid ${colors.border}`, paddingTop: '1rem' }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: colors.text, marginBottom: 8 }}>
            Přístup ke schránce {configured ? <span style={{ color: '#27500A', fontWeight: 400 }}>– uložený ✓ ({s.accessUpdatedBy || ''}, {fmt(s.accessUpdatedAt)})</span> : <span style={{ color: '#7A5A00', fontWeight: 400 }}>– zatím neuložený</span>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginBottom: 10 }}>
            <label style={{ fontSize: 12, color: colors.muted }}>Server příchozí pošty (IMAP)
              <input value={host} onChange={e => setHost(e.target.value.trim())} placeholder="např. imap.svethostingu.cz" style={{ ...input, width: '100%', boxSizing: 'border-box', marginTop: 3 }} /></label>
            <label style={{ fontSize: 12, color: colors.muted }}>Port
              <input value={port} onChange={e => setPort(e.target.value.replace(/\D/g, ''))} style={{ ...input, width: '100%', boxSizing: 'border-box', marginTop: 3 }} /></label>
            <label style={{ fontSize: 12, color: colors.muted }}>Uživatel
              <input value={user} onChange={e => setUser(e.target.value.trim())} style={{ ...input, width: '100%', boxSizing: 'border-box', marginTop: 3 }} /></label>
            <label style={{ fontSize: 12, color: colors.muted }}>Heslo {configured ? '(prázdné = ponechat uložené)' : ''}
              <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" style={{ ...input, width: '100%', boxSizing: 'border-box', marginTop: 3 }} /></label>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" disabled={!!busy} onClick={() => call('test')} style={btn('transparent', colors.primary, `1px solid ${colors.border}`)}>
              {busy === 'test' ? 'Zkouším…' : '🔌 Vyzkoušet spojení'}
            </button>
            <button type="button" disabled={!!busy} onClick={() => call('saveAccess')} style={btn(colors.primary)}>
              {busy === 'saveAccess' ? 'Ukládám…' : '💾 Uložit přístup'}
            </button>
          </div>
          <div style={{ fontSize: 12, color: colors.muted, marginTop: 6 }}>Přístup se uloží, jen když se s ním podaří přihlásit. Heslo se v aplikaci už nikde nezobrazí.</div>
        </div>
      ) : (
        <div style={{ fontSize: 13, color: colors.muted }}>Přístup ke schránce mohou měnit jen Helena a Filip.</div>
      )}

      {msg && <div style={{ fontSize: 13, marginTop: 10, color: msg.startsWith('❌') ? '#791F1F' : '#27500A' }}>{msg}</div>}
      {s.lastError && (
        <div style={{ background: '#FCEBEB', color: '#791F1F', borderRadius: 8, padding: '6px 10px', fontSize: 12, marginTop: 10 }}>
          Poslední stahování se nepodařilo ({fmt(s.lastErrorAt)}): {s.lastError}
        </div>
      )}
    </div>
  );
}

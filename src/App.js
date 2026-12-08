import React, { useState, useEffect } from 'react';

class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(err) { return { error: err }; }
  render() {
    if (this.state.error) return (
      <div style={{ padding: 40, fontFamily: 'sans-serif' }}>
        <h2 style={{ color: 'red' }}>Chyba v aplikaci:</h2>
        <pre style={{ background: '#fee', padding: 20, borderRadius: 8, fontSize: 12, whiteSpace: 'pre-wrap' }}>{this.state.error.message}{'\n'}{this.state.error.stack}</pre>
        <button onClick={() => this.setState({ error: null })} style={{ marginTop: 16, padding: '8px 16px', cursor: 'pointer' }}>← Zpět</button>
      </div>
    );
    return this.props.children;
  }
}
import { auth, db } from './lib/firebase';
import { collection, getDocs } from 'firebase/firestore';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import Dashboard from './pages/Dashboard';
import Clients from './pages/Clients';
import Orders from './pages/Orders';
import OrderDetail from './pages/OrderDetail';
import Offers from './pages/Offers';
import OffersWorkflow from './pages/OffersWorkflow';
import OfferDetail from './pages/OfferDetail';
import OfferPrint from './pages/OfferPrint';
import Providers from './pages/Providers';
import Calendar from './pages/Calendar';
import Hotels from './pages/Hotels';
import Bus from './pages/Bus';
import Declined from './pages/Declined';
import History from './pages/History';
import Settings from './pages/Settings';
import Import from './pages/Import';
import Realization from './pages/Realization';
import RealizationDetail from './pages/RealizationDetail';
import Inbox from './pages/Inbox';

const COLORS = {
  primary: '#1a3a5c',
  accent: '#c8a84b',
  bg: '#f7f6f3',
  white: '#ffffff',
  border: '#e2ddd5',
  text: '#1a1a1a',
  muted: '#6b6560',
  success: '#2d6a4f',
  warning: '#854f0b',
  danger: '#7f1d1d',
  info: '#0c447c',
};

const ALLOWED_EMAILS = ['helena.maria.brito@gmail.com', 'filipdlask@gmail.com', 'grupos@tour-pragenses.com', 'skorkovska@gmail.com'];
// 'owner' = full access to everything. 'limited' = restricted employee role:
// no Clients, no Calendar, and Offers are only visible when explicitly
// granted per-offer (see offer.allowedUsers in OfferDetail.js).
const USER_ROLES = {
  'helena.maria.brito@gmail.com': 'owner',
  'filipdlask@gmail.com': 'owner',
  // Firemní účet (záloha pro případ ztráty osobních účtů) — plný přístup.
  'grupos@tour-pragenses.com': 'owner',
  'skorkovska@gmail.com': 'limited',
};

const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: '◈' },
  { id: 'calendar', label: 'Calendar', icon: '◷', ownerOnly: true },
  { id: 'clients', label: 'Clients', icon: '◉', ownerOnly: true },
  { id: 'orders', label: 'Orders', icon: '◧' },
  { id: 'realization', label: 'Realization – Operations', icon: '🧭', ownerOnly: true },
  { id: 'offers', label: 'Offers', icon: '◫' },
  { id: 'offers-workflow', label: 'Offers workflow', icon: '📌' },
  { id: 'inbox',     label: 'Sběrnice',  icon: '📥' },
  { id: 'providers', label: 'Providers', icon: '◎' },
  { id: 'hotels',    label: 'Hotels',    icon: '🏨' },
  { id: 'bus',       label: 'Bus',       icon: '🚌' },
  { id: 'declined',  label: 'Declined',  icon: '✕' },
  { id: 'history',   label: 'History',   icon: '🕐' },
  { id: 'import',    label: 'Import starých akcí', icon: '📥', ownerOnly: true },
  { id: 'settings',  label: 'Settings',  icon: '⚙' },
];

// Kde uživatel je, se zapisuje do adresy jako hash, např. #offer-detail/abc123.
// Hash je na GitHub Pages bezpečný (prohlížeč se na něj serveru neptá) a dává
// prohlížeči skutečnou historii — zpět, vpřed i F5 pak fungují normálně.
const parseHash = () => {
  const raw = (window.location.hash || '').replace(/^#\/?/, '');
  if (!raw) return { page: 'dashboard', id: null };
  const [p, id] = raw.split('/');
  const page = p || 'dashboard';
  const needsId = page === 'offer-detail' || page === 'offer-print' || page === 'order-detail' || page === 'realization-detail';
  if (needsId && !id) return { page: 'dashboard', id: null };
  return { page, id: id || null };
};

export default function App() {
  const initial = parseHash();
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selectedOrder, setSelectedOrder] = useState(initial.page === 'order-detail' ? initial.id : null);
  const [selectedOffer, setSelectedOffer] = useState(initial.page === 'offer-detail' || initial.page === 'offer-print' ? initial.id : null);
  const selectedOfferRef = React.useRef(initial.page === 'offer-detail' || initial.page === 'offer-print' ? initial.id : null);
  const [page, setPage] = useState(initial.page);
  const [navParams, setNavParams] = useState({});
  // Telefon = uzka obrazovka. Na pocitaci (i na iPadu) zustava vse jako dosud.
  const MOBILE_QUERY = '(max-width: 768px)';
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(MOBILE_QUERY).matches : false);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(MOBILE_QUERY);
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    if (mq.addEventListener) mq.addEventListener('change', onChange); else mq.addListener(onChange);
    return () => { if (mq.removeEventListener) mq.removeEventListener('change', onChange); else mq.removeListener(onChange); };
  }, []);
  const [mSheet, setMSheet] = useState(null); // null | 'more' | 'search'
  const [email, setEmail] = useState('');
  const userRole = user ? (USER_ROLES[user.email] === 'limited' ? 'limited' : 'owner') : null;

  // Route-level protection: if a limited-role user somehow lands on an
  // owner-only page (stale sessionStorage, direct link, etc.), bounce them
  // back to the dashboard rather than relying on the sidebar alone.
  useEffect(() => {
    if (userRole === 'limited' && NAV.find(n => n.id === page)?.ownerOnly) {
      window.history.replaceState(null, '', '#dashboard');
      setPage('dashboard');
    }
  }, [userRole, page]);
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => { setUser(u); setLoading(false); });
    return unsub;
  }, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      setLoginError('Incorrect email or password.');
    }
  };

  const handleGoogleLogin = async () => {
    setLoginError('');
    try {
      const provider = new GoogleAuthProvider();
      const result = await signInWithPopup(auth, provider);
      if (!ALLOWED_EMAILS.includes(result.user.email)) {
        await signOut(auth);
        setLoginError('Přístup zamítnut. Tento účet nemá oprávnění.');
      }
    } catch (err) {
      setLoginError('Google přihlášení selhalo: ' + err.message);
    }
  };

  const handleLogout = () => signOut(auth);

  // Načte adresu do stavu. Spustí se při zpět, vpřed i jakékoli změně hashe.
  const applyHash = React.useCallback(() => {
    const { page: p, id } = parseHash();
    if (id) {
      if (p === 'offer-detail' || p === 'offer-print') {
        selectedOfferRef.current = id;
        setSelectedOffer(id);
      }
      if (p === 'order-detail') setSelectedOrder(id);
    }
    setPage(p);
  }, []);

  useEffect(() => {
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
  }, [applyHash]);

  // Změna hashe je to, co přidá položku do historie; applyHash pak dopraví stav.
  // ── Hledani napric systemem ──────────────────────────────────────────
  // Pole sedi v levem panelu, takze je dostupne z kazde stranky vcetne
  // otevrene nabidky. Data se nactou az pri prvnim psani, ne pri startu
  // aplikace, aby se nezdrzovalo prihlaseni. Pak zustanou v pameti.
  const [gQuery, setGQuery] = useState('');
  const [gData, setGData] = useState(null);      // { offers, orders } nebo null = jeste nenacteno
  const [gLoading, setGLoading] = useState(false);
  // Priznak "stahovani uz bezi" musi zit mimo stav komponenty. Kdyby byl ve
  // stavu, jeho zmena by efekt spustila znovu a ten by prave bezici stahovani
  // zrusil — hledani by navzdy zustalo na "Nacitam...".
  const gFetching = React.useRef(false);

  useEffect(() => {
    if (gQuery.trim().length < 2) return;
    if (gData || gFetching.current) return;
    gFetching.current = true;
    setGLoading(true);
    (async () => {
      try {
        const [offSnap, ordSnap] = await Promise.all([
          getDocs(collection(db, 'offers')),
          getDocs(collection(db, 'orders')),
        ]);
        setGData({
          offers: offSnap.docs.map(d => ({ id: d.id, ...d.data() })),
          orders: ordSnap.docs.map(d => ({ id: d.id, ...d.data() })),
        });
      } catch (err) {
        console.error('Hledani: data se nepodarilo nacist', err);
        setGData({ offers: [], orders: [] });
      }
      gFetching.current = false;
      setGLoading(false);
    })();
  }, [gQuery, gData]);

  const gTerm = gQuery.trim().toLowerCase();
  const gMatch = (o) => [o.offerNumber, o.name, o.clientName, o.destinations]
    .some(v => String(v || '').toLowerCase().includes(gTerm));
  const gOffers = gTerm.length >= 2 && gData ? gData.offers.filter(gMatch).slice(0, 12) : [];
  const gOrders = gTerm.length >= 2 && gData ? gData.orders.filter(gMatch).slice(0, 12) : [];
  const gOpen = gTerm.length >= 2;

  const gGo = (p, data) => { setGQuery(''); navigate(p, data); };

  const navigate = (p, data) => {
    // Pri kazde zmene stranky zahodime nactena data hledani, aby dalsi
    // hledani pracovalo s aktualnim stavem (nova nabidka, zmeneny nazev).
    setGData(null);
    gFetching.current = false;
    setMSheet(null);
    setNavParams(data || {});
    const id = data?.offerId || data?.orderId || null;
    const target = '#' + p + (id ? '/' + id : '');
    if (window.location.hash === target) {
      applyHash();
    } else {
      window.location.hash = target;
    }
  };

  const publicOfferId = new URLSearchParams(window.location.search).get('oferta');
  if (publicOfferId) {
    return <OfferPrint offerId={publicOfferId} colors={COLORS} isPublic={true} navigate={() => {}} />;
  }

  if (loading) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: COLORS.bg, fontFamily: 'Georgia, serif', color: COLORS.muted, fontSize: 16 }}>
      Loading...
    </div>
  );

  if (!user) return (
    <div style={{ minHeight: '100vh', background: COLORS.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Georgia, serif' }}>
      <div style={{ background: COLORS.white, border: `1px solid ${COLORS.border}`, borderRadius: 12, padding: '2.5rem 2rem', width: 340 }}>
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
          <div style={{ fontSize: 13, letterSpacing: '0.15em', color: COLORS.accent, textTransform: 'uppercase', marginBottom: 6 }}>Orbis Europa DMC</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: COLORS.primary }}>Roteiros Europa</div>
          <div style={{ fontSize: 13, color: COLORS.muted, marginTop: 4 }}>Booking Platform</div>
        </div>
        <form onSubmit={handleLogin}>
          <div style={{ marginBottom: 12 }}>
            <label style={{ fontSize: 12, color: COLORS.muted, display: 'block', marginBottom: 4 }}>Email</label>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} required
              style={{ width: '100%', padding: '9px 12px', border: `1px solid ${COLORS.border}`, borderRadius: 7, fontSize: 14, fontFamily: 'inherit', boxSizing: 'border-box' }} />
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 12, color: COLORS.muted, display: 'block', marginBottom: 4 }}>Password</label>
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} required
              style={{ width: '100%', padding: '9px 12px', border: `1px solid ${COLORS.border}`, borderRadius: 7, fontSize: 14, fontFamily: 'inherit', boxSizing: 'border-box' }} />
          </div>
          {loginError && <div style={{ fontSize: 13, color: COLORS.danger, marginBottom: 12 }}>{loginError}</div>}
          <button type="submit" style={{ width: '100%', padding: '10px', background: COLORS.primary, color: COLORS.white, border: 'none', borderRadius: 7, fontSize: 14, fontFamily: 'inherit', cursor: 'pointer', fontWeight: 500 }}>
            Sign in
          </button>
        </form>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '16px 0' }}>
          <div style={{ flex: 1, height: 1, background: COLORS.border }} />
          <span style={{ fontSize: 12, color: COLORS.muted }}>nebo</span>
          <div style={{ flex: 1, height: 1, background: COLORS.border }} />
        </div>
        <button onClick={handleGoogleLogin} style={{ width: '100%', padding: '10px', background: COLORS.white, color: COLORS.text, border: `1px solid ${COLORS.border}`, borderRadius: 7, fontSize: 14, fontFamily: 'inherit', cursor: 'pointer', fontWeight: 500, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
          <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#4285F4" d="M44.5 20H24v8.5h11.7C34.3 33.1 29.8 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.1 7.9 2.9l6-6C34.6 6.1 29.6 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20c11 0 19.7-8 19.7-20 0-1.3-.1-2.7-.2-4z"/></svg>
          Přihlásit se přes Google
        </button>
      </div>
    </div>
  );

  const searchResults = (
    gLoading || !gData ? (
                <div style={{ padding: '12px 14px', fontSize: 13, color: COLORS.muted }}>Načítám…</div>
              ) : (gOffers.length === 0 && gOrders.length === 0) ? (
                <div style={{ padding: '12px 14px', fontSize: 13, color: COLORS.muted }}>Nic nenalezeno.</div>
              ) : (
                <>
                  {gOffers.length > 0 && (
                    <div>
                      <div style={{ padding: '8px 14px 4px', fontSize: 10, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: COLORS.muted, background: '#F4F6F8' }}>Nabídky</div>
                      {gOffers.map(o => (
                        <div key={'go-' + o.id} onClick={() => gGo('offer-detail', { offerId: o.id })}
                          style={{ padding: '8px 14px', cursor: 'pointer', borderTop: `1px solid ${COLORS.border}` }}
                          onMouseEnter={e => e.currentTarget.style.background = '#F7F6F3'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                          <div style={{ fontSize: 13, fontWeight: 600, color: COLORS.text, display: 'flex', gap: 8, alignItems: 'center' }}>
                            {o.offerNumber ? <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.05em', background: '#EEF2F7', color: '#334', borderRadius: 4, padding: '1px 5px', flexShrink: 0 }}>{o.offerNumber}</span> : null}
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.name}</span>
                          </div>
                          <div style={{ fontSize: 11, color: COLORS.muted }}>{o.clientName || '— bez klienta —'}{o.startDate ? ' · ' + o.startDate : ''}</div>
                        </div>
                      ))}
                    </div>
                  )}
                  {gOrders.length > 0 && (
                    <div>
                      <div style={{ padding: '8px 14px 4px', fontSize: 10, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: COLORS.muted, background: '#F4F6F8' }}>Zakázky</div>
                      {gOrders.map(o => (
                        <div key={'gr-' + o.id} onClick={() => gGo('order-detail', { orderId: o.id })}
                          style={{ padding: '8px 14px', cursor: 'pointer', borderTop: `1px solid ${COLORS.border}` }}
                          onMouseEnter={e => e.currentTarget.style.background = '#F7F6F3'}
                          onMouseLeave={e => e.currentTarget.style.background = 'transparent'}>
                          <div style={{ fontSize: 13, fontWeight: 600, color: COLORS.text, display: 'flex', gap: 8, alignItems: 'center' }}>
                            {o.offerNumber ? <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.05em', background: '#EEF2F7', color: '#334', borderRadius: 4, padding: '1px 5px', flexShrink: 0 }}>{o.offerNumber}</span> : null}
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.name}</span>
                          </div>
                          <div style={{ fontSize: 11, color: COLORS.muted }}>{o.clientName || ''}{o.startDate ? ' · ' + o.startDate : ''}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )
  );

  const renderPage = () => {
    if (page === 'order-detail') return <OrderDetail orderId={selectedOrder} navigate={navigate} colors={COLORS} />;
    if (page === 'offers') return <Offers navigate={navigate} colors={COLORS} userRole={userRole} userEmail={user.email} />;
    if (page === 'offers-workflow') return <OffersWorkflow navigate={navigate} colors={COLORS} userRole={userRole} userEmail={user.email} />;
    if (page === 'offer-detail') {
      const oid = selectedOfferRef.current || selectedOffer;
      return oid
        ? <OfferDetail offerId={oid} navigate={navigate} colors={COLORS} userRole={userRole} userEmail={user.email} />
        : <div style={{ padding: 40, color: COLORS.muted }}>
            <button onClick={() => navigate('offers')} style={{ color: COLORS.primary, background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}>← Zpět na nabídky</button>
          </div>;
    }
    if (page === 'offer-print') return <OfferPrint offerId={selectedOffer} navigate={navigate} colors={COLORS} />;
    if (page === 'dashboard') return <Dashboard navigate={navigate} colors={COLORS} userRole={userRole} userEmail={user.email} />;
    if (page === 'calendar') return <Calendar navigate={navigate} colors={COLORS} userRole={userRole} userEmail={user.email} />;
    if (page === 'clients') return <Clients navigate={navigate} colors={COLORS} />;
    if (page === 'orders') return <Orders navigate={navigate} colors={COLORS} />;
    if (page === 'providers') return <Providers navigate={navigate} colors={COLORS} navParams={navParams} />;
    if (page === 'hotels')    return <Hotels navigate={navigate} colors={COLORS} navParams={navParams} />;
    if (page === 'bus')       return <Bus navigate={navigate} colors={COLORS} navParams={navParams} />;
    if (page === 'declined')  return <Declined navigate={navigate} colors={COLORS} />;
    if (page === 'history')   return <History navigate={navigate} colors={COLORS} />;
    if (page === 'settings')  return <Settings colors={COLORS} userRole={userRole} />;
    if (page === 'inbox')     return <Inbox colors={COLORS} navigate={navigate} isMobile={isMobile} />;
    if (page === 'import')    return <Import colors={COLORS} />;
    if (page === 'realization' && userRole === 'owner') return <Realization navigate={navigate} colors={COLORS} />;
    if (page === 'realization-detail' && userRole === 'owner') return <RealizationDetail offerId={parseHash().id} navigate={navigate} colors={COLORS} />;
    return <Dashboard navigate={navigate} colors={COLORS} userRole={userRole} userEmail={user.email} />;
  };

  const visibleNav = NAV.filter(n => !n.ownerOnly || userRole === 'owner');

  // ── Telefonni rozlozeni ──────────────────────────────────────────────
  // Jen na uzke obrazovce. Stranky samotne se nemeni: dostanou jen vic mista
  // a misto bocniho menu je nahore lista a dole panel s nejcastejsimi strankami.
  if (isMobile) {
    const TAB_IDS = ['dashboard', 'offers-workflow', 'calendar', 'orders'];
    const tabs = TAB_IDS.map(id => visibleNav.find(n => n.id === id)).filter(Boolean);
    const moreNav = visibleNav.filter(n => !TAB_IDS.includes(n.id));
    const TAB_LABELS = { 'dashboard': 'Dashboard', 'offers-workflow': 'Workflow', 'calendar': 'Kalendář', 'orders': 'Zakázky' };
    const tabActive = (id) =>
      page === id ||
      (id === 'offers-workflow' && (page === 'offer-detail' || page === 'offer-print')) ||
      (id === 'orders' && page === 'order-detail');
    const moreActive = !tabs.some(t => tabActive(t.id));
    const titleFor = () => {
      if (page === 'offer-detail' || page === 'offer-print') return 'Nabídka';
      if (page === 'order-detail') return 'Zakázka';
      if (page === 'realization-detail') return 'Realizace';
      return (NAV.find(n => n.id === page) || NAV[0]).label;
    };
    const barBtn = { background: 'none', border: 'none', color: COLORS.white, fontSize: 20, padding: '6px 8px', cursor: 'pointer', fontFamily: 'inherit', lineHeight: 1 };

    return (
      <div className="app-shell app-shell-m" style={{ display: 'flex', flexDirection: 'column', background: COLORS.bg, fontFamily: 'Georgia, serif' }}>
        <style>{`
          .app-shell-m { height: 100vh; height: 100dvh; }
          @media print { .m-bar, .m-tabs, .m-sheet { display: none !important; } .app-shell { display: block !important; height: auto !important; } .app-main { margin: 0 !important; padding: 0 !important; height: auto !important; overflow: visible !important; } }
          /* iPhone priblizuje stranku, kdyz ma pole pismo mensi nez 16 px */
          .app-shell-m input, .app-shell-m select, .app-shell-m textarea { font-size: 16px !important; }
        `}</style>

        <header className="m-bar" style={{ background: COLORS.primary, color: COLORS.white, paddingTop: 'env(safe-area-inset-top)', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px 8px 14px', minHeight: 48 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.1em', color: COLORS.accent }}>ROTEIROS EUROPA</div>
              <div style={{ fontSize: 17, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{titleFor()}</div>
            </div>
            <button aria-label="Hledat" onClick={() => setMSheet('search')} style={barBtn}>🔍</button>
          </div>
        </header>

        <main className="app-main" style={{ flex: 1, overflow: 'auto', WebkitOverflowScrolling: 'touch', padding: '12px 10px 16px' }}>
          <ErrorBoundary>
            {renderPage()}
          </ErrorBoundary>
        </main>

        <nav className="m-tabs" style={{ display: 'flex', background: COLORS.white, borderTop: `1px solid ${COLORS.border}`, paddingBottom: 'env(safe-area-inset-bottom)', flexShrink: 0 }}>
          {tabs.map(t => {
            const on = tabActive(t.id);
            return (
              <button key={t.id} onClick={() => navigate(t.id)}
                style={{ flex: 1, background: 'none', border: 'none', borderTop: `3px solid ${on ? COLORS.accent : 'transparent'}`, padding: '6px 2px 8px', cursor: 'pointer', fontFamily: 'inherit', color: on ? COLORS.primary : COLORS.muted, fontWeight: on ? 700 : 400 }}>
                <div style={{ fontSize: 20, lineHeight: 1.2 }}>{t.icon}</div>
                <div style={{ fontSize: 11 }}>{TAB_LABELS[t.id] || t.label}</div>
              </button>
            );
          })}
          <button onClick={() => setMSheet('more')}
            style={{ flex: 1, background: 'none', border: 'none', borderTop: `3px solid ${moreActive ? COLORS.accent : 'transparent'}`, padding: '6px 2px 8px', cursor: 'pointer', fontFamily: 'inherit', color: moreActive ? COLORS.primary : COLORS.muted, fontWeight: moreActive ? 700 : 400 }}>
            <div style={{ fontSize: 20, lineHeight: 1.2 }}>☰</div>
            <div style={{ fontSize: 11 }}>Další</div>
          </button>
        </nav>

        {mSheet && (
          <div className="m-sheet" onClick={() => { setMSheet(null); setGQuery(''); }}
            style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 2000, display: 'flex', flexDirection: 'column', justifyContent: mSheet === 'search' ? 'flex-start' : 'flex-end' }}>
            <div onClick={e => e.stopPropagation()}
              style={{ background: COLORS.white, maxHeight: '85%', display: 'flex', flexDirection: 'column',
                borderRadius: mSheet === 'search' ? '0 0 14px 14px' : '14px 14px 0 0',
                paddingTop: mSheet === 'search' ? 'env(safe-area-inset-top)' : 0,
                paddingBottom: mSheet === 'search' ? 0 : 'env(safe-area-inset-bottom)' }}>
              {mSheet === 'search' ? (
                <>
                  <div style={{ display: 'flex', gap: 8, padding: 12, borderBottom: `1px solid ${COLORS.border}` }}>
                    <input autoFocus value={gQuery} onChange={e => setGQuery(e.target.value)}
                      placeholder="Hledat nabídku, zakázku, číslo…"
                      style={{ flex: 1, padding: '10px 12px', border: `1px solid ${COLORS.border}`, borderRadius: 8, fontFamily: 'inherit', boxSizing: 'border-box' }} />
                    <button onClick={() => { setMSheet(null); setGQuery(''); }}
                      style={{ background: 'none', border: 'none', color: COLORS.primary, fontSize: 15, fontFamily: 'inherit', cursor: 'pointer', padding: '0 4px' }}>Zavřít</button>
                  </div>
                  <div style={{ overflowY: 'auto' }}>
                    {gOpen
                      ? searchResults
                      : <div style={{ padding: '14px', fontSize: 13, color: COLORS.muted }}>Napište aspoň 2 znaky.</div>}
                  </div>
                </>
              ) : (
                <>
                  <div style={{ width: 40, height: 4, borderRadius: 2, background: COLORS.border, margin: '8px auto 4px' }} />
                  <div style={{ overflowY: 'auto' }}>
                    {moreNav.map(n => {
                      const on = page === n.id;
                      return (
                        <button key={n.id} onClick={() => navigate(n.id)}
                          style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%', padding: '14px 20px', background: on ? 'rgba(200,168,75,0.15)' : 'none', border: 'none', borderBottom: `1px solid ${COLORS.border}`, fontSize: 16, fontFamily: 'inherit', color: COLORS.text, cursor: 'pointer', textAlign: 'left' }}>
                          <span style={{ fontSize: 18, width: 24, textAlign: 'center' }}>{n.icon}</span>
                          {n.label}
                        </button>
                      );
                    })}
                    <div style={{ padding: '14px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <span style={{ fontSize: 12, color: COLORS.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user.email}</span>
                      <button onClick={handleLogout} style={{ fontSize: 14, color: COLORS.danger, background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0 }}>Odhlásit</button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="app-shell" style={{ display: 'flex', height: '100vh', background: COLORS.bg, fontFamily: 'Georgia, serif' }}>
      <style>{`@media print { .app-sidebar { display: none !important; } .app-shell { display: block !important; height: auto !important; } .app-main { margin: 0 !important; padding: 0 !important; height: auto !important; overflow: visible !important; } }`}</style>
      <aside className="app-sidebar" style={{ width: 220, background: COLORS.primary, display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
        <div style={{ padding: '1.5rem 1.25rem 1rem', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
          <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: '0.1em', color: COLORS.accent, marginBottom: 4 }}>EURO ESTRELLA DMC</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: COLORS.white }}>Roteiros Europa</div>
        </div>
        <div style={{ padding: '0.875rem 1rem 0', position: 'relative' }}>
          <input value={gQuery} onChange={e => setGQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') setGQuery(''); }}
            placeholder="Hledat…"
            style={{ width: '100%', padding: '7px 10px', borderRadius: 7, border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.08)', color: COLORS.white, fontSize: 13, fontFamily: 'inherit', boxSizing: 'border-box', outline: 'none' }} />
          {gOpen && (
            <div style={{ position: 'absolute', top: '100%', left: 12, width: 380, maxHeight: 460, overflowY: 'auto', background: COLORS.white, border: `1px solid ${COLORS.border}`, borderRadius: 10, boxShadow: '0 10px 28px rgba(0,0,0,0.22)', zIndex: 50, marginTop: 6 }}>
              {searchResults}
            </div>
          )}
        </div>

        <nav style={{ flex: 1, padding: '1rem 0' }}>
          {visibleNav.map(n => (
            <button key={n.id} onClick={() => navigate(n.id)}
              style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '10px 1.25rem', background: (page === n.id || (n.id === 'offers' && (page === 'offer-detail' || page === 'offer-print')) || (n.id === 'orders' && page === 'order-detail') || (n.id === 'realization' && page === 'realization-detail') || (n.id === 'declined' && page === 'declined')) ? 'rgba(200,168,75,0.15)' : 'transparent', border: 'none', borderLeft: (page === n.id || (n.id === 'offers' && (page === 'offer-detail' || page === 'offer-print')) || (n.id === 'orders' && page === 'order-detail') || (n.id === 'realization' && page === 'realization-detail') || (n.id === 'declined' && page === 'declined')) ? `3px solid ${COLORS.accent}` : '3px solid transparent', color: (page === n.id || (n.id === 'offers' && (page === 'offer-detail' || page === 'offer-print')) || (n.id === 'orders' && page === 'order-detail') || (n.id === 'realization' && page === 'realization-detail') || (n.id === 'declined' && page === 'declined')) ? COLORS.accent : 'rgba(255,255,255,0.65)', fontSize: 14, fontFamily: 'inherit', cursor: 'pointer', textAlign: 'left' }}>
              <span style={{ fontSize: 16 }}>{n.icon}</span>
              {n.label}
            </button>
          ))}
        </nav>
        <div style={{ padding: '1rem 1.25rem', borderTop: '1px solid rgba(255,255,255,0.1)' }}>
          <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', marginBottom: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user.email}</div>
          <button onClick={handleLogout} style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}>
            Sign out
          </button>
        </div>
      </aside>
      <main className="app-main" style={{ flex: 1, overflow: 'auto', padding: '2rem' }}>
        <ErrorBoundary>
          {renderPage()}
        </ErrorBoundary>
      </main>
    </div>
  );
}

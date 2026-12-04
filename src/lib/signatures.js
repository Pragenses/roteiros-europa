// ─────────────────────────────────────────────────────────────────────────────
// PODPISY — jediné místo pro celou aplikaci (poptávky hotelů, potvrzení,
// storno, rooming list). Dřív byly jen v Hotels.js.
//
// Úprava podpisu = úprava `html` níže. Řádky se oddělují <br>.
// `logins` jsou e-maily, podle kterých se podpis vybere sám po přihlášení.
// Podpis s prázdným `html` je jen připravený (člověk ho zatím nemá) —
// v nabídce podpisů se ukáže jako nedostupný a nikdy se nevybere sám.
// ─────────────────────────────────────────────────────────────────────────────
const COMPANY_LINES =
  `TOUR PRAGENSES, PRAGENSES s.r.o.<br>` +
  `Lipnická 688, Praha 9 - Kyje, Czech Republic<br>`;

export const ALL_SIGNATURES = [
  {
    id: 'helena',
    label: 'Helena Dlasková',
    logins: ['helena.maria.brito@gmail.com'],
    html:
      `<b>Helena Dlasková, sales</b><br>` +
      COMPANY_LINES +
      `Tlf - whatsapp : +420 777 079 997<br>` +
      `VAT: CZ284 45 961`,
  },
  {
    id: 'filip',
    label: 'Filip Dlask',
    logins: ['filipdlask@gmail.com'],
    // Vlastní rozpis řádků — schválně nepoužívá COMPANY_LINES, aby šel
    // Filipův podpis měnit bez dopadu na Helenin.
    html:
      `<b>Filip Dlask</b><br>` +
      `<b>TOUR PRAGENSES | PRAGENSES s.r.o.</b><br>` +
      `Lipnická 688, Prague 9 – Kyje<br>` +
      `Czech Republic<br>` +
      `<br>` +
      `Tel. / WhatsApp: +420 777 079 997<br>` +
      `Alt. WhatsApp: +420 776 007 593<br>` +
      `<br>` +
      `VAT ID: CZ28445961`,
  },
  {
    id: 'skorkovska',
    label: 'Helena Škorkovská',
    logins: ['skorkovska@gmail.com'],
    // Připraveno — text podpisu zatím chybí. Až bude, stačí ho vepsat sem.
    html: '',
  },
];

// Podpisy, které se dají opravdu použít (mají text).
export const SIGNATURES = ALL_SIGNATURES.filter(s => s.html);

export const DEFAULT_SIGNATURE = 'helena';

// Podle přihlášeného účtu vybere podpis. Když účet v seznamu není nebo jeho
// podpis ještě není hotový, zůstane výchozí — nikdy se nevrátí prázdno.
export function signatureForLogin(email) {
  const e = String(email || '').toLowerCase().trim();
  const hit = SIGNATURES.find(s => s.logins.includes(e));
  return hit ? hit.id : DEFAULT_SIGNATURE;
}

export const signatureHtml = (id) => (ALL_SIGNATURES.find(s => s.id === id) || {}).html || '';

// Podpis jako prostý text (pro „Zkopírovat text“).
export const signatureText = (id) => signatureHtml(id)
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ');

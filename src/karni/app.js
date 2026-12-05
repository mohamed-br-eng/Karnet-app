// @ts-nocheck
/* Karni app screen. Ported from the original single-file PWA (legacy/app/index.html):
   same screens and logic, storage now goes through the Karni API (/api/data). */
let started = false;
export function start() {
  if (started) return; started = true;


/* ---------- pure logic (dates, status, money, phone, csv) ---------- */
const TZ = 'Africa/Casablanca';
const p2 = n => String(n).padStart(2, '0');
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const makeId = () => (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID().replace(/-/g, '').slice(0, 14) : Math.random().toString(36).slice(2, 16);

function todayISO(now) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now || new Date());
}
function toUTC(iso) { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); }
function fromUTC(ms) { const d = new Date(ms); return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()); }
function diffDays(a, b) { return Math.round((toUTC(b) - toUTC(a)) / 86400000); }            // b - a
function addDays(iso, n) { return fromUTC(toUTC(iso) + n * 86400000); }
function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = (m - 1) + n, ny = y + Math.floor(t / 12), nm = ((t % 12) + 12) % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return ny + '-' + p2(nm + 1) + '-' + p2(Math.min(d, last));
}
// A subscription's last day is inclusive: it expires at the end of that day.
function periodEnd(start, value, unit) {
  return addDays(unit === 'months' ? addMonths(start, value) : addDays(start, value), -1);
}
function validISO(y, mo, d) {
  y = +y; mo = +mo; d = +d;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  return y + '-' + p2(mo) + '-' + p2(d);
}

const validPayments = p => (p.payments || []).filter(x => !x.voided);
const paidOf = p => round2(validPayments(p).reduce((s, x) => s + Number(x.amount), 0));
const balanceOf = p => Math.max(0, round2(Number(p.price) - paidOf(p)));
function payState(p) {
  const paid = paidOf(p);
  if (Number(p.price) <= 0) return 'paid';
  if (paid <= 0) return 'unpaid';
  return paid >= Number(p.price) ? 'paid' : 'partial';
}
function currentPeriod(c) {
  const ps = c.periods || [];
  return ps.length ? ps.reduce((a, b) => (b.start >= a.start ? b : a)) : null;
}
const totalBalance = c => round2((c.periods || []).reduce((s, p) => s + balanceOf(p), 0));

function clientInfo(c, today, soonDays) {
  const p = currentPeriod(c);
  const bal = totalBalance(c);
  if (c.archived) return { status: 'archived', period: p, balance: bal, daysLeft: null, pct: 0 };
  if (!p) return { status: 'noplan', period: null, balance: bal, daysLeft: null, pct: 0 };
  const daysLeft = diffDays(today, p.end);
  const status = daysLeft < 0 ? 'expired' : (daysLeft <= soonDays ? 'expiring' : 'active');
  const total = diffDays(p.start, p.end) + 1;
  const elapsed = Math.min(Math.max(diffDays(p.start, today) + 1, 0), total);
  return { status, period: p, balance: bal, daysLeft, pct: total > 0 ? Math.round(elapsed / total * 100) : 100, payState: payState(p) };
}
function revenueByMonth(clients) {
  const m = {};
  for (const c of clients) for (const p of (c.periods || [])) for (const x of validPayments(p)) {
    const k = String(x.date).slice(0, 7); m[k] = round2((m[k] || 0) + Number(x.amount));
  }
  return m;
}
function lastMonths(today, n) {
  let [y, mo] = today.split('-').map(Number); const out = [];
  for (let i = n - 1; i >= 0; i--) { let t = (mo - 1) - i; const yy = y + Math.floor(t / 12), mm = ((t % 12) + 12) % 12; out.push(yy + '-' + p2(mm + 1)); }
  return out;
}

function normalizePhone(raw) {
  let s = String(raw || '').replace(/[\s().\-]/g, '');
  if (!s) return '';
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (s.startsWith('+')) { const d = s.slice(1); return /^\d{8,15}$/.test(d) ? '+' + d : ''; }
  if (/^0[5-7]\d{8}$/.test(s)) return '+212' + s.slice(1);
  if (/^212[5-7]\d{8}$/.test(s)) return '+' + s;
  if (/^[5-7]\d{8}$/.test(s)) return '+212' + s;
  return '';
}
const waLink = (phone, msg) => 'https://wa.me/' + phone.replace(/\D/g, '') + '?text=' + encodeURIComponent(msg);

function parseCSV(text) {
  text = String(text).replace(/^﻿/, '');
  const sample = text.split(/\r?\n/).filter(l => l.trim()).slice(0, 8).map(l => l.replace(/"[^"]*"/g, '')), n = ch => sample.reduce((x, l) => x + l.split(ch).length - 1, 0);
  const delim = n('\t') > Math.max(n(';'), n(',')) ? '\t' : (n(';') > n(',') ? ';' : ',');
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(c => c.trim() !== '')) rows.push(row); row = []; }
    else cur += ch;
  }
  row.push(cur); if (row.some(c => c.trim() !== '')) rows.push(row);
  return rows;
}
const safeCell = v => { v = v == null ? '' : String(v); return /^[=+\-@]/.test(v) ? "'" + v : v; };
function toCSV(rows) {
  return '﻿' + rows.map(r => r.map(v => { v = v == null ? '' : String(v); return /[";\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(';')).join('\r\n');
}
const norm = s => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[_\-]/g, ' ').replace(/\s+/g, ' ');
const HDR = {
  name: ['name', 'nom', 'full name', 'fullname', 'client', 'الاسم'],
  name2: [],
  group: ['groupe', 'group', 'classe', 'class', 'المجموعة', 'مجموعة'],
  phone: ['phone', 'tel', 'telephone', 'mobile', 'gsm', 'whatsapp', 'الهاتف', 'التيليفون'],
  plan: ['plan', 'abonnement', 'formule', 'الخطة'],
  price: ['price', 'prix', 'montant', 'tarif', 'السعر', 'الثمن'],
  start: ['start', 'debut', 'date debut', 'du', 'start date', 'تاريخ البداية'],
  end: ['end', 'fin', 'date fin', 'au', 'end date', 'تاريخ النهاية'],
  paid: ['paid', 'paye', 'verse', 'avance', 'خلص', 'المدفوع'],
  note: ['note', 'notes', 'remarque', 'remarques', 'commentaire', 'ملاحظة', 'ملاحظات']
};
function importRows(rows, today, existingPhones, map, lines) {
  // rows[0] is the header row. map (optional): { name, name2, phone, plan, price, start, end, paid, note } -> column index or -1.
  // Without a map the columns are found from the header names (the old behaviour). lines (optional): the source line number of each row.
  const out = { ok: [], skipped: [] };
  if (!rows.length) return out;
  const idx = {};
  if (map) { for (const k in HDR) idx[k] = Number.isInteger(map[k]) ? map[k] : -1; }
  else { const head = rows[0].map(norm); for (const k in HDR) idx[k] = head.findIndex(h => HDR[k].map(norm).includes(h)); }
  if (idx.name < 0 || idx.phone < 0) { out.error = 'headers'; return out; }
  const seen = new Set(existingPhones || []);
  rows.slice(1).forEach((r, i) => {
    const line = lines && lines[i + 1] != null ? lines[i + 1] : i + 2, get = k => (idx[k] >= 0 && r[idx[k]] != null ? String(r[idx[k]]).replace(INVIS, '').trim() : '');
    const name = [get('name'), get('name2')].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const skip = reason => { out.skipped.push({ line, reason, name }); };
    if (!name) return skip('name');
    const phone = phoneFrom(get('phone'));
    if (!phone && TOTAL_ROW.test(nz(name))) return;   // a totals line at the bottom of a list is not a client
    if (!phone) return skip('phone');
    if (seen.has(phone)) return skip('dup');
    let start = '', end = '';
    if (get('start')) { start = dateOf(get('start')); if (!start) return skip('date'); }
    if (get('end')) { end = dateOf(get('end')); if (!end) return skip('date'); }
    if (!start && !end) { start = today; end = periodEnd(start, 30, 'days'); }
    else if (!end) end = periodEnd(start, 30, 'days');
    else if (!start) start = addDays(end, -29);      // only the end date is known: a 30-day period that ends there
    if (end < start) return skip('date');
    const price = get('price') ? parseAmount(get('price')) : 0; if (!isFinite(price) || price < 0) return skip('price');
    const paid = get('paid') ? parseAmount(get('paid')) : 0; if (!isFinite(paid) || paid < 0) return skip('price');
    seen.add(phone);
    out.ok.push(Object.assign({
      id: makeId(), name, phone, archived: false, createdAt: today,
      periods: [{ id: makeId(), planName: get('plan') || '', start, end, price, payments: paid > 0 ? [{ id: makeId(), amount: paid, date: start <= today ? start : today, method: 'cash' }] : [] }]
    }, get('note') ? { note: get('note') } : {}, cleanGroupName(get('group')) ? { groupName: cleanGroupName(get('group')) } : {}));
  });
  return out;
}

const INVIS = /[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;   // zero-width and direction marks that come with text pasted from WhatsApp or the web
const TOTAL_ROW = /^(total|totaux|sous total|somme|grand total|المجموع|مجموع|الاجمالي|اجمالي|الجملة|جملة)$/;
/* ---------- reading values: amounts, phones, dates ---------- */
const latinDigits = s => String(s == null ? '' : s).replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x6f0);   // ٠١٢٣ -> 0123
function parseDateFlexible(s) {
  s = latinDigits(s).replace(/[‎‏‪-‮⁦-⁩]/g, '').trim(); let m;
  s = s.replace(/[T\s]+\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?\s*([AaPp][Mm])?$/, '');   // 2026-11-01T00:00:00Z, 01/11/2026 14:30
  if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/))) return validISO(m[1], m[2], m[3]);
  if ((m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4}|\d{2})$/))) {
    const y = m[3].length === 2 ? (+m[3] < 70 ? 2000 : 1900) + +m[3] : +m[3];
    return validISO(y, m[2], m[1]) || (+m[1] <= 12 && +m[2] > 12 ? validISO(y, m[1], m[2]) : '');   // day/month/year; month/day/year only when it cannot be anything else
  }
  return '';
}
function parseAmount(v) {   // "200", "200,5", "1 200", "1.200", "1,200.50", "200 DH", "MAD 200" -> number; NaN when there is no number; negative stays negative
  let s = latinDigits(v).trim().replace(/٫/g, '.').replace(/٬/g, ',');
  const neg = /^[-−]/.test(s) || /^\(.*\)$/.test(s);
  s = s.replace(/[\s  ']/g, '').replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return NaN;
  const c = s.lastIndexOf(','), d = s.lastIndexOf('.');
  if (c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');      // 1.200,50  or  1,200.50
  else if (c >= 0 || d >= 0) {
    const parts = s.split(c >= 0 ? ',' : '.');
    s = (parts.length > 2 || (/^[1-9]\d{0,2}$/.test(parts[0]) && parts[1].length === 3)) ? parts.join('') : parts.join('.');   // 1,200 / 1.200 = thousands; 200,5 = decimal
  }
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -n : n) : NaN;
}
function phoneFrom(raw) {   // the first valid number in a cell: "06 12 34 56 78", "Tel: 0612345678", "0612345678 / 0698765432"
  const s = latinDigits(raw).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim(); if (!s) return '';
  const whole = normalizePhone(s); if (whole) return whole;
  for (const part of s.split(/[\/\\\n\r;,|\u060c\u061b]+|\s+[-\u2013\u2014]\s+|\s{2,}/)) {
    const p = normalizePhone(part); if (p) return p;
    for (const m of part.match(/\+?\d[\d\s().\-]{7,}\d/g) || []) { const q = normalizePhone(m); if (q) return q; }
  }
  return '';
}
const serialToISO = (n, date1904) => {   // Excel day number -> YYYY-MM-DD
  n = Math.floor(Number(n)); if (!Number.isFinite(n)) return '';
  if (date1904) n += 1462; if (n < 1 || n > 2958465) return '';
  const d = new Date(Date.UTC(1899, 11, 30) + n * 86400000);
  return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate());
};
const dateOf = s => { s = latinDigits(s).trim(); return parseDateFlexible(s) || (/^\d{5}(\.\d+)?$/.test(s) && +s >= 20000 && +s < 80000 ? serialToISO(+s) : ''); };

/* ---------- finding the columns ---------- */
const nz = s => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ًͯ-ٰٟـ]/g, '').replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim();
const DET = {
  first: ['prenom', 'first name', 'firstname', 'given name', 'الاسم الشخصي'],
  name: ['nom et prenom', 'nom prenom', 'prenom et nom', 'prenom nom', 'nom complet', 'full name', 'fullname', 'nom', 'name', 'client', 'adherent', 'membre', 'member', 'eleve', 'etudiant', 'student', 'الاسم الكامل', 'الاسم والنسب', 'الاسم و النسب', 'الاسم الشخصي والعائلي', 'الاسم الشخصي و العائلي', 'الاسم', 'اسم', 'المشترك', 'العضو', 'المنخرط', 'الزبون', 'التلميذ', 'الطالب'],
  last: ['nom de famille', 'last name', 'lastname', 'family name', 'surname', 'النسب', 'الاسم العائلي', 'اسم العائلة'],
  phone: ['numero de telephone', 'num tel', 'n tel', 'telephone', 'tel', 'gsm', 'mobile', 'portable', 'whatsapp', 'phone', 'contact', 'numero', 'الهاتف', 'هاتف', 'التيليفون', 'تيليفون', 'التلفون', 'تلفون', 'التيلفون', 'تيلفون', 'رقم الهاتف', 'رقم التيليفون', 'رقم التلفون', 'رقم الجوال', 'واتساب', 'الواتساب', 'واتس', 'الجوال', 'النقال'],
  plan: ['abonnement', 'formule', 'offre', 'forfait', 'pack', 'type', 'plan', 'categorie', 'الخطة', 'الاشتراك', 'النوع', 'العرض', 'الباقة'],
  price: ['prix', 'tarif', 'montant total', 'montant', 'price', 'amount', 'total', 'cout', 'السعر', 'الثمن', 'المبلغ', 'التكلفة'],
  start: ['date debut', 'date de debut', 'debut', 'date inscription', 'date d inscription', 'inscription', 'start date', 'start', 'du', 'date', 'تاريخ البداية', 'البداية', 'بداية', 'تاريخ التسجيل', 'التسجيل'],
  end: ['date fin', 'date de fin', 'fin', 'expiration', 'echeance', 'expire', 'date expiration', 'date d expiration', 'end date', 'end', 'au', 'jusqu', 'تاريخ النهاية', 'النهاية', 'نهاية', 'تاريخ الانتهاء', 'الانتهاء', 'انتهاء'],
  paid: ['montant paye', 'montant verse', 'deja paye', 'paye', 'verse', 'avance', 'regle', 'paid', 'payment', 'paiement', 'المدفوع', 'خلص', 'المخلص', 'الدفعة', 'المؤدى'],
  group: ['groupe', 'group', 'classe', 'class', 'cours', 'niveau', 'section', 'equipe', 'team', 'creneau', 'horaire', 'الفوج', 'المجموعة', 'مجموعة', 'القسم', 'الفصل', 'الحصة', 'المستوى'],
  note: ['note', 'notes', 'remarque', 'remarques', 'commentaire', 'observation', 'observations', 'comment', 'ملاحظة', 'ملاحظات', 'تعليق']
};
const DETN = {}; for (const k in DET) DETN[k] = DET[k].map(nz);
function headerScore(h, syn) {   // h: a normalized header. 100 = same words, ~50+ = it contains the words
  const ht = h.split(' '); let best = 0;
  for (const s of syn) {
    if (h === s) return 100;
    const st = s.split(' ');
    if (st.every(w => ht.includes(w))) best = Math.max(best, 50 + st.length * 5 - 8 * (ht.length - st.length));
  }
  return best;
}
function detectColumns(head) {   // -> { map: { name, name2, phone, plan, price, start, end, paid, note } (column index or -1), found }
  const hs = (head || []).map(nz), fields = Object.keys(DETN), cand = [];
  fields.forEach(f => hs.forEach((h, c) => { if (!h) return; const sc = headerScore(h, DETN[f]); if (sc >= 40) cand.push({ f, c, sc }); }));
  cand.sort((a, b) => b.sc - a.sc || a.c - b.c || fields.indexOf(a.f) - fields.indexOf(b.f));
  const m = {}, used = new Set(); fields.forEach(f => { m[f] = -1; });
  for (const x of cand) if (m[x.f] < 0 && !used.has(x.c)) { m[x.f] = x.c; used.add(x.c); }
  const map = { plan: m.plan, price: m.price, start: m.start, end: m.end, paid: m.paid, phone: m.phone, note: m.note, group: m.group, name: -1, name2: -1 };
  if (m.first >= 0) { map.name = m.first; map.name2 = m.last >= 0 ? m.last : m.name; }       // "Prénom" + "Nom"
  else { map.name = m.name >= 0 ? m.name : m.last; map.name2 = m.name >= 0 && m.last >= 0 ? m.last : -1; }   // "الاسم" + "النسب", or a single column
  return { map, found: Object.keys(map).filter(k => k !== 'name2' && k !== 'group' && map[k] >= 0).length };
}
function findHeaderRow(rows) {   // the first rows may be a title: take the row that looks most like a header
  let best = 0, bf = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) { const d = detectColumns(rows[i]), f = d.found + (d.map.name >= 0 && d.map.phone >= 0 ? 10 : 0); if (f > bf) { bf = f; best = i; } }
  return best;
}
function pickSheet(sheets) {   // the sheet that looks most like a list of clients
  let best = 0, bs = -1;
  sheets.forEach((s, i) => { const d = detectColumns(s.rows[findHeaderRow(s.rows)] || []), sc = (d.map.name >= 0 ? 5 : 0) + (d.map.phone >= 0 ? 5 : 0) + d.found + Math.min(s.rows.length, 50) / 100; if (sc > bs) { bs = sc; best = i; } });
  return best;
}

function guessColumns(rows, hr, map) {   // a missing name / phone column is looked for in the values themselves (sheets without a header row, unusual titles)
  const m = Object.assign({}, map), data = rows.slice(hr + 1, hr + 41);
  const ncol = Math.min(60, data.reduce((n, r) => Math.max(n, r.length), 0));
  const taken = c => Object.keys(m).some(k => m[k] === c);
  const ratio = (c, test) => { let n = 0, ok = 0; for (const r of data) { const v = String(r[c] == null ? '' : r[c]).trim(); if (!v) continue; n++; if (test(v)) ok++; } return n >= 2 ? ok / n : 0; };
  if (m.phone < 0) {
    let best = -1, br = 0.6;
    for (let c = 0; c < ncol; c++) { if (taken(c)) continue; const r = ratio(c, v => !!phoneFrom(v)); if (r > br - 1e-9 && (best < 0 || r > br)) { best = c; br = r; } }
    if (best >= 0) m.phone = best;
  }
  if (m.name < 0) {
    for (let c = 0; c < ncol; c++) { if (taken(c)) continue; if (ratio(c, v => /[A-Za-z\u00c0-\u024f\u0600-\u06ff]{2}/.test(v) && !phoneFrom(v)) >= 0.6) { m.name = c; break; } }
  }
  return m;
}

/* ---------- reading an Excel (.xlsx) file: zip + inflate + a few XML parts, no library ---------- */
function decodeText(u8) {   // bytes of a text/CSV file -> string: UTF-8, UTF-16 (Excel "Unicode text"), or an old Windows code page (Arabic 1256 / Western 1252)
  if (u8.length > 1 && u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le').decode(u8.subarray(2));
  if (u8.length > 1 && u8[0] === 0xFE && u8[1] === 0xFF) return new TextDecoder('utf-16be').decode(u8.subarray(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch (e) { /* not UTF-8 */ }
  let hi = 0, ar = 0;
  for (let i = 0; i < u8.length; i++) { const b = u8[i]; if (b >= 0x80) { hi++; if ((b >= 0xC1 && b <= 0xDF && b !== 0xD7) || b === 0xE1 || b === 0xE3 || b === 0xE4 || b === 0xE5 || b === 0xE6 || b === 0xEC || b === 0xED) ar++; } }
  try { return new TextDecoder(ar >= 3 && ar * 2 >= hi ? 'windows-1256' : 'windows-1252').decode(u8); } catch (e) { return new TextDecoder('utf-8').decode(u8); }
}
const fileKind = u8 => (u8.length > 3 && u8[0] === 0x50 && u8[1] === 0x4B && (u8[2] === 3 || u8[2] === 5 || u8[2] === 7)) ? 'zip' : ((u8.length > 7 && u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0) ? 'ole' : 'text');
const impErr = code => Object.assign(new Error('import: ' + code), { code });
async function inflateRaw(u8, max) {
  let ds; try { ds = new DecompressionStream('deflate-raw'); } catch (e) { throw impErr('nobrowser'); }
  const rd = new Blob([u8]).stream().pipeThrough(ds).getReader(), chunks = []; let n = 0;
  for (;;) {
    const { done, value } = await rd.read(); if (done) break;
    n += value.length; if (n > max) { try { await rd.cancel(); } catch (e) {} throw impErr('big'); }
    chunks.push(value);
  }
  const out = new Uint8Array(n); let p = 0; for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}
async function zipEntries(u8, want, max) {   // { name: Uint8Array } for the entries that `want(name)` accepts
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength); let e = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw impErr('bad');
  const total = dv.getUint16(e + 10, true), cd = dv.getUint32(e + 16, true);
  if (total === 0xFFFF || cd === 0xFFFFFFFF || cd >= u8.length) throw impErr('bad');
  const dec = new TextDecoder('utf-8'), out = {}; let p = cd, left = max;   // `max` is the budget for all the parts together
  for (let k = 0; k < total; k++) {
    if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) throw impErr('bad');
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen)); p += 46 + nlen + elen + clen;
    if (!want(name)) continue;
    if ((flags & 1) || lho + 30 > u8.length) throw impErr('bad');
    const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true), raw = u8.subarray(start, start + csize);
    if (method === 0) out[name] = raw; else if (method === 8) out[name] = await inflateRaw(raw, left); else throw impErr('bad');
    left -= out[name].length; if (left < 0) throw impErr('big');
  }
  return out;
}
const xmlUnesc = s => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
  e = e.toLowerCase(); if (e === 'amp') return '&'; if (e === 'lt') return '<'; if (e === 'gt') return '>'; if (e === 'quot') return '"'; if (e === 'apos') return "'";
  const c = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return c > 0 && c <= 0x10FFFF ? String.fromCodePoint(c) : '';
});
const xmlX = s => s.replace(/_x([0-9A-Fa-f]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16)));   // _x000D_ style escapes of Excel strings
function xmlScan(xml, open, close, text) {   // a small, forgiving XML reader: calls open(name, attrs), close(name), text(str)
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w:.\-]*)((?:\s+[\w:.\-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    if (m[1] !== undefined) text(m[1]);
    else if (m[3] !== undefined) {
      const n = m[3].replace(/^[\w.\-]+:/, '');
      if (m[2]) close(n);
      else {
        const a = {}; m[4].replace(/([\w:.\-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, (_, k, v1, v2) => { a[k] = xmlUnesc(v1 !== undefined ? v1 : v2); return ''; });
        open(n, a); if (m[5]) close(n);
      }
    } else if (m[6] !== undefined) text(xmlUnesc(m[6]));
  }
}
const xlColIdx = ref => { const m = /^([A-Za-z]+)/.exec(ref || ''); if (!m) return -1; let n = 0; for (const ch of m[1].toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
function isDateFmt(id, code) {
  if (code == null) return id === 14 || id === 15 || id === 16 || id === 17 || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58);
  const c = String(code).replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[[^\]]*\]/g, '').replace(/_./g, '').replace(/\*./g, '').trim();
  return !/^(general|standard|normal|عام)$/i.test(c) && (/[dy]/i.test(c) || /m{3,}/i.test(c));
}
function readStyles(xml) {   // -> [true | false] per cell format (is it a date?)
  const fmts = Object.create(null), xfs = []; let inX = false;
  xmlScan(xml, (n, a) => { if (n === 'numFmt') fmts[a.numFmtId] = a.formatCode; else if (n === 'cellXfs') inX = true; else if (n === 'xf' && inX) xfs.push(isDateFmt(+a.numFmtId, fmts[a.numFmtId])); }, n => { if (n === 'cellXfs') inX = false; }, () => {});
  return xfs;
}
function readShared(xml) {
  const out = []; let cur = null, inT = false, rph = 0;
  xmlScan(xml, n => { if (n === 'si') cur = ''; else if (n === 'rPh') rph++; else if (n === 't') inT = true; },
    n => { if (n === 'si') { out.push(xmlX(cur || '')); cur = null; } else if (n === 'rPh') rph--; else if (n === 't') inT = false; },
    s => { if (cur !== null && inT && !rph) cur += s; });
  return out;
}
function readSheet(xml, shared, dateXf, date1904, maxRows) {   // -> { rows: string[][], lines: Excel row numbers }
  const rows = [], lines = []; let row = null, rowNum = 0, cell = null, inV = false, inIs = false, inT = false, rph = 0;
  const value = c => {
    switch (c.t) {
      case 's': return c.v !== '' && shared[+c.v] != null ? shared[+c.v] : '';
      case 'inlineStr': return xmlX(c.is);
      case 'str': return xmlX(c.v);
      case 'b': return c.v === '1' ? 'TRUE' : 'FALSE';
      case 'e': return '';
      case 'd': return c.v;
      default: {
        if (c.v === '') return ''; const n = Number(c.v); if (!Number.isFinite(n)) return c.v;
        return dateXf[c.s] && n >= 1 ? serialToISO(n, date1904) : String(+n.toPrecision(15));
      }
    }
  };
  xmlScan(xml,
    (n, a) => {
      if (rows.length >= maxRows) return;
      if (n === 'row') { row = []; rowNum = a.r ? +a.r : rowNum + 1; }
      else if (n === 'c' && row) cell = { col: a.r ? xlColIdx(a.r) : row.length, t: a.t || 'n', s: a.s != null ? +a.s : -1, v: '', is: '' };
      else if (n === 'v' && cell) inV = true;
      else if (n === 'is' && cell) inIs = true;
      else if (n === 't' && inIs) inT = true;
      else if (n === 'rPh' && inIs) rph++;
    },
    n => {
      if (n === 'v') inV = false; else if (n === 't') inT = false; else if (n === 'rPh' && rph) rph--; else if (n === 'is') inIs = false;
      else if (n === 'c' && cell) { if (cell.col >= 0 && cell.col < 200) row[cell.col] = value(cell); cell = null; }
      else if (n === 'row' && row) {
        const r = Array.from(row, v => (v == null ? '' : v)); while (r.length && r[r.length - 1].trim() === '') r.pop();
        if (r.length && rows.length < maxRows) { rows.push(r); lines.push(rowNum); }
        row = null;
      }
    },
    s => { if (!cell) return; if (inV) cell.v += s; else if (inIs && inT && !rph) cell.is += s; });
  return { rows, lines };
}
async function readXlsx(u8) {   // -> { sheets: [{ name, rows, lines }] }; throws an Error with .code = 'bad' | 'big' | 'nobrowser'
  const ents = await zipEntries(u8, n => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedstrings\.xml|styles\.xml|worksheets\/[^\/]+\.xml)$/i.test(n), 64 * 1024 * 1024);
  const low = {}; for (const k of Object.keys(ents)) low[k.toLowerCase()] = ents[k];
  const get = n => (low[n] ? new TextDecoder('utf-8').decode(low[n]) : null);
  const wbx = get('xl/workbook.xml'); if (!wbx) throw impErr('bad');
  let date1904 = false; const list = [], rels = Object.create(null);
  xmlScan(wbx, (n, a) => {
    if (n === 'workbookPr') date1904 = a.date1904 === '1' || a.date1904 === 'true';
    else if (n === 'sheet') { const rk = Object.keys(a).find(k => /(^|:)id$/.test(k) && k !== 'sheetId'); list.push({ name: a.name || '', rid: rk ? a[rk] : '', hidden: a.state === 'hidden' || a.state === 'veryHidden' }); }
  }, () => {}, () => {});
  const relx = get('xl/_rels/workbook.xml.rels'); if (relx) xmlScan(relx, (n, a) => { if (n === 'Relationship') rels[a.Id] = a.Target; }, () => {}, () => {});
  const shx = get('xl/sharedstrings.xml'), stx = get('xl/styles.xml');
  const shared = shx ? readShared(shx) : [], dateXf = stx ? readStyles(stx) : [];
  const resolve = t => { t = String(t || ''); if (t[0] === '/') return t.slice(1).toLowerCase(); const out = []; for (const p of ('xl/' + t).split('/')) { if (p === '..') out.pop(); else if (p !== '.') out.push(p); } return out.join('/').toLowerCase(); };
  const sheets = [];
  list.forEach((s, i) => {
    const part = get(rels[s.rid] ? resolve(rels[s.rid]) : 'xl/worksheets/sheet' + (i + 1) + '.xml'); if (part == null) return;
    const r = readSheet(part, shared, dateXf, date1904, 20000); sheets.push({ name: s.name, rows: r.rows, lines: r.lines, hidden: s.hidden });
  });
  if (!sheets.length) throw impErr('bad');
  const vis = sheets.filter(s => !s.hidden);
  return { sheets: vis.length ? vis : sheets };
}
/* ---------- groups: every client belongs to at most one named group (settings.groups = [{ id, name }]) ---------- */
const GROUP_MAX = 40;
const cleanGroupName = s => String(s == null ? '' : s).replace(INVIS, '').replace(/\s+/g, ' ').trim().slice(0, GROUP_MAX).trim();
const groupKey = s => nz(s);   // «Français», "francais " and "FRANCAIS" are the same group
function ensureGroups(groups, names) {   // -> { groups, ids: { key: id }, added }  (new names are appended, matching is case / accent / space insensitive)
  const list = (Array.isArray(groups) ? groups : []).filter(g => g && g.id && g.name).slice(), ids = Object.create(null); let added = 0;
  list.forEach(g => { ids[groupKey(g.name)] = g.id; });
  for (const raw of names || []) {
    const name = cleanGroupName(raw), k = groupKey(name); if (!name || !k || ids[k]) continue;
    let id; do { id = 'g' + makeId().slice(0, 6) + list.length; } while (list.some(g => g.id === id));
    list.push({ id, name }); ids[k] = id; added++;
  }
  return { groups: list, ids, added };
}
const groupIdOf = (c, groups) => (c && c.groupId && (groups || []).some(g => g.id === c.groupId) ? c.groupId : '');
/* receipts and reminders */
const receiptNumber = (year, n) => 'KRN-' + year + '-' + String(n).padStart(6, '0');
function receiptBalanceAfter(period, payId) {
  let sum = 0;
  for (const x of (period.payments || [])) { if (!x.voided) sum += Number(x.amount); if (x.id === payId) break; }
  return Math.max(0, round2(Number(period.price) - sum));
}
const isReminded = (c, period, k) => !!(c.reminded && period && c.reminded.periodId === period.id && c.reminded[k]);
function reminderDate(c, period) {
  if (!c.reminded || !period || c.reminded.periodId !== period.id) return '';
  return ['soon', 'expired', 'due'].map(k => c.reminded[k] || '').sort().pop();
}
function reminderLists(clients, today, soonDays) {
  const out = { soon: [], expired: [], due: [] };
  for (const c of clients) {
    const i = clientInfo(c, today, soonDays);
    if (i.status === 'archived' || i.status === 'noplan') continue;
    if (i.status === 'expiring') out.soon.push({ c, i });
    if (i.status === 'expired') out.expired.push({ c, i });
    if (i.balance > 0) out.due.push({ c, i });
  }
  const sort = (arr, k, cmp) => arr.sort((a, b) => (isReminded(a.c, a.i.period, k) - isReminded(b.c, b.i.period, k)) || cmp(a, b) || a.c.name.localeCompare(b.c.name));
  sort(out.soon, 'soon', (a, b) => a.i.daysLeft - b.i.daysLeft);
  sort(out.expired, 'expired', (a, b) => b.i.daysLeft - a.i.daysLeft);
  sort(out.due, 'due', (a, b) => b.i.balance - a.i.balance);
  return out;
}
/* cash closing + PIN */
function daySummary(clients, date) {
  const s = { cash: 0, transfer: 0, other: 0, total: 0, count: 0 };
  for (const c of clients) for (const p of (c.periods || [])) for (const x of validPayments(p)) if (x.date === date) {
    const m = x.method === 'cash' ? 'cash' : (x.method === 'transfer' ? 'transfer' : 'other');
    s[m] = round2(s[m] + Number(x.amount)); s.total = round2(s.total + Number(x.amount)); s.count++;
  }
  return s;
}
function dayPayments(clients, date) {   // includes voided ones, flagged
  const out = [];
  for (const c of clients) for (const p of (c.periods || [])) for (const x of (p.payments || [])) if (x.date === date)
    out.push({ cid: c.id, perId: p.id, payId: x.id, name: c.name, phone: c.phone, method: x.method || 'cash', amount: Number(x.amount), receipt: x.receipt || '', voided: !!x.voided, voidReason: x.voidReason || '' });
  return out;
}
const closingDiff = (counted, expected) => round2(Number(counted) - Number(expected));
const closingChanged = (rec, sum) => !!rec && (rec.cash !== sum.cash || rec.transfer !== sum.transfer || rec.other !== sum.other);
async function hashPin(pin, salt) {
  const text = salt + ':' + pin;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 5381; for (const ch of text) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return 'x' + h.toString(16);
}
/* revenue statements: money received, by payment date; voided payments never count */
function paymentsFlat(clients) { const out = []; for (const c of clients) for (const p of (c.periods || [])) for (const x of validPayments(p)) out.push({ date: String(x.date), amount: Number(x.amount) }); return out; }
const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
/* split the rows of a table over PDF pages. The first page has less room (title block).
   tail = true adds a totals row after the data rows; it never sits alone on the last page.
   Returns how many items (rows, plus the totals row) each page holds. */
function paginate(n, capFirst, capNext, tail) {
  capFirst = Math.max(1, Math.floor(capFirst)); capNext = Math.max(1, Math.floor(capNext));
  const total = n + (tail ? 1 : 0), out = [];
  for (let i = 0, cap = capFirst; i < total; i += cap, cap = capNext) out.push(Math.min(cap, total - i));
  if (!out.length) out.push(0);
  const k = out.length;
  if (tail && k > 1 && out[k - 1] === 1 && out[k - 2] > 1) { out[k - 2]--; out[k - 1]++; }
  return out;
}

/* ---------- Excel (.xlsx) without any library: a handful of XML files in a "stored" zip ---------- */
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipStore(files) {   // files: [{ name, data: Uint8Array }] -> Uint8Array, no compression
  const enc = new TextEncoder(), chunks = [], dir = []; let off = 0;
  const w16 = (a, v) => a.push(v & 255, (v >>> 8) & 255), w32 = (a, v) => a.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), n = f.data.length, h = [], d = [];
    w32(h, 0x04034b50); w16(h, 20); w16(h, 0x0800); w16(h, 0); w16(h, 0); w16(h, 0x21); w32(h, crc); w32(h, n); w32(h, n); w16(h, name.length); w16(h, 0);
    chunks.push(Uint8Array.from(h), name, f.data);
    w32(d, 0x02014b50); w16(d, 20); w16(d, 20); w16(d, 0x0800); w16(d, 0); w16(d, 0); w16(d, 0x21); w32(d, crc); w32(d, n); w32(d, n); w16(d, name.length); w16(d, 0); w16(d, 0); w16(d, 0); w16(d, 0); w32(d, 0); w32(d, off);
    dir.push(Uint8Array.from(d), name);
    off += h.length + name.length + n;
  }
  const dsize = dir.reduce((s, u) => s + u.length, 0), e = [];
  w32(e, 0x06054b50); w16(e, 0); w16(e, 0); w16(e, files.length); w16(e, files.length); w32(e, dsize); w32(e, off); w16(e, 0);
  const out = new Uint8Array(off + dsize + e.length); let p = 0;
  for (const u of chunks.concat(dir, [Uint8Array.from(e)])) { out.set(u, p); p += u.length; }
  return out;
}
const xmlEsc = s => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const xlCol = i => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
const xlDate = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso == null ? '' : iso)); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 + 25569 : null; };   // Excel day number
const xlSheetName = s => String(s == null ? '' : s).replace(/[\[\]:*?\/\\']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Karni';
/* sh: { name, rtl, cols: [{ h, k }], rows: [[value]], total: [value] | null }
   k: 't' text, 'p' text kept as text (phones, receipt numbers), 'd' ISO date, 'i' integer, 'm' money. Text is always stored as text, never as a formula. */
function xlsxBytes(sh) {
  const enc = new TextEncoder(), cols = sh.cols, rows = sh.rows;
  const cell = (r, c, v, k, bold) => {
    if (v == null || v === '') return '';
    const ref = xlCol(c) + r;
    if (k === 'm' || k === 'i') { const x = Number(v); return Number.isFinite(x) ? '<c r="' + ref + '" s="' + (k === 'm' ? (bold ? 5 : 2) : (bold ? 4 : 0)) + '"><v>' + x + '</v></c>' : ''; }
    if (k === 'd') { const x = xlDate(v); if (x != null) return '<c r="' + ref + '" s="3"><v>' + x + '</v></c>'; }
    return '<c r="' + ref + '" s="' + (bold ? 4 : 0) + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>';
  };
  const wid = cols.map((c, i) => { let m = String(c.h == null ? '' : c.h).length + 3; for (const r of rows) { const v = r[i], l = v == null ? 0 : (c.k === 'm' || c.k === 'd' ? 12 : String(v).length); if (l + 2 > m) m = l + 2; } return Math.min(Math.max(m, 9), 50); });
  let sd = '<row r="1">' + cols.map((c, i) => '<c r="' + xlCol(i) + '1" s="1" t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(c.h == null ? '' : c.h) + '</t></is></c>').join('') + '</row>';
  rows.forEach((r, ri) => { sd += '<row r="' + (ri + 2) + '">' + cols.map((c, i) => cell(ri + 2, i, r[i], c.k, false)).join('') + '</row>'; });
  if (sh.total) sd += '<row r="' + (rows.length + 2) + '">' + cols.map((c, i) => cell(rows.length + 2, i, sh.total[i], c.k, true)).join('') + '</row>';
  const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const sheet = X + '<worksheet ' + NS + '><sheetViews><sheetView workbookViewId="0"' + (sh.rtl ? ' rightToLeft="1"' : '') + '><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>'
    + wid.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols><sheetData>' + sd + '</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>';
  const styles = X + '<styleSheet ' + NS + '><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts>'
    + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
    + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE9EEFC"/><bgColor indexed="64"/></patternFill></fill></fills>'
    + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + '<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
    + '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
    + '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
    + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
    + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
    + '<xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/></cellXfs>'
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  const files = [
    ['[Content_Types].xml', X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
    ['_rels/.rels', X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', X + '<workbook ' + NS + ' xmlns:r="' + REL + '"><sheets><sheet name="' + xmlEsc(xlSheetName(sh.name)) + '" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + REL + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + REL + '/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml', styles],
    ['xl/worksheets/sheet1.xml', sheet]
  ];
  return zipStore(files.map(([name, text]) => ({ name, data: enc.encode(text) })));
}
function revenueDays(clients, year, month) {   // every day of the month, zero days included
  const n = daysInMonth(year, month), key = year + '-' + p2(month), rows = [];
  for (let d = 1; d <= n; d++) rows.push({ date: key + '-' + p2(d), count: 0, total: 0 });
  for (const x of paymentsFlat(clients)) if (x.date.slice(0, 7) === key) { const r = rows[Number(x.date.slice(8, 10)) - 1]; if (r) { r.count++; r.total = round2(r.total + x.amount); } }
  return rows;
}
function revenueMonths(clients, year) {        // the 12 months of a year
  const rows = []; for (let m = 1; m <= 12; m++) rows.push({ month: year + '-' + p2(m), count: 0, total: 0 });
  for (const x of paymentsFlat(clients)) if (x.date.slice(0, 4) === String(year)) { const r = rows[Number(x.date.slice(5, 7)) - 1]; if (r) { r.count++; r.total = round2(r.total + x.amount); } }
  return rows;
}
function revenueYears(clients, thisYear) { let min = thisYear; for (const x of paymentsFlat(clients)) min = Math.min(min, Number(x.date.slice(0, 4)) || thisYear); const out = []; for (let y = thisYear; y >= min; y--) out.push(y); return out; }



/* ---------- translations ---------- */
const L = {
ar: {
  fld_email:'الإيميل (اختياري، للتذكير الأوتوماتيكي)', err_email:'الإيميل ما صحيحش.', s_mail_sec:'التذكير بالإيميل', s_email_rem:'صيفط تذكير أوتوماتيكي بالإيميل للمشتركين اللي عندهم إيميل', s_digest:'صيفط ليا كل صباح ملخص (اللي غادي يسالي، الباقي)', s_mail_help:'كيتصيفطو أوتوماتيكيا كل صباح. الواتساب باقي كاين بالزر ديال كل مشترك.', acc_trial:'التجربة المجانية: بقاو {n} يوم.', acc_trial_over:'سالات التجربة المجانية. الداتا ديالك باقا كتبان وتقدر تحملها. تواصل معنا باش تكمل.', acc_unpaid:'الاشتراك ديالك ف Karni سالا. الداتا ديالك باقا كتبان وتقدر تحملها. تواصل معنا باش تجددو.', adm_open:'لوحة الإدارة',
  tagline:'الكناش ديالك، فالتيليفون', settings:'الإعدادات', otherLang:'Français', loading:'جاري التحميل...',
  localBanner:'الداتا كتتحفظ غير فهاد المتصفح. دير Backup من الإعدادات بين الفينة والأخرى.',
  adm_title:'الإدارة', adm_acc:'الحساب', adm_members:'المشتركين', adm_pays:'الدفوعات', adm_seen:'آخر دخول', adm_status:'الحالة', adm_until:'مؤدي حتى', adm_trial:'تجربة', adm_active:'مفعل', adm_suspended:'موقوف',
  adm_help:'الموقوف: كيشوف الداتا ديالو ولكن ما يقدرش يسجل. كتشوف غير الأرقام، ما كتشوفش الداتا ديال الزبناء.',
  a_login:'دخول', a_signup:'حساب جديد', a_email:'الإيميل', a_pass:'كلمة السر', a_pass_hint:'8 حروف على الأقل', a_biz:'اسم النشاط (قاعة، مدرسة، نادي...)',
  a_login_btn:'دخول', a_signup_btn:'صاوب الحساب', a_forgot:'نسيتي كلمة السر؟', a_back:'رجوع', a_reset_btn:'صيفط ليا الرابط', a_reset_t:'تغيير كلمة السر',
  a_reset_sent:'إلا كان هاد الإيميل مسجل عندنا، غادي توصلك رسالة فيها رابط لتغيير كلمة السر.', a_newpass:'كلمة السر الجديدة', a_newpass_btn:'بدل كلمة السر', a_newpass_t:'كلمة سر جديدة',
  a_logout:'خروج', a_account:'الحساب', a_slogan:'الكناش ديالك، فالتيليفون',
  a_err_creds:'الإيميل ولا كلمة السر غالطين.', a_err_exists:'هاد الإيميل مسجل من قبل. جرب تدخل.', a_err_short:'كلمة السر خاصها 8 حروف على الأقل.', a_err_email:'كتب إيميل صحيح.',
  a_err_net:'ما كاينش الأنترنيت. عاود من بعد.', a_err_conf:'خاصك تأكد الإيميل أولا. شوف الرسالة اللي توصلتي بها.', a_err_rate:'بزاف ديال المحاولات. صبر شوية وعاود.', a_err_gen:'وقع مشكل. عاود.',
  a_check_mail:'صيفطنا ليك رسالة فالإيميل. ضغط على الرابط باش تأكد الحساب، من بعد دخل.', a_retry:'عاود',
  a_suspended:'الحساب ديالك موقوف. تقدر تشوف الداتا ولكن ما تقدرش تسجل. تواصل معنا باش نفعلوه.',
  t_conflict:'الداتا تبدلات من جهاز آخر. حملناها من جديد، عاود العملية.', t_offline:'ما كاينش الأنترنيت: التغيير ما تحفظش.', t_suspended:'الحساب موقوف: التغيير ما تحفظش.',
  syncWarn:'ما قدرناش نوصلو للداتا دابا. اللي كتشوف ممكن ما يكونش آخر نسخة.',
  kpi_total:'المشتركين', kpi_active:'نشيطين', kpi_soon:'قربو يسالو', kpi_expired:'سالا ليهم', kpi_month:'دخل هاد الشهر', kpi_due:'الباقي خاصو يتخلص',
  chart:'المداخيل فآخر 6 شهور',
  rv_cash:'الصندوق', cs_total:'مجموع النهار', cs_expected:'اللي خاص يكون فالصندوق (كاش)', cs_counted:'اللي عدتي فالصندوق', cs_diff:'الفرق', cs_close:'سد الصندوق', cs_reclose:'عاود السد', cs_closed:'الصندوق مسدود', cs_at:'تسد على {t}', cs_changed:'تبدلات من بعد السد: الكاش دابا {a}، وكان {b}.', cs_history:'سجل الإغلاقات', cs_none:'ما كاين حتى دفع فهاد النهار.', cs_hint:'عد الكاش اللي فالصندوق وكتبو، وKarni كيحسب الفرق.', cs_pays:'دفوعات النهار', cs_csv:['التاريخ','رقم الوصل','الاسم','التيليفون','الطريقة','المبلغ','ملغى','سبب الإلغاء'],
  pin_title:'PIN ديال المالك', pin_ask:'دخل PIN باش تكمل.', pin_bad:'PIN غالط.', pin_wait:'بزاف ديال المحاولات. عاود من بعد {s} ثانية.', pin_new:'PIN جديد (4 حتى 6 أرقام)', pin_confirm:'عاود كتبو', pin_cur:'PIN الحالي', pin_set:'حفظ PIN', pin_remove:'حيّد PIN', pin_help:'كيتطلب PIN باش تلغي دفعة، تبدل اشتراك، تمسح الداتا ولا تسترجع Backup.', pin_err_fmt:'PIN خاصو يكون 4 حتى 6 أرقام.', pin_err_match:'الجوج ما بحالهمش.', pin_saved:'تحفظ PIN', pin_removed:'تحيد PIN', pin_off:'ما كاين حتى PIN: أي واحد يقدر يلغي دفعة. زيد PIN باش يبقى غير المالك.',
  rc_title:'وصل', rc_no:'رقم الوصل', rc_date:'التاريخ', rc_client:'الكليان', rc_phone:'التيليفون', rc_plan:'الاشتراك', rc_period:'المدة', rc_amount:'المبلغ المدفوع', rc_method:'طريقة الدفع', rc_left:'الباقي', rc_thanks:'شكرا على ثقتكم', rc_void:'ملغى', rc_png:'تحميل صورة', rc_pdf:'تحميل PDF (للطباعة)', pdf_btn:'PDF / Excel', pdf_tip:'تحميل لائحة المشتركين Excel ولا PDF', pdf_busy:'كنوجد ليك PDF...', pdf_none:'ما كاين والو فهاد الجدول باش يتحمل.', pdf_big:'الجدول كبير بزاف لـ PDF. حمّلو Excel.', pdf_clients:'لائحة المشتركين', pdf_pay:'لائحة الدفوعات', pdf_n:'{n} مشترك', pdf_np:'{n} دفعة', rv_pdf:'تحميل PDF', d_clients_pdf:'تصدير المشتركين (PDF)', d_pay_pdf:'تصدير الدفوعات (PDF)', pk_title:'شكون بغيتي فالتحميل؟', pk_hint:'كلشي معلّم. حيّد العلامة على لي ما بغيتيهش، من بعد اختار Excel ولا PDF.', pk_all:'اختار الكل', pk_none:'حيّد الكل', pk_go_pdf:'تحميل PDF ({n})', pk_go_xlsx:'تحميل Excel ({n})', stmt_xlsx:'كشف الحساب (Excel)', stmt_pdf:'كشف الحساب (PDF)', stmt_title:'كشف حساب - {n}', cl_xlsx:'السجل (Excel)', imp_title:'استيراد المشتركين', imp_file:'{name} - {n} سطر', imp_sheet:'الورقة', imp_hdr:'السطر ديال العناوين', imp_nohdr:'ما كاين حتى عنوان', imp_hdr_edit:'بدّل سطر العناوين', imp_cols:'اختار العمود ديال كل معلومة', imp_none:'- ما كاين -', imp_f_name:'الاسم', imp_f_name2:'الاسم (جزء تاني)', imp_f_phone:'التيليفون', imp_f_plan:'الخطة', imp_f_price:'الثمن', imp_f_start:'تاريخ البداية', imp_f_end:'تاريخ النهاية', imp_f_paid:'المدفوع', imp_f_note:'ملاحظة', imp_sum:'{ok} غادي يتزادو · {skip} غادي يتخطاو', imp_none_ok:'ما كاين حتى سطر صالح للاستيراد.', imp_skip_h:'السطور اللي غادي يتخطاو', imp_line:'سطر {n}', imp_more:'و {n} أخرى...', imp_r_name:'بلا اسم', imp_r_phone:'تيليفون ناقص ولا غالط', imp_r_dup:'تيليفون كاين ديجا', imp_r_date:'تاريخ غالط', imp_r_price:'ثمن ولا مبلغ غالط', imp_w_paid:'ما لقينا عمود «المدفوع» - المشتركين غادي يتسجلو بلا خلاص (غير مخلصين). تقدر تسجل الدفوعات من بعد.', imp_w_dates:'ما لقينا تواريخ - كل مشترك غادي يبدا من اليوم لمدة 30 يوم.', imp_w_end:'ما كاينش تاريخ النهاية - كنحسبو 30 يوم من البداية.', imp_w_start:'ما كاينش تاريخ البداية - كنحسبو 30 يوم قبل النهاية.', imp_w_cap:'الملف كبير: غادي نستورد غير أول {n} سطر.', imp_need:'اختار عمود الاسم وعمود التيليفون (عمودين مختلفين) باش تكمل.', imp_go:'استيراد {n} مشترك', imp_import:'استيراد', imp_reading:'كنقراو الملف...', imp_e_ole:'هاد الملف Excel قديم (.xls) ولا عندو كلمة سر. حلو فـ Excel، دير «حفظ باسم» ← Excel (.xlsx) ولا CSV، وعاود جرب.', imp_e_bad:'ما قدرناش نقراو هاد الملف. تأكد أنو Excel (.xlsx) ولا CSV وماشي تالف.', imp_e_big:'الملف كبير بزاف (أكثر من 15 MB).', imp_e_nobrowser:'هاد المتصفح ما كيقراش ملفات Excel. حدّث Chrome ولا حفظ الملف بصيغة CSV.', imp_e_empty:'الملف خاوي.', g_title:'المجموعات', g_fld_ph:'اكتب سمية المجموعة', g_create:'رتب المشتركين فمجموعات', g_manage:'تسيير المجموعات', g_add:'مجموعة جديدة', g_ph:'سمية المجموعة', g_name:'اسم المجموعة', g_del:'مسح المجموعة', g_fld:'المجموعة', g_opt_none:'- بلا مجموعة -', g_none:'بلا مجموعة', g_all:'كلشي', g_empty:'ما كاين حتى مشترك',
  g_help:'كل مشترك كيكون فمجموعة وحدة. غير سمي المجموعات بلي بغيتي، وكل وحدة غادي يكون عندها اللائحة ديالها.', g_err_empty:'سمية المجموعة ما يمكنش تكون خاوية.', g_err_dup:'كاينة مجموعة بهاد السمية.', g_c_del:'غادي نمسحو المجموعة «{n}». المشتركين ديالها كيبقاو، ولكن كيولو بلا مجموعة.',
  imp_f_group:'المجموعة', imp_g_new:'غادي تتصاوب {n} مجموعة جديدة من الملف.', imp_g_to:'المشتركين غادي يتزادو فمجموعة: {g}.',
  cl_pdf:'السجل (PDF)', s_phone:'تيليفون النشاط (كيبان فالوصل)', s_addr:'العنوان (اختياري)', s_logo:'اللوغو (اختياري)', s_logo_rm:'حيّد اللوغو', logo_bad:'ما قدرناش نقراو هاد الصورة. جرب وحدة أخرى.', s_rcnote:'جملة فآخر الوصل (اختياري)', s_msgs:'رسائل الواتساب', s_msgs_help:'بدل النص كيف بغيتي. ضغط على الأزرار الصغيرة باش تزيد الاسم ولا التاريخ، وكيتعوضو أوتوماتيكيا. اسم النشاط كيتزاد فآخر الرسالة، وإلا بغيتي تحطو فبلاصة أخرى زيد زر اسم النشاط.', s_msg_reset:'رجّع الافتراضي', s_msg_prev:'مثال', mv_name:'الاسم', mv_date:'نهار النهاية', mv_days:'الأيام', mv_amount:'الباقي', mv_biz:'اسم النشاط', rc_wa:'إرسال بواتساب', rc_copy:'نسخ النص', rc_btn:'وصل', rc_img_hint:'طول الضغط على الصورة باش تحفظها.',
  rm_title:'تذكير جماعي', rm_none:'ما كاين حتى واحد فهاد اللائحة.', rm_sent:'تصيفط {d}', rm_hint:'كل ضغطة كتفتح واتساب بميساج واجد. صيفطو وكمل مع اللي من بعدو.',
  wa_due:'السلام عليكم {name}، باقي عليك {x} فالاشتراك ديالك. مرحبا بك لتسوية الوضعية، شكرا.',
  tab_clients:'المشتركين', tab_rev:'المداخيل', rv_daily:'يومي', rv_monthly:'شهري', rv_today:'دخل اليوم', rv_month_total:'مجموع الشهر', rv_year_total:'مجموع السنة', rv_count:'عدد الدفوعات', rv_best:'أحسن شهر', rv_month:'الشهر', rv_year:'السنة', rv_date:'التاريخ', rv_total:'المجموع', rv_dl:'تحميل Excel', rv_none:'ما كاين حتى دفع فهاد الفترة.', rv_chart:'المداخيل فهاد الفترة', rv_csv_d:['التاريخ','عدد الدفوعات','المجموع'], rv_csv_m:['الشهر','عدد الدفوعات','المجموع'],
  v_list:'لائحة', v_table:'جدول', th_note:'ملاحظة', note_ph:'', th_name:'الاسم', th_paid:'الدفع', sum_paid:'خالصين', sum_unpaid:'ما خالصينش',
  f_all:'الكل', f_active:'نشيطين', f_soon:'قربو يسالو', f_expired:'سالا ليهم', f_due:'عندهم الباقي', f_arch:'الأرشيف',
  search:'قلب بالاسم ولا التيليفون', add:'+ مشترك جديد',
  empty_t:'باقي ما زدتي حتى مشترك', empty_p:'زيد أول مشترك، ولا استورد اللائحة ديالك من Excel، ولا جرب بداتا تجريبية.',
  empty_f:'ما كاين حتى مشترك فهاد الفلتر.',
  st_active:'نشيط', st_expiring:'قريب يسالي', st_expired:'سالا', st_noplan:'بلا اشتراك', st_archived:'مؤرشف',
  pay_paid:'خالص', pay_partial:'باقي {x}', pay_unpaid:'ما خلصش', due:'الباقي {x}',
  dl_n:'بقاو ليه {n} يوم', dl_1:'بقا ليه نهار واحد', dl_0:'كيسالي اليوم', dl_x:'سالا من {n} يوم', dl_x1:'سالا البارح', until:'حتى {d}',
  a_pay:'تسجيل دفع', a_renew:'تجديد', a_wa:'واتساب', a_details:'التفاصيل',
  m_new:'مشترك جديد', m_edit:'تعديل المشترك', m_pay:'تسجيل دفع', m_renew:'تجديد الاشتراك', m_period:'تعديل الاشتراك', m_void:'إلغاء دفع', m_settings:'الإعدادات', m_confirm:'تأكيد',
  fld_name:'الاسم الكامل', fld_phone:'التيليفون (06... ولا +33...)', fld_plan:'الخطة', fld_planname:'سمية الخطة', fld_custom:'خطة مخصصة', fld_price:'الثمن', fld_dur:'المدة', u_days:'أيام', u_months:'شهور', fld_start:'تاريخ البداية', fld_end:'تاريخ النهاية', fld_paid:'شحال خلص دابا', fld_method:'طريقة الدفع', mt_cash:'كاش', mt_transfer:'تحويل', mt_other:'أخرى', fld_amount:'المبلغ', fld_date:'التاريخ', fld_reason:'سبب الإلغاء (ضروري)', fld_apply:'على أي اشتراك', fld_note:'ملاحظة',
  save:'حفظ', cancel:'إلغاء', close:'إغلاق', yes:'نعم، كمل', add_plan:'+ خطة', remove:'حيّد',
  err_name:'كتب الاسم.', err_phone:'رقم التيليفون ما صحيحش. استعمل 06... ولا 07... ولا +الدولة...', err_dup:'هاد الرقم كاين ديجا عند مشترك آخر.', err_price:'الثمن خاصو يكون رقم 0 ولا أكثر.', err_dur:'المدة خاصها تكون رقم صحيح أكبر من 0.', err_date:'التاريخ ما صحيحش.', err_amount:'المبلغ خاصو يكون أكبر من 0.', err_over:'المبلغ كبر من الباقي ({x}).', err_reason:'كتب سبب الإلغاء.', err_range:'تاريخ النهاية خاصو يكون من بعد البداية.', err_paid:'المبلغ المخلص كبر من الثمن.',
  t_saved:'تحفظ', t_paid:'تسجل الدفع', t_renewed:'تجدد الاشتراك', t_voided:'تلغى الدفع', t_archived:'تأرشف المشترك', t_restored:'رجع المشترك', t_fail:'ما تحفظاتش. عاود حاول.', t_copied:'تنسخ', t_file:'تحفظ الملف',
  h_history:'سجل الاشتراكات', h_payments:'الدفوعات', h_none:'ما كاين حتى دفع.', voided:'ملغى', void_btn:'إلغاء', no_balance:'هاد المشترك ما عندو حتى باقي. استعمل «تجديد» لاشتراك جديد.', cur:'الحالي',
  total_paid:'خلص', price_l:'الثمن', balance_l:'الباقي', archive:'أرشفة', restore:'رجوع من الأرشيف', edit:'تعديل', edit_period:'تعديل الاشتراك',
  s_business:'سمية البيزنس', s_currency:'العملة', s_soon:'"قريب يسالي" = بقاو ليه (أيام) أو أقل', s_plans:'الخطط', s_data:'الداتا',
  d_clients:'تصدير المشتركين (Excel)', d_pay:'تصدير الدفوعات (Excel)', d_backup:'Backup كامل (JSON)', d_restore:'استرجاع Backup', d_import:'استيراد من Excel', d_tpl:'نموذج ملف الاستيراد', d_demo:'زيد داتا تجريبية', d_demo_rm:'حيّد الداتا التجريبية', d_wipe:'مسح كلشي',
  d_help:'الاستيراد: ملف Excel (.xlsx) ولا CSV فيه على الأقل الاسم والتيليفون. الباقي (الخطة، الثمن، التواريخ، المدفوع، ملاحظة) اختياري. كنعرفو الأعمدة بوحدنا وتقدر تبدلهم قبل ما تأكد. إلى ما كانتش النهاية كنحسبو 30 يوم.',
  a_del:'حيّد من اللائحة', a_delperm:'حذف نهائي', c_del:'نحيدو {n} من اللائحة؟ غادي يبقى فالأرشيف وتقدر ترجعو.', c_delperm:'نحذفو {n} نهائيا؟ ما غاديش تقدر ترجعو.', t_deleted:'تحذف نهائيا',
  c_wipe:'غادي نمسحو كل المشتركين والدفوعات. ما كاينش رجوع، إلا ما عندكش Backup.', c_restore:'غادي نعوضو الداتا الحالية بـ {n} مشترك من الملف.',
  import_res:'تزادو {ok} مشترك. تخطينا {skip}.', import_hdr:'الملف خاصو يكون فيه على الأقل عمودين: الاسم والتيليفون.', restore_bad:'هاد الملف ماشي Backup ديال Karni.',
  copy:'نسخ', copy_hint:'هاد المتصفح ما خلاناش نحفظو الملف. انسخ المحتوى وحطو فملف بامتداد {ext}.',
  demo:'تجريبي', wa_future:'السلام عليكم {name}، كنذكروك أن الاشتراك ديالك غادي يسالي نهار {d}. مرحبا بك لتجديد الاشتراك.', wa_past:'السلام عليكم {name}، الاشتراك ديالك سالا نهار {d}. مرحبا بك لتجديد الاشتراك.',
  months:['يناير','فبراير','مارس','أبريل','ماي','يونيو','يوليوز','غشت','شتنبر','أكتوبر','نونبر','دجنبر'],
  csvh:['الاسم','التيليفون','الخطة','البداية','النهاية','الحالة','الأيام الباقية','الثمن','المخلص','الباقي','ملاحظة'], csvp:['الاسم','التيليفون','التاريخ','المبلغ','الطريقة','الخطة','ملغى','سبب الإلغاء']
},
fr: {
  fld_email:'E-mail (facultatif, pour les rappels automatiques)', err_email:'Adresse e-mail invalide.', s_mail_sec:'Rappels par e-mail', s_email_rem:'Envoyer un rappel automatique par e-mail aux abonnés qui ont une adresse', s_digest:'Me envoyer chaque matin un résumé (expirations, soldes dus)', s_mail_help:'Envoyés automatiquement chaque matin. WhatsApp reste disponible avec le bouton de chaque abonné.', acc_trial:'Essai gratuit : il reste {n} jour(s).', acc_trial_over:'Votre essai gratuit est terminé. Vos données restent visibles et exportables. Contactez-nous pour continuer.', acc_unpaid:'Votre abonnement Karni est arrivé à échéance. Vos données restent visibles et exportables. Contactez-nous pour le renouveler.', adm_open:'Espace admin',
  tagline:'Votre carnet, sur votre téléphone', settings:'Réglages', otherLang:'العربية', loading:'Chargement...',
  localBanner:'Vos données sont enregistrées uniquement dans ce navigateur. Faites une sauvegarde depuis les réglages de temps en temps.',
  adm_title:'Administration', adm_acc:'Compte', adm_members:'Abonnés', adm_pays:'Paiements', adm_seen:'Dernière visite', adm_status:'Statut', adm_until:'Payé jusqu’au', adm_trial:'Essai', adm_active:'Actif', adm_suspended:'Suspendu',
  adm_help:'Suspendu : voit ses données mais ne peut plus enregistrer. Vous ne voyez que des chiffres, pas les données des clients.',
  a_login:'Connexion', a_signup:'Nouveau compte', a_email:'E-mail', a_pass:'Mot de passe', a_pass_hint:'8 caractères minimum', a_biz:'Nom de l’activité (salle, école, club...)',
  a_login_btn:'Se connecter', a_signup_btn:'Créer le compte', a_forgot:'Mot de passe oublié ?', a_back:'Retour', a_reset_btn:'Envoyer le lien', a_reset_t:'Changer le mot de passe',
  a_reset_sent:'Si cet e-mail existe chez nous, vous allez recevoir un message avec un lien pour changer le mot de passe.', a_newpass:'Nouveau mot de passe', a_newpass_btn:'Changer le mot de passe', a_newpass_t:'Nouveau mot de passe',
  a_logout:'Se déconnecter', a_account:'Compte', a_slogan:'Votre carnet, sur votre téléphone',
  a_err_creds:'E-mail ou mot de passe incorrect.', a_err_exists:'Cet e-mail est déjà inscrit. Essayez de vous connecter.', a_err_short:'Le mot de passe doit avoir au moins 8 caractères.', a_err_email:'Saisissez un e-mail valide.',
  a_err_net:'Pas de connexion internet. Réessayez plus tard.', a_err_conf:'Confirmez d’abord votre e-mail. Regardez le message reçu.', a_err_rate:'Trop de tentatives. Patientez un peu.', a_err_gen:'Une erreur est survenue. Réessayez.',
  a_check_mail:'Nous vous avons envoyé un e-mail. Cliquez sur le lien pour confirmer le compte, puis connectez-vous.', a_retry:'Réessayer',
  a_suspended:'Votre compte est suspendu. Vous pouvez consulter les données mais pas enregistrer. Contactez-nous pour le réactiver.',
  t_conflict:'Les données ont changé sur un autre appareil. Rechargées, refaites l’opération.', t_offline:'Pas de connexion : la modification n’a pas été enregistrée.', t_suspended:'Compte suspendu : modification non enregistrée.',
  syncWarn:'Impossible de joindre les données pour le moment. Ce que vous voyez n’est peut-être pas à jour.',
  kpi_total:'Abonnés', kpi_active:'Actifs', kpi_soon:'Bientôt expirés', kpi_expired:'Expirés', kpi_month:'Encaissé ce mois', kpi_due:'Reste à encaisser',
  chart:'Encaissements des 6 derniers mois',
  rv_cash:'Caisse', cs_total:'Total du jour', cs_expected:'Espèces attendues en caisse', cs_counted:'Espèces comptées', cs_diff:'Écart', cs_close:'Clôturer la caisse', cs_reclose:'Clôturer à nouveau', cs_closed:'Caisse clôturée', cs_at:'Clôturée à {t}', cs_changed:'Modifié après clôture : espèces {a}, elles étaient {b}.', cs_history:'Historique des clôtures', cs_none:'Aucun paiement ce jour.', cs_hint:'Comptez les espèces en caisse et saisissez-les, Karni calcule l’écart.', cs_pays:'Paiements du jour', cs_csv:['Date','N° du reçu','Nom','Téléphone','Mode','Montant','Annulé','Motif'],
  pin_title:'Code PIN du propriétaire', pin_ask:'Saisissez le PIN pour continuer.', pin_bad:'PIN incorrect.', pin_wait:'Trop d’essais. Réessayez dans {s} s.', pin_new:'Nouveau PIN (4 à 6 chiffres)', pin_confirm:'Confirmer', pin_cur:'PIN actuel', pin_set:'Enregistrer le PIN', pin_remove:'Supprimer le PIN', pin_help:'Demandé pour annuler un paiement, modifier un abonnement, tout effacer ou restaurer une sauvegarde.', pin_err_fmt:'Le PIN doit avoir 4 à 6 chiffres.', pin_err_match:'Les deux ne correspondent pas.', pin_saved:'PIN enregistré', pin_removed:'PIN supprimé', pin_off:'Pas de PIN : tout le monde peut annuler un paiement. Ajoutez un PIN pour le réserver au propriétaire.',
  rc_title:'Reçu', rc_no:'N° du reçu', rc_date:'Date', rc_client:'Client', rc_phone:'Téléphone', rc_plan:'Abonnement', rc_period:'Période', rc_amount:'Montant payé', rc_method:'Mode de paiement', rc_left:'Reste à payer', rc_thanks:'Merci de votre confiance', rc_void:'ANNULÉ', rc_png:'Télécharger l’image', rc_pdf:'Télécharger le PDF (impression)', pdf_btn:'PDF / Excel', pdf_tip:'Télécharger la liste des abonnés en Excel ou PDF', pdf_busy:'Création du PDF...', pdf_none:'Rien à exporter dans ce tableau.', pdf_big:'Tableau trop long pour un PDF. Téléchargez-le en Excel.', pdf_clients:'Liste des abonnés', pdf_pay:'Liste des paiements', pdf_n:'{n} abonné(s)', pdf_np:'{n} paiement(s)', rv_pdf:'Télécharger PDF', d_clients_pdf:'Exporter les abonnés (PDF)', d_pay_pdf:'Exporter les paiements (PDF)', pk_title:'Télécharger : qui inclure ?', pk_hint:'Tout est coché. Décochez ceux que vous ne voulez pas, puis choisissez Excel ou PDF.', pk_all:'Tout cocher', pk_none:'Tout décocher', pk_go_pdf:'PDF ({n})', pk_go_xlsx:'Excel ({n})', stmt_xlsx:'Relevé (Excel)', stmt_pdf:'Relevé (PDF)', stmt_title:'Relevé de compte - {n}', cl_xlsx:'Historique (Excel)', imp_title:'Importer des abonnés', imp_file:'{name} - {n} lignes', imp_sheet:'Feuille', imp_hdr:'Ligne des en-têtes', imp_nohdr:'Pas d’en-têtes', imp_hdr_edit:'Changer la ligne des en-têtes', imp_cols:'Choisissez la colonne de chaque information', imp_none:'- aucune -', imp_f_name:'Nom', imp_f_name2:'Nom (2e partie)', imp_f_phone:'Téléphone', imp_f_plan:'Formule', imp_f_price:'Prix', imp_f_start:'Date de début', imp_f_end:'Date de fin', imp_f_paid:'Payé', imp_f_note:'Note', imp_sum:'{ok} seront ajoutés · {skip} ignorés', imp_none_ok:'Aucune ligne valide à importer.', imp_skip_h:'Lignes ignorées', imp_line:'ligne {n}', imp_more:'et {n} autres...', imp_r_name:'nom manquant', imp_r_phone:'téléphone manquant ou invalide', imp_r_dup:'téléphone déjà présent', imp_r_date:'date invalide', imp_r_price:'prix ou montant invalide', imp_w_paid:'Aucune colonne « payé » : les abonnés seront ajoutés sans paiement (impayés). Vous pourrez enregistrer les paiements ensuite.', imp_w_dates:'Aucune date trouvée : chaque abonnement commencera aujourd’hui pour 30 jours.', imp_w_end:'Pas de date de fin : 30 jours à partir du début.', imp_w_start:'Pas de date de début : 30 jours avant la fin.', imp_w_cap:'Fichier volumineux : seules les {n} premières lignes seront importées.', imp_need:'Choisissez une colonne pour le nom et une autre pour le téléphone afin de continuer.', imp_go:'Importer {n} abonnés', imp_import:'Importer', imp_reading:'Lecture du fichier...', imp_e_ole:'Ce fichier est un ancien Excel (.xls) ou protégé par un mot de passe. Ouvrez-le dans Excel, faites « Enregistrer sous » → Classeur Excel (.xlsx) ou CSV, puis réessayez.', imp_e_bad:'Impossible de lire ce fichier. Vérifiez qu’il s’agit d’un Excel (.xlsx) ou d’un CSV intact.', imp_e_big:'Fichier trop volumineux (plus de 15 Mo).', imp_e_nobrowser:'Ce navigateur ne sait pas lire les fichiers Excel. Mettez Chrome à jour ou enregistrez le fichier en CSV.', imp_e_empty:'Le fichier est vide.', g_title:'Groupes', g_fld_ph:'Nom du groupe', g_create:'Classer les abonnés en groupes', g_manage:'Gérer les groupes', g_add:'Nouveau groupe', g_ph:'Nom du groupe', g_name:'Nom du groupe', g_del:'Supprimer le groupe', g_fld:'Groupe', g_opt_none:'- Sans groupe -', g_none:'Sans groupe', g_all:'Tous', g_empty:'Aucun abonné',
  g_help:'Chaque abonné est dans un seul groupe. Donnez les noms que vous voulez : chaque groupe a sa propre liste.', g_err_empty:'Le nom du groupe ne peut pas être vide.', g_err_dup:'Un groupe porte déjà ce nom.', g_c_del:'Le groupe « {n} » sera supprimé. Ses abonnés restent, mais sans groupe.',
  imp_f_group:'Groupe', imp_g_new:'{n} nouveau(x) groupe(s) seront créés à partir du fichier.', imp_g_to:'Les abonnés seront ajoutés au groupe : {g}.',
  cl_pdf:'Historique (PDF)', s_phone:'Téléphone de l’activité (affiché sur le reçu)', s_addr:'Adresse (facultatif)', s_logo:'Logo (facultatif)', s_logo_rm:'Retirer le logo', logo_bad:'Impossible de lire cette image. Essayez-en une autre.', s_rcnote:'Phrase en bas du reçu (facultatif)', s_msgs:'Messages WhatsApp', s_msgs_help:'Modifiez le texte comme vous voulez. Les boutons ajoutent le nom, la date, etc., remplacés automatiquement. Le nom de l’activité est ajouté à la fin ; pour le placer ailleurs, utilisez le bouton Activité.', s_msg_reset:'Rétablir par défaut', s_msg_prev:'Aperçu', mv_name:'Nom', mv_date:'Date de fin', mv_days:'Jours', mv_amount:'Reste', mv_biz:'Activité', rc_wa:'Envoyer par WhatsApp', rc_copy:'Copier le texte', rc_btn:'Reçu', rc_img_hint:'Appui long sur l’image pour l’enregistrer.',
  rm_title:'Rappels', rm_none:'Personne dans cette liste.', rm_sent:'Envoyé {d}', rm_hint:'Chaque clic ouvre WhatsApp avec un message prêt. Envoyez-le puis passez au suivant.',
  wa_due:'Bonjour {name}, il vous reste {x} à régler pour votre abonnement. Merci de passer le régler.',
  tab_clients:'Abonnés', tab_rev:'Revenus', rv_daily:'Quotidien', rv_monthly:'Mensuel', rv_today:'Encaissé aujourd’hui', rv_month_total:'Total du mois', rv_year_total:'Total de l’année', rv_count:'Nombre de paiements', rv_best:'Meilleur mois', rv_month:'Mois', rv_year:'Année', rv_date:'Date', rv_total:'Total', rv_dl:'Télécharger Excel', rv_none:'Aucun paiement sur cette période.', rv_chart:'Encaissements de la période', rv_csv_d:['Date','Nombre de paiements','Total'], rv_csv_m:['Mois','Nombre de paiements','Total'],
  v_list:'Liste', v_table:'Tableau', th_note:'Note', note_ph:'', th_name:'Nom', th_paid:'Paiement', sum_paid:'Payés', sum_unpaid:'Non payés',
  f_all:'Tous', f_active:'Actifs', f_soon:'Bientôt expirés', f_expired:'Expirés', f_due:'Solde dû', f_arch:'Archivés',
  search:'Rechercher par nom ou téléphone', add:'+ Nouvel abonné',
  empty_t:'Aucun abonné pour l’instant', empty_p:'Ajoutez un premier abonné, importez votre liste Excel, ou essayez avec des données de démonstration.',
  empty_f:'Aucun abonné dans ce filtre.',
  st_active:'Actif', st_expiring:'Bientôt', st_expired:'Expiré', st_noplan:'Sans abonnement', st_archived:'Archivé',
  pay_paid:'Payé', pay_partial:'Reste {x}', pay_unpaid:'Non payé', due:'Reste {x}',
  dl_n:'{n} jours restants', dl_1:'1 jour restant', dl_0:'Expire aujourd’hui', dl_x:'Expiré depuis {n} jours', dl_x1:'Expiré hier', until:'Jusqu’au {d}',
  a_pay:'Paiement', a_renew:'Renouveler', a_wa:'WhatsApp', a_details:'Détails',
  m_new:'Nouvel abonné', m_edit:'Modifier l’abonné', m_pay:'Enregistrer un paiement', m_renew:'Renouveler l’abonnement', m_period:'Modifier l’abonnement', m_void:'Annuler un paiement', m_settings:'Réglages', m_confirm:'Confirmation',
  fld_name:'Nom complet', fld_phone:'Téléphone (06... ou +33...)', fld_plan:'Formule', fld_planname:'Nom de la formule', fld_custom:'Formule personnalisée', fld_price:'Prix', fld_dur:'Durée', u_days:'jours', u_months:'mois', fld_start:'Date de début', fld_end:'Date de fin', fld_paid:'Payé maintenant', fld_method:'Mode de paiement', mt_cash:'Espèces', mt_transfer:'Virement', mt_other:'Autre', fld_amount:'Montant', fld_date:'Date', fld_reason:'Motif d’annulation (obligatoire)', fld_apply:'Pour quel abonnement', fld_note:'Note',
  save:'Enregistrer', cancel:'Annuler', close:'Fermer', yes:'Oui, continuer', add_plan:'+ Formule', remove:'Retirer',
  err_name:'Saisissez le nom.', err_phone:'Numéro invalide. Utilisez 06... ou 07..., ou +indicatif...', err_dup:'Ce numéro existe déjà chez un autre abonné.', err_price:'Le prix doit être un nombre supérieur ou égal à 0.', err_dur:'La durée doit être un entier supérieur à 0.', err_date:'Date invalide.', err_amount:'Le montant doit être supérieur à 0.', err_over:'Le montant dépasse le reste à payer ({x}).', err_reason:'Indiquez le motif d’annulation.', err_range:'La date de fin doit être après le début.', err_paid:'Le montant payé dépasse le prix.',
  t_saved:'Enregistré', t_paid:'Paiement enregistré', t_renewed:'Abonnement renouvelé', t_voided:'Paiement annulé', t_archived:'Abonné archivé', t_restored:'Abonné restauré', t_fail:'Échec de l’enregistrement. Réessayez.', t_copied:'Copié', t_file:'Fichier enregistré',
  h_history:'Historique des abonnements', h_payments:'Paiements', h_none:'Aucun paiement.', voided:'Annulé', void_btn:'Annuler', no_balance:'Cet abonné n’a aucun solde. Utilisez « Renouveler » pour un nouvel abonnement.', cur:'En cours',
  total_paid:'Payé', price_l:'Prix', balance_l:'Reste', archive:'Archiver', restore:'Restaurer', edit:'Modifier', edit_period:'Modifier l’abonnement',
  s_business:'Nom de l’activité', s_currency:'Devise', s_soon:'« Bientôt expiré » = il reste (jours) ou moins', s_plans:'Formules', s_data:'Données',
  d_clients:'Exporter les abonnés (Excel)', d_pay:'Exporter les paiements (Excel)', d_backup:'Sauvegarde complète (JSON)', d_restore:'Restaurer une sauvegarde', d_import:'Importer depuis Excel', d_tpl:'Modèle de fichier d’import', d_demo:'Ajouter des données de démo', d_demo_rm:'Retirer les données de démo', d_wipe:'Tout effacer',
  d_help:'Import : fichier Excel (.xlsx) ou CSV avec au minimum le nom et le téléphone. Le reste (formule, prix, dates, payé, note) est facultatif. Les colonnes sont reconnues automatiquement et vous pouvez les modifier avant de valider. Sans date de fin, on compte 30 jours.',
  a_del:'Retirer de la liste', a_delperm:'Supprimer définitivement', c_del:'Retirer {n} de la liste ? Il restera dans les archives et vous pourrez le restaurer.', c_delperm:'Supprimer {n} définitivement ? Impossible de revenir en arrière.', t_deleted:'Supprimé définitivement',
  c_wipe:'Tous les abonnés et paiements seront effacés. Impossible d’annuler sans sauvegarde.', c_restore:'Les données actuelles seront remplacées par {n} abonnés du fichier.',
  import_res:'{ok} abonnés ajoutés. {skip} ignorés.', import_hdr:'Le fichier doit avoir au moins deux colonnes : nom et téléphone.', restore_bad:'Ce fichier n’est pas une sauvegarde Karni.',
  copy:'Copier', copy_hint:'Ce navigateur n’a pas permis l’enregistrement du fichier. Copiez le contenu dans un fichier {ext}.',
  demo:'Démo', wa_future:'Bonjour {name}, nous vous rappelons que votre abonnement expire le {d}. Merci de penser à le renouveler.', wa_past:'Bonjour {name}, votre abonnement a expiré le {d}. Pensez à le renouveler.',
  months:['janv.','févr.','mars','avr.','mai','juin','juil.','août','sept.','oct.','nov.','déc.'],
  csvh:['Nom','Téléphone','Formule','Début','Fin','Statut','Jours restants','Prix','Payé','Reste','Note'], csvp:['Nom','Téléphone','Date','Montant','Mode','Formule','Annulé','Motif']
}};

/* ---------- state ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let lang = 'fr';
try { const l = localStorage.getItem('karni.lang'); if (l === 'fr' || l === 'ar') lang = l; } catch (e) {}
try { const q = new URLSearchParams(location.search).get('lang'); if (q === 'fr' || q === 'ar') { lang = q; localStorage.setItem('karni.lang', q); } } catch (e) {}
const defaultSettings = () => { const ar = lang === 'ar'; return { business: '', currency: 'MAD', soonDays: 7, lang, plans: [
  { id: 'p1', name: ar ? 'شهري' : 'Mensuel', price: 200, value: 1, unit: 'months' },
  { id: 'p2', name: ar ? '3 أشهر' : '3 mois', price: 500, value: 3, unit: 'months' },
  { id: 'p3', name: ar ? 'سنوي' : 'Annuel', price: 1800, value: 12, unit: 'months' }] }; };
const S = { clients: [], settings: defaultSettings(), loaded: false, syncWarn: false };
const ui = { filter: 'all', q: '', onYes: null, view: 'list', page: 'clients', rvView: 'daily', rvYear: 0, rvMon: 0, rmTab: 'soon', rc: null, cashDate: '', reclose: false, pinAction: null, pinFails: 0, pinLock: 0 };
try { if (localStorage.getItem('karni.view') === 'table') ui.view = 'table'; } catch (e) {}
const t = (k, v) => { let s = (L[lang][k] != null ? L[lang][k] : (L.fr[k] != null ? L.fr[k] : k)); if (typeof s !== 'string') return s; return s.replace(/\{(\w+)\}/g, (m, a) => (v && v[a] != null ? v[a] : m)); };
const today = () => todayISO();
const fmt = n => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);
const money = n => fmt(n) + ' ' + esc(S.settings.currency || 'MAD');
const fmtDate = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '';
const ph = p => '<bdi dir="ltr">' + esc(p) + '</bdi>';
const arw = () => (lang === 'ar' ? '←' : '→');   // arrows point the way the text reads

/* ---------- storage: the Karni server (one row per client, subscription and payment) ---------- */
const Store = { mode: 'api', pending: 0, chain: Promise.resolve(),
  enqueue(fn) { const run = this.chain.then(fn, fn); this.chain = run.catch(() => {}); return run; } };
const Acc = { email: '', isAdmin: false, canWrite: true, reason: 'ok', trialDaysLeft: null, paidUntil: null, version: -1 };
class ApiError extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
async function api(method, url, body) {
  let r;
  try {
    r = await fetch(url, { method, credentials: 'same-origin', cache: 'no-store',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch (e) { throw new ApiError(0, 'net'); }
  let data = null; try { data = await r.json(); } catch (e) {}
  if (r.status === 401) { location.href = '/login?next=/app'; throw new ApiError(401, 'auth'); }
  if (!r.ok) throw new ApiError(r.status, (data && data.error && data.error.code) || 'http_' + r.status);
  return data;
}
const keepVersion = d => { if (d && typeof d.version === 'number') Acc.version = d.version; return d; };
function apiFail(e) {
  if (e && e.code === 'account_suspended') { Acc.canWrite = false; render(); toast(t('t_suspended'), true); return; }
  if (e && e.code === 'too_many_members') { toast(t('t_fail'), true); return; }
  toast(t(e && e.code === 'net' ? 't_offline' : 't_fail'), true);
}
// Writes run one after the other. If one fails, the screen goes back to what the server holds.
async function write(fn) {
  Store.pending++;
  try { await Store.enqueue(fn); return true; }
  catch (e) { apiFail(e); try { await pull(); } catch (x) {} render(); return false; }
  finally { Store.pending--; }
}
async function saveClient(c) {
  const i = S.clients.findIndex(x => x.id === c.id); if (i >= 0) S.clients[i] = c; else S.clients.push(c);
  render();
  return write(() => api('PUT', '/api/data/members/' + encodeURIComponent(c.id), c).then(keepVersion));
}
async function removeClients(ids, op) {
  if (!ids.length) return true;
  S.clients = S.clients.filter(c => !ids.includes(c.id)); render();
  return write(() => api('POST', '/api/data/members/delete', { ids, op: op || 'delete' }).then(keepVersion));
}
async function saveSettings() {
  try { localStorage.setItem('karni.lang', S.settings.lang); } catch (e) {}
  return write(() => api('PUT', '/api/data/settings', S.settings).then(keepVersion));
}
async function bulkSave(list, op) {
  for (const c of list) { const i = S.clients.findIndex(x => x.id === c.id); if (i >= 0) S.clients[i] = c; else S.clients.push(c); }
  render();
  return write(async () => { for (let k = 0; k < list.length; k += 400) keepVersion(await api('POST', '/api/data/members', { members: list.slice(k, k + 400), op: op || 'bulk' })); });
}
function applyAccount(a) {
  Object.assign(Acc, { email: a.email || '', isAdmin: !!a.isAdmin, canWrite: a.canWrite !== false, reason: a.reason || 'ok', trialDaysLeft: a.trialDaysLeft == null ? null : a.trialDaysLeft, paidUntil: a.paidUntil || null });
}
async function pull() {
  const d = await api('GET', '/api/data');
  S.clients = Array.isArray(d.clients) ? d.clients : [];
  S.settings = Object.assign(defaultSettings(), d.settings || {});
  applyAccount(d.account || {}); keepVersion(d);
  lang = S.settings.lang === 'ar' || S.settings.lang === 'fr' ? S.settings.lang : lang;
  try { localStorage.setItem('karni.lang', lang); } catch (e) {}
}
// Another device saved something: reload, unless a window is open or a save is running.
function watch() {
  let busy = false;
  const tick = async () => {
    if (busy || document.hidden || Store.pending || $('#modal').innerHTML) return;
    busy = true;
    try {
      const v = await api('GET', '/api/data/version');
      const accessChanged = v.canWrite !== Acc.canWrite;
      Acc.canWrite = v.canWrite; Acc.reason = v.reason;
      if (v.version !== Acc.version && !Store.pending) { await pull(); mountShell(); }
      else if (accessChanged || S.syncWarn) { S.syncWarn = false; render(); }
    } catch (e) { /* offline: keep what is on screen */ }
    finally { busy = false; }
  };
  document.addEventListener('visibilitychange', tick); window.addEventListener('focus', tick); setInterval(tick, 60000);
}
async function initStorage() {
  S.loaded = false; mountShell();
  try { await pull(); S.loaded = true; S.syncWarn = false; }
  catch (e) { if (e && e.code === 'auth') return; S.loaded = true; S.syncWarn = true; }
  mountShell(); watch();
}
async function logout() {
  try { await fetch('/api/auth/sign-out', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (e) {}
  location.href = '/login';
}
function accountBanner() {
  if (!Acc.canWrite) return t(Acc.reason === 'trial_over' ? 'acc_trial_over' : Acc.reason === 'unpaid' ? 'acc_unpaid' : 'a_suspended');
  if (Acc.trialDaysLeft != null && Acc.trialDaysLeft <= 7) return t('acc_trial', { n: Acc.trialDaysLeft });
  return '';
}

/* ---------- helpers ---------- */
function toast(msg, bad) { const el = $('#toast'); el.innerHTML = '<span class="' + (bad ? 'bad' : '') + '">' + esc(msg) + '</span>'; clearTimeout(toast.h); toast.h = setTimeout(() => { el.innerHTML = ''; }, 2600); }
function daysText(d) { if (d < 0) return d === -1 ? t('dl_x1') : t('dl_x', { n: -d }); if (d === 0) return t('dl_0'); if (d === 1) return t('dl_1'); return t('dl_n', { n: d }); }
function infoOf(c) { return clientInfo(c, today(), Number(S.settings.soonDays) || 7); }
/* WhatsApp messages: editable templates in the settings, blank = built-in text */
const MSG_KEYS = { soon: 'msgSoon', expired: 'msgExpired', due: 'msgDue' }, MSG_DEF = { soon: 'wa_future', expired: 'wa_past', due: 'wa_due' };
const stripIso = x => String(x || '').replace(/[⁦⁩]/g, '');
const isoPH = x => x.replace(/\{\w+\}/g, m => '⁦' + m + '⁩');          // keeps {name} readable inside Arabic text
const defaultTpl = k => t(MSG_DEF[k]).replace(/\{d\}/g, '{date}').replace(/\{x\}/g, '{amount}');
const fillTpl = (tpl, v) => stripIso(tpl).replace(/\{(\w+)\}/g, (m, a) => (v[a] != null ? v[a] : m));
function buildMsg(kind, vars) {
  const custom = stripIso(S.settings[MSG_KEYS[kind]]).trim(), biz = S.settings.business || '';
  let m = fillTpl(custom || defaultTpl(kind), Object.assign({ business: biz }, vars));
  if (biz && !/\{business\}/.test(custom)) m += '\n- ' + biz;
  return m;
}
function tplVars(c, info) {
  const p = info.period;
  return { name: c.name, date: p ? fmtDate(p.end) : '', days: info.daysLeft == null ? '' : Math.abs(info.daysLeft), amount: fmt(info.balance || 0) + ' ' + (S.settings.currency || 'MAD') };
}
function waMessage(c, info) { return buildMsg(info.daysLeft < 0 ? 'expired' : 'soon', tplVars(c, info)); }
function msgPreview(k, tpl) {
  const biz = (($('#s-biz') || {}).value || S.settings.business || '').trim(), cur = (($('#s-cur') || {}).value || '').trim() || S.settings.currency || 'MAD', neg = k === 'expired';
  let m = fillTpl(tpl, { name: lang === 'ar' ? 'سلمى' : 'Salma', date: fmtDate(addDays(today(), neg ? -2 : 3)), days: neg ? 2 : 3, amount: fmt(250) + ' ' + cur, business: biz });
  if (biz && !/\{business\}/.test(stripIso(tpl))) m += '\n- ' + biz;
  return m;
}
function updatePreview(k) { const ta = $('#s-msg-' + k), el = $('#pv-' + k); if (ta && el) el.textContent = t('s_msg_prev') + ':\n' + msgPreview(k, ta.value); }
function updatePreviews() { ['soon', 'expired', 'due'].forEach(updatePreview); }
const icoTrash = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5"/></svg>';
const icoWa = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 20.5l1.7-5.4A8.4 8.4 0 1 1 21 11.5z"/></svg>';
const icoGear = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';

/* ---------- shell + render ---------- */
function mountShell() {
  document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; document.title = lang === 'ar' ? 'Karni - الكناش ديالك، فالتيليفون' : 'Karni - Votre carnet, sur votre téléphone';
  $('#app').innerHTML = `
  <div class="top"><div class="brand"><svg class="mk" viewBox="0 0 64 64" width="36" height="36" aria-hidden="true"><rect width="64" height="64" rx="16" fill="var(--accent)"/><rect x="19" y="15" width="7.5" height="34" rx="3.75" fill="#fff"/><path d="M26 33L43 17M30 33l14 15" stroke="#fff" stroke-width="7.5" stroke-linecap="round" fill="none"/><circle cx="47" cy="17" r="4.5" fill="#4ADE80"/></svg><span class="wm">Karni</span><span class="tag">${esc(t('tagline'))}</span></div>
    <div class="tools"><button class="btn sm" data-action="lang">${esc(t('otherLang'))}</button><button class="btn sm" data-action="settings" aria-label="${esc(t('settings'))}">${icoGear}<span>${esc(t('settings'))}</span></button></div></div>
  <div id="banner"></div><nav class="tabs" id="tabs" role="tablist"></nav>
  <div id="pgClients"><div class="kpis" id="kpis"></div>
  <div class="bar-tools"><input class="search" id="q" type="search" placeholder="${esc(t('search'))}" aria-label="${esc(t('search'))}" value="${esc(ui.q)}"><div class="seg" id="seg" role="group"></div><button class="btn" data-action="reminders" id="rmBtn"></button><button class="btn" data-action="pdf-clients" title="${esc(t('pdf_tip'))}" aria-label="${esc(t('pdf_tip'))}">${esc(t('pdf_btn'))}</button><button class="btn pri" data-action="add">${esc(t('add'))}</button></div>
  <div id="ghome"></div><div class="chips" id="chips"></div><div class="list" id="list"></div></div>
  <div id="pgRevenue" hidden></div>`;
  render();
}
function render() {
  if (!$('#kpis')) return;
  const td = today(), soon = Number(S.settings.soonDays) || 7;
  const rowsAll = S.clients.map(c => ({ c, i: clientInfo(c, td, soon) }));
  const G = grpList(); if (!G.length || (ui.group && ui.group !== GALL && ui.group !== GNONE && !G.some(g => g.id === ui.group))) ui.group = null;
  const home = G.length > 0 && ui.group == null && !ui.q.trim() && S.loaded;
  const rows = rowsAll.filter(r => inGroup(r.c));
  const live = rows.filter(r => r.i.status !== 'archived');
  const cnt = { all: live.length, active: live.filter(r => r.i.status === 'active' || r.i.status === 'expiring').length, expiring: live.filter(r => r.i.status === 'expiring').length, expired: live.filter(r => r.i.status === 'expired').length, due: live.filter(r => r.i.balance > 0).length, archived: rows.length - live.length };
  const dueSum = round2(live.reduce((s, r) => s + r.i.balance, 0));

  { const ab = accountBanner(); $('#banner').innerHTML = (S.syncWarn ? '<div class="banner">' + esc(t('syncWarn')) + '</div>' : '') + (ab ? '<div class="banner">' + esc(ab) + '</div>' : ''); }
  $('#tabs').innerHTML = [['clients', 'tab_clients'], ['revenue', 'tab_rev']].map(([p, k]) => `<button role="tab" data-action="page" data-p="${p}" aria-selected="${ui.page === p}">${esc(t(k))}</button>`).join('');
  $('#pgClients').hidden = ui.page !== 'clients'; $('#pgRevenue').hidden = ui.page !== 'revenue';
  if (ui.page === 'revenue') { renderRevenue(); return; }
  const tile = (k, v, cls, f, unit) => `<button class="kpi ${cls}" data-action="filter" data-f="${f}"><div class="l">${esc(t(k))}</div><div class="v">${v}${unit ? ' <span class="u">' + esc(S.settings.currency || 'MAD') + '</span>' : ''}</div></button>`;
  $('#kpis').innerHTML = tile('kpi_total', cnt.all, '', 'all') + tile('kpi_active', cnt.active, 'ok', 'active') + tile('kpi_soon', cnt.expiring, 'warn', 'expiring') + tile('kpi_expired', cnt.expired, 'bad', 'expired') + tile('kpi_due', fmt(dueSum), dueSum > 0 ? 'warn' : '', 'due', true);

  // chips
  const chip = (f, k, n) => `<button class="chip" data-action="filter" data-f="${f}" aria-pressed="${ui.filter === f}">${esc(t(k))}<b>${n}</b></button>`;
  $('#chips').innerHTML = chip('all', 'f_all', cnt.all) + chip('active', 'f_active', cnt.active) + chip('expiring', 'f_soon', cnt.expiring) + chip('expired', 'f_expired', cnt.expired) + chip('due', 'f_due', cnt.due) + chip('archived', 'f_arch', cnt.archived);

  $('#pgClients').classList.toggle('ghome', home);
  $('#pgClients').classList.toggle('nodata', S.loaded && !S.clients.length);
  $('#ghome').innerHTML = S.loaded ? (G.length ? groupBarHTML(rowsAll, home) : `<button class='gnew' data-action='groups'>＋ ${esc(t('g_create'))}</button>`) : '';
  $('#seg').innerHTML = ['list', 'table'].map(v => `<button data-action="view" data-v="${v}" aria-pressed="${ui.view === v}">${esc(t('v_' + v))}</button>`).join('');

  const rl = reminderLists(S.clients, td, soon), pend = new Set();
  ['soon', 'expired', 'due'].forEach(k => rl[k].forEach(r => { if (!isReminded(r.c, r.i.period, k)) pend.add(r.c.id); }));
  $('#rmBtn').innerHTML = esc(t('rm_title')) + (pend.size ? ' <span class="cnt">' + pend.size + '</span>' : '');

  // list
  ui.shown = [];
  if (home) { $('#list').innerHTML = ''; return; }
  if (!S.loaded) { $('#list').innerHTML = `<div class="load">${esc(t('loading'))}</div>`; return; }
  if (!S.clients.length) { $('#list').innerHTML = `<div class="empty"><h3>${esc(t('empty_t'))}</h3><p>${esc(t('empty_p'))}</p><div class="acts"><button class="btn pri" data-action="add">${esc(t('add'))}</button><button class="btn" data-action="import">${esc(t('d_import'))}</button><button class="btn" data-action="demo">${esc(t('d_demo'))}</button></div></div>`; return; }
  const q = ui.q.trim().toLowerCase(), qd = q.replace(/\D/g, '');
  let shown = rows.filter(r => {
    const s = r.i.status, f = ui.filter;
    if (f === 'archived') return s === 'archived';
    if (s === 'archived') return false;
    if (f === 'active' && !(s === 'active' || s === 'expiring')) return false;
    if (f === 'expiring' && s !== 'expiring') return false;
    if (f === 'expired' && s !== 'expired') return false;
    if (f === 'due' && !(r.i.balance > 0)) return false;
    if (q && !(r.c.name.toLowerCase().includes(q) || (r.c.note || '').toLowerCase().includes(q) || (qd && r.c.phone.replace(/\D/g, '').includes(qd)))) return false;
    return true;
  });
  shown.sort((a, b) => (a.i.daysLeft == null ? 1e9 : a.i.daysLeft) - (b.i.daysLeft == null ? 1e9 : b.i.daysLeft) || a.c.name.localeCompare(b.c.name));
  ui.shown = shown;
  $('#list').innerHTML = !shown.length ? `<div class="empty">${esc(t('empty_f'))}</div>` : (ui.view === 'table' ? tableHTML(shown) : shown.map(r => rowHTML(r.c, r.i)).join(''));
}
// Compact view: one line per client, only name and paid / not paid. Unpaid first.
const isPaid = i => !!i.period && i.balance === 0;
function tableHTML(shown) {
  const hasPlan = shown.filter(r => r.i.period);
  const paidN = hasPlan.filter(r => isPaid(r.i)).length, unpaidN = hasPlan.length - paidN;
  const rows = hasPlan.slice().sort((a, b) => (isPaid(a.i) - isPaid(b.i)) || a.c.name.localeCompare(b.c.name));
  return `<div class="tbl-sum"><span class="pill ok">${esc(t('sum_paid'))} ${paidN}</span><span class="pill bad">${esc(t('sum_unpaid'))} ${unpaidN}</span></div>
  <div class="tbl-wrap"><table class="tbl"><thead><tr><th>#</th><th>${esc(t('th_name'))}</th><th>${esc(t('th_note'))}</th><th>${esc(t('th_paid'))}</th></tr></thead><tbody>` +
  rows.map((r, k) => `<tr><td class="n">${k + 1}</td><td><button class="lnk" data-action="details" data-id="${esc(r.c.id)}">${esc(r.c.name)}</button>${r.c.demo ? '<span class="demo-tag">' + esc(t('demo')) + '</span>' : ''}</td>
    <td class="note">${esc(r.c.note || '')}</td>
    <td class="s"><div class="cell">${isPaid(r.i) ? `<span class="pill ok">${esc(t('pay_paid'))}</span>` : `<span class="pill bad">${esc(t('pay_unpaid'))}</span>${r.i.status === 'archived' ? '' : `<button class="btn sm" data-action="pay" data-id="${esc(r.c.id)}">${esc(t('a_pay'))}</button>`}`}</div></td></tr>`).join('') + '</tbody></table></div>';
}
function rowHTML(c, i) {
  const p = i.period, st = i.status;
  const stLabel = { active: 'st_active', expiring: 'st_expiring', expired: 'st_expired', noplan: 'st_noplan', archived: 'st_archived' }[st];
  const stCls = { active: 'ok', expiring: 'warn', expired: 'bad' }[st] || '';
  let pills = `<span class="pill ${stCls}">${esc(t(stLabel))}</span>`;
  if (p && st !== 'archived') {
    if (i.payState === 'paid') pills += `<span class="pill ok">${esc(t('pay_paid'))}</span>`;
    else if (i.payState === 'partial') pills += `<span class="pill warn">${t('pay_partial', { x: money(balanceOf(p)) })}</span>`;
    else pills += `<span class="pill bad">${esc(t('pay_unpaid'))}</span>`;
  }
  if (i.balance > 0 && p && i.balance !== balanceOf(p)) pills += `<span class="pill warn">${t('due', { x: money(i.balance) })}</span>`;
  const rmd = p && st !== 'archived' ? reminderDate(c, p) : '';
  if (rmd) pills += `<span class="pill">${esc(t('rm_sent', { d: fmtDate(rmd) }))}</span>`;
  const life = p ? `<div class="life"><div class="meter"><i style="width:${i.pct}%"></i></div><div class="t"><em>${esc(i.daysLeft == null ? '' : daysText(i.daysLeft))}</em><span>${esc(t('until', { d: fmtDate(p.end) }))}</span></div></div>` : '<div class="life"></div>';
  const wa = p && st !== 'archived' ? `<a class="btn sm wa" href="${esc(waLink(c.phone, waMessage(c, i)))}" target="_blank" rel="noopener">${icoWa}${esc(t('a_wa'))}</a>` : '';
  const acts = st === 'archived' ? `<button class="btn sm" data-action="details" data-id="${esc(c.id)}">${esc(t('a_details'))}</button><button class="btn sm" data-action="archive" data-id="${esc(c.id)}">${esc(t('restore'))}</button><button class="btn sm danger" data-action="delperm" data-id="${esc(c.id)}">${esc(t('a_delperm'))}</button>` :
    `<button class="btn sm pri" data-action="pay" data-id="${esc(c.id)}">${esc(t('a_pay'))}</button><button class="btn sm" data-action="renew" data-id="${esc(c.id)}">${esc(t('a_renew'))}</button>${wa}<button class="btn sm" data-action="details" data-id="${esc(c.id)}">${esc(t('a_details'))}</button><button class="btn sm icon" data-action="del" data-id="${esc(c.id)}" title="${esc(t('a_del'))}" aria-label="${esc(t('a_del'))}">${icoTrash}</button>`;
  return `<article class="row s-${st}"><div class="who"><b>${esc(c.name)}${c.demo ? '<span class="demo-tag">' + esc(t('demo')) + '</span>' : ''}</b><span>${ph(c.phone)}</span>${c.note ? `<span class="cnote">${esc(c.note)}</span>` : ''}</div>
    <div class="plan">${p ? esc(p.planName || '') + '<br><small>' + money(p.price) + '</small>' : ''}</div>${life}<div class="acts">${acts}</div><div class="pills">${pills}</div></article>`;
}

/* ---------- receipts: numbered, shareable as image or text ---------- */
async function ensureReceipt(cid, perId, payId) {
  const c = byId(cid), per = c.periods.find(p => p.id === perId), pay = per.payments.find(x => x.id === payId);
  if (pay.receipt) return pay.receipt;
  const year = pay.date.slice(0, 4), rc = Object.assign({}, S.settings.rc || {});
  rc[year] = (rc[year] || 0) + 1; const no = receiptNumber(year, rc[year]);
  S.settings = Object.assign({}, S.settings, { rc }); await saveSettings();
  const np = Object.assign({}, per, { payments: per.payments.map(x => x.id === payId ? Object.assign({}, x, { receipt: no }) : x) });
  await saveClient(Object.assign({}, c, { periods: c.periods.map(p => p.id === perId ? np : p) }));
  return no;
}
function receiptInfo(cid, perId, payId) {
  const c = byId(cid), per = c.periods.find(p => p.id === perId), pay = per.payments.find(x => x.id === payId);
  return { no: pay.receipt, date: pay.date, name: c.name, phone: c.phone, plan: per.planName || '', start: per.start, end: per.end, amount: pay.amount, method: pay.method || 'cash', left: receiptBalanceAfter(per, payId), voided: !!pay.voided, biz: S.settings.business || 'Karni', cur: S.settings.currency || 'MAD', bizPhone: S.settings.bizPhone || '', bizAddress: S.settings.bizAddress || '', note: S.settings.rcNote || '', logo: validLogo(S.settings.bizLogo) };
}
function receiptText(d) {
  const a = [d.biz + ' · ' + t('rc_title') + ' ' + d.no];
  if (d.bizPhone) a.push('☎ ' + d.bizPhone);
  if (d.bizAddress) a.push(d.bizAddress);
  if (d.voided) a.push(t('rc_void'));
  a.push(t('rc_date') + ': ' + fmtDate(d.date), t('rc_client') + ': ' + d.name,
    d.plan ? t('rc_plan') + ': ' + d.plan + ' (' + fmtDate(d.start) + ' ' + arw() + ' ' + fmtDate(d.end) + ')' : t('rc_period') + ': ' + fmtDate(d.start) + ' ' + arw() + ' ' + fmtDate(d.end),
    t('rc_amount') + ': ' + fmt(d.amount) + ' ' + d.cur, t('rc_left') + ': ' + fmt(d.left) + ' ' + d.cur, t('rc_thanks'));
  if (d.note) a.push(d.note);
  return a.join('\n');
}
function validLogo(u) { return /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(String(u || '')) ? u : ''; }
function receiptHTML(d) {
  const r = (k, v) => `<div class="r"><span>${esc(t(k))}</span><span>${v}</span></div>`;
  const contact = [d.bizPhone ? ph(d.bizPhone) : '', d.bizAddress ? esc(d.bizAddress) : ''].filter(Boolean).join(' · ');
  return `<div class="rcpt">${d.logo ? `<img class="rlogo" alt="" src="${esc(d.logo)}">` : ''}<h3>${esc(d.biz)}</h3><div class="no">${esc(t('rc_title'))} <bdi dir="ltr">${esc(d.no)}</bdi></div>${contact ? `<div class="contact">${contact}</div>` : ''}${d.voided ? `<div class="stamp">${esc(t('rc_void'))}</div>` : ''}
    ${r('rc_date', fmtDate(d.date))}${r('rc_client', esc(d.name))}${r('rc_phone', ph(d.phone))}${d.plan ? r('rc_plan', esc(d.plan)) : ''}${r('rc_period', fmtDate(d.start) + ' ' + arw() + ' ' + fmtDate(d.end))}${r('rc_method', esc(t('mt_' + d.method)))}
    <div class="amt"><span>${esc(t('rc_amount'))}</span><b>${fmt(d.amount)} ${esc(d.cur)}</b></div>${r('rc_left', fmt(d.left) + ' ' + esc(d.cur))}<div class="no">${esc(t('rc_thanks'))}</div>${d.note ? `<div class="rnote">${esc(d.note)}</div>` : ''}</div>`;
}
async function openReceipt(cid, perId, payId) {
  await ensureReceipt(cid, perId, payId);
  const d = receiptInfo(cid, perId, payId); ui.rc = d;
  openModal(t('rc_title') + ' ' + d.no, receiptHTML(d) + `<div class="foot" style="justify-content:flex-start"><button class="btn pri" data-action="rcpdf">${esc(t('rc_pdf'))}</button><button class="btn" data-action="rcpng">${esc(t('rc_png'))}</button><a class="btn wa" href="${esc(waLink(d.phone, receiptText(d)))}" target="_blank" rel="noopener">${icoWa}${esc(t('rc_wa'))}</a><button class="btn" data-action="rccopy">${esc(t('rc_copy'))}</button><button class="btn" data-action="close">${esc(t('close'))}</button></div><div id="rcimg"></div>`);
}
function fitText(g, s, x, y, maxW) {
  const base = g.font; let size = Number((base.match(/(\d+)px/) || [0, 20])[1]);
  while (g.measureText(s).width > maxW && size > 12) { size -= 1; g.font = base.replace(/\d+px/, size + 'px'); }
  g.fillText(s, x, y); g.font = base;
}
const loadImg = src => new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
function wrapLines(g, text, maxW) {
  const out = [];
  String(text).split(/\r?\n/).forEach(par => { let line = ''; par.split(/\s+/).filter(Boolean).forEach(w => { const test = line ? line + ' ' + w : w; if (line && g.measureText(test).width > maxW) { out.push(line); line = w; } else line = test; }); if (line) out.push(line); });
  return out.slice(0, 4);
}
async function receiptCanvas(d) {
  try { await document.fonts.ready; } catch (e) {}
  const rtl = lang === 'ar', W = 720, pad = 44, rowH = 46, dpr = 2;
  const rows = [[t('rc_no'), '⁦' + d.no + '⁩'], [t('rc_date'), fmtDate(d.date)], [t('rc_client'), d.name], [t('rc_phone'), '⁦' + d.phone + '⁩'], [t('rc_plan'), d.plan || '-'], [t('rc_period'), fmtDate(d.start) + ' ' + arw() + ' ' + fmtDate(d.end)], [t('rc_method'), t('mt_' + d.method)]];
  const font = (w, sz) => w + ' ' + sz + 'px "IBM Plex Sans Arabic", system-ui, "Segoe UI", Tahoma, sans-serif';
  const logo = d.logo ? await loadImg(d.logo) : null;
  let lh = 0, lw = 0; if (logo && logo.width && logo.height) { lh = Math.min(84, logo.height); lw = lh * logo.width / logo.height; if (lw > 300) { lw = 300; lh = lw * logo.height / logo.width; } }
  const contact = [d.bizPhone ? '⁦' + d.bizPhone + '⁩' : '', d.bizAddress || ''].filter(Boolean).join('  ·  ');
  const dy = lh ? Math.round(lh) - 14 : 0, cy = contact ? 30 : 0;
  const mg = document.createElement('canvas').getContext('2d'); mg.font = font(400, 18);
  const noteLines = d.note ? wrapLines(mg, d.note, W - 2 * pad - 20) : [];
  const H = 170 + dy + cy + rows.length * rowH + 300 + (noteLines.length ? noteLines.length * 26 + 18 : 0);
  const cv = document.createElement('canvas'); cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext('2d'); g.scale(dpr, dpr); g.direction = rtl ? 'rtl' : 'ltr';
  const xs = rtl ? W - pad : pad, xe = rtl ? pad : W - pad, as = rtl ? 'right' : 'left', ae = rtl ? 'left' : 'right';
  g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#E2E7F1'; g.lineWidth = 2; g.strokeRect(14, 14, W - 28, H - 28);
  if (lh) g.drawImage(logo, (W - lw) / 2, 30, lw, lh);
  g.textAlign = 'center'; g.fillStyle = '#15203B'; g.font = font(700, 34); fitText(g, d.biz, W / 2, 84 + dy, W - 2 * pad);
  g.fillStyle = '#2B4ACB'; g.font = font(600, 22); g.fillText(t('rc_title') + ' ' + d.no, W / 2, 124 + dy);
  if (contact) { g.fillStyle = '#5A6684'; g.font = font(400, 18); fitText(g, contact, W / 2, 152 + dy, W - 2 * pad); }
  g.strokeStyle = '#E2E7F1'; g.setLineDash([6, 6]); g.beginPath(); g.moveTo(pad, 150 + dy + cy); g.lineTo(W - pad, 150 + dy + cy); g.stroke(); g.setLineDash([]);
  let y = 150 + dy + cy + 40;
  rows.forEach(([k, v]) => {
    g.textAlign = as; g.fillStyle = '#5A6684'; g.font = font(400, 20); g.fillText(k, xs, y);
    g.textAlign = ae; g.fillStyle = '#15203B'; g.font = font(600, 21); fitText(g, String(v), xe, y, W - 2 * pad - 190); y += rowH;
  });
  y += 2; g.fillStyle = '#E9EEFC'; g.fillRect(pad, y, W - 2 * pad, 100);
  g.textAlign = 'center'; g.fillStyle = '#5A6684'; g.font = font(500, 20); g.fillText(t('rc_amount'), W / 2, y + 34);
  g.fillStyle = '#15203B'; g.font = font(700, 40); g.fillText(fmt(d.amount) + ' ' + d.cur, W / 2, y + 80);
  y += 100 + 50;
  g.textAlign = as; g.fillStyle = '#5A6684'; g.font = font(400, 20); g.fillText(t('rc_left'), xs, y);
  g.textAlign = ae; g.fillStyle = d.left > 0 ? '#9A5B00' : '#166534'; g.font = font(700, 22); g.fillText(fmt(d.left) + ' ' + d.cur, xe, y);
  y += 64; g.textAlign = 'center'; g.fillStyle = '#5A6684'; g.font = font(400, 19); g.fillText(t('rc_thanks'), W / 2, y);
  if (noteLines.length) { g.font = font(400, 18); noteLines.forEach((ln, k) => g.fillText(ln, W / 2, y + 40 + k * 26)); }
  if (d.voided) { g.save(); g.translate(W / 2, H / 2); g.rotate(-0.3); g.globalAlpha = 0.5; g.fillStyle = '#B42318'; g.font = font(700, 96); g.fillText(t('rc_void'), 0, 0); g.restore(); }
  return cv;
}
/* ---------- PDF: the receipt image wrapped in a one-page A5 PDF (no library, Arabic stays exact) ---------- */
async function saveBlob(name, blob) {
  try { const dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null; if (dl) { await dl.save({ filename: name, data: blob }); toast(t('t_file')); return true; } } catch (e) { if (e && e.code === 'declined') return true; }
  try { const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); toast(t('t_file')); return true; } catch (e) { return false; }
}
function receiptPDF(cv) {
  const b64 = cv.toDataURL('image/jpeg', 0.92).split(',')[1], bin = atob(b64), img = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) img[i] = bin.charCodeAt(i);
  const PW = 419.53, PH = 595.28, m = 36; let iw = PW - 2 * m, ih = iw * cv.height / cv.width;
  if (ih > PH - 2 * m) { ih = PH - 2 * m; iw = ih * cv.width / cv.height; }
  const x = (PW - iw) / 2, y = PH - m - ih, enc = new TextEncoder(), parts = [], offs = []; let len = 0;
  const push = b => { const u = typeof b === 'string' ? enc.encode(b) : b; parts.push(u); len += u.length; };
  const f = n => n.toFixed(2);
  const content = 'q ' + f(iw) + ' 0 0 ' + f(ih) + ' ' + f(x) + ' ' + f(y) + ' cm /Im0 Do Q';
  push('%PDF-1.4\n');
  offs[1] = len; push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  offs[2] = len; push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  offs[3] = len; push('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + f(PW) + ' ' + f(PH) + '] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n');
  offs[4] = len; push('4 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + cv.width + ' /Height ' + cv.height + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + img.length + ' >>\nstream\n'); push(img); push('\nendstream\nendobj\n');
  offs[5] = len; push('5 0 obj\n<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream\nendobj\n');
  const xref = len; let x2 = 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) x2 += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  push(x2 + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new Blob(parts, { type: 'application/pdf' });
}
/* ---------- tables: one spec -> PDF (A4 pages, drawn like the receipt so Arabic stays exact) or Excel (.xlsx) ---------- */
const PDF_FONT = (w, sz) => w + ' ' + sz + 'px "IBM Plex Sans Arabic", system-ui, "Segoe UI", Tahoma, sans-serif';
const ltr = s => { s = s == null ? '' : String(s); return lang === 'ar' && s ? '⁦' + s + '⁩' : s; };   // numbers and phones keep their order inside Arabic text
const INK = '#15203B', MUTED = '#5A6684', GREEN = '#166534', AMBER = '#9A5B00', RED = '#B42318', FADED = '#97A3C2';
/* column kinds (k): t text · p text kept as text (phone, receipt no.) · d ISO date · i integer · m money. Cells are raw values, or { t: value, c: colour, b: bold }.
   a: s start · c centre · e end.   w: share of the width, px: fixed width.   xo: only in Excel · po: only in the PDF. */
function pdfText(col, v) {
  if (v == null) return col.k === 'm' || col.k === 'i' || col.k === 'd' ? '-' : '';
  if (v === '') return '';
  if (col.k === 'm') return typeof v === 'number' ? ltr(fmt(v)) : String(v);
  if (col.k === 'd') return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? ltr(fmtDate(String(v))) : String(v);
  if (col.k === 'p') return ltr(v);
  return String(v);
}
function pdfFromJpegs(pages, PW, PH) {   // pages: [{ jpg, w, h }], each image fills its page
  const enc = new TextEncoder(), parts = [], offs = [], n = pages.length, size = 3 + 3 * n; let len = 0;
  const push = b => { const u = typeof b === 'string' ? enc.encode(b) : b; parts.push(u); len += u.length; };
  const f = v => v.toFixed(2);
  push('%PDF-1.4\n');
  offs[1] = len; push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  offs[2] = len; push('2 0 obj\n<< /Type /Pages /Kids [' + pages.map((_, i) => (3 + 3 * i) + ' 0 R').join(' ') + '] /Count ' + n + ' >>\nendobj\n');
  pages.forEach((pg, i) => {
    const a = 3 + 3 * i, content = 'q ' + f(PW) + ' 0 0 ' + f(PH) + ' 0 0 cm /Im0 Do Q';
    offs[a] = len; push(a + ' 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + f(PW) + ' ' + f(PH) + '] /Resources << /XObject << /Im0 ' + (a + 1) + ' 0 R >> >> /Contents ' + (a + 2) + ' 0 R >>\nendobj\n');
    offs[a + 1] = len; push((a + 1) + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + pg.w + ' /Height ' + pg.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + pg.jpg.length + ' >>\nstream\n'); push(pg.jpg); push('\nendstream\nendobj\n');
    offs[a + 2] = len; push((a + 2) + ' 0 obj\n<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream\nendobj\n');
  });
  const xref = len; let x = 'xref\n0 ' + size + '\n0000000000 65535 f \n';
  for (let i = 1; i < size; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  push(x + 'trailer\n<< /Size ' + size + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new Blob(parts, { type: 'application/pdf' });
}
function fitCell(g, s, maxW, weight, size) {   // shrink a little, then cut with "..."
  g.font = PDF_FONT(weight, size);
  while (g.measureText(s).width > maxW && size > 11) { size--; g.font = PDF_FONT(weight, size); }
  if (g.measureText(s).width > maxW) { let k = s.length; while (k > 1 && g.measureText(s.slice(0, k) + '...').width > maxW) k--; s = s.slice(0, k) + '...'; }
  return s;
}
/* spec: { file (no extension), title, sub, wide, cols: [{ h, k, a, w | px, xo, po }], rows: [[cell]], total: [cell] | null } */
async function tablePDF(spec) {
  try { await Promise.all([document.fonts.load(PDF_FONT(400, 14), 'ابج abc'), document.fonts.load(PDF_FONT(700, 14), 'ابج abc')]); await document.fonts.ready; } catch (e) {}
  const keep = spec.cols.map((c, i) => i).filter(i => !spec.cols[i].xo), cols = keep.map(i => spec.cols[i]);
  const norm = (row, isTotal) => keep.map((i, k) => { const cell = row[i], o = cell && typeof cell === 'object' ? cell : { t: cell }; return { s: pdfText(cols[k], isTotal && o.t == null ? '' : o.t), c: o.c, b: o.b }; });
  const rows = spec.rows.map(r => norm(r, false)), total = spec.total ? norm(spec.total, true) : null;
  const rtl = lang === 'ar', dpr = 2, cw = spec.wide ? 1123 : 794, ch = spec.wide ? 794 : 1123, PW = spec.wide ? 841.89 : 595.28, PH = spec.wide ? 595.28 : 841.89;
  const mx = 40, topN = 40, rowH = 30, headH = 36, footH = 44, pad = 10, tw = cw - 2 * mx;
  const biz = S.settings.business || 'Karni', logoSrc = validLogo(S.settings.bizLogo), logo = logoSrc ? await loadImg(logoSrc) : null;
  let lh = 0, lw = 0;
  if (logo && logo.width && logo.height) { lh = Math.min(56, logo.height); lw = lh * logo.width / logo.height; if (lw > 160) { lw = 160; lh = lw * logo.height / logo.width; } }
  const nameY = topN + Math.max(20, lh / 2), titleY = topN + Math.max(62, lh + 24), subY = titleY + 26, topFirst = subY + 20, topNext = 70;
  const capFirst = Math.floor((ch - footH - topFirst - headH) / rowH), capNext = Math.floor((ch - footH - topNext - headH) / rowH);
  const sizes = paginate(rows.length, capFirst, capNext, !!total), items = rows.concat(total ? [total] : []);
  const fixed = cols.reduce((s, c) => s + (c.px || 0), 0), sum = cols.reduce((s, c) => s + (c.px ? 0 : c.w), 0); let acc = 0;
  const geo = cols.map(c => { const pw = c.px || (tw - fixed) * c.w / sum, x0 = rtl ? cw - mx - acc - pw : mx + acc; acc += pw; return { x0, x1: x0 + pw, pw }; });
  const cv = document.createElement('canvas'); cv.width = cw * dpr; cv.height = ch * dpr;
  const g = cv.getContext('2d'), as = rtl ? 'right' : 'left', ae = rtl ? 'left' : 'right', sx = rtl ? cw - mx : mx, ex = rtl ? mx : cw - mx;
  const drawCell = (o, k, y, weight, size, color) => {
    const gx = geo[k], a = cols[k].a || 's', wgt = o.b ? 700 : weight;
    const align = a === 'c' ? 'center' : ((a === 's') === rtl ? 'right' : 'left');
    g.textAlign = align; g.fillStyle = o.c || color;
    g.fillText(fitCell(g, o.s, gx.pw - 2 * pad, wgt, size), align === 'center' ? (gx.x0 + gx.x1) / 2 : (align === 'right' ? gx.x1 - pad : gx.x0 + pad), y);
  };
  const pages = []; let at = 0;
  for (let p = 0; p < sizes.length; p++) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.direction = rtl ? 'rtl' : 'ltr'; g.textBaseline = 'middle';
    g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, cw, ch);
    let top;
    if (p === 0) {
      let tx = sx;
      if (lh) { g.drawImage(logo, rtl ? cw - mx - lw : mx, topN, lw, lh); tx = rtl ? sx - lw - 14 : sx + lw + 14; }
      g.textAlign = as; g.fillStyle = INK; g.fillText(fitCell(g, biz, tw - (lw ? lw + 14 : 0) - 150, 700, 26), tx, nameY);
      g.textAlign = ae; g.fillStyle = MUTED; g.font = PDF_FONT(400, 14); g.fillText(fmtDate(today()), ex, nameY);
      g.textAlign = as; g.fillStyle = '#2B4ACB'; g.fillText(fitCell(g, spec.title, tw, 700, 20), sx, titleY);
      if (spec.sub) { g.fillStyle = MUTED; g.fillText(fitCell(g, spec.sub, tw, 400, 14), sx, subY); }
      top = topFirst;
    } else {
      g.textAlign = as; g.fillStyle = MUTED; g.fillText(fitCell(g, biz + '  ·  ' + spec.title, tw, 400, 13), sx, topN);
      top = topNext;
    }
    g.fillStyle = '#E9EEFC'; g.fillRect(mx, top, tw, headH);
    cols.forEach((c, k) => drawCell({ s: c.h }, k, top + headH / 2, 700, 13, INK));
    for (let j = 0; j < sizes[p]; j++) {
      const idx = at + j, y = top + headH + j * rowH, isTotal = !!total && idx === items.length - 1;
      if (isTotal) { g.fillStyle = '#EEF1F8'; g.fillRect(mx, y, tw, rowH); g.fillStyle = INK; g.fillRect(mx, y, tw, 1.5); }
      else { if (idx % 2 === 1) { g.fillStyle = '#F6F8FC'; g.fillRect(mx, y, tw, rowH); } g.fillStyle = '#E2E7F1'; g.fillRect(mx, y + rowH - 1, tw, 1); }
      items[idx].forEach((cell, k) => drawCell(cell, k, y + rowH / 2, isTotal ? 700 : 400, 14, INK));
    }
    at += sizes[p];
    g.fillStyle = '#E2E7F1'; g.fillRect(mx, ch - footH + 4, tw, 1);
    g.fillStyle = MUTED; g.textAlign = as; g.fillText(fitCell(g, biz, tw / 2, 400, 12), sx, ch - footH + 24);
    g.textAlign = ae; g.font = PDF_FONT(400, 12); g.fillText(ltr((p + 1) + ' / ' + sizes.length), ex, ch - footH + 24);
    const bin = atob(cv.toDataURL('image/jpeg', 0.9).split(',')[1]), jpg = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) jpg[i] = bin.charCodeAt(i);
    pages.push({ jpg, w: cv.width, h: cv.height });
    await new Promise(r => setTimeout(r, 0));
  }
  return saveBlob(spec.file + '.pdf', pdfFromJpegs(pages, PW, PH));
}
function tableXLSX(spec) {   // same spec, real numbers and dates, one sheet
  const keep = spec.cols.map((c, i) => i).filter(i => !spec.cols[i].po), raw = v => (v && typeof v === 'object' ? v.t : v);
  const bytes = xlsxBytes({ name: spec.title, rtl: lang === 'ar', cols: keep.map(i => ({ h: spec.cols[i].h, k: spec.cols[i].k || 't' })), rows: spec.rows.map(r => keep.map(i => raw(r[i]))), total: spec.total ? keep.map(i => raw(spec.total[i])) : null });
  return saveBlob(spec.file + '.xlsx', new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
}
async function exportTable(build, kind) {   // kind: 'pdf' | 'xlsx'
  try {
    const spec = build();
    if (!spec || !spec.rows.length) { toast(t('pdf_none'), true); return; }
    if (kind === 'pdf' && spec.rows.length > 3000) { toast(t('pdf_big'), true); return; }
    if (kind === 'pdf') toast(t('pdf_busy'));
    if (!(await (kind === 'xlsx' ? tableXLSX(spec) : tablePDF(spec)))) toast(t('t_fail'), true);
  } catch (e) { toast(t('t_fail'), true); }
}
const FILTER_LABEL = { all: 'f_all', active: 'f_active', expiring: 'f_soon', expired: 'f_expired', due: 'f_due', archived: 'f_arch' };
const stColor = s => ({ active: GREEN, expiring: AMBER, expired: RED }[s] || MUTED);
const numW = n => 22 + 9 * String(n).length;   // width of the "#" column: room for every digit
const idxCol = n => ({ h: '#', px: numW(n), k: 'i', a: 'c', po: true });
const rowsFor = list => { const td = today(), soon = Number(S.settings.soonDays) || 7; return list.map(c => ({ c, i: clientInfo(c, td, soon) })); };
function clientsTableSpec(list, label) {   // the compact table: name, note, paid or not
  const cur = S.settings.currency || 'MAD', hasPlan = list.filter(r => r.i.period), paidN = hasPlan.filter(r => isPaid(r.i)).length;
  const rows = hasPlan.slice().sort((a, b) => (isPaid(a.i) - isPaid(b.i)) || a.c.name.localeCompare(b.c.name));
  return {
    file: 'karni-clients-' + stamp(), title: t('pdf_clients'), wide: false,
    sub: [t('sum_paid') + ' ' + paidN, t('sum_unpaid') + ' ' + (hasPlan.length - paidN), label].filter(Boolean).join('  ·  '),
    cols: [idxCol(rows.length), { h: t('th_name'), w: 27, a: 's' }, { h: t('th_note'), w: 34, a: 's' }, { h: t('th_paid'), w: 14, a: 'c' }, { h: t('csvh')[9] + ' (' + cur + ')', w: 16, k: 'm', a: 'e' }],
    rows: rows.map((r, k) => [k + 1, r.c.name, { t: r.c.note || '', c: MUTED }, isPaid(r.i) ? { t: t('pay_paid'), c: GREEN, b: 1 } : { t: t('pay_unpaid'), c: RED, b: 1 }, r.i.balance > 0 ? r.i.balance : null]),
    total: ['', t('rv_total'), '', '', round2(rows.reduce((s, r) => s + r.i.balance, 0))]
  };
}
function clientsDetailSpec(list, label) {   // the full table (Excel also gets start date, days left and note)
  const cur = S.settings.currency || 'MAD', hd = t('csvh'); let sp = 0, sd = 0, sb = 0;
  const rows = list.map((r, k) => {
    const p = r.i.period, price = p ? Number(p.price) || 0 : 0, paid = p ? paidOf(p) : 0;
    if (p) { sp += price; sd += paid; sb += r.i.balance; }
    return [k + 1, r.c.name, r.c.phone || '', p ? p.planName || '' : '', p ? p.start : null, p ? p.end : null, { t: t('st_' + r.i.status), c: stColor(r.i.status), b: 1 }, r.i.daysLeft == null ? null : r.i.daysLeft, p ? price : null, p ? paid : null, r.i.balance > 0 ? { t: r.i.balance, c: AMBER, b: 1 } : (p ? 0 : null), r.c.note || ''];
  });
  return withGroupCol({
    file: 'karni-clients-' + stamp(), title: t('pdf_clients'), wide: true,
    sub: [t('pdf_n', { n: list.length }), label].filter(Boolean).join('  ·  '),
    cols: [idxCol(rows.length), { h: hd[0], w: 19, a: 's' }, { h: hd[1], w: 12, k: 'p', a: 's' }, { h: hd[2], w: 14, a: 's' }, { h: hd[3], w: 10, k: 'd', a: 'c', xo: true }, { h: hd[4], w: 10, k: 'd', a: 'c' }, { h: hd[5], w: 10, a: 'c' }, { h: hd[6], w: 8, k: 'i', a: 'c', xo: true },
      { h: hd[7] + ' (' + cur + ')', w: 10, k: 'm', a: 'e' }, { h: hd[8] + ' (' + cur + ')', w: 10, k: 'm', a: 'e' }, { h: hd[9] + ' (' + cur + ')', w: 11, k: 'm', a: 'e' }, { h: hd[10], w: 30, a: 's', xo: true }],
    rows, total: ['', t('rv_total'), '', '', null, '', '', null, round2(sp), round2(sd), round2(sb), '']
  }, list);
}
function withGroupCol(sp, list) {
  const G = grpList(); if (!G.length) return sp;
  sp.cols.splice(3, 0, { h: t('g_fld'), w: 14, a: 's' });
  sp.rows.forEach((r, k) => r.splice(3, 0, grpName(groupIdOf(list[k].c, G))));
  sp.total.splice(3, 0, '');
  return sp;
}
function listLabel() { return [grpLabel(), ui.filter !== 'all' ? t(FILTER_LABEL[ui.filter]) : '', ui.q.trim() ? '"' + ui.q.trim() + '"' : ''].filter(Boolean).join('  ·  '); }
function allClientsSpec() { return clientsDetailSpec(rowsFor(S.clients.slice().sort((a, b) => a.name.localeCompare(b.name))), ''); }
function paymentsSpec() {   // every payment, newest first
  const cur = S.settings.currency || 'MAD', hd = t('csvp'), list = []; let total = 0;
  S.clients.forEach(c => (c.periods || []).forEach(p => (p.payments || []).forEach(x => list.push({ c, p, x }))));
  list.sort((a, b) => String(b.x.date).localeCompare(String(a.x.date)) || a.c.name.localeCompare(b.c.name));
  list.forEach(r => { if (!r.x.voided) total += Number(r.x.amount) || 0; });
  return {
    file: 'karni-payments-' + stamp(), title: t('pdf_pay'), wide: true,
    sub: [t('pdf_np', { n: list.length }), fmt(round2(total)) + ' ' + cur].join('  ·  '),
    cols: [idxCol(list.length), { h: hd[2], w: 10, k: 'd', a: 'c' }, { h: hd[0], w: 20, a: 's' }, { h: hd[1], w: 12, k: 'p', a: 's' }, { h: hd[4], w: 9, a: 's' }, { h: hd[5], w: 15, a: 's' }, { h: hd[3] + ' (' + cur + ')', w: 11, k: 'm', a: 'e' }, { h: hd[6], w: 9, a: 'c' },
      { h: t('rc_no'), w: 16, k: 'p', a: 's', xo: true }, { h: hd[7], w: 24, a: 's', xo: true }],
    rows: list.map((r, k) => [k + 1, r.x.date, r.c.name, r.c.phone || '', t('mt_' + (r.x.method || 'cash')), r.p.planName || '', { t: Number(r.x.amount) || 0, c: r.x.voided ? FADED : INK }, r.x.voided ? { t: t('voided'), c: RED, b: 1 } : '', r.x.receipt || '', r.x.voidReason || '']),
    total: ['', null, t('rv_total'), '', '', '', round2(total), '', '', '']
  };
}
function revenueSpec() {   // the table on the revenue page, as shown
  const cur = S.settings.currency || 'MAD', mons = t('months');
  if (ui.rvView === 'cash') {
    const d = ui.cashDate || today(), list = dayPayments(S.clients, d), sum = daySummary(S.clients, d), hd = t('cs_csv');
    return {
      file: 'karni-cash-' + d, title: t('rv_cash') + ' - ' + fmtDate(d), wide: false,
      sub: [t('mt_cash') + ' ' + fmt(sum.cash), t('mt_transfer') + ' ' + fmt(sum.transfer), t('mt_other') + ' ' + fmt(sum.other), cur].join('  ·  '),
      cols: [idxCol(list.length), { h: hd[0], w: 12, k: 'd', a: 'c', xo: true }, { h: hd[1], w: 20, k: 'p', a: 's' }, { h: hd[2], w: 24, a: 's' }, { h: hd[3], w: 17, k: 'p', a: 's' }, { h: hd[4], w: 11, a: 's' }, { h: hd[5] + ' (' + cur + ')', w: 15, k: 'm', a: 'e' }, { h: hd[6], w: 8, a: 'c' }, { h: hd[7], w: 24, a: 's', xo: true }],
      rows: list.map((r, k) => [k + 1, d, r.receipt, r.name, r.phone, t('mt_' + r.method), { t: r.amount, c: r.voided ? FADED : INK }, r.voided ? { t: t('voided'), c: RED, b: 1 } : '', r.voidReason]),
      total: ['', null, '', t('rv_total'), '', '', sum.total, '', '']
    };
  }
  if (ui.rvView === 'daily') {
    const rows = revenueDays(S.clients, ui.rvYear, ui.rvMon).filter(r => r.count > 0), hd = t('rv_csv_d');
    return {
      file: 'karni-daily-' + ui.rvYear + '-' + p2(ui.rvMon), title: t('tab_rev') + ' - ' + mons[ui.rvMon - 1] + ' ' + ui.rvYear, sub: cur, wide: false,
      cols: [{ h: hd[0], w: 40, k: 'd', a: 's' }, { h: hd[1], w: 25, k: 'i', a: 'c' }, { h: hd[2] + ' (' + cur + ')', w: 35, k: 'm', a: 'e' }],
      rows: rows.map(r => [r.date, r.count, r.total]),
      total: [t('rv_total'), rows.reduce((s, r) => s + r.count, 0), round2(rows.reduce((s, r) => s + r.total, 0))]
    };
  }
  const rows = revenueMonths(S.clients, ui.rvYear), hd = t('rv_csv_m'), count = rows.reduce((s, r) => s + r.count, 0);
  return {
    file: 'karni-monthly-' + ui.rvYear, title: t('tab_rev') + ' - ' + ui.rvYear, sub: cur, wide: false,
    cols: [{ h: hd[0], w: 40, a: 's' }, { h: hd[1], w: 25, k: 'i', a: 'c' }, { h: hd[2] + ' (' + cur + ')', w: 35, k: 'm', a: 'e' }],
    rows: count ? rows.map((r, i) => [mons[i] + ' ' + ui.rvYear, r.count || null, r.count ? r.total : null]) : [],
    total: [t('rv_total'), count, round2(rows.reduce((s, r) => s + r.total, 0))]
  };
}
function closingsSpec() {   // every cash closing, newest first
  const cur = S.settings.currency || 'MAD', cl = S.settings.closings || {}, days = Object.keys(cl).sort().reverse();
  return {
    file: 'karni-closings-' + stamp(), title: t('cs_history'), sub: cur, wide: false,
    cols: [{ h: t('rv_date'), w: 14, k: 'd', a: 's' }, { h: t('cs_expected'), w: 25, k: 'm', a: 'e' }, { h: t('cs_counted'), w: 21, k: 'm', a: 'e' }, { h: t('cs_diff'), w: 11, k: 'm', a: 'e' }, { h: t('fld_note'), w: 29, a: 's' }],
    rows: days.map(d => [d, Number(cl[d].cash) || 0, Number(cl[d].counted) || 0, { t: Number(cl[d].diff) || 0, c: Number(cl[d].diff) === 0 ? GREEN : RED, b: 1 }, cl[d].note || '']),
    total: null
  };
}
function statementSpec(c) {   // everything one client paid, oldest first
  const cur = S.settings.currency || 'MAD', hd = t('csvp'), hc = t('csvh'), list = []; let total = 0;
  (c.periods || []).forEach(p => (p.payments || []).forEach(x => list.push({ p, x })));
  list.sort((a, b) => String(a.x.date).localeCompare(String(b.x.date)));
  list.forEach(r => { if (!r.x.voided) total += Number(r.x.amount) || 0; });
  return {
    file: 'karni-statement-' + (c.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'client') + '-' + stamp(), title: t('stmt_title', { n: c.name }), wide: false,
    sub: [c.phone ? ltr(c.phone) : '', t('balance_l') + ' ' + fmt(infoOf(c).balance) + ' ' + cur].filter(Boolean).join('  ·  '),
    cols: [idxCol(list.length), { h: hd[2], w: 14, k: 'd', a: 's' }, { h: hd[5], w: 17, a: 's', xo: true }, { h: t('rc_period'), w: 26, a: 's', po: true }, { h: hc[3], w: 12, k: 'd', a: 'c', xo: true }, { h: hc[4], w: 12, k: 'd', a: 'c', xo: true },
      { h: hd[4], w: 12, a: 's' }, { h: hd[3] + ' (' + cur + ')', w: 15, k: 'm', a: 'e' }, { h: t('rc_no'), w: 23, k: 'p', a: 's' }, { h: hd[6], w: 10, a: 'c' }],
    rows: list.map((r, k) => [k + 1, r.x.date, r.p.planName || '', fmtDate(r.p.start) + ' ' + arw() + ' ' + fmtDate(r.p.end), r.p.start, r.p.end, t('mt_' + (r.x.method || 'cash')), { t: Number(r.x.amount) || 0, c: r.x.voided ? FADED : INK }, r.x.receipt || '', r.x.voided ? { t: t('voided'), c: RED, b: 1 } : '']),
    total: ['', t('rv_total'), '', '', null, null, '', round2(total), '', '']
  };
}
/* the "PDF / Excel" button of the clients page: first choose who goes in (everyone is ticked), then the format */
function pickVisible() { const pk = ui.pick, q = pk.q.trim().toLowerCase(), qd = q.replace(/\D/g, ''); return pk.rows.filter(r => !q || r.c.name.toLowerCase().includes(q) || (qd && String(r.c.phone || '').replace(/\D/g, '').includes(qd))); }
function pickCount() {
  const pk = ui.pick, n = pk.rows.filter(r => pk.sel.has(r.c.id)).length;
  [['pdf', 'pk_go_pdf'], ['xlsx', 'pk_go_xlsx']].forEach(([k, key]) => { const b = $('#pk-go-' + k); if (b) { b.textContent = t(key, { n }); b.disabled = n === 0; } });
}
function pickPaint() {
  const pk = ui.pick, el = $('#pk-list'); if (!pk || !el) return;
  const vis = pickVisible();
  el.innerHTML = vis.length ? vis.map(r => `<label class="pk-row"><input type="checkbox" class="pk-cb" data-id="${esc(r.c.id)}" ${pk.sel.has(r.c.id) ? 'checked' : ''}><span class="pk-name">${esc(r.c.name)}</span><span class="hint">${r.i.balance > 0 ? t('due', { x: money(r.i.balance) }) : esc(t('st_' + r.i.status))}</span></label>`).join('') : `<div class="empty">${esc(t('empty_f'))}</div>`;
  pickCount();
}
function openPicker(rows, build) {   // build: { pdf: selectedRows -> spec, xlsx: selectedRows -> spec }
  ui.pick = { rows, sel: new Set(rows.map(r => r.c.id)), q: '', build };
  openModal(t('pk_title'), `<p class="hint">${esc(t('pk_hint'))}</p><div class="pk-tools"><input class="search" id="pk-q" type="search" placeholder="${esc(t('search'))}" aria-label="${esc(t('search'))}"><button class="btn sm" data-action="pk-all">${esc(t('pk_all'))}</button><button class="btn sm" data-action="pk-none">${esc(t('pk_none'))}</button></div><div class="pk-list" id="pk-list"></div><div class="foot pk-foot"><button class="btn" data-action="close">${esc(t('cancel'))}</button><button class="btn pri" data-action="pk-go" data-k="xlsx" id="pk-go-xlsx"></button><button class="btn pri" data-action="pk-go" data-k="pdf" id="pk-go-pdf"></button></div>`, true);
  const q = $('#pk-q'); if (q) q.blur();
  pickPaint();
}
function clientsPicker() {
  const table = ui.view === 'table', list = (ui.shown || []).filter(r => !table || r.i.period), label = listLabel();
  if (!list.length) { toast(t('pdf_none'), true); return; }
  openPicker(list, { pdf: rows => (table ? clientsTableSpec(rows, label) : clientsDetailSpec(rows, label)), xlsx: rows => clientsDetailSpec(rows, label) });
}
document.addEventListener('change', e => { const el = e.target; if (ui.pick && el && el.classList && el.classList.contains('pk-cb')) { if (el.checked) ui.pick.sel.add(el.dataset.id); else ui.pick.sel.delete(el.dataset.id); pickCount(); } });
document.addEventListener('input', e => { if (ui.pick && e.target && e.target.id === 'pk-q') { ui.pick.q = e.target.value; pickPaint(); } });
/* ---------- importing clients from an Excel (.xlsx) or CSV file ---------- */
const IMP_MAX = 5000, IMP_FIELDS = ['name', 'name2', 'phone', 'plan', 'price', 'start', 'end', 'paid', 'group', 'note'];
const readBytes = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(new Uint8Array(r.result)); r.onerror = rej; r.readAsArrayBuffer(f); });
const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '...' : s; };
async function readTableFile(file) {   // -> { sheets: [{ name, rows, lines }] }
  if (file.size > 15 * 1024 * 1024) throw impErr('big');
  const u8 = await readBytes(file), kind = fileKind(u8);
  if (kind === 'ole') throw impErr('ole');
  if (kind === 'zip') return readXlsx(u8);
  const utf16 = (u8[0] === 0xFF && u8[1] === 0xFE) || (u8[0] === 0xFE && u8[1] === 0xFF);
  if (!utf16 && u8.subarray(0, 4096).indexOf(0) >= 0) throw impErr('bad');   // a picture or another binary file
  const rows = parseCSV(decodeText(u8));
  return { sheets: [{ name: file.name, rows, lines: rows.map((_, i) => i + 1) }] };
}
async function openImport(file) {
  ui.imp = null;
  let data;
  try { data = await readTableFile(file); } catch (err) { toast(t('imp_e_' + (err && /^(big|ole|bad|nobrowser)$/.test(err.code) ? err.code : 'bad')), true); return; }
  const sheets = data.sheets.filter(s => s.rows.length);
  if (!sheets.length) { toast(t('imp_e_empty'), true); return; }
  clearTimeout(toast.h); $('#toast').innerHTML = '';
  ui.imp = { name: file.name, sheets, si: 0, hr: 0, map: {}, n2: false, showHr: false, res: null };
  impSheet(sheets.length > 1 ? pickSheet(sheets) : 0);
}
function impSheet(si) {
  const I = ui.imp, rows = I.sheets[si].rows; I.si = si;
  const hr = findHeaderRow(rows); I.hr = detectColumns(rows[hr] || []).found ? hr : -1;   // no header found: the first row is already a client
  impDetect(); impModal();
}
function impDetect() {
  const I = ui.imp, rows = I.sheets[I.si].rows;
  I.map = guessColumns(rows, I.hr, detectColumns(I.hr >= 0 ? rows[I.hr] || [] : []).map);
  I.n2 = I.map.name2 >= 0;
}
function impCompute() {
  const I = ui.imp, sh = I.sheets[I.si], from = I.hr + 1;
  const rows = [[]].concat(sh.rows.slice(from, from + IMP_MAX)), lines = sh.lines ? [0].concat(sh.lines.slice(from, from + IMP_MAX)) : null;
  const res = importRows(rows, today(), new Set(S.clients.map(c => c.phone)), I.map, lines);
  res.capped = sh.rows.length - from > IMP_MAX; return res;
}
const impCols = sh => { let n = 0; for (let i = 0; i < Math.min(sh.rows.length, 300); i++) n = Math.max(n, sh.rows[i].length); return Math.min(Math.max(n, 1), 60); };
function impOpts(sh, hr, sel, ncol) {   // the columns of the file as <option>s: "B - header" (or "B - «first value»" when there is no header)
  const head = hr >= 0 ? sh.rows[hr] || [] : [];
  let o = `<option value="-1">${esc(t('imp_none'))}</option>`;
  for (let i = 0; i < ncol; i++) {
    let lab = clip(head[i], 26);
    if (!lab) for (let r = hr + 1; r < Math.min(sh.rows.length, hr + 31); r++) { const v = clip(sh.rows[r][i], 18); if (v) { lab = '«' + v + '»'; break; } }
    o += `<option value="${i}"${i === sel ? ' selected' : ''}>${esc(xlCol(i) + (lab ? ' - ' + lab : ''))}</option>`;
  }
  return o;
}
function impHdrOpts(sh, hr) {
  let o = `<option value="-1"${hr < 0 ? ' selected' : ''}>${esc(t('imp_nohdr'))}</option>`;
  for (let i = 0; i < Math.min(sh.rows.length, 12); i++) o += `<option value="${i}"${i === hr ? ' selected' : ''}>${esc((sh.lines ? sh.lines[i] : i + 1) + ' - ' + clip(sh.rows[i].filter(x => String(x).trim()).slice(0, 3).join(' | '), 34))}</option>`;
  return o;
}
function impModal() {
  const I = ui.imp, sh = I.sheets[I.si], ncol = impCols(sh), multi = I.sheets.length > 1;
  const sheetSel = multi ? fld('imp-sheet', t('imp_sheet'), `<select id="imp-sheet">${I.sheets.map((s, i) => `<option value="${i}"${i === I.si ? ' selected' : ''}>${esc(clip(s.name, 36))} (${s.rows.length})</option>`).join('')}</select>`) : '';
  const showHr = I.showHr = I.showHr || multi || I.hr !== 0;   // the header is almost always on the first row: the picker appears only when it may need a correction
  const hrSel = showHr ? fld('imp-hr', t('imp_hdr'), `<select id="imp-hr">${impHdrOpts(sh, I.hr)}</select>`) : '';
  const cols = IMP_FIELDS.filter(k => k !== 'name2' || I.n2).map(k => fld('imp-c-' + k, t('imp_f_' + k) + (k === 'name' || k === 'phone' ? ' *' : ''), `<select id="imp-c-${k}">${impOpts(sh, I.hr, I.map[k], ncol)}</select>`)).join('');
  const more = (I.n2 ? '' : `<button class="btn sm" data-action="imp-n2">+ ${esc(t('imp_f_name2'))}</button>`) + (showHr ? '' : `<button class="btn sm" data-action="imp-hr">${esc(t('imp_hdr_edit'))}</button>`);
  openModal(t('imp_title'), `<div class="imp-wrap"><p class="hint" dir="auto">${esc(t('imp_file', { name: clip(I.name, 40), n: Math.max(0, sh.rows.length - I.hr - 1) }))}</p>
    ${sheetSel || hrSel ? `<div class="imp-top ${multi ? 'two' : ''}">${sheetSel}${hrSel}</div>` : ''}
    <div class="sec">${esc(t('imp_cols'))}</div><div class="imp-cols">${cols}</div>
    ${more ? `<div class="imp-more">${more}</div>` : ''}
    <div id="imp-res" class="imp-res"></div>
    <div class="foot imp-foot"><button class="btn" data-action="close">${esc(t('cancel'))}</button><button class="btn pri" id="imp-go" data-action="imp-go" disabled>${esc(t('imp_import'))}</button></div></div>`, true);
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  impPaint();
}
function impPaint() {   // the part under the column pickers: warnings, how many rows, a preview, the skipped rows
  const I = ui.imp, m = I.map, el = $('#imp-res'); if (!el) return;
  const need = m.name < 0 || m.phone < 0 || m.name === m.phone, res = I.res = need ? { ok: [], skipped: [], capped: false } : impCompute(), ok = res.ok.length, warn = [];
  if (need) warn.push(t('imp_need'));
  else {
    if (res.capped) warn.push(t('imp_w_cap', { n: IMP_MAX }));
    if (m.start < 0 && m.end < 0) warn.push(t('imp_w_dates')); else if (m.end < 0) warn.push(t('imp_w_end')); else if (m.start < 0) warn.push(t('imp_w_start'));
    if (m.paid < 0 && res.ok.some(c => c.periods[0].price > 0)) warn.push(t('imp_w_paid'));
    if (m.group >= 0) { const gs = ensureGroups(grpList(), res.ok.map(c => c.groupName)); if (gs.added) warn.push(t('imp_g_new', { n: gs.added })); }
    else if (ui.group && ui.group !== GALL && ui.group !== GNONE && grpName(ui.group)) warn.push(t('imp_g_to', { g: grpName(ui.group) }));
  }
  let h = warn.map(w => `<div class="banner">${esc(w)}</div>`).join('');
  if (!need) {
    h += `<p class="imp-sum">${esc(ok || res.skipped.length ? t('imp_sum', { ok, skip: res.skipped.length }) : t('imp_none_ok'))}</p>`;
    if (ok) {
      const cards = res.ok.slice(0, 5).map(c => {
        const p = c.periods[0], bits = [];
        if (m.plan >= 0 && p.planName) bits.push(`<span>${esc(p.planName)}</span>`);
        if (m.price >= 0) bits.push(`<span class="nw">${esc(t('imp_f_price'))}: ${money(p.price)}</span>`);
        bits.push(`<span class="nw"><bdi dir="ltr">${fmtDate(p.start)} → ${fmtDate(p.end)}</bdi></span>`);
        if (m.paid >= 0) bits.push(`<span class="nw">${esc(t('imp_f_paid'))}: ${money(paidOf(p))}</span>`);
        if (m.group >= 0 && c.groupName) bits.push(`<span>${esc(t('imp_f_group'))}: ${esc(c.groupName)}</span>`);
        return `<div class="imp-card"><div class="imp-l1"><b dir="auto">${esc(c.name)}</b>${ph(c.phone)}</div><div class="imp-l2">${bits.join('')}</div></div>`;
      }).join('');
      h += `<div class="imp-prev">${cards}</div>`;
    }
    if (res.skipped.length) {
      const g = {}; res.skipped.forEach(s => { g[s.reason] = (g[s.reason] || 0) + 1; });
      const why = Object.keys(g).map(r => g[r] + ' ' + t('imp_r_' + r)).join(' · ');
      h += `<details class="imp-skip"><summary>${esc(t('imp_skip_h'))}: ${esc(why)}</summary><ul>${res.skipped.slice(0, 40).map(s => `<li>${esc(t('imp_line', { n: s.line }) + (s.name ? ' - ' + clip(s.name, 30) : '') + ' - ' + t('imp_r_' + s.reason))}</li>`).join('')}${res.skipped.length > 40 ? `<li>${esc(t('imp_more', { n: res.skipped.length - 40 }))}</li>` : ''}</ul></details>`;
    }
  }
  el.innerHTML = h;
  const go = $('#imp-go'); if (go) { go.disabled = !ok; go.textContent = ok ? t('imp_go', { n: ok }) : t('imp_import'); }
}

/* ---------- groups: home screen, list header, manage window ---------- */
const GALL = '__all', GNONE = '__none';
const grpList = () => (Array.isArray(S.settings.groups) ? S.settings.groups.filter(g => g && g.id && g.name) : []);
const grpName = id => { const g = grpList().find(x => x.id === id); return g ? g.name : ''; };
const inGroup = c => { const g = ui.group; if (g == null || g === GALL) return true; if (g === GNONE) return !groupIdOf(c, grpList()); return c.groupId === g; };
function grpLabel() { return ui.group === GNONE ? t('g_none') : (ui.group && ui.group !== GALL ? grpName(ui.group) : ''); }
function withGroup(c, gid) { if (gid) c.groupId = gid; else delete c.groupId; return c; }
async function groupFromForm(f, ex) {   // the group is typed by name in the client form: an existing name joins it, a new name creates the group
  const inp = f.querySelector('#f-group'); if (!inp) return ex ? groupIdOf(ex, grpList()) : '';
  const name = cleanGroupName(inp.value); if (!name) return '';
  const r = ensureGroups(grpList(), [name]);
  if (r.added) { S.settings = Object.assign({}, S.settings, { groups: r.groups }); if (Store.mode === 'api') await saveSettings(); }   // cloud / local: the client save that follows stores the settings too
  return r.ids[groupKey(name)] || '';
}
function groupField(c) {
  const G = grpList(), cur = c ? grpName(groupIdOf(c, G)) : (ui.group && G.some(g => g.id === ui.group) ? grpName(ui.group) : '');
  return fld('f-group', t('g_fld'), `<input id="f-group" list="f-group-list" maxlength="${GROUP_MAX}" autocomplete="off" placeholder="${esc(t('g_fld_ph'))}" value="${esc(cur)}"><datalist id="f-group-list">${G.map(g => `<option value="${esc(g.name)}">`).join('')}</datalist>`);
}
function groupCard(id, name, list, cls) {
  const act = list.filter(r => r.i.status === 'active' || r.i.status === 'expiring').length, exp = list.filter(r => r.i.status === 'expired').length;
  const due = round2(list.reduce((s, r) => s + r.i.balance, 0));
  const pills = (act ? `<span class="pill ok">${esc(t('kpi_active'))} ${act}</span>` : '') + (exp ? `<span class="pill bad">${esc(t('kpi_expired'))} ${exp}</span>` : '') + (due > 0 ? `<span class="pill warn">${esc(t('f_due'))} ${money(due)}</span>` : '');
  const card = `<button class="gcard ${cls || ''}" data-action="grp-open" data-g="${esc(id)}"><span class="gt"><b dir="auto">${esc(name)}</b><span class="gc">${list.length}</span></span><span class="gp">${pills || '<span class="hint">' + esc(t('g_empty')) + '</span>'}</span></button>`;
  return id === GNONE || id === GALL ? card : `<div class="gwrap">${card}<button class="gdel" data-action="grp-del" data-id="${esc(id)}" title="${esc(t('g_del'))}" aria-label="${esc(t('g_del'))}">${icoTrash}</button></div>`;
}
function groupBarHTML(rowsAll, home) {   // the part above the list: the group cards on the home screen, or «← groups · name» inside a group
  const G = grpList(); if (!G.length) return '';
  const live = rowsAll.filter(r => r.i.status !== 'archived');
  if (home) {
    const none = live.filter(r => !groupIdOf(r.c, G));
    return `<div class="gcards">${G.map(g => groupCard(g.id, g.name, live.filter(r => r.c.groupId === g.id))).join('')}${none.length ? groupCard(GNONE, t('g_none'), none, 'mute') : ''}${groupCard(GALL, t('g_all'), live, 'mute')}</div>
      <div class="gmore"><button class="btn sm" data-action="groups">${esc(t('g_manage'))}</button></div>`;
  }
  if (ui.group == null) return '';
  const nm = ui.group === GALL ? t('g_all') : (ui.group === GNONE ? t('g_none') : grpName(ui.group));
  const n = live.filter(r => inGroup(r.c)).length;
  return `<div class="gbar"><button class="btn sm" data-action="grp-home">${lang === 'ar' ? '→' : '←'} ${esc(t('g_title'))}</button><b dir="auto">${esc(nm)}</b><span class="gc">${n}</span><button class="btn sm" data-action="groups">${esc(t('g_manage'))}</button>${ui.group !== GALL && ui.group !== GNONE ? `<button class="btn sm danger" data-action="grp-del" data-id="${esc(ui.group)}">${icoTrash} ${esc(t('g_del'))}</button>` : ''}</div>`;
}
function openGroups() {
  const G = grpList(), cnt = id => S.clients.filter(c => c.groupId === id).length;
  const rows = G.map(g => `<div class="grow"><input class="gn" data-id="${esc(g.id)}" value="${esc(g.name)}" maxlength="${GROUP_MAX}" aria-label="${esc(t('g_name'))}"><span class="gc">${cnt(g.id)}</span><button type="button" class="btn sm danger" data-action="grp-del" data-id="${esc(g.id)}" aria-label="${esc(t('g_del'))}">${icoTrash}</button></div>`).join('');
  openModal(t('g_title'), `<form data-form="groups"><p class="hint">${esc(t('g_help'))}</p>${rows ? `<div class="glist">${rows}</div>` : ''}
    ${fld('g-new', t('g_add'), `<input id="g-new" maxlength="${GROUP_MAX}" placeholder="${esc(t('g_ph'))}" autocomplete="off">`)}
    <div class="err" role="alert"></div><div class="foot"><button type="button" class="btn" data-action="close">${esc(t('cancel'))}</button><button class="btn pri">${esc(t('save'))}</button></div></form>`);
}
async function applyImportGroups(list) {   // the group names of an imported file become real groups; without a group column the clients join the open group
  const names = list.map(c => c.groupName).filter(Boolean);
  const r = ensureGroups(grpList(), names);
  if (r.added) { S.settings = Object.assign({}, S.settings, { groups: r.groups }); if (Store.mode === 'api') await saveSettings(); }   // the cloud and local saves that follow store the settings too, in the same write
  const open = ui.group && r.groups.some(g => g.id === ui.group) ? ui.group : '';
  list.forEach(c => { const id = c.groupName ? r.ids[groupKey(c.groupName)] : open; delete c.groupName; if (id) c.groupId = id; });
}
function showRaw(text) { const el = $('#rcimg'); if (!el) return; el.innerHTML = `<textarea class="raw" id="raw2" readonly>${esc(text)}</textarea>`; const ta = $('#raw2'); ta.focus(); ta.select(); }
function copyText(text) {
  try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(() => toast(t('t_copied')), () => showRaw(text)); return; } } catch (e) {}
  showRaw(text);
}

/* ---------- reminders: one WhatsApp message per client, marked as sent ---------- */
function reminderMessage(c, i, k) { return k === 'due' ? buildMsg('due', tplVars(c, i)) : waMessage(c, i); }
function openReminders() {
  const sc = $('#modal .sheet'), keep = sc ? sc.scrollTop : 0;
  const lists = reminderLists(S.clients, today(), Number(S.settings.soonDays) || 7), k = ui.rmTab;
  const seg = [['soon', 'f_soon'], ['expired', 'f_expired'], ['due', 'f_due']].map(([key, lab]) => `<button data-action="rmtab" data-k="${key}" aria-pressed="${k === key}">${esc(t(lab))} (${lists[key].length})</button>`).join('');
  const rows = lists[k].map(({ c, i }) => {
    const sent = isReminded(c, i.period, k), info = k === 'due' ? t('due', { x: money(i.balance) }) : esc(daysText(i.daysLeft));
    return `<div class="rm ${sent ? 'done' : ''}"><div><b>${esc(c.name)}</b><span class="hint">${info}</span></div><a class="btn sm ${sent ? '' : 'wa'}" href="${esc(waLink(c.phone, reminderMessage(c, i, k)))}" target="_blank" rel="noopener" data-action="remind" data-id="${esc(c.id)}" data-k="${k}">${icoWa}${esc(sent ? t('rm_sent', { d: fmtDate(c.reminded[k]) }) : t('a_wa'))}</a></div>`;
  }).join('');
  openModal(t('rm_title'), `<div class="seg" role="group" style="justify-self:start">${seg}</div><p class="hint">${esc(t('rm_hint'))}</p>${rows || `<div class="empty">${esc(t('rm_none'))}</div>`}`, true);
  const ns = $('#modal .sheet'); if (ns) ns.scrollTop = keep;
}

/* ---------- revenue page: daily and monthly, downloadable ---------- */
function chartSVG(vals, labels, curIdx) {
  const n = vals.length, W = 360, H = 120, max = Math.max(1, ...vals), top = vals.indexOf(Math.max(...vals)), bw = Math.min(34, W / n * 0.62), gap = (W - bw * n) / (n + 1);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('rv_chart'))}"><line class="grid" x1="0" x2="${W}" y1="92" y2="92"/>`;
  vals.forEach((v, i) => {
    const h = Math.round(v / max * 62), x = gap + i * (bw + gap), cx = x + bw / 2;
    s += `<rect class="bar ${i === curIdx ? 'cur' : ''}" x="${x}" y="${92 - h}" width="${bw}" height="${Math.max(h, v > 0 ? 2 : 0)}" rx="${bw > 12 ? 4 : 1.5}"/>`;
    if (v > 0 && i === top) s += `<text class="val" x="${Math.min(Math.max(cx, 22), W - 22)}" y="${Math.max(86 - h, 10)}">${fmt(v)}</text>`;
    if (labels[i] !== '') s += `<text class="lbl" x="${cx}" y="108">${esc(labels[i])}</text>`;
  });
  return s + '</svg>';
}
const rvSegHTML = () => ['daily', 'monthly', 'cash'].map(v => `<button data-action="rvview" data-v="${v}" aria-pressed="${ui.rvView === v}">${esc(t('rv_' + v))}</button>`).join('');
const signed = d => '\u2066' + (d > 0 ? '+' : (d < 0 ? '-' : '')) + fmt(Math.abs(d)) + ' ' + (S.settings.currency || 'MAD') + '\u2069';
const hhmm = iso => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
function renderCash() {
  const td = today(); if (!ui.cashDate) ui.cashDate = td;
  const date = ui.cashDate, sum = daySummary(S.clients, date), list = dayPayments(S.clients, date), closings = S.settings.closings || {}, cl = closings[date], cur = S.settings.currency || 'MAD';
  const kt = (k, v, cls) => `<div class="kpi static ${cls || ''}"><div class="l">${esc(t(k))}</div><div class="v">${fmt(v)} <span class="u">${esc(cur)}</span></div></div>`;
  let panel;
  if (cl && !ui.reclose) {
    panel = `<h3 class="big">${esc(t('cs_closed'))} · ${esc(t('cs_at', { t: hhmm(cl.closedAt) }))}</h3>
      <div class="summary"><div><small>${esc(t('cs_expected'))}</small>${money(cl.cash)}</div><div><small>${esc(t('cs_counted'))}</small>${money(cl.counted)}</div><div><small>${esc(t('cs_diff'))}</small><b class="diff ${cl.diff === 0 ? 'ok' : 'bad'}">${esc(signed(cl.diff))}</b></div></div>
      ${cl.note ? `<p class="hint">${esc(cl.note)}</p>` : ''}${closingChanged(cl, sum) ? `<div class="banner">${esc(t('cs_changed', { a: fmt(sum.cash) + ' ' + cur, b: fmt(cl.cash) + ' ' + cur }))}</div>` : ''}
      <div class="acts" style="justify-content:flex-start"><button class="btn sm" data-action="reclose">${esc(t('cs_reclose'))}</button></div>`;
  } else {
    const counted = cl ? cl.counted : sum.cash, d0 = closingDiff(counted, sum.cash);
    panel = `<h3 class="big">${esc(t('cs_close'))}</h3><form data-form="close" data-date="${date}"><p class="hint">${esc(t('cs_hint'))}</p>
      <div class="g2">${fld('cs-exp', t('cs_expected'), `<input id="cs-exp" value="${esc(fmt(sum.cash))}" readonly>`)}${fld('cs-counted', t('cs_counted'), `<input id="cs-counted" type="number" inputmode="decimal" min="0" step="any" value="${counted}" data-exp="${sum.cash}">`)}</div>
      <p>${esc(t('cs_diff'))}: <b id="cs-diff" class="diff ${d0 === 0 ? 'ok' : 'bad'}">${esc(signed(d0))}</b></p>
      ${fld('cs-note', t('fld_note'), `<input id="cs-note" value="${esc(cl ? cl.note || '' : '')}">`)}<div class="err" role="alert"></div>
      <div class="foot" style="justify-content:flex-start"><button class="btn pri">${esc(t('cs_close'))}</button></div></form>`;
  }
  const table = list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${esc(t('th_name'))}</th><th>${esc(t('fld_method'))}</th><th class="num">${esc(t('fld_amount'))}</th><th></th></tr></thead><tbody>${list.map(r => `<tr class="${r.voided ? 'zero' : ''}"><td><button class="lnk" data-action="details" data-id="${esc(r.cid)}">${esc(r.name)}</button>${r.voided ? '<span class="demo-tag">' + esc(t('voided')) + '</span>' : ''}</td><td>${esc(t('mt_' + r.method))}</td><td class="num" ${r.voided ? 'style="text-decoration:line-through"' : ''}>${money(r.amount)}</td><td class="num"><button class="btn sm" data-action="receipt" data-id="${esc(r.cid)}" data-per="${esc(r.perId)}" data-pay="${esc(r.payId)}">${esc(t('rc_btn'))}</button></td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">${esc(t('cs_none'))}</div>`;
  const hist = Object.keys(closings).sort().reverse().slice(0, 10);
  const histHTML = hist.length ? `<div class="panel" style="margin-top:14px"><h3>${esc(t('cs_history'))}</h3><div class="tbl-wrap" style="box-shadow:none;border:0"><table class="tbl"><thead><tr><th>${esc(t('rv_date'))}</th><th class="num">${esc(t('cs_counted'))}</th><th class="num">${esc(t('cs_diff'))}</th></tr></thead><tbody>${hist.map(d => `<tr><td>${fmtDate(d)}</td><td class="num">${money(closings[d].counted)}</td><td class="num"><b class="diff ${closings[d].diff === 0 ? 'ok' : 'bad'}">${esc(signed(closings[d].diff))}</b></td></tr>`).join('')}</tbody></table></div><div class="acts" style="justify-content:flex-start;margin-top:10px"><button class="btn sm" data-action="cl-xlsx">${esc(t('cl_xlsx'))}</button><button class="btn sm" data-action="cl-pdf">${esc(t('cl_pdf'))}</button></div></div>` : '';
  $('#pgRevenue').innerHTML = `<div class="rv-tools"><div class="seg" role="group">${rvSegHTML()}</div><input type="date" id="cs-date" value="${date}" max="${td}" aria-label="${esc(t('rv_date'))}" style="padding:.5rem .7rem;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink)"><span class="grow"></span><button class="btn" data-action="rv-dl">${esc(t('rv_dl'))}</button><button class="btn" data-action="rv-pdf">${esc(t('rv_pdf'))}</button></div>
    <div class="kpis">${kt('mt_cash', sum.cash)}${kt('mt_transfer', sum.transfer)}${kt('mt_other', sum.other)}${kt('cs_total', sum.total, 'ok')}</div>
    <div class="panel">${panel}</div><h3 style="font-size:14px;color:var(--muted);font-weight:500;margin:0 0 6px">${esc(t('cs_pays'))}</h3>${table}${histHTML}`;
}
function renderRevenue() {
  if (ui.rvView === 'cash') return renderCash();
  const td = today(), ty = Number(td.slice(0, 4)), tm = Number(td.slice(5, 7)), td_d = Number(td.slice(8, 10)), cur = S.settings.currency || 'MAD', mons = t('months');
  if (!ui.rvYear) { ui.rvYear = ty; ui.rvMon = tm; }
  const years = revenueYears(S.clients, ty); if (!years.includes(ui.rvYear)) { years.push(ui.rvYear); years.sort((a, b) => b - a); }
  const kt = (k, v, cls, unit) => `<div class="kpi static ${cls || ''}"><div class="l">${esc(t(k))}</div><div class="v">${v}${unit ? ' <span class="u">' + esc(cur) + '</span>' : ''}</div></div>`;
  const yearSel = `<select id="rv-year" aria-label="${esc(t('rv_year'))}">${years.map(y => `<option value="${y}" ${y === ui.rvYear ? 'selected' : ''}>${y}</option>`).join('')}</select>`;
  const monSel = `<select id="rv-mon" aria-label="${esc(t('rv_month'))}">${mons.map((m, i) => `<option value="${i + 1}" ${i + 1 === ui.rvMon ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>`;
  const seg = rvSegHTML();
  const none = `<div class="empty">${esc(t('rv_none'))}</div>`;
  let tiles, chart, table;
  if (ui.rvView === 'daily') {
    const rows = revenueDays(S.clients, ui.rvYear, ui.rvMon), paid = rows.filter(r => r.count > 0).reverse();
    const total = round2(rows.reduce((s, r) => s + r.total, 0)), count = rows.reduce((s, r) => s + r.count, 0);
    const todayTotal = revenueDays(S.clients, ty, tm)[td_d - 1].total;
    tiles = kt('rv_today', fmt(todayTotal), '', true) + kt('rv_month_total', fmt(total), '', true) + kt('rv_count', count);
    chart = chartSVG(rows.map(r => r.total), rows.map((r, i) => (i === 0 || (i + 1) % 5 === 0) ? String(i + 1) : ''), ui.rvYear === ty && ui.rvMon === tm ? td_d - 1 : -1);
    table = paid.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${esc(t('rv_date'))}</th><th class="num">${esc(t('rv_count'))}</th><th class="num">${esc(t('rv_total'))}</th></tr></thead><tbody>${paid.map(r => `<tr><td>${fmtDate(r.date)}</td><td class="num">${r.count}</td><td class="num">${money(r.total)}</td></tr>`).join('')}</tbody><tfoot><tr><td>${esc(t('rv_total'))}</td><td class="num">${count}</td><td class="num">${money(total)}</td></tr></tfoot></table></div>` : none;
  } else {
    const rows = revenueMonths(S.clients, ui.rvYear), total = round2(rows.reduce((s, r) => s + r.total, 0)), count = rows.reduce((s, r) => s + r.count, 0);
    const best = rows.reduce((a, b) => (b.total > a.total ? b : a), rows[0]);
    tiles = kt('rv_year_total', fmt(total), '', true) + kt('rv_count', count) + kt('rv_best', best.total > 0 ? esc(mons[Number(best.month.slice(5)) - 1]) : '-');
    chart = chartSVG(rows.map(r => r.total), rows.map((r, i) => mons[i]), ui.rvYear === ty ? tm - 1 : -1);
    table = count ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${esc(t('rv_month'))}</th><th class="num">${esc(t('rv_count'))}</th><th class="num">${esc(t('rv_total'))}</th></tr></thead><tbody>${rows.map((r, i) => `<tr class="${r.count ? '' : 'zero'}"><td>${esc(mons[i])} ${ui.rvYear}</td><td class="num">${r.count || '-'}</td><td class="num">${r.count ? money(r.total) : '-'}</td></tr>`).join('')}</tbody><tfoot><tr><td>${esc(t('rv_total'))}</td><td class="num">${count}</td><td class="num">${money(total)}</td></tr></tfoot></table></div>` : none;
  }
  $('#pgRevenue').innerHTML = `<div class="rv-tools"><div class="seg" role="group">${seg}</div>${ui.rvView === 'daily' ? monSel : ''}${yearSel}<span class="grow"></span><button class="btn" data-action="rv-dl">${esc(t('rv_dl'))}</button><button class="btn" data-action="rv-pdf">${esc(t('rv_pdf'))}</button></div>
    <div class="kpis">${tiles}</div><div class="panel"><h3>${esc(t('rv_chart'))}</h3><div class="chart">${chart}</div></div>${table}`;
}
function downloadRevenue() { exportTable(revenueSpec, 'xlsx'); }

/* ---------- modal ---------- */
function openModal(title, body, wide) {
  $('#modal').innerHTML = `<div class="ov" data-action="bg"><div class="sheet ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="mt"><header><h2 id="mt">${esc(title)}</h2><button class="x" data-action="close" aria-label="${esc(t('close'))}">×</button></header><div class="body">${body}</div></div></div>`;
  const f = $('#modal input:not([type=hidden]),#modal select,#modal textarea'); if (f) f.focus();
}
const closeModal = () => { $('#modal').innerHTML = ''; };
function confirmModal(msg, onYes) { ui.onYes = onYes; openModal(t('m_confirm'), `<p>${esc(msg)}</p><div class="foot"><button class="btn" data-action="close">${esc(t('cancel'))}</button><button class="btn pri" data-action="yes">${esc(t('yes'))}</button></div>`); }
const fld = (id, label, input) => `<label class="f" for="${id}"><span>${esc(label)}</span>${input}</label>`;
const methodSel = (v) => `<select id="f-method">${['cash', 'transfer', 'other'].map(m => `<option value="${m}" ${v === m ? 'selected' : ''}>${esc(t('mt_' + m))}</option>`).join('')}</select>`;
function subFields(d) {
  const plans = S.settings.plans;
  return `${fld('f-plan', t('fld_plan'), `<select id="f-plan"><option value="">${esc(t('fld_custom'))}</option>${plans.map(p => `<option value="${esc(p.id)}" ${p.id === d.planId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`)}
  ${fld('f-planname', t('fld_planname'), `<input id="f-planname" value="${esc(d.planName || '')}">`)}
  <div class="g2">${fld('f-price', t('fld_price'), `<input id="f-price" type="number" inputmode="decimal" min="0" step="any" value="${esc(d.price)}">`)}
  ${fld('f-dur', t('fld_dur'), `<div class="g2"><input id="f-dur" type="number" inputmode="numeric" min="1" step="1" value="${esc(d.value)}"><select id="f-unit"><option value="days" ${d.unit === 'days' ? 'selected' : ''}>${esc(t('u_days'))}</option><option value="months" ${d.unit === 'months' ? 'selected' : ''}>${esc(t('u_months'))}</option></select></div>`)}</div>
  <div class="g2">${fld('f-start', t('fld_start'), `<input id="f-start" type="date" value="${esc(d.start)}">`)}${fld('f-paid', t('fld_paid'), `<input id="f-paid" type="number" inputmode="decimal" min="0" step="any" value="${esc(d.paid || 0)}">`)}</div>
  ${fld('f-method', t('fld_method'), methodSel(d.method || 'cash'))}`;
}
function readSub(root) {
  const g = id => root.querySelector('#' + id).value;
  const price = Number(g('f-price')), value = parseInt(g('f-dur'), 10), unit = g('f-unit'), start = parseDateFlexible(g('f-start')), paid = Number(g('f-paid') || 0);
  if (!isFinite(price) || price < 0 || g('f-price') === '') return { err: 'err_price' };
  if (!(value >= 1)) return { err: 'err_dur' };
  if (!start) return { err: 'err_date' };
  if (!isFinite(paid) || paid < 0) return { err: 'err_amount' };
  if (paid > price) return { err: 'err_paid' };
  return { planName: g('f-planname').trim(), price, value, unit, start, end: periodEnd(start, value, unit), paid, method: g('f-method') };
}
const showErr = (root, key, x) => { const e = root.querySelector('.err'); if (e) e.textContent = t(key, x); };

function openClientForm(c) {
  const isNew = !c, p1 = S.settings.plans[0] || {};
  const d = { planId: p1.id, planName: p1.name || '', price: p1.price != null ? p1.price : 0, value: p1.value || 1, unit: p1.unit || 'months', start: today(), paid: 0, method: 'cash' };
  openModal(isNew ? t('m_new') : t('m_edit'), `<form data-form="client" data-id="${esc(c ? c.id : '')}">
    ${fld('f-name', t('fld_name'), `<input id="f-name" required value="${esc(c ? c.name : '')}" autocomplete="off">`)}
    ${fld('f-phone', t('fld_phone'), `<input id="f-phone" type="tel" inputmode="tel" dir="ltr" required value="${esc(c ? c.phone : '')}">`)}
    ${fld('f-email', t('fld_email'), `<input id="f-email" type="email" inputmode="email" dir="ltr" autocomplete="off" maxlength="200" value="${esc(c ? c.email || '' : '')}">`)}
    ${fld('f-note', t('th_note'), `<textarea id="f-note" rows="2" placeholder="${esc(t('note_ph'))}">${esc(c ? c.note || '' : '')}</textarea>`)}${isNew ? subFields(d) : ''}
    ${groupField(c)}
    <div class="err" role="alert"></div><div class="foot"><button type="button" class="btn" data-action="close">${esc(t('cancel'))}</button><button class="btn pri">${esc(t('save'))}</button></div></form>`);
}
function currentPlanDefaults(c) {
  const cur = currentPeriod(c), plans = S.settings.plans, match = cur && plans.find(p => p.name === cur.planName), p = match || plans[0] || {};
  const start = cur && cur.end >= today() ? addDays(cur.end, 1) : today();
  return { planId: match ? match.id : '', planName: match ? match.name : (cur ? cur.planName : ''), price: match ? match.price : (cur ? cur.price : (p.price || 0)), value: match ? match.value : (p.value || 1), unit: match ? match.unit : (p.unit || 'months'), start, paid: 0, method: 'cash' };
}
function openRenew(c) { openModal(t('m_renew') + ' · ' + c.name, `<form data-form="renew" data-id="${esc(c.id)}">${subFields(currentPlanDefaults(c))}<div class="err" role="alert"></div><div class="foot"><button type="button" class="btn" data-action="close">${esc(t('cancel'))}</button><button class="btn pri">${esc(t('save'))}</button></div></form>`); }
function openPay(c) {
  const owing = (c.periods || []).filter(p => balanceOf(p) > 0).sort((a, b) => a.start.localeCompare(b.start));
  if (!owing.length) { openModal(t('m_pay') + ' · ' + c.name, `<p>${esc(t('no_balance'))}</p><div class="foot"><button class="btn" data-action="close">${esc(t('close'))}</button><button class="btn pri" data-action="renew" data-id="${esc(c.id)}">${esc(t('a_renew'))}</button></div>`); return; }
  const opts = owing.map(p => `<option value="${esc(p.id)}" data-bal="${balanceOf(p)}">${esc((p.planName || '') + ' · ' + fmtDate(p.start) + ' ' + arw() + ' ' + fmtDate(p.end) + ' · ' + t('balance_l') + ' ' + fmt(balanceOf(p)))}</option>`).join('');
  openModal(t('m_pay') + ' · ' + c.name, `<form data-form="pay" data-id="${esc(c.id)}">
    ${owing.length > 1 ? fld('f-per', t('fld_apply'), `<select id="f-per">${opts}</select>`) : `<input type="hidden" id="f-per" value="${esc(owing[0].id)}"><p class="hint">${esc((owing[0].planName || '') + ' · ' + t('balance_l') + ' ' + fmt(balanceOf(owing[0])))} ${esc(S.settings.currency)}</p>`}
    <div class="g2">${fld('f-amount', t('fld_amount'), `<input id="f-amount" type="number" inputmode="decimal" min="0" step="any" value="${balanceOf(owing[0])}">`)}${fld('f-date', t('fld_date'), `<input id="f-date" type="date" value="${today()}">`)}</div>
    ${fld('f-method', t('fld_method'), methodSel('cash'))}<div class="err" role="alert"></div><div class="foot"><button type="button" class="btn" data-action="close">${esc(t('cancel'))}</button><button class="btn pri">${esc(t('save'))}</button></div></form>`);
}
function openDetails(id) {
  const c = S.clients.find(x => x.id === id); if (!c) return closeModal();
  const i = infoOf(c), per = (c.periods || []).slice().sort((a, b) => b.start.localeCompare(a.start)), cur = currentPeriod(c);
  const paidAll = round2((c.periods || []).reduce((s, p) => s + paidOf(p), 0)), priceAll = round2((c.periods || []).reduce((s, p) => s + Number(p.price), 0));
  const pays = p => (p.payments || []).slice().sort((a, b) => b.date.localeCompare(a.date)).map(x => `<div class="pay ${x.voided ? 'v' : ''}"><span>${fmtDate(x.date)} · ${money(x.amount)} · ${esc(t('mt_' + (x.method || 'cash')))}${x.voided ? `<span class="vr">${esc(t('voided'))}: ${esc(x.voidReason || '')}</span>` : ''}</span><span class="acts"><button class="btn sm" data-action="receipt" data-id="${esc(c.id)}" data-per="${esc(p.id)}" data-pay="${esc(x.id)}">${esc(t('rc_btn'))}</button>${x.voided ? '' : `<button class="btn sm danger" data-action="void" data-id="${esc(c.id)}" data-per="${esc(p.id)}" data-pay="${esc(x.id)}">${esc(t('void_btn'))}</button>`}</span></div>`).join('') || `<div class="hint">${esc(t('h_none'))}</div>`;
  const wa = cur && !c.archived ? `<a class="btn sm wa" href="${esc(waLink(c.phone, waMessage(c, i)))}" target="_blank" rel="noopener">${icoWa}${esc(t('a_wa'))}</a>` : '';
  openModal(c.name, `<div class="summary"><div><small>${esc(t('fld_phone').split(' ')[0])}</small>${ph(c.phone)}</div>${c.email ? `<div><small>${esc(t('fld_email').split(' ')[0])}</small><bdi dir="ltr">${esc(c.email)}</bdi></div>` : ''}<div><small>${esc(t('price_l'))}</small>${money(priceAll)}</div><div><small>${esc(t('total_paid'))}</small>${money(paidAll)}</div><div><small>${esc(t('balance_l'))}</small>${money(i.balance)}</div></div>
    ${c.note ? `<p class="hint">${esc(c.note)}</p>` : ''}
    <div class="acts" style="justify-content:flex-start"><button class="btn sm" data-action="edit" data-id="${esc(c.id)}">${esc(t('edit'))}</button>${wa}<button class="btn sm ${c.archived ? '' : 'danger'}" data-action="archive" data-id="${esc(c.id)}">${esc(c.archived ? t('restore') : t('archive'))}</button></div>
    <div class="acts" style="justify-content:flex-start;margin-top:6px"><button class="btn sm" data-action="stmt-xlsx" data-id="${esc(c.id)}">${esc(t('stmt_xlsx'))}</button><button class="btn sm" data-action="stmt-pdf" data-id="${esc(c.id)}">${esc(t('stmt_pdf'))}</button></div>
    <div class="sec">${esc(t('h_history'))}</div>
    ${per.map(p => `<div class="per"><div class="h"><span>${esc(p.planName || '')}${p === cur ? ' · ' + esc(t('cur')) : ''}</span><span>${fmtDate(p.start)} ${arw()} ${fmtDate(p.end)}</span></div><div class="hint">${esc(t('price_l'))} ${money(p.price)} · ${esc(t('total_paid'))} ${money(paidOf(p))} · ${esc(t('balance_l'))} ${money(balanceOf(p))}</div>${pays(p)}<div class="acts" style="justify-content:flex-start"><button class="btn sm" data-action="editper" data-id="${esc(c.id)}" data-per="${esc(p.id)}">${esc(t('edit_period'))}</button></div></div>`).join('')}`, true);
}
function openPeriodForm(c, per) {
  openModal(t('m_period'), `<form data-form="period" data-id="${esc(c.id)}" data-per="${esc(per.id)}">${fld('f-planname', t('fld_planname'), `<input id="f-planname" value="${esc(per.planName || '')}">`)}
    <div class="g2">${fld('f-start', t('fld_start'), `<input id="f-start" type="date" value="${esc(per.start)}">`)}${fld('f-end', t('fld_end'), `<input id="f-end" type="date" value="${esc(per.end)}">`)}</div>
    ${fld('f-price', t('fld_price'), `<input id="f-price" type="number" inputmode="decimal" min="0" step="any" value="${esc(per.price)}">`)}<div class="err" role="alert"></div>
    <div class="foot"><button type="button" class="btn" data-action="details" data-id="${esc(c.id)}">${esc(t('cancel'))}</button><button class="btn pri">${esc(t('save'))}</button></div></form>`);
}
function openVoid(c, perId, payId) {
  openModal(t('m_void'), `<form data-form="void" data-id="${esc(c.id)}" data-per="${esc(perId)}" data-pay="${esc(payId)}">${fld('f-reason', t('fld_reason'), '<textarea id="f-reason" rows="2" required></textarea>')}<div class="err" role="alert"></div><div class="foot"><button type="button" class="btn" data-action="details" data-id="${esc(c.id)}">${esc(t('cancel'))}</button><button class="btn danger">${esc(t('void_btn'))}</button></div></form>`);
}
function planRow(p) {
  return `<div class="planrow">${fld('', t('fld_planname'), `<input class="pn" value="${esc(p.name)}">`)}${fld('', t('fld_price'), `<input class="pp" type="number" min="0" step="any" value="${esc(p.price)}">`)}${fld('', t('fld_dur'), `<input class="pv" type="number" min="1" step="1" value="${esc(p.value)}">`)}${fld('', t('fld_dur'), `<select class="pu"><option value="days" ${p.unit === 'days' ? 'selected' : ''}>${esc(t('u_days'))}</option><option value="months" ${p.unit === 'months' ? 'selected' : ''}>${esc(t('u_months'))}</option></select>`)}<button type="button" class="btn sm" data-action="rmplan">${esc(t('remove'))}</button></div>`;
}
function openSettings() {
  const s = S.settings, hasDemo = S.clients.some(c => c.demo);
  ui.logoDraft = undefined;
  const bizFieldsHTML = fld('s-phone', t('s_phone'), `<input id="s-phone" type="tel" value="${esc(s.bizPhone || '')}" maxlength="30">`) + fld('s-addr', t('s_addr'), `<input id="s-addr" value="${esc(s.bizAddress || '')}" maxlength="90">`)
    + `<div class="f"><span>${esc(t('s_logo'))}</span><div class="logorow"><img id="s-logo-img" alt="" hidden><input id="s-logo" type="file" accept="image/*"><button type="button" class="btn sm" data-action="logorm" hidden>${esc(t('s_logo_rm'))}</button></div></div>`
    + fld('s-note', t('s_rcnote'), `<textarea id="s-note" rows="2" maxlength="220">${esc(s.rcNote || '')}</textarea>`);
  const msgKinds = [['soon', 'f_soon'], ['expired', 'f_expired'], ['due', 'f_due']], varBtns = [['name', 'mv_name'], ['date', 'mv_date'], ['days', 'mv_days'], ['amount', 'mv_amount'], ['business', 'mv_biz']];
  const msgsHTML = `<div class="sec">${esc(t('s_msgs'))}</div><p class="hint">${esc(t('s_msgs_help'))}</p>` + msgKinds.map(([k, lab]) => fld('s-msg-' + k, t(lab), `<textarea id="s-msg-${k}" class="msgtpl" data-k="${k}" rows="3">${esc(isoPH(stripIso(s[MSG_KEYS[k]]).trim() || defaultTpl(k)))}</textarea>`)
    + `<div class="mvars">${varBtns.map(([v, l2]) => `<button type="button" class="btn sm" data-action="msgins" data-k="${k}" data-v="${v}">+ ${esc(t(l2))}</button>`).join('')}<button type="button" class="btn sm" data-action="msgreset" data-k="${k}">${esc(t('s_msg_reset'))}</button></div><div class="mprev" id="pv-${k}"></div>`).join('');
  const pinHTML = `<div class="sec">${esc(t('pin_title'))}</div><form data-form="pin"><p class="hint">${esc(s.pinHash ? t('pin_help') : t('pin_off'))}</p>${s.pinHash ? fld('p-cur', t('pin_cur'), '<input id="p-cur" type="password" inputmode="numeric" maxlength="6" autocomplete="off">') : ''}
    <div class="g2">${fld('p-new', t('pin_new'), '<input id="p-new" type="password" inputmode="numeric" maxlength="6" autocomplete="off">')}${fld('p-new2', t('pin_confirm'), '<input id="p-new2" type="password" inputmode="numeric" maxlength="6" autocomplete="off">')}</div>
    <div class="err" role="alert"></div><div class="foot" style="justify-content:flex-start"><button class="btn pri">${esc(t('pin_set'))}</button>${s.pinHash ? `<button type="button" class="btn danger" data-action="pinremove">${esc(t('pin_remove'))}</button>` : ''}</div></form>`;
  openModal(t('m_settings'), `<form data-form="settings">
    <div class="g2">${fld('s-biz', t('s_business'), `<input id="s-biz" value="${esc(s.business)}">`)}${fld('s-cur', t('s_currency'), `<input id="s-cur" value="${esc(s.currency)}" maxlength="8">`)}</div>
    ${fld('s-soon', t('s_soon'), `<input id="s-soon" type="number" min="1" max="60" step="1" value="${esc(s.soonDays)}">`)}
    ${bizFieldsHTML}
    <div class="sec">${esc(t('s_plans'))}</div><div id="plans">${s.plans.map(planRow).join('')}</div>
    <div><button type="button" class="btn sm" data-action="addplan">${esc(t('add_plan'))}</button></div>
    ${msgsHTML}
    <div class="sec">${esc(t('s_mail_sec'))}</div><label class="ck"><input type="checkbox" id="s-emailrem" ${s.emailReminders !== false ? 'checked' : ''}><span>${esc(t('s_email_rem'))}</span></label><label class="ck"><input type="checkbox" id="s-digest" ${s.ownerDigest !== false ? 'checked' : ''}><span>${esc(t('s_digest'))}</span></label><p class="hint">${esc(t('s_mail_help'))}</p>
    <div class="err" role="alert"></div><div class="foot"><button type="button" class="btn" data-action="close">${esc(t('cancel'))}</button><button class="btn pri">${esc(t('save'))}</button></div></form>
    ${pinHTML}<div class="sec">${esc(t('s_data'))}</div>
    <div class="acts" style="justify-content:flex-start"><button class="btn sm" data-action="exp-clients">${esc(t('d_clients'))}</button><button class="btn sm" data-action="pdf-clients-all">${esc(t('d_clients_pdf'))}</button><button class="btn sm" data-action="exp-pay">${esc(t('d_pay'))}</button><button class="btn sm" data-action="pdf-pay">${esc(t('d_pay_pdf'))}</button><button class="btn sm" data-action="backup">${esc(t('d_backup'))}</button><button class="btn sm" data-action="restore">${esc(t('d_restore'))}</button>
    <button class="btn sm" data-action="groups">${esc(t('g_title'))}</button><button class="btn sm" data-action="import">${esc(t('d_import'))}</button><button class="btn sm" data-action="tpl">${esc(t('d_tpl'))}</button><button class="btn sm" data-action="demo">${esc(t('d_demo'))}</button>${hasDemo ? `<button class="btn sm" data-action="demo-rm">${esc(t('d_demo_rm'))}</button>` : ''}<button class="btn sm danger" data-action="wipe">${esc(t('d_wipe'))}</button></div>
    <p class="hint">${esc(t('d_help'))}</p><div class="sec">${esc(t('a_account'))}</div><p class="hint"><bdi dir="ltr">${esc(Acc.email)}</bdi></p><div class="acts" style="justify-content:flex-start"><button class="btn sm" data-action="logout">${esc(t('a_logout'))}</button>${Acc.isAdmin ? `<a class="btn sm" href="/admin">${esc(t('adm_open'))}</a>` : ''}</div>`, true);
  showLogoPreview(); updatePreviews();
}

/* ---------- files ---------- */
async function saveFile(name, text) {
  try {
    const dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
    if (dl) { await dl.save({ filename: name, data: text }); toast(t('t_file')); return; }
  } catch (e) { if (e && e.code === 'declined') return; }
  const ext = name.split('.').pop();
  if (await saveBlob(name, new Blob([ext === 'csv' && text.charCodeAt(0) !== 0xFEFF ? '\ufeff' + text : text], { type: ext === 'csv' ? 'text/csv;charset=utf-8' : 'application/json' }))) return;
  openModal(name, `<p class="hint">${esc(t('copy_hint', { ext: '.' + ext }))}</p><textarea class="raw" id="raw" readonly>${esc(text)}</textarea><div class="foot"><button class="btn" data-action="close">${esc(t('close'))}</button><button class="btn pri" data-action="copyraw">${esc(t('copy'))}</button></div>`, true);
}
const stamp = () => today().replace(/-/g, '');
const backup = () => saveFile('karni-backup-' + stamp() + '.json', JSON.stringify({ app: 'karni', version: 1, exportedAt: new Date().toISOString(), settings: S.settings, clients: S.clients }, null, 1));
const template = () => saveFile('karni-import-template.csv', toCSV([['name', 'phone', 'plan', 'price', 'start', 'end', 'paid', 'note'], ['Youssef Benali', '0600000000', 'Mensuel', '200', '2026-11-01', '2026-11-30', '200', ''], ['Salma Idrissi', '0700000000', 'Mensuel', '200', '01/11/2026', '30/11/2026', '100', 'Parrainée par Youssef']]));
const readFile = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsText(f, 'utf-8'); });

/* ---------- demo data ---------- */
function demoClients() {
  const td = today(), names = ['يوسف بنعلي', 'Salma El Idrissi', 'Hamza Alaoui', 'إيمان الطازي', 'Reda Berrada', 'Khadija Lahlou', 'أنس الشرايبي', 'Sara Benjelloun', 'Mehdi Fassi', 'Nada Amrani', 'عمر القيطوني', 'Hajar Skalli'];
  const offs = [-25, 3, 12, -2, 20, 6, -40, 1, 27, 0, 9, -8];
  return names.map((n, k) => {
    const plan = S.settings.plans[k % Math.min(2, S.settings.plans.length || 1)] || { name: 'Mensuel', price: 200, value: 1, unit: 'months' };
    const end = addDays(td, offs[k]), start = addDays(end, -(plan.unit === 'months' ? 30 * plan.value : plan.value) + 1);
    const price = Number(plan.price), paid = k % 4 === 1 ? Math.round(price / 2) : (k % 7 === 6 ? 0 : price);
    const payDate = start <= td ? start : td;
    return { id: makeId(), name: n, phone: '+21260000' + String(1000 + k), archived: false, demo: true, createdAt: start, periods: [{ id: makeId(), planName: plan.name, start, end, price, payments: paid > 0 ? [{ id: makeId(), amount: paid, date: payDate, method: 'cash' }] : [] }] };
  });
}

/* ---------- events ---------- */
const byId = id => S.clients.find(c => c.id === id);
const H = {
  lang() { lang = lang === 'ar' ? 'fr' : 'ar'; S.settings.lang = lang; S.langTouched = true; saveSettings(); mountShell(); },
  filter(el) { ui.filter = el.dataset.f; ui.page = 'clients'; render(); },
  page(el) { ui.page = el.dataset.p; render(); },
  receipt(el) { openReceipt(el.dataset.id, el.dataset.per, el.dataset.pay); },
  async rcpng() {
    const d = ui.rc; if (!d) return; const cv = await receiptCanvas(d), blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    try { const dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null; if (dl && blob) { await dl.save({ filename: 'karni-receipt-' + d.no + '.png', data: blob }); toast(t('t_file')); return; } } catch (e) { if (e && e.code === 'declined') return; }
    $('#rcimg').innerHTML = `<p class="hint">${esc(t('rc_img_hint'))}</p><img alt="${esc(d.no)}" style="max-width:100%;border-radius:10px;border:1px solid var(--line)" src="${cv.toDataURL('image/png')}">`;
  },
  async rcpdf() {
    const d = ui.rc; if (!d) return; const cv = await receiptCanvas(d);
    if (!(await saveBlob('karni-receipt-' + d.no + '.pdf', receiptPDF(cv)))) toast(t('t_fail'));
  },
  msgins(el) {
    const ta = $('#s-msg-' + el.dataset.k); if (!ta) return;
    const tok = '⁦{' + el.dataset.v + '}⁩', a = ta.selectionStart == null ? ta.value.length : ta.selectionStart, b = ta.selectionEnd == null ? a : ta.selectionEnd;
    ta.value = ta.value.slice(0, a) + tok + ta.value.slice(b); ta.focus(); ta.selectionStart = ta.selectionEnd = a + tok.length; updatePreview(el.dataset.k);
  },
  msgreset(el) { const ta = $('#s-msg-' + el.dataset.k); if (ta) { ta.value = isoPH(defaultTpl(el.dataset.k)); updatePreview(el.dataset.k); } },
  logorm() { ui.logoDraft = ''; showLogoPreview(); },
  rccopy() { if (ui.rc) copyText(receiptText(ui.rc)); },
  reminders() { openReminders(); },
  rmtab(el) { ui.rmTab = el.dataset.k; openReminders(); },
  remind(el) {
    const c = byId(el.dataset.id), k = el.dataset.k, p = c && currentPeriod(c); if (!p) return;
    const r = Object.assign({ periodId: p.id }, c.reminded && c.reminded.periodId === p.id ? c.reminded : {}); r[k] = today();
    saveClient(Object.assign({}, c, { reminded: r })); setTimeout(() => { if ($('#modal .sheet h2') && $('#modal [data-action=rmtab]')) openReminders(); }, 400);
  },
  rvview(el) { ui.rvView = el.dataset.v; render(); },
  'rv-dl': downloadRevenue,
  view(el) { ui.view = el.dataset.v; try { localStorage.setItem('karni.view', ui.view); } catch (e) {} render(); },
  add() { openClientForm(null); }, settings() { openSettings(); }, close() { closeModal(); }, bg(el, e) { if (e.target === el) closeModal(); },
  pay(el) { openPay(byId(el.dataset.id)); }, renew(el) { openRenew(byId(el.dataset.id)); }, details(el) { openDetails(el.dataset.id); },
  edit(el) { openClientForm(byId(el.dataset.id)); },
  editper(el) { const c = byId(el.dataset.id), per = c.periods.find(p => p.id === el.dataset.per); requirePin(() => openPeriodForm(c, per)); },
  void(el) { const c = byId(el.dataset.id), per = el.dataset.per, pay = el.dataset.pay; requirePin(() => openVoid(c, per, pay)); },
  reclose() { ui.reclose = true; render(); },
  pinremove(el) {
    const f = el.closest('form'), v = f.querySelector('#p-cur') ? f.querySelector('#p-cur').value : '';
    pinOk(v).then(async r => { if (r.wait) return showErr(f, 'pin_wait', { s: r.wait }); if (!r.ok) return showErr(f, 'pin_bad'); const st = Object.assign({}, S.settings); delete st.pinHash; delete st.pinSalt; S.settings = st; await saveSettings(); toast(t('pin_removed')); openSettings(); });
  },
  archive(el) { const c = byId(el.dataset.id); const nc = Object.assign({}, c, { archived: !c.archived }); saveClient(nc).then(ok => { if (ok) { toast(t(nc.archived ? 't_archived' : 't_restored')); closeModal(); } }); },
  del(el) { const c = byId(el.dataset.id); confirmModal(t('c_del', { n: c.name }), () => saveClient(Object.assign({}, c, { archived: true })).then(ok => { if (ok) toast(t('t_archived')); })); },
  delperm(el) { const c = byId(el.dataset.id); requirePin(() => confirmModal(t('c_delperm', { n: c.name }), () => removeClients([c.id]).then(() => toast(t('t_deleted'))))); },
  logout() { logout(); },
  yes() { const f = ui.onYes; ui.onYes = null; closeModal(); if (f) f(); },
  addplan() { $('#plans').insertAdjacentHTML('beforeend', planRow({ name: '', price: 0, value: 1, unit: 'months' })); },
  rmplan(el) { el.closest('.planrow').remove(); },
  'exp-clients'() { exportTable(allClientsSpec, 'xlsx'); }, 'exp-pay'() { exportTable(paymentsSpec, 'xlsx'); }, backup, tpl: template,
  'pdf-clients-all'() { exportTable(allClientsSpec, 'pdf'); }, 'pdf-pay'() { exportTable(paymentsSpec, 'pdf'); }, 'rv-pdf'() { exportTable(revenueSpec, 'pdf'); },
  'pdf-clients'() { clientsPicker(); },
  'pk-all'() { const pk = ui.pick; if (pk) { pickVisible().forEach(r => pk.sel.add(r.c.id)); pickPaint(); } },
  'pk-none'() { const pk = ui.pick; if (pk) { pickVisible().forEach(r => pk.sel.delete(r.c.id)); pickPaint(); } },
  'pk-go'(el) { const pk = ui.pick; if (!pk) return; const rows = pk.rows.filter(r => pk.sel.has(r.c.id)); if (!rows.length) return; const k = el.dataset.k === 'xlsx' ? 'xlsx' : 'pdf'; ui.pick = null; closeModal(); exportTable(() => pk.build[k](rows), k); },
  'stmt-xlsx'(el) { const c = byId(el.dataset.id); if (c) exportTable(() => statementSpec(c), 'xlsx'); },
  'stmt-pdf'(el) { const c = byId(el.dataset.id); if (c) exportTable(() => statementSpec(c), 'pdf'); },
  'cl-xlsx'() { exportTable(closingsSpec, 'xlsx'); }, 'cl-pdf'() { exportTable(closingsSpec, 'pdf'); },
  restore() { requirePin(() => $('#fileRestore').click()); }, import() { $('#fileImport').click(); },
  demo() { bulkSave(demoClients(), 'demo').then(() => { toast(t('t_saved')); closeModal(); }); },
  'demo-rm'() { removeClients(S.clients.filter(c => c.demo).map(c => c.id), 'demo').then(() => { toast(t('t_saved')); closeModal(); }); },
  wipe() { requirePin(() => confirmModal(t('c_wipe'), () => removeClients(S.clients.map(c => c.id), 'wipe').then(() => toast(t('t_saved'))))); },
  copyraw() { const ta = $('#raw'); ta.select(); let ok = false; try { if (navigator.clipboard) { navigator.clipboard.writeText(ta.value).then(() => toast(t('t_copied')), () => { document.execCommand && document.execCommand('copy'); toast(t('t_copied')); }); ok = true; } } catch (e) {} if (!ok) { try { document.execCommand('copy'); toast(t('t_copied')); } catch (e) {} } }
};
document.addEventListener('click', e => { const el = e.target.closest('[data-action]'); if (!el) return; const h = H[el.dataset.action]; if (h) h(el, e); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#modal').innerHTML) closeModal(); });
document.addEventListener('input', e => {
  if (e.target.id === 'q') { ui.q = e.target.value; render(); }
  if (e.target.id === 'cs-counted') { const d = closingDiff(e.target.value === '' ? 0 : e.target.value, e.target.dataset.exp), el = $('#cs-diff'); if (el) { el.textContent = signed(d); el.className = 'diff ' + (d === 0 ? 'ok' : 'bad'); } }
});
document.addEventListener('change', e => {
  if (e.target.id !== 'f-plan') return;
  const p = S.settings.plans.find(x => x.id === e.target.value); if (!p) return;
  $('#f-planname').value = p.name; $('#f-price').value = p.price; $('#f-dur').value = p.value; $('#f-unit').value = p.unit;
});
document.addEventListener('change', e => {
  if (e.target.id === 'cs-date') { ui.cashDate = e.target.value || today(); ui.reclose = false; render(); }
  if (e.target.id === 'rv-year') { ui.rvYear = Number(e.target.value); render(); }
  if (e.target.id === 'rv-mon') { ui.rvMon = Number(e.target.value); render(); }
  if (e.target.id === 'f-per') { const o = e.target.selectedOptions[0]; if (o && o.dataset.bal) $('#f-amount').value = o.dataset.bal; }
});

function requirePin(action) {
  if (!S.settings.pinHash) return action();
  ui.pinAction = action;
  openModal(t('pin_title'), `<form data-form="pinask"><p class="hint">${esc(t('pin_ask'))}</p>${fld('f-pin', t('pin_title'), '<input id="f-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="6" required>')}<div class="err" role="alert"></div><div class="foot"><button type="button" class="btn" data-action="close">${esc(t('cancel'))}</button><button class="btn pri">${esc(t('m_confirm'))}</button></div></form>`);
}
async function pinOk(pin) {
  const now = Date.now();
  if (now < (ui.pinLock || 0)) return { wait: Math.ceil((ui.pinLock - now) / 1000) };
  if ((await hashPin(pin, S.settings.pinSalt)) === S.settings.pinHash) { ui.pinFails = 0; return { ok: true }; }
  ui.pinFails = (ui.pinFails || 0) + 1; if (ui.pinFails >= 5) { ui.pinLock = now + 30000; ui.pinFails = 0; }
  return { ok: false };
}
const forms = {
  async pinask(f) {
    const r = await pinOk(f.querySelector('#f-pin').value);
    if (r.wait) return showErr(f, 'pin_wait', { s: r.wait }); if (!r.ok) return showErr(f, 'pin_bad');
    const a = ui.pinAction; ui.pinAction = null; closeModal(); if (a) a();
  },
  async pin(f) {
    const cur = f.querySelector('#p-cur'), n1 = f.querySelector('#p-new').value, n2 = f.querySelector('#p-new2').value;
    if (S.settings.pinHash) { const r = await pinOk(cur ? cur.value : ''); if (r.wait) return showErr(f, 'pin_wait', { s: r.wait }); if (!r.ok) return showErr(f, 'pin_bad'); }
    if (!/^\d{4,6}$/.test(n1)) return showErr(f, 'pin_err_fmt'); if (n1 !== n2) return showErr(f, 'pin_err_match');
    const salt = makeId(); S.settings = Object.assign({}, S.settings, { pinSalt: salt, pinHash: await hashPin(n1, salt) });
    await saveSettings(); toast(t('pin_saved')); openSettings();
  },
  async close(f) {
    const date = f.dataset.date, sum = daySummary(S.clients, date), counted = Number(f.querySelector('#cs-counted').value);
    if (!isFinite(counted) || counted < 0 || f.querySelector('#cs-counted').value === '') return showErr(f, 'err_amount');
    const rec = { cash: sum.cash, transfer: sum.transfer, other: sum.other, total: sum.total, counted: round2(counted), diff: closingDiff(counted, sum.cash), note: f.querySelector('#cs-note').value.trim(), closedAt: new Date().toISOString() };
    S.settings = Object.assign({}, S.settings, { closings: Object.assign({}, S.settings.closings || {}, { [date]: rec }) });
    ui.reclose = false; await saveSettings(); render(); toast(t('t_saved'));
  },
  async client(f) {
    const id = f.dataset.id, ex = id ? byId(id) : null, name = f.querySelector('#f-name').value.trim(), phone = normalizePhone(f.querySelector('#f-phone').value);
    if (!name) return showErr(f, 'err_name'); if (!phone) return showErr(f, 'err_phone');
    if (S.clients.some(c => c.phone === phone && c.id !== id)) return showErr(f, 'err_dup');
    const email = f.querySelector('#f-email').value.trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showErr(f, 'err_email');
    if (ex) { const ok = await saveClient(withGroup(Object.assign({}, ex, { name, phone, email: email || undefined, note: f.querySelector('#f-note').value.trim() }), await groupFromForm(f, ex))); if (ok) { toast(t('t_saved')); openDetails(ex.id); } return; }
    const s = readSub(f); if (s.err) return showErr(f, s.err);
    const perId = makeId(), payId = makeId();
    const note = f.querySelector('#f-note').value.trim();
    const c = Object.assign({ id: makeId(), name, phone, archived: false, createdAt: today() }, email ? { email } : {}, note ? { note } : {}, { periods: [{ id: perId, planName: s.planName, start: s.start, end: s.end, price: s.price, payments: s.paid > 0 ? [{ id: payId, amount: s.paid, date: today(), method: s.method }] : [] }] });
    withGroup(c, await groupFromForm(f, null));
    if (await saveClient(c)) { toast(t('t_saved')); if (s.paid > 0) openReceipt(c.id, perId, payId); else closeModal(); }
  },
  async renew(f) {
    const c = byId(f.dataset.id), s = readSub(f); if (s.err) return showErr(f, s.err);
    const payId = makeId(), per = { id: makeId(), planName: s.planName, start: s.start, end: s.end, price: s.price, payments: s.paid > 0 ? [{ id: payId, amount: s.paid, date: today(), method: s.method }] : [] };
    if (await saveClient(Object.assign({}, c, { periods: (c.periods || []).concat([per]) }))) { toast(t('t_renewed')); if (s.paid > 0) openReceipt(c.id, per.id, payId); else closeModal(); }
  },
  async pay(f) {
    const c = byId(f.dataset.id), per = c.periods.find(p => p.id === f.querySelector('#f-per').value), amount = Number(f.querySelector('#f-amount').value), date = parseDateFlexible(f.querySelector('#f-date').value);
    if (!(amount > 0)) return showErr(f, 'err_amount'); if (!date) return showErr(f, 'err_date');
    if (amount > balanceOf(per)) return showErr(f, 'err_over', { x: fmt(balanceOf(per)) });
    const payId = makeId(), np = Object.assign({}, per, { payments: (per.payments || []).concat([{ id: payId, amount: round2(amount), date, method: f.querySelector('#f-method').value }]) });
    if (await saveClient(Object.assign({}, c, { periods: c.periods.map(p => p.id === per.id ? np : p) }))) { toast(t('t_paid')); openReceipt(c.id, per.id, payId); }
  },
  async period(f) {
    const c = byId(f.dataset.id), per = c.periods.find(p => p.id === f.dataset.per);
    const start = parseDateFlexible(f.querySelector('#f-start').value), end = parseDateFlexible(f.querySelector('#f-end').value), price = Number(f.querySelector('#f-price').value);
    if (!start || !end) return showErr(f, 'err_date'); if (end < start) return showErr(f, 'err_range'); if (!isFinite(price) || price < 0) return showErr(f, 'err_price');
    const np = Object.assign({}, per, { planName: f.querySelector('#f-planname').value.trim(), start, end, price });
    if (await saveClient(Object.assign({}, c, { periods: c.periods.map(p => p.id === per.id ? np : p) }))) { toast(t('t_saved')); openDetails(c.id); }
  },
  async void(f) {
    const reason = f.querySelector('#f-reason').value.trim(); if (!reason) return showErr(f, 'err_reason');
    const c = byId(f.dataset.id), per = c.periods.find(p => p.id === f.dataset.per);
    const np = Object.assign({}, per, { payments: per.payments.map(x => x.id === f.dataset.pay ? Object.assign({}, x, { voided: true, voidReason: reason, voidedAt: today() }) : x) });
    if (await saveClient(Object.assign({}, c, { periods: c.periods.map(p => p.id === per.id ? np : p) }))) { toast(t('t_voided')); openDetails(c.id); }
  },
  async settings(f) {
    const plans = [...f.querySelectorAll('.planrow')].map((r, k) => ({ id: 'p' + makeId().slice(0, 6) + k, name: r.querySelector('.pn').value.trim(), price: Number(r.querySelector('.pp').value) || 0, value: Math.max(1, parseInt(r.querySelector('.pv').value, 10) || 1), unit: r.querySelector('.pu').value })).filter(p => p.name);
    const soon = parseInt(f.querySelector('#s-soon').value, 10);
    const getMsg = k => { const v = stripIso(f.querySelector('#s-msg-' + k).value).trim(); return !v || v === defaultTpl(k) ? '' : v; };
    S.settings = Object.assign({}, S.settings, { business: f.querySelector('#s-biz').value.trim(), currency: f.querySelector('#s-cur').value.trim() || 'MAD', soonDays: soon >= 1 ? soon : 7, plans, bizPhone: f.querySelector('#s-phone').value.trim(), bizAddress: f.querySelector('#s-addr').value.trim(), rcNote: f.querySelector('#s-note').value.trim(), bizLogo: ui.logoDraft !== undefined ? ui.logoDraft : (S.settings.bizLogo || ''), msgSoon: getMsg('soon'), msgExpired: getMsg('expired'), msgDue: getMsg('due'), emailReminders: f.querySelector('#s-emailrem').checked, ownerDigest: f.querySelector('#s-digest').checked });
    await saveSettings(); render(); toast(t('t_saved')); closeModal();
  }
};
document.addEventListener('submit', e => { e.preventDefault(); const h = forms[e.target.dataset.form]; if (h) h(e.target); });
async function resizeLogo(file) {
  try {
    const url = URL.createObjectURL(file), im = await loadImg(url); URL.revokeObjectURL(url);
    if (!im || !im.width || !im.height) return '';
    const k = Math.min(1, 240 / Math.max(im.width, im.height)), w = Math.max(1, Math.round(im.width * k)), h = Math.max(1, Math.round(im.height * k));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(im, 0, 0, w, h);
    let out = cv.toDataURL('image/png');
    if (out.length > 90000) { const c2 = document.createElement('canvas'); c2.width = w; c2.height = h; const g = c2.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(im, 0, 0, w, h); out = c2.toDataURL('image/jpeg', 0.82); }
    return validLogo(out);
  } catch (e) { return ''; }
}
function showLogoPreview() {
  const u = validLogo(ui.logoDraft !== undefined ? ui.logoDraft : S.settings.bizLogo), im = $('#s-logo-img'), rm = $('#modal [data-action="logorm"]');
  if (im) { im.hidden = !u; if (u) im.src = u; else im.removeAttribute('src'); } if (rm) rm.hidden = !u;
}
document.addEventListener('input', e => { const el = e.target; if (!el || !el.classList) return; if (el.classList.contains('msgtpl')) updatePreview(el.dataset.k); else if (el.id === 's-biz' || el.id === 's-cur') updatePreviews(); });
document.addEventListener('change', async e => {
  const el = e.target; if (!el || el.id !== 's-logo' || !el.files || !el.files[0]) return;
  const f = el.files[0]; el.value = ''; const u = await resizeLogo(f);
  if (u) { ui.logoDraft = u; showLogoPreview(); } else toast(t('logo_bad'), true);
});

Object.assign(H, {
  'imp-n2'() { if (ui.imp) { ui.imp.n2 = true; impModal(); } },
  'imp-hr'() { if (ui.imp) { ui.imp.showHr = true; impModal(); } },
  async 'imp-go'() {
    const I = ui.imp; if (!I || !I.res || !I.res.ok.length) return;
    const list = I.res.ok, skip = I.res.skipped.length; ui.imp = null;
    await applyImportGroups(list); closeModal(); await bulkSave(list, 'import'); toast(t('import_res', { ok: list.length, skip }));
  }
});
document.addEventListener('change', e => {
  const el = e.target, I = ui.imp; if (!I || !el || !el.id || el.id.slice(0, 4) !== 'imp-') return;
  if (el.id === 'imp-sheet') impSheet(+el.value);
  else if (el.id === 'imp-hr') { I.hr = +el.value; impDetect(); impModal(); }
  else if (el.id.slice(0, 6) === 'imp-c-') { I.map[el.id.slice(6)] = +el.value; impPaint(); }
});
$('#fileImport').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  toast(t('imp_reading')); await openImport(file);
});

Object.assign(forms, {
  async groups(f) {
    const old = grpList(), seen = new Set(), out = [];
    for (const inp of f.querySelectorAll('.gn')) {
      const name = cleanGroupName(inp.value), k = groupKey(name);
      if (!name || !k) return showErr(f, 'g_err_empty');
      if (seen.has(k)) return showErr(f, 'g_err_dup'); seen.add(k);
      out.push({ id: inp.dataset.id, name });
    }
    const nn = cleanGroupName(f.querySelector('#g-new').value);
    if (nn) { const k = groupKey(nn); if (!k || seen.has(k)) return showErr(f, 'g_err_dup'); const r = ensureGroups(out, [nn]); out.splice(0, out.length, ...r.groups); }
    S.settings = Object.assign({}, S.settings, { groups: out });
    await saveSettings(); render(); closeModal(); toast(t('t_saved'));
  }
});
Object.assign(H, {
  groups() { openGroups(); },
  'grp-open'(el) { ui.group = el.dataset.g; ui.filter = 'all'; render(); window.scrollTo(0, 0); },
  'grp-home'() { ui.group = null; ui.filter = 'all'; ui.q = ''; const q = $('#q'); if (q) q.value = ''; render(); },
  'grp-del'(el) {
    const id = el.dataset.id, g = grpList().find(x => x.id === id), fromModal = !!el.closest('#modal'); if (!g) return;
    confirmModal(t('g_c_del', { n: g.name }), async () => {
      const mine = S.clients.filter(c => c.groupId === id).map(c => withGroup(Object.assign({}, c), ''));
      S.settings = Object.assign({}, S.settings, { groups: grpList().filter(x => x.id !== id) });
      if (ui.group === id) ui.group = null;
      if (Store.mode === 'api' || !mine.length) await saveSettings(); if (mine.length) await bulkSave(mine); render(); if (fromModal) openGroups();   // cloud / local: one write for the settings and the clients
    });
  }
});
$('#fileRestore').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  let data; try { data = JSON.parse(await readFile(file)); } catch (err) { data = null; }
  if (!data || data.app !== 'karni' || !Array.isArray(data.clients)) { toast(t('restore_bad'), true); return; }
  confirmModal(t('c_restore', { n: data.clients.length }), async () => {
    const old = S.clients.map(c => c.id); S.settings = Object.assign(defaultSettings(), data.settings || {}); await saveSettings();
    await removeClients(old.filter(id => !data.clients.some(c => c.id === id)), 'restore'); await bulkSave(data.clients, 'restore'); render(); toast(t('t_saved'));
  });
});

/* ---------- start ---------- */
initStorage();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});

}

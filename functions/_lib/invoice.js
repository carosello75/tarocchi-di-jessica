// Ricevuta PDF dell'ordine (sostituisce il plugin "PDF Invoices & Packing Slips for WooCommerce", modello Simple).
// Dati di intestazione, titolo e note: content/settings.json -> "ricevuta".
import { PDFDocument, StandardFonts, rgb } from "./pdf-lib.esm.min.js";
import { LOGO_PNG } from "./logo.js";
import { SETTINGS as S } from "./private.js";
const eur = (v) => Number(v).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(",00", "") + " €";

export const ORDER_OFFSET = 2206;              // ultimo numero d'ordine di WooCommerce: la numerazione continua da qui
export const orderNumber = (id) => Number(id) + ORDER_OFFSET;

const R = S.ricevuta || {};
const PLUM = rgb(0.176, 0.102, 0.278), GREY = rgb(0.36, 0.31, 0.42), LINE = rgb(0.85, 0.8, 0.9);
const itDate = (s) => { const d = s ? new Date(s.replace(" ", "T")) : new Date(); return d.toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", year: "numeric" }); };
const addDays = (s, n) => { const d = new Date((s || "").replace(" ", "T")); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const b64ToBytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
export const bytesToB64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
// i caratteri standard del PDF non hanno emoji o simboli rari: li sostituiamo
const clean = (t) => String(t ?? "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/[^\x20-\x7E\u00A0-\u00FF\u20AC]/g, "");

/** Crea il PDF della ricevuta per una riga della tabella "ordini". Restituisce i byte del file. */
export async function buildReceipt(o) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${R.titolo || "Ricevuta"} ${orderNumber(o.id)}`); pdf.setAuthor(R.intestazione || "Tarocchi di Jessica");
  const page = pdf.addPage([595.28, 841.89]); // A4
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28, M = 50;
  const text = (t, x, y, { size = 10, f = font, color = rgb(0.1, 0.1, 0.12), right = false } = {}) => {
    t = clean(t); const w = f.widthOfTextAtSize(t, size);
    page.drawText(t, { x: right ? x - w : x, y, size, font: f, color });
  };
  const wrap = (t, maxW, size = 10) => {
    const words = clean(t).split(/\s+/), lines = []; let cur = "";
    for (const w of words) { const n = cur ? cur + " " + w : w; if (font.widthOfTextAtSize(n, size) > maxW && cur) { lines.push(cur); cur = w; } else cur = n; }
    if (cur) lines.push(cur); return lines;
  };

  // intestazione: logo a sinistra, dati di Jessica a destra
  const logo = await pdf.embedPng(b64ToBytes(LOGO_PNG));
  const lh = 70, lw = (logo.width / logo.height) * lh;
  page.drawImage(logo, { x: M, y: 841.89 - M - lh, width: lw, height: lh });
  let y = 841.89 - M - 4;
  text(R.intestazione || "Tarocchi di Jessica", W - M, y, { size: 13, f: bold, color: PLUM, right: true });
  for (const l of [R.indirizzo, R.cap_citta, R.partita_iva ? `P.IVA ${R.partita_iva}` : "", R.telefono ? `Tel. ${R.telefono}` : "", R.email].filter(Boolean)) {
    y -= 14; text(l, W - M, y, { size: 9.5, color: GREY, right: true });
  }

  // titolo
  y = 841.89 - M - lh - 50;
  text(R.titolo || "Ricevuta di pagamento", M, y, { size: 22, f: bold, color: PLUM });

  // cliente (sinistra) e dati documento (destra)
  y -= 34;
  let yl = y;
  text("Intestata a", M, yl, { size: 8.5, color: GREY }); yl -= 14;
  for (const l of [o.nome, o.email, o.telefono].filter(Boolean)) { text(l, M, yl, { size: 10.5, f: l === o.nome ? bold : font }); yl -= 14; }
  const rows = [
    ["Numero", String(orderNumber(o.id))],
    ["Data", itDate(o.pagato || o.creato)],
    ["Numero ordine", String(orderNumber(o.id))],
    ["Data ordine", itDate(o.creato)],
    ["Pagamento", o.metodo === "carta" ? "Carta di credito/debito (Stripe)" : "Bonifico / Postepay"],
  ];
  if (R.giorni_scadenza && o.stato !== "pagato" && o.stato !== "completato") rows.push(["Scadenza", itDate(addDays(o.creato, Number(R.giorni_scadenza)))]);
  let yr = y;
  for (const [k, v] of rows) { text(k, 340, yr, { size: 9.5, color: GREY }); text(v, W - M, yr, { size: 9.5, right: true }); yr -= 14; }

  // tabella servizi
  y = Math.min(yl, yr) - 26;
  page.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 22, color: PLUM });
  text("Servizio", M + 10, y, { size: 10, f: bold, color: rgb(1, 1, 1) });
  text("Quantità", 380, y, { size: 10, f: bold, color: rgb(1, 1, 1) });
  text("Prezzo", W - M - 10, y, { size: 10, f: bold, color: rgb(1, 1, 1), right: true });
  y -= 28;
  const lines = wrap(o.prodotto, 300);
  lines.forEach((l, i) => text(l, M + 10, y - i * 13, { size: 10.5 }));
  text("1", 395, y, { size: 10.5 });
  text(eur(o.importo), W - M - 10, y, { size: 10.5, right: true });
  y -= lines.length * 13 + 8;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: LINE });

  // totali
  y -= 20;
  text("Subtotale", 380, y, { size: 10, color: GREY }); text(eur(o.importo), W - M - 10, y, { size: 10, right: true });
  y -= 18;
  text("Totale", 380, y, { size: 12, f: bold, color: PLUM }); text(eur(o.importo), W - M - 10, y, { size: 12, f: bold, color: PLUM, right: true });

  // note della cliente e nota fiscale
  y -= 40;
  if (o.note) {
    text("Note", M, y, { size: 9, f: bold, color: GREY }); y -= 13;
    for (const l of wrap(o.note, W - 2 * M, 9.5).slice(0, 8)) { text(l, M, y, { size: 9.5 }); y -= 12; }
    y -= 10;
  }
  if (R.nota_fiscale) for (const l of wrap(R.nota_fiscale, W - 2 * M, 8.5)) { text(l, M, y, { size: 8.5, color: GREY }); y -= 11; }

  // piè di pagina
  page.drawLine({ start: { x: M, y: 70 }, end: { x: W - M, y: 70 }, thickness: 0.5, color: LINE });
  if (R.piede) text(R.piede, W / 2 - font.widthOfTextAtSize(clean(R.piede), 8.5) / 2, 55, { size: 8.5, color: GREY });

  return pdf.save();
}

export const receiptAttachment = async (o) => ({ filename: `ricevuta-${orderNumber(o.id)}.pdf`, content: bytesToB64(await buildReceipt(o)) });

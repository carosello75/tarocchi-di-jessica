// Funzioni comuni del sito su Cloudflare Pages: database D1, email (Resend), Stripe, cookie firmati.
import { SETTINGS, THANKS } from "./private.js";
import { receiptAttachment, orderNumber } from "./invoice.js";
export { orderNumber };

export const COURSE_PRODUCT_ID = 1024;
export const S = SETTINGS;

/* ----------------------------- risposte ----------------------------- */
export const redirect = (url, status = 303) => new Response(null, { status, headers: { Location: url } });
export const html = (body, status = 200, headers = {}) =>
  new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", ...headers } });
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const eur = (v) => Number(v).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(",00", "") + " €";
export const now = () => new Date().toLocaleString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 16);
export const validEmail = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
export const waLink = (text) => `https://wa.me/${S.whatsapp}?text=${encodeURIComponent(text)}`;
export const site = (env) => (env.SITE_URL || "https://tarocchidijessica.com").replace(/\/$/, "");

export function thanks(title, text, { course = false, whatsapp = false } = {}) {
  let h = THANKS.replaceAll("{{TITLE}}", esc(title)).replaceAll("{{TEXT}}", esc(text));
  if (!course) h = h.replace(/<a class="btn btn-gold" href="\/corso-oracoli\/">Vai al corso<\/a>/, "");
  if (!whatsapp) h = h.replace(/<a class="btn btn-wa"[^>]*>Scrivi a Jessica<\/a>/, "");
  return html(h);
}

/* ------------------------- moduli e anti-spam ------------------------- */
/** Legge il modulo e blocca invii da altri siti o da bot (campo trappola). Restituisce null se va scartato. */
export async function readForm(request, env) {
  const origin = request.headers.get("Origin");
  if (origin && new URL(origin).host !== new URL(request.url).host) return null;
  const fd = await request.formData();
  if (fd.get("sito_web")) return null;
  const get = (k, max = 300) => String(fd.get(k) ?? "").trim().slice(0, max);
  get.all = (k) => fd.getAll(k).map(String);
  return get;
}

/* ------------------------------ database ------------------------------ */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS richieste (id INTEGER PRIMARY KEY AUTOINCREMENT, tipo TEXT, nome TEXT, email TEXT, telefono TEXT, dettagli TEXT, stato TEXT DEFAULT 'Non completato', creato TEXT)`,
  `CREATE TABLE IF NOT EXISTS ordini (id INTEGER PRIMARY KEY AUTOINCREMENT, prodotto_id INTEGER, prodotto TEXT, importo REAL, nome TEXT, email TEXT, telefono TEXT, note TEXT, metodo TEXT, stato TEXT, stripe_session TEXT, creato TEXT, pagato TEXT)`,
  `CREATE TABLE IF NOT EXISTS accessi_corso (email TEXT PRIMARY KEY, corso TEXT DEFAULT 'oracoli', origine TEXT, creato TEXT)`,
];
let ready = false;
export async function db(env) {
  if (!env.DB) throw new Error("Database D1 non collegato: aggiungi il binding 'DB' nelle impostazioni del progetto Pages.");
  if (!ready) { await env.DB.batch(SCHEMA.map((q) => env.DB.prepare(q))); ready = true; }
  return env.DB;
}
export async function saveRequest(env, tipo, nome, email, telefono, dettagli) {
  const r = await (await db(env)).prepare("INSERT INTO richieste (tipo,nome,email,telefono,dettagli,creato) VALUES (?,?,?,?,?,?)")
    .bind(tipo, nome, email, telefono, JSON.stringify(dettagli), now()).run();
  return r.meta.last_row_id;
}

/* ------------------------------- email ------------------------------- */
/** Invia un'email con Resend (https://resend.com). Senza chiave, la scrive solo nei log. */
export async function sendMail(env, to, subject, text, replyTo, attachments) {
  if (!env.RESEND_API_KEY) { console.log("EMAIL NON INVIATA (manca RESEND_API_KEY)", to, subject, "\n" + text); return false; }
  const from = env.MAIL_FROM || "Jessica <noreply@tarocchidijessica.com>";
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, text, ...(replyTo ? { reply_to: replyTo } : {}), ...(attachments ? { attachments } : {}) }),
  });
  if (!r.ok) console.log("Errore Resend", r.status, await r.text());
  return r.ok;
}
export const adminEmail = (env) => env.ADMIN_EMAIL || S.email;

/* ---------------------------- firme e cookie ---------------------------- */
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uText = (s) => b64u(enc.encode(s));
const fromB64uText = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));

async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", key, enc.encode(msg));
}
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function secret(env) {
  if (!env.SECRET_KEY) throw new Error("Imposta la variabile SECRET_KEY nel progetto Pages.");
  return env.SECRET_KEY;
}

/** Dati firmati (cookie o link): payload JSON + scadenza in secondi. */
export async function sign(env, data, seconds) {
  const body = b64uText(JSON.stringify({ d: data, e: Math.floor(Date.now() / 1000) + seconds }));
  return body + "." + b64u(await hmac(secret(env), body));
}
export async function unsign(env, token) {
  if (!token || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  if (!safeEqual(sig, b64u(await hmac(secret(env), body)))) return null;
  try {
    const { d, e } = JSON.parse(fromB64uText(body));
    return e > Date.now() / 1000 ? d : null;
  } catch { return null; }
}
export function getCookie(request, name) {
  const m = (request.headers.get("Cookie") || "").match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : null;
}
export const setCookie = (name, value, maxAge) =>
  `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

/* ------------------------------- Stripe ------------------------------- */
function formEncode(obj, prefix = "") {
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v !== null && typeof v === "object") out.push(formEncode(v, key));
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(v)}`);
  }
  return out.filter(Boolean).join("&");
}
export async function stripe(env, method, path, params) {
  const r = await fetch("https://api.stripe.com/v1/" + path, {
    method,
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: method === "POST" ? formEncode(params || {}) : undefined,
  });
  const j = await r.json();
  if (j.error) throw new Error("Stripe: " + j.error.message);
  return j;
}
export async function stripeVerify(payload, header, whsec) {
  const parts = Object.fromEntries((header || "").split(",").map((p) => p.trim().split("=")).filter((p) => p.length === 2 && p[0] === "t"));
  const t = Number(parts.t);
  const sigs = (header || "").split(",").map((p) => p.trim()).filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = hex(await hmac(whsec, `${t}.${payload}`));
  return sigs.some((s) => safeEqual(s, expected));
}

/* --------------------------- accesso al corso --------------------------- */
export async function grantCourse(env, email, origine) {
  await (await db(env)).prepare("INSERT OR IGNORE INTO accessi_corso (email, origine, creato) VALUES (?,?,?)").bind(email.toLowerCase(), origine, now()).run();
}
export async function hasCourse(env, email) {
  if (!email) return false;
  return !!(await (await db(env)).prepare("SELECT 1 FROM accessi_corso WHERE email=?").bind(email.toLowerCase()).first());
}
export async function magicLink(env, email) {
  return `${site(env)}/area-riservata/entra/${await sign(env, email.toLowerCase(), 7 * 86400)}`;
}

/** Segna l'ordine come pagato una sola volta, invia le email con la ricevuta PDF e, per il corso, dà l'accesso.
 *  force=true: usato dal pannello quando Jessica segna come pagato un ordine con bonifico. */
export async function markPaid(env, oid, sessionId, force = false) {
  const D = await db(env);
  let row = await D.prepare("SELECT * FROM ordini WHERE id=?").bind(oid).first();
  if (!row || (row.stato === "pagato" && !force)) return row;
  if (sessionId && row.stripe_session && row.stripe_session !== sessionId) return row;
  await D.prepare("UPDATE ordini SET stato='pagato', pagato=? WHERE id=?").bind(now(), oid).run();
  row = { ...row, stato: "pagato", pagato: now() };
  const n = orderNumber(oid);
  const pdf = S.ricevuta?.attiva === false ? undefined : [await receiptAttachment(row)];
  let extra = "";
  if (Number(row.prodotto_id) === COURSE_PRODUCT_ID) {
    await grantCourse(env, row.email, "acquisto");
    extra = `\n\nClicca qui per accedere al tuo corso: Oracoli di Jessica\n${await magicLink(env, row.email)}\n`;
  }
  await sendMail(env, row.email, `Pagamento ricevuto – ordine #${n}`,
    `Ciao ${row.nome},\n\nil pagamento per "${row.prodotto}" (${eur(row.importo)}) è andato a buon fine.${extra}\nIn allegato trovi la ricevuta.\nJessica ti contatterà a breve.\n\nGrazie per la fiducia,\nJessica`, null, pdf);
  await sendMail(env, adminEmail(env), `Ordine #${n} pagato (${row.metodo === "carta" ? "carta" : "bonifico"}) – ${row.prodotto}`,
    `Cliente: ${row.nome}\nEmail: ${row.email}\nTelefono: ${row.telefono}\nNote: ${row.note}\nImporto: ${eur(row.importo)}\n\nRicevuta in allegato.`, row.email, pdf);
  return row;
}

// Pannello di Jessica: /admin/  (prenotazioni, richieste, ordini, accessi al corso, export Excel)
import { db, esc, html, redirect, readForm, sign, unsign, getCookie, setCookie, validEmail, grantCourse, magicLink, sendMail, eur, markPaid, orderNumber } from "../_lib/util.js";
import { buildReceipt } from "../_lib/invoice.js";

const STATI_RICHIESTE = ["Non completato", "Completato", "Pagato", "Non pagato"];
const STATI_ORDINI = ["in attesa", "pagato", "completato", "annullato", "rimborsato"];

function page(title, body) {
  return html(`<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} – Gestione</title><link rel="stylesheet" href="/static/css/site.css"></head>
<body><section class="admin"><div class="wrap">${body}</div></section></body></html>`);
}
function safeEqual(a, b) {
  if (!a || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const select = (name, opts, cur) => `<select name="${name}" onchange="this.form.submit()">${opts.map((o) => `<option${o === cur ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
const statusForm = (table, id, opts, cur) =>
  `<form method="post" action="/admin/stato"><input type="hidden" name="tabella" value="${table}"><input type="hidden" name="id" value="${id}">${select("stato", opts, cur)}</form>`;

function loginPage(error) {
  return page("Accesso", `<div class="narrow" style="max-width:420px"><h1 style="font-size:2.2rem">Area di Jessica</h1>
<form class="form" method="post" action="/admin/login">${error ? `<div class="alert err">${esc(error)}</div>` : ""}
<div><label for="pw">Password</label><input id="pw" type="password" name="password" required autocomplete="current-password"></div>
<button class="btn btn-gold">Entra</button></form></div>`);
}

function csv(rows) {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return "\ufeff" + [cols.join(";"), ...rows.map((r) => cols.map((c) => q(r[c])).join(";"))].join("\n");
}

export async function onRequest({ request, env, params }) {
  const path = (params.path || []).join("/");
  const method = request.method;

  if (path === "login") {
    if (method !== "POST") return loginPage();
    const f = await readForm(request, env);
    if (!env.ADMIN_PASSWORD) return loginPage("Imposta la variabile ADMIN_PASSWORD nel progetto Cloudflare.");
    if (!f || !safeEqual(f("password"), env.ADMIN_PASSWORD)) { await new Promise((r) => setTimeout(r, 800)); return loginPage("Password errata."); }
    return new Response(null, { status: 303, headers: { Location: "/admin/", "Set-Cookie": setCookie("admin", await sign(env, "ok", 12 * 3600), 12 * 3600) } });
  }
  if (path === "logout") return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": "admin=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax" } });
  if (!(await unsign(env, getCookie(request, "admin")))) return redirect("/admin/login");

  const D = await db(env);

  if (path === "stato" && method === "POST") {
    const f = await readForm(request, env);
    const table = f && f("tabella") === "ordini" ? "ordini" : "richieste";
    if (f) {
      const id = Number(f("id")), stato = f("stato");
      const before = table === "ordini" ? await D.prepare("SELECT stato FROM ordini WHERE id=?").bind(id).first() : null;
      // ordine con bonifico segnato "pagato": parte la ricevuta alla cliente e a Jessica (come WooCommerce)
      if (table === "ordini" && stato === "pagato" && before && before.stato !== "pagato") await markPaid(env, id, null, true);
      else await D.prepare(`UPDATE ${table} SET stato=? WHERE id=?`).bind(stato, id).run();
    }
    return redirect(`/admin/?tab=${table}`);
  }
  if (path === "accessi" && method === "POST") {
    const f = await readForm(request, env);
    const email = f ? f("email").toLowerCase() : "";
    if (f && f("azione") === "rimuovi") await D.prepare("DELETE FROM accessi_corso WHERE email=?").bind(email).run();
    else if (validEmail(email)) {
      await grantCourse(env, email, "manuale");
      if (f("invia")) await sendMail(env, email, "Il tuo accesso al corso – Tarocchi di Jessica",
        `Ciao,\n\necco il tuo link per entrare nel Corso degli Oracoli:\n${await magicLink(env, email)}\n\nJessica`);
    }
    return redirect("/admin/?tab=accessi");
  }
  const pdfMatch = path.match(/^ricevuta\/(\d+)$/);
  if (pdfMatch) {
    const o = await D.prepare("SELECT * FROM ordini WHERE id=?").bind(Number(pdfMatch[1])).first();
    if (!o) return new Response("Ordine non trovato", { status: 404 });
    return new Response(await buildReceipt(o), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename=ricevuta-${orderNumber(o.id)}.pdf` } });
  }
  const exp = path.match(/^export\/(richieste|ordini|accessi_corso)\.csv$/);
  if (exp) {
    const { results } = await D.prepare(`SELECT * FROM ${exp[1]} ORDER BY rowid DESC`).all();
    return new Response(csv(results), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename=${exp[1]}.csv` } });
  }

  const tab = new URL(request.url).searchParams.get("tab") || "richieste";
  const [ric, ord, acc] = await Promise.all([
    D.prepare("SELECT * FROM richieste ORDER BY id DESC LIMIT 500").all(),
    D.prepare("SELECT * FROM ordini ORDER BY id DESC LIMIT 500").all(),
    D.prepare("SELECT * FROM accessi_corso ORDER BY creato DESC").all(),
  ]);
  const btn = (t, label, n) => `<a class="btn btn-sm ${tab === t ? "" : "btn-line"}" href="?tab=${t}">${label} (${n})</a>`;
  let body = `<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:1rem">
<h1 style="font-size:2.4rem;margin:0">Gestione del sito</h1><a href="/admin/logout">Esci</a></div>
<nav class="filters" style="justify-content:flex-start;margin-top:1.5rem">${btn("richieste", "Prenotazioni e richieste", ric.results.length)}${btn("ordini", "Ordini", ord.results.length)}${btn("accessi", "Accessi al corso", acc.results.length)}</nav>`;

  if (tab === "richieste") {
    body += `<p><a href="/admin/export/richieste.csv">Scarica in Excel (CSV)</a></p><div style="overflow-x:auto"><table><tr><th>#</th><th>Data</th><th>Tipo</th><th>Cliente</th><th>Dettagli</th><th>Stato</th></tr>` +
      (ric.results.map((r) => {
        let d = {}; try { d = JSON.parse(r.dettagli || "{}"); } catch {}
        const det = Object.entries(d).map(([k, v]) => `<div><b>${esc(k)}:</b> ${Array.isArray(v) ? `<ol>${v.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : esc(v)}</div>`).join("");
        return `<tr><td>${r.id}</td><td>${esc(r.creato)}</td><td>${esc(r.tipo)}</td><td><strong>${esc(r.nome)}</strong><br><a href="mailto:${esc(r.email)}">${esc(r.email)}</a><br>${esc(r.telefono)}</td><td style="max-width:420px">${det}</td><td>${statusForm("richieste", r.id, STATI_RICHIESTE, r.stato)}</td></tr>`;
      }).join("") || `<tr><td colspan="6">Ancora nessuna richiesta.</td></tr>`) + `</table></div>`;
  } else if (tab === "ordini") {
    body += `<p><a href="/admin/export/ordini.csv">Scarica in Excel (CSV)</a> · I pagamenti con carta li vedi anche nella dashboard di Stripe.</p><div style="overflow-x:auto"><table><tr><th>#</th><th>Data</th><th>Prodotto</th><th>Importo</th><th>Cliente</th><th>Metodo</th><th>Stato</th><th>Ricevuta</th></tr>` +
      (ord.results.map((o) => `<tr><td>${orderNumber(o.id)}</td><td>${esc(o.creato)}</td><td>${esc(o.prodotto)}</td><td>${eur(o.importo)}</td><td><strong>${esc(o.nome)}</strong><br><a href="mailto:${esc(o.email)}">${esc(o.email)}</a><br>${esc(o.telefono)}${o.note ? `<br><em>${esc(o.note)}</em>` : ""}</td><td>${esc(o.metodo)}</td><td>${statusForm("ordini", o.id, STATI_ORDINI, o.stato)}</td><td><a href="/admin/ricevuta/${o.id}" target="_blank">PDF</a></td></tr>`).join("")
        || `<tr><td colspan="8">Ancora nessun ordine sul nuovo sito.</td></tr>`) + `</table></div>`;
  } else {
    body += `<form class="form" method="post" action="/admin/accessi" style="max-width:560px;margin-bottom:2rem">
<div><label for="ae">Dai accesso al Corso degli Oracoli a</label><input id="ae" type="email" name="email" required placeholder="email della cliente"></div>
<label style="display:flex;gap:.5rem;align-items:center;font-weight:400"><input type="checkbox" name="invia" value="1" checked style="width:auto"> Invia subito l'email con il link</label>
<button class="btn btn-sm">Aggiungi accesso</button></form><table><tr><th>Email</th><th>Origine</th><th>Dal</th><th></th></tr>` +
      (acc.results.map((a) => `<tr><td>${esc(a.email)}</td><td>${esc(a.origine)}</td><td>${esc(a.creato)}</td><td><form method="post" action="/admin/accessi"><input type="hidden" name="email" value="${esc(a.email)}"><input type="hidden" name="azione" value="rimuovi"><button class="btn btn-sm btn-line">Rimuovi</button></form></td></tr>`).join("")
        || `<tr><td colspan="4">Nessun accesso. Le clienti che comprano il corso vengono aggiunte in automatico.</td></tr>`) + `</table>`;
  }
  return page("Gestione", body);
}

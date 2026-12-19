// Acquisto prodotti (ex WooCommerce): Stripe Checkout sullo stesso account, oppure bonifico/Postepay
import { readForm, validEmail, db, now, redirect, stripe, sendMail, adminEmail, eur, site, thanks, S } from "../_lib/util.js";
import { PRODUCTS } from "../_lib/private.js";

export async function onRequestPost({ request, env }) {
  const f = await readForm(request, env);
  const pid = f && f("pid");
  const p = pid && PRODUCTS[pid];
  if (!p) return redirect("/i-miei-servizi/");
  const back = `/acquista/${pid}/`;
  const d = { nome: f("nome"), email: f("email"), telefono: f("telefono"), note: f("note", 2000) };
  if (!d.nome || !validEmail(d.email)) return redirect(back + "?errore=1");
  const metodo = f("metodo") === "carta" && env.STRIPE_SECRET_KEY ? "carta" : "bonifico";
  const D = await db(env);
  const r = await D.prepare("INSERT INTO ordini (prodotto_id,prodotto,importo,nome,email,telefono,note,metodo,stato,creato) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .bind(Number(pid), p.title, p.price, d.nome, d.email, d.telefono, d.note, metodo, "in attesa", now()).run();
  const oid = r.meta.last_row_id;

  if (metodo === "carta") {
    const s = await stripe(env, "POST", "checkout/sessions", {
      mode: "payment", locale: "it", customer_email: d.email,
      line_items: { 0: { quantity: 1, price_data: { currency: "eur", unit_amount: Math.round(p.price * 100), product_data: { name: p.title } } } },
      metadata: { ordine: String(oid), prodotto_id: String(pid) },
      success_url: `${site(env)}/grazie/?ordine=${oid}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site(env)}${back}?annullato=1`,
    });
    await D.prepare("UPDATE ordini SET stripe_session=? WHERE id=?").bind(s.id, oid).run();
    return redirect(s.url);
  }
  await sendMail(env, d.email, `Ordine #${oid} ricevuto – ${p.title}`,
    `Ciao ${d.nome},\n\ngrazie per il tuo ordine #${oid}: ${p.title} (${eur(p.price)}).\n\n${S.istruzioni_bonifico}\n\nWhatsApp: ${S.telefono_visibile}\nEmail: ${S.email}\nCausale: Servizio Tarocchi + il tuo nome\n\nA presto,\nJessica`);
  await sendMail(env, adminEmail(env), `Nuovo ordine #${oid} (bonifico) – ${p.title}`,
    `Cliente: ${d.nome}\nEmail: ${d.email}\nTelefono: ${d.telefono}\nNote: ${d.note}\nImporto: ${eur(p.price)}`, d.email);
  return thanks(`Ordine #${oid} ricevuto`, `Ti abbiamo inviato un'email con le istruzioni. ${S.istruzioni_bonifico}`, { whatsapp: true });
}

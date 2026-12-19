// Prenotazione consulto telefonico (ex plugin "Prenotazione Cartomanzia – Stripe")
import { readForm, validEmail, saveRequest, redirect, sign, setCookie } from "../_lib/util.js";

export async function onRequestPost({ request, env }) {
  const back = "/consulenza-di-pagamento/";
  const f = await readForm(request, env);
  if (!f) return redirect(back);
  const d = { nome: f("nome"), cognome: f("cognome"), email: f("email"), telefono: f("telefono"),
              cartomante: f("cartomante") === "Sibilla" ? "Sibilla" : "Jessica" };
  if (!d.nome || !d.cognome || !validEmail(d.email) || !d.telefono) return redirect(back + "?errore=1");
  d.id = await saveRequest(env, "Consulto telefonico", `${d.nome} ${d.cognome}`, d.email, d.telefono, { cartomante: d.cartomante });
  // i dati restano in un cookie firmato per 2 ore: al ritorno dal pagamento partono le email
  return new Response(null, { status: 303, headers: { Location: "/paga-il-tuo-consulto/", "Set-Cookie": setCookie("pren", await sign(env, d, 7200), 7200) } });
}

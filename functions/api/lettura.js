// Lettura con 7 domande (ex plugin "Tarocchi Form"): email a Jessica e alla cliente, poi pagamento Stripe
import { readForm, validEmail, saveRequest, sendMail, adminEmail, redirect, S } from "../_lib/util.js";

export async function onRequestPost({ request, env }) {
  const back = "/lettura-dei-tarocchi-con-risposta-scritta/";
  const f = await readForm(request, env);
  if (!f) return redirect(back);
  const d = { nome: f("nome"), cognome: f("cognome"), email: f("email"), telefono: f("telefono") };
  const domande = [1, 2, 3, 4, 5, 6, 7].map((i) => f("domanda" + i, 1000));
  if (!d.nome || !d.cognome || !validEmail(d.email) || !d.telefono || domande.some((q) => !q)) return redirect(back + "?errore=1");
  await saveRequest(env, "Lettura 7 domande", `${d.nome} ${d.cognome}`, d.email, d.telefono, { domande });
  await sendMail(env, adminEmail(env), "Nuova richiesta di lettura tarocchi",
    `Hai ricevuto una nuova richiesta di lettura tarocchi:\n\nNome: ${d.nome}\nCognome: ${d.cognome}\nEmail: ${d.email}\nTelefono: ${d.telefono}\n\nDomande:\n` +
    domande.map((q, i) => `${i + 1}) ${q}`).join("\n"), d.email);
  await sendMail(env, d.email, "Conferma: Abbiamo ricevuto la tua richiesta di lettura tarocchi",
    `Ciao ${d.nome},\n\nAbbiamo ricevuto la tua richiesta di lettura tarocchi. Grazie per averci contattato!\nTi risponderemo il prima possibile.\n\nUn saluto,\nIl Team di Tarocchi di Jessica`);
  return redirect(S.link_pagamento.consulto_scritto);
}

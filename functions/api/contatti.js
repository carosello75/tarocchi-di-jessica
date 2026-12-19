// Modulo Contatti (ex Contact Form 7)
import { readForm, validEmail, saveRequest, sendMail, adminEmail, redirect, site } from "../_lib/util.js";

export async function onRequestPost({ request, env }) {
  const f = await readForm(request, env);
  if (!f) return redirect("/contatti/");
  const nome = f("nome"), email = f("email"), oggetto = f("oggetto"), messaggio = f("messaggio", 5000);
  if (!nome || !validEmail(email) || !oggetto) return redirect("/contatti/?errore=1");
  await saveRequest(env, "Contatto", nome, email, "", { oggetto, messaggio });
  await sendMail(env, adminEmail(env), `Tarocchi "${oggetto}"`,
    `Da: ${nome} <${email}>\nOggetto: ${oggetto}\n\nCorpo del messaggio:\n${messaggio}\n\n-- \nNotifica dal modulo di contatto di ${site(env)}`, email);
  return redirect("/grazie-messaggio/");
}

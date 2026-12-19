// Area riservata: invia il link di accesso al corso (senza password)
import { readForm, validEmail, hasCourse, magicLink, sendMail, redirect } from "../_lib/util.js";

export async function onRequestPost({ request, env }) {
  const f = await readForm(request, env);
  const email = f ? f("email").toLowerCase() : "";
  if (validEmail(email) && (await hasCourse(env, email))) {
    await sendMail(env, email, "Il tuo accesso al corso – Tarocchi di Jessica",
      `Ciao,\n\necco il tuo link personale per entrare nel corso (valido 7 giorni):\n${await magicLink(env, email)}\n\nJessica`);
  }
  return redirect("/area-riservata/?inviato=1");   // stessa risposta sempre: non rivela chi ha il corso
}

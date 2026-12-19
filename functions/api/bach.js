// Ordine Fiori di Bach: salva la richiesta e apre WhatsApp con il messaggio pronto
import { readForm, validEmail, saveRequest, redirect, waLink } from "../_lib/util.js";
import { FLOWERS } from "../_lib/private.js";

export async function onRequestPost({ request, env }) {
  const f = await readForm(request, env);
  if (!f) return redirect("/fiori-di-bach/");
  const nome = f("nome"), cognome = f("cognome"), email = f("email"), tel = f("telefono");
  const fiori = f.all("fiori").filter((x) => FLOWERS.includes(x)).slice(0, 5);
  if (!nome || !cognome || !validEmail(email) || !tel || !fiori.length) return redirect("/fiori-di-bach/?errore=1#ordina");
  await saveRequest(env, "Ordine Fiori di Bach", `${nome} ${cognome}`, email, tel, { fiori });
  return redirect(waLink(`Nuovo ordine Fiore di Bach:\nNome: ${nome} ${cognome}\nEmail: ${email}\nTelefono: ${tel}\nFiore: ${fiori.join(", ")}`));
}

// Ritorno dal Payment Link Stripe del consulto telefonico: email alla cliente e a Jessica
import { getCookie, unsign, db, sendMail, adminEmail, thanks } from "../_lib/util.js";

export async function onRequestGet({ request, env }) {
  const d = await unsign(env, getCookie(request, "pren"));
  const res = thanks("Grazie!", "Il tuo pagamento è stato ricevuto. Jessica ti contatterà a breve con le sue disponibilità.");
  if (d) {
    await (await db(env)).prepare("UPDATE richieste SET stato='Pagato' WHERE id=?").bind(d.id).run();
    await sendMail(env, d.email, "Pagamento ricevuto – Consulto telefonico",
      `Ciao ${d.nome},\n\nIl pagamento è stato ricevuto correttamente.\nJessica ti contatterà a breve per il consulto.\n\nGrazie!`);
    await sendMail(env, adminEmail(env), "Nuovo consulto pagato",
      `Pagamento completato.\n\nNome: ${d.nome} ${d.cognome}\nEmail: ${d.email}\nTelefono: ${d.telefono}\nCartomante: ${d.cartomante}`, d.email);
    res.headers.append("Set-Cookie", "pren=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax");
  }
  return res;
}

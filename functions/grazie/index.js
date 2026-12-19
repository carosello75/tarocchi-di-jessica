// Ritorno da Stripe Checkout: verifica il pagamento (anche se il webhook non è ancora configurato)
import { stripe, markPaid, thanks, COURSE_PRODUCT_ID } from "../_lib/util.js";

export async function onRequestGet({ request, env }) {
  const u = new URL(request.url);
  const oid = Number(u.searchParams.get("ordine")), sid = u.searchParams.get("session_id") || "";
  let paid = false, course = false;
  if (oid && sid && env.STRIPE_SECRET_KEY) {
    try {
      const s = await stripe(env, "GET", "checkout/sessions/" + encodeURIComponent(sid));
      if (s.payment_status === "paid" && String(s.metadata?.ordine) === String(oid)) {
        const row = await markPaid(env, oid, sid);
        paid = true; course = Number(row?.prodotto_id) === COURSE_PRODUCT_ID;
      }
    } catch (e) { console.log(e.message); }
  }
  return thanks("Grazie per il tuo acquisto!", paid ? "Il pagamento è andato a buon fine: ti abbiamo inviato un'email di conferma."
    : "Stiamo verificando il pagamento: riceverai a breve un'email di conferma.", { course });
}

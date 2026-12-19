// Webhook Stripe: https://tarocchidijessica.com/stripe/webhook  (evento checkout.session.completed)
import { stripeVerify, markPaid } from "../_lib/util.js";

export async function onRequestPost({ request, env }) {
  if (!env.STRIPE_WEBHOOK_SECRET) return new Response("non configurato", { status: 404 });
  const payload = await request.text();
  if (!(await stripeVerify(payload, request.headers.get("Stripe-Signature"), env.STRIPE_WEBHOOK_SECRET))) return new Response("firma non valida", { status: 400 });
  const ev = JSON.parse(payload);
  if (["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(ev.type)) {
    const s = ev.data.object;
    if (s.metadata?.ordine && s.payment_status === "paid") await markPaid(env, Number(s.metadata.ordine), s.id);
  }
  return new Response("ok");
}

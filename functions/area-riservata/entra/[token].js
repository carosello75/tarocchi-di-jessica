// Link ricevuto via email -> apre il corso per 30 giorni
import { unsign, hasCourse, sign, setCookie, redirect } from "../../_lib/util.js";

export async function onRequestGet({ params, env }) {
  const email = await unsign(env, params.token);
  if (!email || !(await hasCourse(env, email))) return redirect("/area-riservata/?scaduto=1");
  return new Response(null, { status: 303, headers: { Location: "/corso-oracoli/", "Set-Cookie": setCookie("corso", await sign(env, email, 30 * 86400), 30 * 86400) } });
}

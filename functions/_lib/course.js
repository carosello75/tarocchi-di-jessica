// Pagine del corso protette: visibili solo a chi ha l'accesso (o all'amministratrice)
import { getCookie, unsign, hasCourse, html, redirect, esc } from "./util.js";
import { COURSE } from "./private.js";

export async function coursePage(slug, request, env) {
  const email = await unsign(env, getCookie(request, "corso"));
  const admin = await unsign(env, getCookie(request, "admin"));
  if (!admin && !(await hasCourse(env, email))) return redirect("/area-riservata/?corso=1");
  return html(COURSE[slug].replaceAll("{{EMAIL}}", esc(email || "amministratrice")));
}

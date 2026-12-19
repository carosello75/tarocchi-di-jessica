/* Assistente virtuale di Jessica: 50 domande e risposte per orientarsi nel sito.
   Funziona tutto nel browser (nessun servizio esterno, nessun costo, nessun dato inviato). */
(() => {
  const panel = document.getElementById("ai"), openBtn = document.getElementById("ai-open");
  if (!panel) return;
  const log = document.getElementById("ai-log"), form = document.getElementById("ai-form"), input = document.getElementById("ai-q");
  const ss = {get: k => { try { return sessionStorage.getItem(k) } catch { return null } }, set: (k, v) => { try { sessionStorage.setItem(k, v) } catch {} }};
  let FAQ = null, started = false;

  const STOP = new Set("il lo la i gli le un uno una di a da in con su per tra fra e o ma se che chi cosa come dove quando quanto quanti quale quali mi ti si ci vi è ho hai ha sono sei del della dei delle al alla ai alle dal nel nella sul sulla posso puoi può devo voglio vorrei fare sito jessica".split(" "));
  const norm = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ");
  const toks = s => norm(s).split(/\s+/).filter(w => w.length > 1 && !STOP.has(w));
  const stem = w => w.length > 5 ? w.slice(0, 5) : w;   // "pagamento" ~ "pagare", "prezzi" ~ "prezzo"

  async function load() {
    if (FAQ) return FAQ;
    const r = await fetch("/assistente.json");
    FAQ = (await r.json()).map((f, i) => ({...f, i, idx: new Set([...toks(f.q), ...toks(f.k || ""), ...toks(f.cat)].map(stem)),
                                           kw: new Set(toks(f.k || "").map(stem))}));
    return FAQ;
  }

  function search(q) {
    const t = [...new Set(toks(q).map(stem))];
    if (!t.length) return [];
    return FAQ.map(f => {
      let s = 0;
      t.forEach(w => { if (f.kw.has(w)) s += 2; else if (f.idx.has(w)) s += 1.2; else if ([...f.idx].some(x => x.startsWith(w) || w.startsWith(x) || (w.length > 3 && x.length > 3 && x.slice(0, 4) === w.slice(0, 4)))) s += .6; });
      if (norm(f.q).includes(norm(q).trim())) s += 3;
      return {f, s: s / Math.sqrt(t.length)};
    }).filter(x => x.s >= .9).sort((a, b) => b.s - a.s).map(x => x.f);
  }

  const esc = s => s.replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  function add(html, who = "bot", save = true) {
    const d = document.createElement("div");
    d.className = "msg " + who; d.innerHTML = html;
    log.appendChild(d); log.scrollTop = log.scrollHeight;
    if (save) { const h = JSON.parse(ss.get("ai_log") || "[]"); h.push([who, html]); ss.set("ai_log", JSON.stringify(h.slice(-30))); }
    return d;
  }
  const chips = (items, attr = "q") => `<div class="chips">${items.map(x => `<button type="button" data-${attr}="${esc(String(x.v))}">${esc(x.t)}</button>`).join("")}</div>`;

  function answer(f) {
    const ext = /^https?:/.test(f.link);
    let html = `<strong>${esc(f.q)}</strong><br>${esc(f.a)}`;
    if (f.link) html += `<br><a class="go" href="${esc(f.link)}" ${ext ? 'target="_blank" rel="noopener"' : ""} data-go>${esc(f.label || "Vai")} →</a>`;
    add(html);
    const rel = FAQ.filter(x => x.cat === f.cat && x !== f).slice(0, 3);
    if (rel.length) add("Potrebbe interessarti anche:" + chips(rel.map(x => ({t: x.q, v: x.i}))));
  }

  function welcome() {
    const cats = [...new Set(FAQ.map(f => f.cat))];
    add("Ciao! ✨ Sono l'assistente di Jessica. Ti aiuto a trovare tutto sul sito: consulti, pagamenti, rituali, corsi e contatti. Scrivi una domanda oppure scegli un argomento:" +
        chips(cats.map(c => ({t: c, v: c})), "cat"));
    add("Le domande più chieste:" + chips([7, 8, 13, 19, 21, 43].map(i => FAQ[i]).filter(Boolean).map(x => ({t: x.q, v: x.i}))));
    log.scrollTop = 0;
  }

  async function ask(q) {
    await load();
    add(esc(q), "me");
    const res = search(q);
    if (res.length) answer(res[0]);
    else add(`Non ho trovato una risposta precisa 🙏 Prova con altre parole (es. "prezzo", "orari", "corso") oppure scrivi direttamente a Jessica.` +
             `<br><a class="go" href="https://wa.me/${panel.dataset.wa}" target="_blank" rel="noopener">Scrivi su WhatsApp →</a>` +
             chips([{t: "Vedi tutte le domande", v: "__all"}], "q"));
  }

  async function open() {
    await load();
    panel.classList.add("open"); openBtn.setAttribute("aria-expanded", "true"); ss.set("ai_open", "1");
    if (!started) {
      started = true;
      const h = JSON.parse(ss.get("ai_log") || "[]");
      if (h.length) h.forEach(([w, html]) => add(html, w, false)); else welcome();
    }
    setTimeout(() => input.focus({preventScroll: true}), 150);
  }
  function close() { panel.classList.remove("open"); openBtn.setAttribute("aria-expanded", "false"); ss.set("ai_open", "0"); openBtn.focus() }

  openBtn.addEventListener("click", () => panel.classList.contains("open") ? close() : open());
  document.getElementById("ai-close").addEventListener("click", close);
  document.addEventListener("keydown", e => { if (e.key === "Escape" && panel.classList.contains("open")) close() });
  form.addEventListener("submit", e => { e.preventDefault(); const q = input.value.trim(); if (q) { input.value = ""; ask(q) } });

  log.addEventListener("click", e => {
    const b = e.target.closest("button[data-q],button[data-cat]");
    if (b) {
      if (b.dataset.cat) { add(esc(b.dataset.cat), "me"); add(`Ecco le domande su <strong>${esc(b.dataset.cat)}</strong>:` + chips(FAQ.filter(f => f.cat === b.dataset.cat).map(x => ({t: x.q, v: x.i})))); }
      else if (b.dataset.q === "__all") location.href = "/domande-frequenti/";
      else { const f = FAQ[+b.dataset.q]; add(esc(f.q), "me"); answer(f); }
      return;
    }
    // link verso una sezione della stessa pagina: scorre e la evidenzia
    const a = e.target.closest("a[data-go]");
    if (!a) return;
    const url = new URL(a.href, location.href);
    if (url.origin === location.origin && url.pathname === location.pathname && url.hash) {
      const t = document.querySelector(url.hash);
      if (t) {
        e.preventDefault();
        if (innerWidth < 700) close();
        t.scrollIntoView({behavior: "smooth", block: "start"});
        t.classList.remove("flash-target"); void t.offsetWidth; t.classList.add("flash-target");
        history.replaceState(null, "", url.hash);
      }
    }
  });

  // se l'utente cambia pagina da un link dell'assistente, il pannello resta aperto (solo su schermi grandi)
  if (ss.get("ai_open") === "1" && innerWidth >= 700) open();
  // aiuto discreto: dopo 25 secondi alla prima visita compare un suggerimento accanto al pulsante
  if (!ss.get("ai_hint")) setTimeout(() => {
    if (panel.classList.contains("open")) return;
    ss.set("ai_hint", "1");
    const tip = document.createElement("span"); tip.className = "fab-label"; tip.textContent = "Serve aiuto? Chiedi a me ✨";
    openBtn.before(tip); setTimeout(() => tip.remove(), 7000);
  }, 25000);
})();

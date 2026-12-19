/* Tarocchi di Jessica — interazioni leggere, nessuna libreria esterna */
(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const store = {get: k => { try { return localStorage.getItem(k) } catch { return null } },
                 set: (k, v) => { try { localStorage.setItem(k, v) } catch {} }};

  // menu mobile
  const burger = $(".burger"), menu = $("#menu");
  burger?.addEventListener("click", () => {
    const open = menu.classList.toggle("open");
    burger.setAttribute("aria-expanded", open);
  });
  menu?.addEventListener("click", e => { if (e.target.closest("a")) menu.classList.remove("open") });

  // comparsa morbida delle sezioni
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target) } }), {rootMargin: "0px 0px -8% 0px"});
    $$(".reveal").forEach(el => io.observe(el));
  } else $$(".reveal").forEach(el => el.classList.add("in"));

  // accessibilità (ex plugin "accessibility-complete")
  const a11y = JSON.parse(store.get("a11y") || "{}");
  const apply = () => Object.entries({big: "a11y-big", contrast: "a11y-contrast", links: "a11y-links"})
    .forEach(([k, c]) => document.documentElement.classList.toggle(c, !!a11y[k]));
  apply();
  $$("[data-a11y]").forEach(b => {
    b.setAttribute("aria-pressed", !!a11y[b.dataset.a11y]);
    b.addEventListener("click", () => { a11y[b.dataset.a11y] = !a11y[b.dataset.a11y]; b.setAttribute("aria-pressed", a11y[b.dataset.a11y]); store.set("a11y", JSON.stringify(a11y)); apply() });
  });

  // avviso cookie tecnici
  const ck = $("#cookie");
  if (ck && !store.get("cookie_ok")) { ck.hidden = false; $("#cookie-ok").onclick = () => { store.set("cookie_ok", 1); ck.hidden = true } }

  // popup iniziale (ex "Jessica Welcome Popup PRO")
  const pop = $("#popup");
  if (pop) {
    const seen = +store.get("popup_seen") || 0, days = +pop.dataset.days || 1;
    if (Date.now() - seen > days * 864e5) pop.hidden = false;
    pop.addEventListener("click", e => { if (e.target === pop || e.target.closest("[data-close]")) { pop.hidden = true; store.set("popup_seen", Date.now()) } });
  }

  // prova gratuita: 3 carte dei tarocchi (ex plugin "Tarot 3 Carte")
  const deck = ["matto","mago","papessa","imperatrice","imperatore","papa","amanti","carro","giustizia","eremita","ruota",
                "forza","appeso","morte","temperanza","diavolo","torre","stella","luna","sole","giudizio","mondo"];
  const names = {matto:"Il Matto",mago:"Il Mago",papessa:"La Papessa",imperatrice:"L'Imperatrice",imperatore:"L'Imperatore",papa:"Il Papa",
    amanti:"Gli Amanti",carro:"Il Carro",giustizia:"La Giustizia",eremita:"L'Eremita",ruota:"La Ruota",forza:"La Forza",appeso:"L'Appeso",
    morte:"La Morte",temperanza:"La Temperanza",diavolo:"Il Diavolo",torre:"La Torre",stella:"La Stella",luna:"La Luna",sole:"Il Sole",giudizio:"Il Giudizio",mondo:"Il Mondo"};
  const messages = ["Segui il tuo istinto.", "È tempo di agire, non di aspettare.", "Lascia andare ciò che non ti serve più.",
                    "Una nuova opportunità è dietro l'angolo.", "Abbi fiducia nel tuo cammino."];
  const box = $("#cards3");
  const deal = () => {
    if (!box) return;
    const pick = [...deck].sort(() => Math.random() - .5).slice(0, 3);
    box.innerHTML = pick.map(c => `<div><button class="tcard" type="button" aria-label="Gira una carta"><span class="in">
      <img class="back" src="/static/tarot/back-of-card.webp" alt="" width="200" height="333">
      <img class="front" src="/static/tarot/${c}.webp" alt="${names[c]}" width="200" height="333" loading="lazy"></span></button>
      <p class="tmsg" aria-live="polite"></p></div>`).join("");
    $$(".tcard", box).forEach((b, i) => b.addEventListener("click", () => {
      if (b.classList.contains("flipped")) return;
      b.classList.add("flipped"); b.setAttribute("aria-label", names[pick[i]]);
      const m = b.nextElementSibling;
      m.innerHTML = `<strong style="font-style:normal">${names[pick[i]]}</strong><br>${messages[Math.floor(Math.random() * messages.length)]}`;
      requestAnimationFrame(() => m.classList.add("on"));
    }));
  };
  deal();
  $("#new-reading")?.addEventListener("click", deal);

  // Fiori di Bach: scelta del bouquet (max 5) + ricerca per emozione
  const fl = $("#flowers");
  if (fl) {
    const chosen = new Set(), list = $("#bouquet-list"), inputs = $("#bouquet-inputs");
    const render = () => {
      list.textContent = chosen.size ? [...chosen].join(", ") : "nessun fiore scelto";
      inputs.innerHTML = [...chosen].map(n => `<input type="hidden" name="fiori" value="${n.replace(/"/g, "&quot;")}">`).join("");
    };
    $$(".flower", fl).forEach(card => $(".pick", card).addEventListener("click", e => {
      const n = card.dataset.name;
      if (chosen.has(n)) chosen.delete(n);
      else if (chosen.size >= 5) { alert("Puoi scegliere al massimo 5 fiori."); return }
      else chosen.add(n);
      const on = chosen.has(n);
      card.classList.toggle("on", on); e.target.setAttribute("aria-pressed", on); e.target.textContent = on ? "Scelto ✓" : "Scegli";
      render();
    }));
    $("#bach-form").addEventListener("submit", e => { if (!chosen.size) { e.preventDefault(); alert("Scegli almeno un fiore."); } });
    $("#flower-search")?.addEventListener("input", e => {
      const q = e.target.value.trim().toLowerCase();
      $$(".flower", fl).forEach(c => c.hidden = q && !c.dataset.text.includes(q));
    });
  }
})();

/* versione HTML: mostra i messaggi in base all'indirizzo (?inviato=1, ?errore=1, ?corso=1 …) */
(() => {
  const q = new URLSearchParams(location.search);
  document.querySelectorAll("[data-qs]").forEach(el => { if (q.has(el.dataset.qs)) el.hidden = false });
})();

"""
Tarocchi di Jessica — sito in Python/Flask.
Sostituisce WordPress mantenendo contenuti, URL, moduli, email e pagamenti Stripe.
"""
import csv, io, json, os, re, secrets, smtplib, sqlite3, threading, time, hmac, logging
from collections import defaultdict, deque
from datetime import datetime
from email.message import EmailMessage
from functools import wraps
from pathlib import Path
from urllib.parse import quote

from flask import (Flask, Response, abort, g, jsonify, redirect, render_template, request, session, url_for)
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from markupsafe import Markup

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

try:
    import stripe
except ImportError:  # il sito funziona anche senza la libreria (restano i Payment Link)
    stripe = None

BASE = Path(__file__).resolve().parent
CONTENT = BASE / "content"
DB_PATH = Path(os.environ.get("DB_PATH", BASE / "data" / "sito.db"))

app = Flask(__name__)
app.config.update(
    SECRET_KEY=os.environ.get("SECRET_KEY") or secrets.token_hex(32),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE", "1") == "1",
    SEND_FILE_MAX_AGE_DEFAULT=31536000,
    MAX_CONTENT_LENGTH=1024 * 1024,
)
log = logging.getLogger("jessica")
logging.basicConfig(level=logging.INFO)

SITE_URL = os.environ.get("SITE_URL", "https://tarocchidijessica.com").rstrip("/")
ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "tarocchidijessica@gmail.com")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
STRIPE_SECRET_KEY = os.environ.get("STRIPE_SECRET_KEY", "")
STRIPE_WEBHOOK_SECRET = os.environ.get("STRIPE_WEBHOOK_SECRET", "")
if stripe and STRIPE_SECRET_KEY:
    stripe.api_key = STRIPE_SECRET_KEY

STATIC = os.environ.get("STATIC_EXPORT") == "1"   # usato da export_html.py per la versione HTML+PHP
COURSE_PRODUCT_ID = 1024          # "Corso degli Oracoli" (stesso ID di WooCommerce)
COURSE_PAGE = "corso-oracoli"     # pagina protetta con le videolezioni
PROTECTED = {COURSE_PAGE, "oracoli"}  # anche /oracoli/ contiene le videolezioni


# =====================================================================
#  CONTENUTI (esportati da WordPress, caricati una volta all'avvio)
# =====================================================================
def _load(name):
    return json.loads((CONTENT / f"{name}.json").read_text(encoding="utf-8"))

SETTINGS = _load("settings")
IMAGES = _load("images")          # /wp-content/uploads/... -> /static/media/....webp

def media(u):
    """Restituisce l'URL ottimizzato (WebP) di un'immagine di WordPress."""
    if not u:
        return ""
    return IMAGES.get(u, u if not u.startswith("/wp-content/") else "")

def thumb(u):
    """Versione piccola (640px) di un'immagine, per schede e anteprime."""
    if u and u.endswith(".webp") and not u.endswith(".sm.webp"):
        sm = u[:-5] + ".sm.webp"
        if (BASE / sm.lstrip("/")).exists():
            return sm
    return u

def _fix_html(h):
    def img(m):
        new = media(m.group(1))
        return f'src="{new}"' if new else 'data-missing="1"'
    h = re.sub(r'src="([^"]+)"', img, h)
    h = re.sub(r"<figure>\s*<img[^>]*data-missing=\"1\"[^>]*/?>\s*(<figcaption>.*?</figcaption>)?\s*</figure>", "", h, flags=re.S)
    h = re.sub(r"<img[^>]*data-missing=\"1\"[^>]*/?>", "", h)
    h = re.sub(r'href="(/wp-content/uploads/[^"]+)"', lambda m: f'href="{media(m.group(1)) or m.group(1)}"', h)
    h = h.replace('href="/contattami ora/"', 'href="/contattami-ora/"')
    h = re.sub(r"<h3>\s*Seguimi sui Social\s*:?\s*</h3>\s*(<ul>\s*</ul>)?", "", h)
    h = re.sub(r"<ul>\s*</ul>", "", h)
    h = re.sub(r"\[[a-z_0-9-]+[^\]]*\]", "", h)        # shortcode residui
    return h.strip()

PAGES = {k: {**v, "html": _fix_html(v["html"])} for k, v in _load("pages").items()}
POSTS = [{**p, "html": _fix_html(p["html"]), "image": media(p["image"])} for p in _load("posts")]
POSTS_BY_SLUG = {p["slug"]: p for p in POSTS}
SERVICES = [{**s, "image": media(s["image"])} for s in _load("services")]
FLOWERS = [{**f, "image": media(f["image"])} for f in _load("flowers")]
PRODUCTS = {p["id"]: {**p, "html": _fix_html(p["html"]), "image": media(p["image"])} for p in _load("products")}
PRODUCTS_BY_SLUG = {p["slug"]: p for p in PRODUCTS.values()}
POPUP = _load("popup")

BLOG_CATS = {
    "stese": ("Stese", lambda p: any("Stesa" in c or "Doni" in c for c in p["cats"])),
    "cristalli": ("Cristalli", lambda p: p["slug"] in {"ametista", "opalite", "fluorite", "quarzo-rosa", "sodalite", "diaspro-rosso", "quarzo-fume", "quarzo-citrino", "ossidiana-nera", "quarto-ialino"}),
    "angeli": ("Angeli e segni", lambda p: "angeli" in p["cats"]),
    "corsi": ("Corsi", lambda p: "corso" in p["slug"]),
    "consulti": ("Consulti", lambda p: p["slug"] in {"consulto-7-domande", "consulto-al-telefono", "cosa-dicono-di-me", "braccialetti-portafortuna"}),
}
for p in POSTS:
    p["group"] = next((k for k, (_, f) in BLOG_CATS.items() if f(p)), "altro")

def _fill(text):
    """Sostituisce i segnaposto {prezzo} ecc. con i valori in settings.json."""
    vals = {**SETTINGS.get("prezzi", {}), **{k: v for k, v in SETTINGS.items() if isinstance(v, str)}}
    return re.sub(r"\{(\w+)\}", lambda m: str(vals.get(m.group(1), m.group(0))), text)

FAQ = json.loads(_fill((CONTENT / "faq.json").read_text(encoding="utf-8")))

def parse_rituals(html):
    """Divide la pagina Ritualistica in schede (titolo, immagine, testo, link Stripe)."""
    parts = re.split(r"<h4>(.*?)</h4>", html, flags=re.S)
    intro, out = parts[0], []
    for i in range(1, len(parts), 2):
        title = re.sub("<[^>]+>", "", parts[i]).strip()
        body = parts[i + 1]
        if title.lower().startswith("question"):
            continue
        imgs = re.findall(r'<img[^>]*src="([^"]+)"', body)
        texts = re.findall(r"<p>(.*?)</p>", body, flags=re.S)
        link = re.search(r'href="(https://buy\.stripe\.com/[^"]+)"', body)
        out.append(dict(title=title, slug=re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-"),
                        image=imgs[0] if imgs else "", extra=imgs[1:], texts=texts,
                        link=link.group(1) if link else SETTINGS["link_pagamento"]["rituali"]))
    return re.sub(r"<[^>]+>", "", intro).strip(), out


# =====================================================================
#  DATABASE (SQLite: richieste, ordini, accessi ai corsi)
# =====================================================================
SCHEMA = """
CREATE TABLE IF NOT EXISTS richieste (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tipo TEXT, nome TEXT, email TEXT, telefono TEXT,
  dettagli TEXT, stato TEXT DEFAULT 'Non completato', creato TEXT);
CREATE TABLE IF NOT EXISTS ordini (
  id INTEGER PRIMARY KEY AUTOINCREMENT, prodotto_id INTEGER, prodotto TEXT, importo REAL,
  nome TEXT, email TEXT, telefono TEXT, note TEXT, metodo TEXT, stato TEXT,
  stripe_session TEXT, creato TEXT, pagato TEXT);
CREATE TABLE IF NOT EXISTS accessi_corso (
  email TEXT PRIMARY KEY, corso TEXT DEFAULT 'oracoli', origine TEXT, creato TEXT);
"""

def db():
    if "db" not in g:
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
    return g.db

@app.teardown_appcontext
def _close(_):
    d = g.pop("db", None)
    if d:
        d.close()

with app.app_context():
    db().executescript(SCHEMA)

def now():
    return datetime.now().strftime("%Y-%m-%d %H:%M")

def save_request(tipo, nome, email, telefono, dettagli):
    cur = db().execute("INSERT INTO richieste (tipo,nome,email,telefono,dettagli,creato) VALUES (?,?,?,?,?,?)",
                       (tipo, nome, email, telefono, json.dumps(dettagli, ensure_ascii=False), now()))
    db().commit()
    return cur.lastrowid


# =====================================================================
#  EMAIL (stesso account Gmail usato da WP Mail SMTP)
# =====================================================================
def send_mail(to, subject, body, reply_to=None):
    host = os.environ.get("SMTP_HOST", "smtp.gmail.com")
    user, pwd = os.environ.get("SMTP_USER", ""), os.environ.get("SMTP_PASSWORD", "")
    msg = EmailMessage()
    msg["From"] = f'{os.environ.get("MAIL_FROM_NAME", "Jessica")} <{os.environ.get("MAIL_FROM", user or ADMIN_EMAIL)}>'
    msg["To"], msg["Subject"] = to, subject
    if reply_to:
        msg["Reply-To"] = reply_to
    msg.set_content(body)

    def _go():
        if not (user and pwd):
            log.warning("SMTP non configurato. Email NON inviata a %s: %s\n%s", to, subject, body)
            return
        try:
            with smtplib.SMTP(host, int(os.environ.get("SMTP_PORT", 587)), timeout=20) as s:
                s.starttls()
                s.login(user, pwd)
                s.send_message(msg)
        except Exception:
            log.exception("Invio email fallito a %s", to)
    threading.Thread(target=_go, daemon=True).start()


# =====================================================================
#  SICUREZZA: CSRF, anti-spam, limite richieste
# =====================================================================
def csrf_token():
    if "_csrf" not in session:
        session["_csrf"] = secrets.token_urlsafe(24)
    return session["_csrf"]

_hits = defaultdict(deque)

def guard_post():
    """Controlla token CSRF, campo trappola anti-bot e limita a 12 invii ogni 10 minuti per IP."""
    if not hmac.compare_digest(request.form.get("_csrf", ""), session.get("_csrf", "-")):
        abort(400, "Sessione scaduta: ricarica la pagina e riprova.")
    if request.form.get("sito_web"):  # honeypot
        abort(400)
    ip = request.headers.get("X-Forwarded-For", request.remote_addr or "").split(",")[0].strip()
    q, t = _hits[ip], time.time()
    while q and t - q[0] > 600:
        q.popleft()
    if len(q) >= 12:
        abort(429, "Troppe richieste, riprova tra qualche minuto.")
    q.append(t)

def f(name, maxlen=300):
    return (request.form.get(name) or "").strip()[:maxlen]

def valid_email(e):
    return bool(re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", e))


# =====================================================================
#  TEMPLATE HELPERS
# =====================================================================
_asset_v = {}

def asset(path):
    if path not in _asset_v:
        p = BASE / "static" / path
        _asset_v[path] = int(p.stat().st_mtime) if p.exists() else 0
    return f"/static/{path}?v={_asset_v[path]}"

def wa_link(text=None):
    return f"https://wa.me/{SETTINGS['whatsapp']}?text={quote(text or SETTINGS['whatsapp_messaggio'])}"

def act(name):
    """Destinazione dei moduli: vuota su Flask (stessa pagina), file PHP nella versione HTML."""
    if not STATIC:
        return ""
    return f"/api/{name}" if os.environ.get("TARGET") == "cloudflare" else f"/api/{name}.php"

@app.context_processor
def _ctx():
    return dict(DEMO=os.environ.get("DEMO") == "1", STATIC=STATIC, act=act, S=SETTINGS, asset=asset, media=media, thumb=thumb, csrf=csrf_token, wa=wa_link, POPUP=POPUP,
                year=datetime.now().year, path=request.path, SITE_URL=SITE_URL)

@app.template_filter("eur")
def eur(v):
    return (f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")).replace(",00", "") + " €"

@app.template_filter("nl2p")
def nl2p(t):
    from markupsafe import escape
    paras = [p.strip() for p in re.split(r"\n\s*\n|\r\n\r\n", t or "") if p.strip()]
    return Markup("".join(f"<p>{escape(p).replace(chr(10), Markup('<br>'))}</p>" for p in paras))

@app.after_request
def _headers(resp):
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    if request.path.startswith("/static/"):
        resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    elif resp.mimetype == "text/html":
        # le pagine contengono il token dei moduli: niente cache condivisa (CSS, JS e immagini restano in cache 1 anno)
        resp.headers.setdefault("Cache-Control", "private, no-cache")
    return resp


# =====================================================================
#  PAGINE
# =====================================================================
@app.get("/")
def home():
    home_page = PAGES["tarocchi"]
    testimonials = re.findall(r'<img[^>]*src="(/static/media/2024/12/(?:Schermata|2|testimonials)[^"]+)"', home_page["html"])
    latest = [p for p in POSTS if p["group"] in ("stese", "cristalli")][:3]
    courses = next((s for s in SERVICES if s["title"] == "Corsi"), None)
    return render_template("home.html", services=[s for s in SERVICES if s["link"] and "mebri" not in s["link"]][:6],
                           testimonials=testimonials, latest=latest, courses=courses)

@app.get("/i-miei-servizi/")
def servizi():
    return render_template("services.html", page=PAGES["i-miei-servizi"], services=SERVICES)

@app.get("/chi-sono/")
def chi_sono():
    return render_template("page.html", page=PAGES["chi-sono"], hero_img=media("/wp-content/uploads/2025/01/jessica-bosco-.png"),
                           eyebrow="Jessica Bosco", lead="Cartomante, operatrice olistica e insegnante di tarocchi")

@app.get("/contattami ora/")
@app.get("/contattami-ora/")
def contattami_ora():
    return render_template("cartomanti.html", page=PAGES["contattami-ora"])

@app.get("/ritualistica/")
def ritualistica():
    intro, rituals = parse_rituals(PAGES["ritualistica"]["html"])
    return render_template("rituals.html", page=PAGES["ritualistica"], intro=intro, rituals=rituals)

@app.get("/fiori-di-bach-2/")
@app.get("/fiori-di-bach/")
def fiori_di_bach():
    p = PAGES["fiori-di-bach"]
    intro, _, rest = p["html"].partition("<h2>Vedi le foto")
    return render_template("bach.html", page=p, intro=intro, flowers=FLOWERS)

@app.get("/il-mio-blog_/")
@app.get("/blog/")
def blog():
    cat = request.args.get("cat", "")
    posts = [p for p in POSTS if not cat or p["group"] == cat]
    return render_template("blog.html", posts=posts, cats=BLOG_CATS, cat=cat, intro=PAGES["il-mio-blog_"])

@app.get("/domande-frequenti/")
def faq_page():
    cats = {}
    for item in FAQ:
        cats.setdefault(item["cat"], []).append(item)
    return render_template("faq.html", cats=cats, faq=FAQ)

@app.get("/assistente.json")
def assistant_data():
    resp = jsonify(FAQ)
    resp.headers["Cache-Control"] = "public, max-age=3600"
    return resp

@app.get("/mebri/")
@app.get("/membri/")
def membri():
    return render_template("members.html")

@app.get("/prodotto/<slug>/")
def product(slug):
    p = PRODUCTS_BY_SLUG.get(slug) or abort(404)
    return render_template("product.html", p=p)


# ---------------------------------------------------------------------
#  MODULI (stessa logica dei plugin WordPress, email incluse)
# ---------------------------------------------------------------------
@app.route("/contatti/", methods=["GET", "POST"])
def contatti():
    sent = False
    if request.method == "POST":
        guard_post()
        nome, email, oggetto, messaggio = f("nome"), f("email"), f("oggetto"), f("messaggio", 5000)
        if not (nome and valid_email(email) and oggetto):
            return render_template("contact.html", error="Compila nome, email valida e oggetto.", form=request.form), 400
        save_request("Contatto", nome, email, "", {"oggetto": oggetto, "messaggio": messaggio})
        send_mail(ADMIN_EMAIL, f'Tarocchi "{oggetto}"',
                  f"Da: {nome} <{email}>\nOggetto: {oggetto}\n\nCorpo del messaggio:\n{messaggio}\n\n-- \n"
                  f"Questa è una notifica dal modulo di contatto di {SITE_URL}", reply_to=email)
        sent = True
    return render_template("contact.html", sent=sent, form={})

@app.route("/lettura-di-tarocchi-con-risposta-scritta/", methods=["GET", "POST"])
@app.route("/lettura-dei-tarocchi-con-risposta-scritta/", methods=["GET", "POST"])
def lettura_scritta():
    if request.method == "POST":
        guard_post()
        d = {k: f(k) for k in ("nome", "cognome", "email", "telefono")}
        domande = [f(f"domanda{i}", 1000) for i in range(1, 8)]
        if not (d["nome"] and d["cognome"] and valid_email(d["email"]) and d["telefono"] and all(domande)):
            return render_template("reading.html", page=PAGES["lettura-dei-tarocchi-con-risposta-scritta"],
                                   error="Compila tutti i campi e le 7 domande.", form=request.form), 400
        save_request("Lettura 7 domande", f'{d["nome"]} {d["cognome"]}', d["email"], d["telefono"], {"domande": domande})
        body = ("Hai ricevuto una nuova richiesta di lettura tarocchi:\n\n"
                f'Nome: {d["nome"]}\nCognome: {d["cognome"]}\nEmail: {d["email"]}\nTelefono: {d["telefono"]}\n\nDomande:\n'
                + "\n".join(f"{i}) {q}" for i, q in enumerate(domande, 1)))
        send_mail(ADMIN_EMAIL, "Nuova richiesta di lettura tarocchi", body, reply_to=d["email"])
        send_mail(d["email"], "Conferma: Abbiamo ricevuto la tua richiesta di lettura tarocchi",
                  f'Ciao {d["nome"]},\n\nAbbiamo ricevuto la tua richiesta di lettura tarocchi. Grazie per averci contattato!\n'
                  "Ti risponderemo il prima possibile.\n\nUn saluto,\nIl Team di Tarocchi di Jessica")
        return redirect(SETTINGS["link_pagamento"]["consulto_scritto"], 303)
    return render_template("reading.html", page=PAGES["lettura-dei-tarocchi-con-risposta-scritta"], form={})

@app.route("/consulenza-di-pagamento/", methods=["GET", "POST"])
def prenota_telefono():
    """Ex plugin 'Prenotazione Cartomanzia – Stripe': salva i dati e porta al Payment Link."""
    if request.method == "POST":
        guard_post()
        d = {k: f(k) for k in ("nome", "cognome", "email", "telefono")}
        d["cartomante"] = f("cartomante") if f("cartomante") in ("Jessica", "Sibilla") else "Jessica"
        if not (d["nome"] and d["cognome"] and valid_email(d["email"]) and d["telefono"]):
            return render_template("booking.html", page=PAGES["consulenza-di-pagamento"], error="Compila tutti i campi.", form=request.form), 400
        rid = save_request("Consulto telefonico", f'{d["nome"]} {d["cognome"]}', d["email"], d["telefono"], {"cartomante": d["cartomante"]})
        session["prenotazione"] = {**d, "id": rid}
        return redirect(url_for("paga_consulto"))
    return render_template("booking.html", page=PAGES["consulenza-di-pagamento"], form={}, cartomante=request.args.get("c", "Jessica"))

@app.get("/paga-il-tuo-consulto/")
def paga_consulto():
    return render_template("pay.html", page=PAGES["paga-il-tuo-consulto"], link=SETTINGS["link_pagamento"]["consulto_telefono"],
                           pren=session.get("prenotazione"))

@app.get("/grazie-consulto/")
def grazie_consulto():
    """Pagina di ritorno dal Payment Link Stripe: invia le email (come il vecchio plugin)."""
    d = session.pop("prenotazione", None)
    if d:
        db().execute("UPDATE richieste SET stato='Pagato' WHERE id=?", (d.get("id"),)); db().commit()
        send_mail(d["email"], "Pagamento ricevuto – Consulto telefonico",
                  f'Ciao {d["nome"]},\n\nIl pagamento è stato ricevuto correttamente.\nJessica ti contatterà a breve per il consulto.\n\nGrazie!')
        send_mail(ADMIN_EMAIL, "Nuovo consulto pagato",
                  f'Pagamento completato.\n\nNome: {d["nome"]} {d["cognome"]}\nEmail: {d["email"]}\nTelefono: {d["telefono"]}\nCartomante: {d["cartomante"]}')
    return render_template("thanks.html", title="Grazie!", text="Il tuo pagamento è stato ricevuto. Jessica ti contatterà a breve con le sue disponibilità.")

@app.post("/fiori-di-bach/ordina/")
def bach_order():
    guard_post()
    first, last, email, phone = f("nome"), f("cognome"), f("email"), f("telefono")
    flowers = [x for x in request.form.getlist("fiori") if x in {fl["title"] for fl in FLOWERS}][:5]
    if not (first and last and valid_email(email) and phone and flowers):
        return redirect(url_for("fiori_di_bach") + "?errore=1#ordina")
    save_request("Ordine Fiori di Bach", f"{first} {last}", email, phone, {"fiori": flowers})
    text = (f"Nuovo ordine Fiore di Bach:\nNome: {first} {last}\nEmail: {email}\nTelefono: {phone}\n"
            f"Fiore: {', '.join(flowers)}")
    return redirect(wa_link(text), 303)


# ---------------------------------------------------------------------
#  NEGOZIO: prodotti ex WooCommerce -> Stripe Checkout (stesso account Stripe)
# ---------------------------------------------------------------------
@app.route("/acquista/<int:pid>/", methods=["GET", "POST"])
def checkout(pid):
    p = PRODUCTS.get(pid) or abort(404)
    stripe_on = bool(stripe and STRIPE_SECRET_KEY) or STATIC
    if request.method == "GET":
        return render_template("checkout.html", p=p, stripe_on=stripe_on, form={})
    guard_post()
    d = {k: f(k) for k in ("nome", "email", "telefono")}
    d["note"] = f("note", 2000)
    metodo = "carta" if (f("metodo") == "carta" and stripe_on) else "bonifico"
    if not (d["nome"] and valid_email(d["email"])):
        return render_template("checkout.html", p=p, stripe_on=stripe_on, error="Inserisci nome ed email valida.", form=request.form), 400
    cur = db().execute("INSERT INTO ordini (prodotto_id,prodotto,importo,nome,email,telefono,note,metodo,stato,creato) VALUES (?,?,?,?,?,?,?,?,?,?)",
                       (pid, p["title"], p["price"], d["nome"], d["email"], d["telefono"], d["note"], metodo, "in attesa", now()))
    db().commit()
    oid = cur.lastrowid
    if metodo == "carta":
        s = stripe.checkout.Session.create(
            mode="payment", locale="it", customer_email=d["email"],
            line_items=[{"quantity": 1, "price_data": {"currency": "eur", "unit_amount": int(round(p["price"] * 100)),
                                                         "product_data": {"name": p["title"]}}}],
            metadata={"ordine": str(oid), "prodotto_id": str(pid)},
            success_url=f"{SITE_URL}/grazie/?ordine={oid}&session_id={{CHECKOUT_SESSION_ID}}",
            cancel_url=f"{SITE_URL}/acquista/{pid}/?annullato=1")
        db().execute("UPDATE ordini SET stripe_session=? WHERE id=?", (s.id, oid)); db().commit()
        return redirect(s.url, 303)
    # Bonifico / Postepay: ordine "in sospeso" + email con istruzioni (come WooCommerce BACS)
    send_mail(d["email"], f"Ordine #{oid} ricevuto – {p['title']}",
              f"Ciao {d['nome']},\n\ngrazie per il tuo ordine #{oid}: {p['title']} ({eur(p['price'])}).\n\n"
              f"{SETTINGS['istruzioni_bonifico']}\n\nWhatsApp: {SETTINGS['telefono_visibile']}\nEmail: {SETTINGS['email']}\n"
              f"Causale: Servizio Tarocchi + il tuo nome\n\nA presto,\nJessica")
    send_mail(ADMIN_EMAIL, f"Nuovo ordine #{oid} (bonifico) – {p['title']}",
              f"Cliente: {d['nome']}\nEmail: {d['email']}\nTelefono: {d['telefono']}\nNote: {d['note']}\nImporto: {eur(p['price'])}",
              reply_to=d["email"])
    return render_template("thanks.html", title=f"Ordine #{oid} ricevuto",
                           text=f"Ti abbiamo inviato un'email con le istruzioni. {SETTINGS['istruzioni_bonifico']}", whatsapp=True)

def mark_paid(oid, session_id=None):
    """Segna l'ordine come pagato (una sola volta) e fa partire le automazioni."""
    row = db().execute("SELECT * FROM ordini WHERE id=?", (oid,)).fetchone()
    if not row or row["stato"] == "pagato":
        return row
    if session_id and row["stripe_session"] and row["stripe_session"] != session_id:
        return row
    db().execute("UPDATE ordini SET stato='pagato', pagato=? WHERE id=?", (now(), oid)); db().commit()
    extra = ""
    if row["prodotto_id"] == COURSE_PRODUCT_ID:
        grant_course(row["email"], "acquisto")
        extra = f"\n\nClicca qui per accedere al tuo corso: Oracoli di Jessica\n{magic_link(row['email'])}\n"
    send_mail(row["email"], f"Pagamento ricevuto – ordine #{oid}",
              f"Ciao {row['nome']},\n\nil pagamento per \"{row['prodotto']}\" ({eur(row['importo'])}) è andato a buon fine.{extra}\n"
              "Jessica ti contatterà a breve.\n\nGrazie per la fiducia,\nJessica")
    send_mail(ADMIN_EMAIL, f"Ordine #{oid} pagato con carta – {row['prodotto']}",
              f"Cliente: {row['nome']}\nEmail: {row['email']}\nTelefono: {row['telefono']}\nNote: {row['note']}\nImporto: {eur(row['importo'])}",
              reply_to=row["email"])
    return row

@app.get("/grazie/")
def grazie():
    oid, sid = request.args.get("ordine", type=int), request.args.get("session_id", "")
    paid = False
    if oid and sid and stripe and STRIPE_SECRET_KEY:
        try:
            s = stripe.checkout.Session.retrieve(sid)
            meta = s.to_dict().get("metadata") or {} if hasattr(s, "to_dict") else (s.get("metadata") or {})
            if s["payment_status"] == "paid" and str(meta.get("ordine")) == str(oid):
                mark_paid(oid, sid); paid = True
        except Exception:
            log.exception("Verifica sessione Stripe fallita")
    row = db().execute("SELECT * FROM ordini WHERE id=?", (oid,)).fetchone() if oid else None
    course = bool(row and row["prodotto_id"] == COURSE_PRODUCT_ID and paid)
    return render_template("thanks.html", title="Grazie per il tuo acquisto!",
                           text="Il pagamento è andato a buon fine: ti abbiamo inviato un'email di conferma." if paid else
                           "Stiamo verificando il pagamento: riceverai a breve un'email di conferma.", course=course)

@app.post("/stripe/webhook")
def stripe_webhook():
    if not (stripe and STRIPE_WEBHOOK_SECRET):
        abort(404)
    try:  # verifica la firma di Stripe, poi legge l'evento come JSON semplice
        stripe.Webhook.construct_event(request.data, request.headers.get("Stripe-Signature", ""), STRIPE_WEBHOOK_SECRET)
        event = json.loads(request.data)
    except Exception:
        abort(400)
    if event.get("type") in ("checkout.session.completed", "checkout.session.async_payment_succeeded"):
        s = event["data"]["object"]
        oid = (s.get("metadata") or {}).get("ordine")
        if oid and s.get("payment_status") == "paid":
            mark_paid(int(oid), s["id"])
    return "", 200


# ---------------------------------------------------------------------
#  CORSO PROTETTO + AREA RISERVATA (accesso con link via email, niente password)
# ---------------------------------------------------------------------
_signer = lambda: URLSafeTimedSerializer(app.config["SECRET_KEY"], salt="corso")

def grant_course(email, origine):
    db().execute("INSERT OR IGNORE INTO accessi_corso (email, origine, creato) VALUES (?,?,?)", (email.lower(), origine, now()))
    db().commit()

def has_course(email):
    return bool(email and db().execute("SELECT 1 FROM accessi_corso WHERE email=?", (email.lower(),)).fetchone())

def magic_link(email):
    return f"{SITE_URL}/area-riservata/entra/{_signer().dumps(email.lower())}"

@app.get("/mio-account/")
@app.route("/area-riservata/", methods=["GET", "POST"])
def area():
    sent = False
    if request.method == "POST":
        guard_post()
        email = f("email").lower()
        if valid_email(email) and has_course(email):
            send_mail(email, "Il tuo accesso al corso – Tarocchi di Jessica",
                      f"Ciao,\n\necco il tuo link personale per entrare nel corso (valido 7 giorni):\n{magic_link(email)}\n\nJessica")
        sent = True
    return render_template("area.html", sent=sent, logged=session.get("corso_email"))

@app.get("/area-riservata/entra/<token>")
def area_login(token):
    try:
        email = _signer().loads(token, max_age=7 * 86400)
    except (BadSignature, SignatureExpired):
        return render_template("area.html", error="Il link è scaduto o non è valido: richiedine uno nuovo."), 400
    if not has_course(email):
        abort(403)
    session["corso_email"] = email
    session.permanent = True
    return redirect(url_for("generic", slug=COURSE_PAGE))

@app.get("/area-riservata/esci/")
def area_logout():
    session.pop("corso_email", None)
    return redirect("/")


# =====================================================================
#  ADMIN (sostituisce le schermate "Prenotazioni" e "Ordini" di WordPress)
# =====================================================================
def admin_required(fn):
    @wraps(fn)
    def w(*a, **k):
        if not session.get("admin"):
            return redirect(url_for("admin_login"))
        return fn(*a, **k)
    return w

@app.route("/admin/login/", methods=["GET", "POST"])
def admin_login():
    err = None
    if request.method == "POST":
        guard_post()
        if ADMIN_PASSWORD and hmac.compare_digest(f("password"), ADMIN_PASSWORD):
            session["admin"] = True
            return redirect(url_for("admin"))
        err = "Password errata." if ADMIN_PASSWORD else "Imposta ADMIN_PASSWORD nel file .env"
        time.sleep(1)
    return render_template("admin/login.html", error=err)

@app.get("/admin/logout/")
def admin_logout():
    session.pop("admin", None)
    return redirect("/")

@app.get("/admin/")
@admin_required
def admin():
    tab = request.args.get("tab", "richieste")
    data = {
        "richieste": db().execute("SELECT * FROM richieste ORDER BY id DESC LIMIT 500").fetchall(),
        "ordini": db().execute("SELECT * FROM ordini ORDER BY id DESC LIMIT 500").fetchall(),
        "accessi": db().execute("SELECT * FROM accessi_corso ORDER BY creato DESC").fetchall(),
    }
    return render_template("admin/index.html", tab=tab, **data, json=json,
                           stati=["Non completato", "Completato", "Pagato", "Non pagato"])

@app.post("/admin/stato/")
@admin_required
def admin_status():
    guard_post()
    table = "ordini" if f("tabella") == "ordini" else "richieste"
    db().execute(f"UPDATE {table} SET stato=? WHERE id=?", (f("stato"), int(f("id") or 0))); db().commit()
    return redirect(url_for("admin", tab=table))

@app.post("/admin/accessi/")
@admin_required
def admin_access():
    guard_post()
    email = f("email").lower()
    if f("azione") == "rimuovi":
        db().execute("DELETE FROM accessi_corso WHERE email=?", (email,)); db().commit()
    elif valid_email(email):
        grant_course(email, "manuale")
        if f("invia"):
            send_mail(email, "Il tuo accesso al corso – Tarocchi di Jessica",
                      f"Ciao,\n\necco il tuo link per entrare nel Corso degli Oracoli:\n{magic_link(email)}\n\nJessica")
    return redirect(url_for("admin", tab="accessi"))

@app.get("/admin/export/<table>.csv")
@admin_required
def admin_export(table):
    if table not in ("richieste", "ordini", "accessi_corso"):
        abort(404)
    rows = db().execute(f"SELECT * FROM {table} ORDER BY rowid DESC").fetchall()
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";")
    if rows:
        w.writerow(rows[0].keys())
        w.writerows([tuple(r) for r in rows])
    return Response("\ufeff" + buf.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": f"attachment; filename={table}.csv"})


# =====================================================================
#  SEO, VECCHI URL DI WORDPRESS, PAGINE GENERICHE
# =====================================================================
@app.get("/robots.txt")
def robots():
    return Response(f"User-agent: *\nDisallow: /admin/\nDisallow: /area-riservata/\nSitemap: {SITE_URL}/sitemap.xml\n", mimetype="text/plain")

@app.get("/sitemap.xml")
def sitemap():
    urls = ["/", "/i-miei-servizi/", "/chi-sono/", "/contattami-ora/", "/ritualistica/", "/fiori-di-bach/", "/blog/",
            "/contatti/", "/domande-frequenti/", "/lettura-dei-tarocchi-con-risposta-scritta/", "/oracoli/"]
    urls += [f"/{p['slug']}/" for p in POSTS] + [f"/prodotto/{p['slug']}/" for p in PRODUCTS.values()]
    body = "".join(f"<url><loc>{SITE_URL}{u}</loc></url>" for u in urls)
    return Response(f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{body}</urlset>',
                    mimetype="application/xml")

@app.get("/wp-content/uploads/<path:rest>")
def old_upload(rest):
    new = IMAGES.get("/wp-content/uploads/" + re.sub(r"-\d+x\d+(\.\w+)$", r"\1", rest))
    return redirect(new, 301) if new else abort(404)

@app.get("/wp-admin/")
@app.get("/wp-login.php")
def old_admin():
    return redirect(url_for("admin_login"), 301)

@app.get("/feed/")
@app.get("/negozio/")
def old_misc():
    return redirect("/blog/" if request.path == "/feed/" else "/i-miei-servizi/", 301)

LEGAL_FALLBACK = {"cookie-policy-ue": "cookie.html", "termini-e-condizioni": "terms.html", "privacy-policy-2": "privacy.html", "privacy-policy": "privacy.html"}

@app.get("/<path:slug>/")
def generic(slug):
    slug = slug.strip("/").split("/")[-1]          # gestisce anche /categoria/articolo/
    if slug in LEGAL_FALLBACK:
        return render_template(LEGAL_FALLBACK[slug])
    if slug in PROTECTED:
        if not has_course(session.get("corso_email")) and not session.get("admin"):
            return redirect(url_for("area") + "?corso=1")
        r = Response(render_template("page.html", page=PAGES[slug], eyebrow="Area corsi", private=True))
        r.headers["Cache-Control"] = "private, no-store"
        return r
    if slug in POSTS_BY_SLUG:
        p = POSTS_BY_SLUG[slug]
        related = [x for x in POSTS if x["group"] == p["group"] and x["slug"] != slug][:3]
        return render_template("post.html", post=p, related=related)
    if slug in PAGES:
        return render_template("page.html", page=PAGES[slug])
    if slug in PRODUCTS_BY_SLUG:
        return redirect(url_for("product", slug=slug), 301)
    abort(404)

@app.get("/<path:slug>")
def no_slash(slug):
    if "." in slug.split("/")[-1]:
        abort(404)
    return redirect(f"/{slug}/", 301)

@app.errorhandler(404)
def e404(_):
    return render_template("404.html"), 404

@app.errorhandler(400)
@app.errorhandler(429)
def e4xx(e):
    return render_template("thanks.html", title="Ops!", text=getattr(e, "description", "Richiesta non valida.")), e.code


if __name__ == "__main__":
    app.run(debug=os.environ.get("FLASK_DEBUG") == "1", port=int(os.environ.get("PORT", 5000)))

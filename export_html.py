"""
Crea la versione HTML + PHP del sito (cartella ../sito-html) da caricare su qualsiasi hosting PHP,
per esempio Netsons. Uso:   python export_html.py
Le pagine vengono generate dagli stessi template del sito Flask, quindi restano sempre identiche.
"""
import json, os, re, shutil, sys
from pathlib import Path

os.environ["STATIC_EXPORT"] = "1"
os.environ.setdefault("DB_PATH", "/tmp/_export.db")
BASE = Path(__file__).resolve().parent
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else BASE.parent / "sito-html"
sys.path.insert(0, str(BASE))
import app as A  # noqa: E402

client = A.app.test_client()

def save(rel, html):
    p = OUT / rel.lstrip("/")
    if rel.endswith("/"):
        p = p / "index.html"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(html, encoding="utf-8")

def page(url, dest=None):
    r = client.get(url)
    if r.status_code != 200:
        raise SystemExit(f"Errore {r.status_code} su {url}")
    save(dest or url.split("?")[0], r.get_data(as_text=True))

if OUT.exists():
    keep = OUT / "api" / "data"          # non cancellare mai i dati già raccolti
    for c in OUT.iterdir():
        if c.name != "api":
            shutil.rmtree(c) if c.is_dir() else c.unlink()
OUT.mkdir(parents=True, exist_ok=True)

urls = ["/", "/i-miei-servizi/", "/chi-sono/", "/contattami-ora/", "/ritualistica/", "/fiori-di-bach/", "/blog/",
        "/contatti/", "/lettura-dei-tarocchi-con-risposta-scritta/", "/consulenza-di-pagamento/", "/paga-il-tuo-consulto/",
        "/domande-frequenti/", "/membri/", "/area-riservata/", "/privacy-policy-2/", "/cookie-policy-ue/", "/termini-e-condizioni/"]
urls += [f"/{p['slug']}/" for p in A.POSTS]
urls += [f"/prodotto/{p['slug']}/" for p in A.PRODUCTS.values()] + [f"/acquista/{p['id']}/" for p in A.PRODUCTS.values()]
skip = A.PROTECTED | {"tarocchi", "blog", "il-mio-blog_", "membri", "mebri", "i-miei-servizi", "contatti", "contattami-ora",
                       "ritualistica", "fiori-di-bach", "fiori-di-bach-2", "lettura-dei-tarocchi-con-risposta-scritta",
                       "consulenza-di-pagamento", "paga-il-tuo-consulto", "chi-sono"}
urls += [f"/{k}/" for k in A.PAGES if k not in skip and f"/{k}/" not in urls]
for u in urls:
    page(u)
for k in A.BLOG_CATS:
    page(f"/blog/?cat={k}", f"/blog/{k}/")

with A.app.test_request_context("/"):
    from flask import render_template
    save("/404.html", render_template("404.html"))
    save("/grazie-messaggio/", render_template("thanks.html", title="Grazie!", text="Il tuo messaggio è stato inviato. Ti risponderò al più presto."))
    priv = OUT / "api" / "private"
    priv.mkdir(parents=True, exist_ok=True)
    (priv / "thanks.html").write_text(render_template("thanks.html", title="{{TITLE}}", text="{{TEXT}}", course=True, whatsapp=True), encoding="utf-8")
    for slug in A.PROTECTED:
        (priv / f"{slug}.html").write_text(render_template("page.html", page=A.PAGES[slug], eyebrow="Area corsi", private=True), encoding="utf-8")

for name in ("robots.txt", "sitemap.xml", "assistente.json"):
    save("/" + name, client.get("/" + name).get_data(as_text=True))

# dati per gli script PHP (prezzi, prodotti, link di pagamento)
(OUT / "api" / "private" / "settings.json").write_text(json.dumps(A.SETTINGS, ensure_ascii=False, indent=1), encoding="utf-8")
(OUT / "api" / "private" / "products.json").write_text(json.dumps(
    {str(p["id"]): {"title": p["title"], "price": p["price"]} for p in A.PRODUCTS.values()}, ensure_ascii=False, indent=1), encoding="utf-8")
(OUT / "api" / "private" / "flowers.json").write_text(json.dumps([f["title"] for f in A.FLOWERS], ensure_ascii=False), encoding="utf-8")
(OUT / "api" / "private" / "images.json").write_text(json.dumps(A.IMAGES), encoding="utf-8")

# link del vecchio WordPress del tipo /categoria/articolo/ -> /articolo/ (funziona su qualsiasi hosting)
for f in OUT.rglob("*.html"):
    h = f.read_text(encoding="utf-8")
    def fix(m):
        a, b = m.group(1), m.group(2)
        if not (OUT / a / b).exists() and (OUT / b / "index.html").exists():
            return f'href="/{b}/"'
        return m.group(0)
    h2 = re.sub(r'href="/([a-z0-9-]+)/([a-z0-9-]+)/"', fix, h)
    if h2 != h:
        f.write_text(h2, encoding="utf-8")

# file statici
shutil.copytree(BASE / "static", OUT / "static", dirs_exist_ok=True)
if os.environ.get("TARGET") == "cloudflare":
    # Cloudflare Pages: niente PHP e niente file privati (le lezioni del corso NON vanno pubblicate).
    # Le parti riservate finiscono in functions/_lib/private.js, usato solo dalle funzioni lato server.
    priv = OUT / "api" / "private"
    mod = {
        "THANKS": (priv / "thanks.html").read_text(encoding="utf-8"),
        "COURSE": {s: (priv / f"{s}.html").read_text(encoding="utf-8") for s in A.PROTECTED},
        "SETTINGS": A.SETTINGS,
        "PRODUCTS": {str(p["id"]): {"title": p["title"], "price": p["price"]} for p in A.PRODUCTS.values()},
        "FLOWERS": [f["title"] for f in A.FLOWERS],
    }
    js = "// File generato da export_html.py: non modificarlo a mano.\n" + "".join(
        f"export const {k} = {json.dumps(v, ensure_ascii=False)};\n" for k, v in mod.items())
    (BASE / "functions" / "_lib").mkdir(parents=True, exist_ok=True)
    (BASE / "functions" / "_lib" / "private.js").write_text(js, encoding="utf-8")
    shutil.rmtree(OUT / "api", ignore_errors=True)
    (OUT / "_redirects").write_text(
        "/contattami%20ora/  /contattami-ora/  301\n/il-mio-blog_/  /blog/  301\n/fiori-di-bach-2/  /fiori-di-bach/  301\n"
        "/mebri/  /membri/  301\n/lettura-di-tarocchi-con-risposta-scritta/  /lettura-dei-tarocchi-con-risposta-scritta/  301\n"
        "/mio-account/  /area-riservata/  301\n/wp-admin/*  /  301\n/feed/  /blog/  301\n", encoding="utf-8")
    (OUT / "_headers").write_text(
        "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: SAMEORIGIN\n"
        "/static/*\n  Cache-Control: public, max-age=31536000, immutable\n", encoding="utf-8")
else:
    shutil.copytree(BASE / "php", OUT, dirs_exist_ok=True)   # versione per hosting PHP (es. Netsons)
n = sum(1 for _ in OUT.rglob("*.html"))
print(f"Versione HTML pronta in {OUT}  ({n} pagine HTML)")

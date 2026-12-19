# Tarocchi di Jessica: il nuovo sito in Python e Flask

Questo è il sito di Jessica rifatto senza WordPress. I testi, le pagine, gli indirizzi (URL), i moduli, le email automatiche e i link di pagamento Stripe sono quelli di prima. Lo stile è nuovo e il sito è molto più leggero.

## Cosa c'è dentro

```
app.py              tutta la logica del sito (pagine, moduli, email, Stripe, admin)
content/            i contenuti esportati da WordPress (pagine, articoli, servizi, fiori, prodotti)
  settings.json     prezzi, orari, numero WhatsApp, link Stripe, avviso in home, popup  ← si modifica da qui
  faq.json          le 50 domande e risposte dell'assistente virtuale
templates/          l'aspetto delle pagine (HTML)
static/             CSS, JavaScript, caratteri, immagini ottimizzate (WebP) e carte dei tarocchi
data/               si crea da solo: il database con prenotazioni, ordini e accessi al corso
data_import/        lo storico dei 194 ordini WooCommerce (contiene dati delle clienti: non pubblicarlo)
```

## Cosa fa il sito (come prima)

| Funzione su WordPress | Nel nuovo sito |
|---|---|
| Plugin "Prenotazione Cartomanzia – Stripe" | `/consulenza-di-pagamento/`: salva i dati, porta al Payment Link Stripe del consulto e, al ritorno su `/grazie-consulto/`, invia le stesse due email (cliente + Jessica) |
| Plugin "Tarocchi Form" (7 domande) | `/lettura-dei-tarocchi-con-risposta-scritta/`: stesse email, poi apre il Payment Link Stripe del consulto scritto |
| Contact Form 7 | `/contatti/`: email a Jessica con "Rispondi a" sulla cliente |
| Fiori di Bach + WhatsApp | `/fiori-di-bach/`: ora si possono scegliere fino a 5 fiori, poi si apre WhatsApp con lo stesso messaggio |
| Tarot 3 Carte | in home, con le stesse 22 carte e le stesse frasi |
| WooCommerce + Stripe | `/prodotto/...` e `/acquista/<id>/`: Stripe Checkout sullo **stesso account Stripe**, oppure bonifico/Postepay con email di istruzioni |
| Snippet "Corsi Woo-commerce" | chi compra il Corso degli Oracoli riceve in automatico l'email con il link; le pagine `/corso-oracoli/` e `/oracoli/` sono protette |
| Admin "Prenotazioni" (stati Completato/Pagato…) | `/admin/`: prenotazioni, richieste, ordini, accessi al corso, download in Excel |
| Popup di benvenuto, pulsante WhatsApp, accessibilità | presenti; il popup si accende e si spegne da `settings.json` |
| Yoast SEO | titoli, descrizioni, sitemap.xml, robots.txt e dati strutturati per Google |
| Complianz (cookie) | non serve più: il sito usa solo cookie tecnici e i caratteri sono sul server (niente Google Fonts) |

**Nuovo:** un assistente virtuale (il pulsante viola con le stelline) con 50 domande e risposte. Capisce le domande scritte a parole proprie, porta alla pagina giusta o fa scorrere la home fino alla sezione indicata. Funziona tutto nel browser: non ha costi e non invia dati a nessuno. Le stesse domande sono anche nella pagina `/domande-frequenti/`, che aiuta il posizionamento su Google.

## Messa online, passo per passo

> ⚠️ L'hosting attuale (SiteGround) è un hosting condiviso per PHP e **non esegue applicazioni Python/Flask**. Serve un hosting che supporti Python, per esempio PythonAnywhere (piano a pagamento, server in Europa), Render, Railway oppure un piccolo server VPS (Hetzner, Aruba Cloud…) con nginx. Il dominio resta lo stesso: cambiano solo i DNS.

1. **Copia la cartella** sul nuovo hosting e installa i pacchetti:
   ```bash
   pip install -r requirements.txt
   ```
2. **Crea il file `.env`** copiando `.env.example` e compila:
   - `SECRET_KEY`: una frase lunga e casuale (`python -c "import secrets;print(secrets.token_hex(32))"`)
   - `ADMIN_PASSWORD`: la password per entrare in `/admin/`
   - `SMTP_PASSWORD`: una **Password per le app** di Google per tarocchidijessica@gmail.com (Account Google → Sicurezza → Password per le app). È lo stesso account che usava WP Mail SMTP.
   - `STRIPE_SECRET_KEY`: la chiave segreta live dalla Dashboard Stripe (Sviluppatori → Chiavi API). È lo stesso account di oggi.
3. **Stripe (5 minuti):**
   - Dashboard → Sviluppatori → Webhook → *Aggiungi endpoint* `https://tarocchidijessica.com/stripe/webhook`, evento `checkout.session.completed`. Copia il *Signing secret* in `STRIPE_WEBHOOK_SECRET`.
   - Apri il Payment Link del consulto telefonico (`dRm28…`) → *Dopo il pagamento* → "Reindirizza al sito" → `https://tarocchidijessica.com/grazie-consulto/`. Così partono le email di conferma, come prima.
   - Dopo il passaggio puoi disattivare il vecchio webhook di WooCommerce.
4. **Avvia il sito:**
   ```bash
   gunicorn -w 2 -b 127.0.0.1:8000 app:app
   ```
   Davanti metti nginx (o il pannello dell'hosting) con HTTPS e compressione gzip/brotli attiva. Esempio nginx:
   ```nginx
   server {
     server_name tarocchidijessica.com www.tarocchidijessica.com;
     gzip on; gzip_types text/css application/javascript application/json image/svg+xml;
     location /static/ { alias /percorso/del/sito/static/; expires 1y; add_header Cache-Control "public, immutable"; }
     location / { proxy_pass http://127.0.0.1:8000; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $remote_addr; proxy_set_header X-Forwarded-Proto $scheme; }
   }
   ```
5. **Prova tutto prima di cambiare i DNS** (checklist qui sotto), poi punta il dominio al nuovo hosting. Tieni il backup WordPress per qualche mese.

### Checklist prima di andare online
- [ ] Modulo contatti → arriva l'email a Jessica
- [ ] 7 domande → arrivano le 2 email e si apre il pagamento Stripe
- [ ] Prenotazione telefonica → pagamento → pagina `/grazie-consulto/` → arrivano le 2 email
- [ ] Acquisto di un prodotto con carta (ordine di prova, poi rimborso dalla dashboard Stripe)
- [ ] `/admin/` → si vedono richieste e ordini
- [ ] In `/admin/` → *Accessi al corso*: aggiungi le email delle allieve che hanno già comprato il corso (nel backup le loro email risultano cancellate, quindi vanno aggiunte a mano)

## Modifiche di tutti i giorni (senza toccare il codice)

Apri `content/settings.json`:
- **prezzi** e **orari** (compaiono in automatico in tutto il sito e nell'assistente)
- **avviso_home**: `"attivo": false` per togliere l'avviso Postepay
- **popup**: `"attivo": true` per mostrare il popup di benvenuto (il testo è in `content/popup.json`)
- **link_pagamento**: i tre Payment Link Stripe

Le domande dell'assistente sono in `content/faq.json`. Dopo ogni modifica, riavvia il sito.

## Da sapere
- **Community PeepSo (86 iscritte) e account WooCommerce:** non sono stati portati, perché sono pezzi pesanti di WordPress. La pagina `/membri/` ora invita a entrare nella community su WhatsApp. L'accesso al corso avviene con un link via email, senza password.
- **Storico ordini:** i 194 ordini WooCommerce sono in `data_import/ordini_woocommerce.tsv` (si apre con Excel). I pagamenti con carta restano visibili nella dashboard Stripe.
- **Privacy, Cookie e Termini:** nel vecchio sito erano vuoti o con il testo di esempio di WordPress. Ho scritto delle versioni adatte al nuovo sito, ma vanno fatte controllare da un professionista.

# Tarocchi di Jessica

Sito di Jessica Bosco su Cloudflare Pages. Contenuti in `content/`, aspetto in `templates/` e `static/`,
parti "lato server" (moduli, email, pagamenti, corso, admin) in `functions/`.

## Impostazioni del progetto Pages
| Impostazione | Valore |
|---|---|
| Framework preset | None |
| Build command | `pip install -r requirements.txt && python export_html.py public` |
| Build output directory | `public` |

## Variabili (Settings → Variables and Secrets)
| Nome | Valore |
|---|---|
| `TARGET` | `cloudflare` |
| `PYTHON_VERSION` | `3.12` |
| `SITE_URL` | `https://tarocchidijessica.com` (per ora l'indirizzo .pages.dev) |
| `SECRET_KEY` | frase lunga e casuale (segreta) |
| `ADMIN_PASSWORD` | password del pannello `/admin/` (segreta) |
| `ADMIN_EMAIL` | `tarocchidijessica@gmail.com` |
| `RESEND_API_KEY` | chiave di resend.com (segreta) |
| `MAIL_FROM` | `Jessica <noreply@tarocchidijessica.com>` |
| `STRIPE_SECRET_KEY` | chiave segreta live di Stripe (segreta) |
| `STRIPE_WEBHOOK_SECRET` | signing secret del webhook `/stripe/webhook` (segreta) |

## Database (Settings → Bindings)
Aggiungi un binding **D1** con nome `DB` collegato al database `tarocchi-db`
(da creare in Storage & databases → D1). Le tabelle si creano da sole.

## Modifiche veloci
- Prezzi, orari, link Stripe, avviso in home: `content/settings.json`
- Domande dell'assistente: `content/faq.json`

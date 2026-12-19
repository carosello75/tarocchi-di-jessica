# Tarocchi di Jessica

Sito di Jessica Bosco. I contenuti sono in `content/`, l'aspetto in `templates/` e `static/`.

## Pubblicazione su Cloudflare Pages
Cloudflare ricostruisce il sito da solo a ogni modifica su GitHub.

| Impostazione | Valore |
|---|---|
| Framework preset | None |
| Build command | `pip install -r requirements.txt && python export_html.py public` |
| Build output directory | `public` |
| Variabili d'ambiente | `TARGET` = `cloudflare` · `PYTHON_VERSION` = `3.12` |

## Modifiche veloci
- Prezzi, orari, link Stripe, avviso in home: `content/settings.json`
- Domande dell'assistente: `content/faq.json`

Guida completa: `LEGGIMI.md`.

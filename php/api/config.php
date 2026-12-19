<?php
/* =====================================================================
   CONFIGURAZIONE — Tarocchi di Jessica (versione HTML + PHP)
   Compila i valori tra virgolette. Questo file NON è leggibile dal web.
   ===================================================================== */
return [
  'SITE_URL'        => 'https://tarocchidijessica.com',
  // frase lunga e casuale: serve a firmare i link di accesso al corso
  'SECRET_KEY'      => '',
  // password per entrare in /admin/
  'ADMIN_PASSWORD'  => '',

  // Email di Jessica (riceve prenotazioni e richieste)
  'ADMIN_EMAIL'     => 'tarocchidijessica@gmail.com',
  'MAIL_FROM_NAME'  => 'Jessica',
  // Invio tramite Gmail (consigliato). Serve una "Password per le app" di Google.
  // Se lasci SMTP_PASSWORD vuoto, le email partono con il server di Netsons (funzione mail()).
  'SMTP_HOST'       => 'smtp.gmail.com',
  'SMTP_PORT'       => 587,
  'SMTP_USER'       => 'tarocchidijessica@gmail.com',
  'SMTP_PASSWORD'   => '',
  // mittente usato solo se SMTP_PASSWORD è vuoto (meglio una casella del dominio creata su Netsons)
  'MAIL_FROM_FALLBACK' => 'noreply@tarocchidijessica.com',

  // Stripe: stesso account di adesso (Dashboard > Sviluppatori > Chiavi API)
  'STRIPE_SECRET_KEY'     => '',
  // Dashboard > Sviluppatori > Webhook > endpoint https://tarocchidijessica.com/stripe/webhook
  'STRIPE_WEBHOOK_SECRET' => '',
];

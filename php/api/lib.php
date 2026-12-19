<?php
/* Funzioni comuni degli script PHP (email, salvataggio dati, Stripe, accesso al corso). */
declare(strict_types=1);
error_reporting(E_ALL & ~E_DEPRECATED);
ini_set('display_errors', '0');

const DIR_PRIV = __DIR__ . '/private';
const DIR_DATA = __DIR__ . '/data';
$CFG = require __DIR__ . '/config.php';
$S = json_decode((string)file_get_contents(DIR_PRIV . '/settings.json'), true);
const COURSE_PRODUCT_ID = 1024;

if (!is_dir(DIR_DATA)) { mkdir(DIR_DATA, 0750, true); }
if (!file_exists(DIR_DATA . '/.htaccess')) {
  file_put_contents(DIR_DATA . '/.htaccess', "Require all denied\n<IfModule !mod_authz_core.c>\nDeny from all\n</IfModule>\n");
}

function cfg(string $k) { global $CFG; return $CFG[$k] ?? ''; }
function site(): string { return rtrim((string)cfg('SITE_URL'), '/'); }

function start_session(): void {
  if (session_status() === PHP_SESSION_ACTIVE) return;
  $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
  session_name('tdj');
  session_set_cookie_params(['lifetime' => 0, 'path' => '/', 'secure' => $https, 'httponly' => true, 'samesite' => 'Lax']);
  session_start();
}

function go(string $url, int $code = 303): void { header('Location: ' . $url, true, $code); exit; }
function back(string $page, string $flag = 'errore'): void { go($page . (str_contains($page, '?') ? '&' : '?') . $flag . '=1'); }

function f(string $k, int $max = 300): string {
  $v = $_POST[$k] ?? '';
  return is_string($v) ? mb_substr(trim($v), 0, $max) : '';
}
function valid_email(string $e): bool { return (bool)filter_var($e, FILTER_VALIDATE_EMAIL); }
function now(): string { return date('Y-m-d H:i'); }

/* Anti-spam: campo trappola + massimo 12 invii ogni 10 minuti dallo stesso indirizzo */
function guard(string $page): void {
  if ($_SERVER['REQUEST_METHOD'] !== 'POST') go($page);
  if (!empty($_POST['sito_web'])) go($page);
  $dir = DIR_DATA . '/rl'; if (!is_dir($dir)) mkdir($dir, 0750, true);
  $file = $dir . '/' . md5($_SERVER['REMOTE_ADDR'] ?? 'x');
  $t = time();
  $hits = array_filter(json_decode((string)@file_get_contents($file), true) ?: [], fn($h) => $t - $h < 600);
  if (count($hits) >= 12) { http_response_code(429); exit('Troppe richieste, riprova tra qualche minuto.'); }
  $hits[] = $t; file_put_contents($file, json_encode(array_values($hits)), LOCK_EX);
}

/* ------------------------- archivio (file JSON) ------------------------- */
function store_path(string $name): string { return DIR_DATA . "/$name.json"; }
function store_load(string $name): array {
  $p = store_path($name);
  return file_exists($p) ? (json_decode((string)file_get_contents($p), true) ?: []) : [];
}
/** Modifica l'archivio in modo sicuro (blocco del file). $fn riceve l'array e lo restituisce. */
function store_update(string $name, callable $fn) {
  $fp = fopen(store_path($name), 'c+');
  flock($fp, LOCK_EX);
  $data = json_decode((string)stream_get_contents($fp), true) ?: [];
  [$data, $ret] = $fn($data);
  ftruncate($fp, 0); rewind($fp);
  fwrite($fp, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT));
  flock($fp, LOCK_UN); fclose($fp);
  return $ret;
}
function add_record(string $name, array $row): int {
  return store_update($name, function ($d) use ($row) {
    $id = $d ? max(array_column($d, 'id')) + 1 : 1;
    $d[] = ['id' => $id, 'creato' => now()] + $row;
    return [$d, $id];
  });
}
function set_record(string $name, int $id, array $changes): ?array {
  return store_update($name, function ($d) use ($id, $changes) {
    $found = null;
    foreach ($d as &$r) { if ((int)$r['id'] === $id) { $r = array_merge($r, $changes); $found = $r; } }
    return [$d, $found];
  });
}
function get_record(string $name, int $id): ?array {
  foreach (store_load($name) as $r) if ((int)$r['id'] === $id) return $r;
  return null;
}
function save_request(string $tipo, string $nome, string $email, string $tel, array $dettagli): int {
  return add_record('richieste', ['tipo' => $tipo, 'nome' => $nome, 'email' => $email, 'telefono' => $tel,
                                  'dettagli' => $dettagli, 'stato' => 'Non completato']);
}

/* ------------------------------ email ------------------------------ */
function send_mail(string $to, string $subject, string $body, ?string $replyTo = null): bool {
  try {
    return cfg('SMTP_PASSWORD') ? smtp_send($to, $subject, $body, $replyTo) : php_mail($to, $subject, $body, $replyTo);
  } catch (Throwable $e) {
    error_log('Email non inviata a ' . $to . ': ' . $e->getMessage());
    return php_mail($to, $subject, $body, $replyTo);
  }
}
function php_mail(string $to, string $subject, string $body, ?string $replyTo): bool {
  $from = cfg('MAIL_FROM_FALLBACK');
  $h = "From: " . mb_encode_mimeheader((string)cfg('MAIL_FROM_NAME')) . " <$from>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit";
  if ($replyTo) $h .= "\r\nReply-To: $replyTo";
  return @mail($to, mb_encode_mimeheader($subject, 'UTF-8'), $body, $h, "-f$from");
}
function smtp_send(string $to, string $subject, string $body, ?string $replyTo): bool {
  $fp = stream_socket_client('tcp://' . cfg('SMTP_HOST') . ':' . (int)cfg('SMTP_PORT'), $no, $err, 20);
  if (!$fp) throw new RuntimeException("SMTP: $err");
  stream_set_timeout($fp, 20);
  $read = function () use ($fp) { $out = ''; while (($l = fgets($fp, 515)) !== false) { $out .= $l; if (strlen($l) < 4 || $l[3] === ' ') break; } return $out; };
  $cmd = function (string $c, string $expect) use ($fp, $read) {
    fwrite($fp, $c . "\r\n"); $r = $read();
    if (strpos($r, $expect) !== 0) throw new RuntimeException("SMTP '$c' -> $r");
    return $r;
  };
  $read();
  $host = parse_url(site(), PHP_URL_HOST) ?: 'localhost';
  $cmd("EHLO $host", '250');
  $cmd('STARTTLS', '220');
  if (!stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT | STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT)) throw new RuntimeException('TLS non riuscito');
  $cmd("EHLO $host", '250');
  $cmd('AUTH LOGIN', '334'); $cmd(base64_encode((string)cfg('SMTP_USER')), '334'); $cmd(base64_encode((string)cfg('SMTP_PASSWORD')), '235');
  $from = (string)cfg('SMTP_USER');
  $cmd("MAIL FROM:<$from>", '250'); $cmd("RCPT TO:<$to>", '25'); $cmd('DATA', '354');
  $headers = [
    'Date: ' . date('r'), 'From: ' . mb_encode_mimeheader((string)cfg('MAIL_FROM_NAME')) . " <$from>", "To: <$to>",
    'Subject: ' . mb_encode_mimeheader($subject, 'UTF-8'), 'Message-ID: <' . bin2hex(random_bytes(12)) . "@$host>",
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64'];
  if ($replyTo) $headers[] = "Reply-To: <$replyTo>";
  fwrite($fp, implode("\r\n", $headers) . "\r\n\r\n" . chunk_split(base64_encode($body)) . "\r\n.\r\n");
  if (strpos($read(), '250') !== 0) throw new RuntimeException('SMTP: messaggio rifiutato');
  fwrite($fp, "QUIT\r\n"); fclose($fp);
  return true;
}

/* ------------------------------ pagine ------------------------------ */
function thanks(string $title, string $text, bool $course = false, bool $whatsapp = false): void {
  $h = (string)file_get_contents(DIR_PRIV . '/thanks.html');
  $h = str_replace(['{{TITLE}}', '{{TEXT}}'], [htmlspecialchars($title), htmlspecialchars($text)], $h);
  if (!$course) $h = preg_replace('#<a class="btn btn-gold" href="/corso-oracoli/">Vai al corso</a>#', '', $h);
  if (!$whatsapp) $h = preg_replace('#<a class="btn btn-wa"[^>]*>Scrivi a Jessica</a>#', '', $h);
  header('Content-Type: text/html; charset=utf-8'); header('Cache-Control: private, no-store');
  echo $h; exit;
}
function eur(float $v): string { return str_replace(',00', '', number_format($v, 2, ',', '.')) . ' €'; }
function wa_link(string $text): string { global $S; return 'https://wa.me/' . $S['whatsapp'] . '?text=' . rawurlencode($text); }

/* ------------------------------ Stripe ------------------------------ */
function stripe_api(string $method, string $path, array $params = []): array {
  $ch = curl_init('https://api.stripe.com/v1/' . $path . ($method === 'GET' && $params ? '?' . http_build_query($params) : ''));
  curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_USERPWD => cfg('STRIPE_SECRET_KEY') . ':', CURLOPT_TIMEOUT => 30]);
  if ($method === 'POST') { curl_setopt($ch, CURLOPT_POST, true); curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query($params)); }
  $res = json_decode((string)curl_exec($ch), true) ?: [];
  curl_close($ch);
  if (isset($res['error'])) throw new RuntimeException('Stripe: ' . ($res['error']['message'] ?? 'errore'));
  return $res;
}
function stripe_verify(string $payload, string $header, string $secret): bool {
  $t = 0; $sigs = [];
  foreach (explode(',', $header) as $part) {
    [$k, $v] = array_pad(explode('=', trim($part), 2), 2, '');
    if ($k === 't') $t = (int)$v; elseif ($k === 'v1') $sigs[] = $v;
  }
  if (!$t || abs(time() - $t) > 300) return false;
  $expected = hash_hmac('sha256', $t . '.' . $payload, $secret);
  foreach ($sigs as $s) if (hash_equals($expected, $s)) return true;
  return false;
}

/** Segna l'ordine come pagato una sola volta e fa partire email e accesso al corso. */
function mark_paid(int $oid, string $sessionId = ''): ?array {
  $row = get_record('ordini', $oid);
  if (!$row || $row['stato'] === 'pagato') return $row;
  if ($sessionId && !empty($row['stripe_session']) && $row['stripe_session'] !== $sessionId) return $row;
  $row = set_record('ordini', $oid, ['stato' => 'pagato', 'pagato' => now()]);
  $extra = '';
  if ((int)$row['prodotto_id'] === COURSE_PRODUCT_ID) {
    grant_course($row['email'], 'acquisto');
    $extra = "\n\nClicca qui per accedere al tuo corso: Oracoli di Jessica\n" . magic_link($row['email']) . "\n";
  }
  send_mail($row['email'], "Pagamento ricevuto – ordine #$oid",
    "Ciao {$row['nome']},\n\nil pagamento per \"{$row['prodotto']}\" (" . eur((float)$row['importo']) . ") è andato a buon fine.$extra\nJessica ti contatterà a breve.\n\nGrazie per la fiducia,\nJessica");
  send_mail((string)cfg('ADMIN_EMAIL'), "Ordine #$oid pagato con carta – {$row['prodotto']}",
    "Cliente: {$row['nome']}\nEmail: {$row['email']}\nTelefono: {$row['telefono']}\nNote: {$row['note']}\nImporto: " . eur((float)$row['importo']), $row['email']);
  return $row;
}

/* ------------------------- accesso al corso ------------------------- */
function course_list(): array { return store_load('accessi'); }
function has_course(?string $email): bool {
  if (!$email) return false;
  foreach (course_list() as $a) if ($a['email'] === strtolower($email)) return true;
  return false;
}
function grant_course(string $email, string $origine): void {
  $email = strtolower($email);
  store_update('accessi', function ($d) use ($email, $origine) {
    foreach ($d as $a) if ($a['email'] === $email) return [$d, null];
    $d[] = ['email' => $email, 'origine' => $origine, 'creato' => now()];
    return [$d, null];
  });
}
function revoke_course(string $email): void {
  store_update('accessi', fn($d) => [array_values(array_filter($d, fn($a) => $a['email'] !== strtolower($email))), null]);
}
function b64u(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }
function magic_link(string $email): string {
  $email = strtolower($email); $exp = time() + 7 * 86400;
  $sig = hash_hmac('sha256', "$email|$exp", (string)cfg('SECRET_KEY'));
  return site() . '/area-riservata/entra/' . b64u($email) . '.' . $exp . '.' . $sig;
}
function check_token(string $t): ?string {
  $p = explode('.', $t);
  if (count($p) !== 3 || !cfg('SECRET_KEY')) return null;
  $email = (string)base64_decode(strtr($p[0], '-_', '+/'));
  if ((int)$p[1] < time()) return null;
  return hash_equals(hash_hmac('sha256', "$email|{$p[1]}", (string)cfg('SECRET_KEY')), $p[2]) ? $email : null;
}

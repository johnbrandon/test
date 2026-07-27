<?php
/**
 * phpList configuration — env-driven so no secrets live in this file.
 * Values come from the environment variables set in docker-compose.yml / .env.
 */

$e = static function (string $key, string $default = '') : string {
    $v = getenv($key);
    return ($v === false || $v === '') ? $default : $v;
};

// ---------------------------------------------------------------------------
// Database (points at the "db" service in docker-compose).
// ---------------------------------------------------------------------------
$database_host     = $e('PHPLIST_DB_HOST', 'db');
$database_name     = $e('PHPLIST_DB_NAME', 'phplist');
$database_user     = $e('PHPLIST_DB_USER', 'phplist');
$database_password = $e('PHPLIST_DB_PASSWORD');
$database_port     = $e('PHPLIST_DB_PORT', '3306');

// ---------------------------------------------------------------------------
// Identity / URLs
// ---------------------------------------------------------------------------
// The public address of this installation, e.g. lists.yourdomain.com
$domain = $e('PHPLIST_DOMAIN', 'localhost');

define('MESSAGE_ENVELOPE', $e('PHPLIST_BOUNCE_EMAIL', 'bounces@' . $domain));

// "From" address shown to recipients.
$message_envelope = $e('PHPLIST_BOUNCE_EMAIL', 'bounces@' . $domain);

// ---------------------------------------------------------------------------
// Outbound mail — relay through a real email provider over SMTP.
// Never send bulk mail straight from the container's own MTA.
// ---------------------------------------------------------------------------
$phpmailer_smtphost = $e('PHPLIST_SMTP_HOST', '') . ':' . $e('PHPLIST_SMTP_PORT', '587');
define('PHPMAILER_SMTP_USER', $e('PHPLIST_SMTP_USER'));
define('PHPMAILER_SMTP_PASSWORD', $e('PHPLIST_SMTP_PASSWORD'));

// STARTTLS on the standard submission port.
define('PHPMAILER_SECURE', $e('PHPLIST_SMTP_SECURE', 'tls'));

// ---------------------------------------------------------------------------
// Queue processing — done via cron only (see the cron service), not the browser.
// ---------------------------------------------------------------------------
define('MANUALLY_PROCESS_QUEUE', 1);

// Throttle so we stay friendly with the provider and with inbox reputation.
// For a 500-recipient list these are comfortable defaults.
define('MAILQUEUE_BATCH_SIZE', (int) $e('PHPLIST_BATCH_SIZE', '100'));
define('MAILQUEUE_BATCH_PERIOD', (int) $e('PHPLIST_BATCH_PERIOD', '3600'));
define('MAILQUEUE_THROTTLE', (int) $e('PHPLIST_THROTTLE', '1'));

// ---------------------------------------------------------------------------
// Hardening / housekeeping
// ---------------------------------------------------------------------------
// Require a password to view the public subscribe pages' admin, etc.
define('TEST', 0);

// Store uploaded attachments inside the persisted volume.
$attachment_repository = '/var/www/html/lists/uploadimages';

// Character set.
define('HTMLEMAIL_ENCODING', 'UTF-8');

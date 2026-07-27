# Self-hosted phpList (Docker)

A reproducible Docker setup for running [phpList](https://www.phplist.org/) —
open-source email newsletter software — sized for a small list (~500 recipients).

It runs three containers:

| Service   | What it does                                                        |
|-----------|---------------------------------------------------------------------|
| `db`      | MariaDB, stores subscribers, lists and campaigns (persistent volume)|
| `phplist` | The phpList web app (Apache + PHP), serves the admin & subscribe UI |
| `cron`    | Processes the send queue and bounces every 5 minutes                |

All secrets and settings live in a single `.env` file — nothing sensitive is
baked into the image or committed to git.

---

## 1. Prerequisites

- A Linux host (a 1 GB VPS is plenty for 500 recipients) with **Docker** and the
  **Docker Compose plugin** installed.
- A domain, e.g. `lists.yourdomain.com`, pointed at the host.
- An account with an email provider for outbound SMTP (see step 4).

## 2. Configure

```bash
cp .env.example .env
# edit .env and set real values (DB passwords, SMTP creds, your domain)
nano .env
```

At minimum set: `PHPLIST_DOMAIN`, `PHPLIST_DB_PASSWORD`,
`PHPLIST_DB_ROOT_PASSWORD`, and all the `PHPLIST_SMTP_*` values.

## 3. Build & start

```bash
docker compose up -d --build
```

The first build downloads the pinned phpList release and compiles PHP
extensions, so it takes a couple of minutes. Then open:

```
http://YOUR_HOST:8080/lists/admin/
```

Follow the **initialise database** wizard, then create your admin account.

> The web UI is exposed on the port set by `PHPLIST_HTTP_PORT` (default `8080`).

## 4. Sending mail & deliverability (do not skip)

Getting phpList running is the easy part; **landing in the inbox** is the hard
part. Do **not** send bulk mail directly from the container — relay through a
real provider over SMTP. For 500 recipients these free/cheap tiers are plenty:

- **Amazon SES** — cheapest at any scale, slightly more setup.
- **Brevo (Sendinblue)** — 300 emails/day free.
- **Mailgun / SendGrid / Postmark / SMTP2GO** — simple to start.

Put the provider's SMTP host/user/pass into `.env`
(`PHPLIST_SMTP_*`), then set up DNS authentication for your **sending domain**:

- **SPF** — TXT record authorizing the provider to send for your domain.
- **DKIM** — signing keys the provider gives you (add as DNS records).
- **DMARC** — a policy record tying SPF + DKIM together.

Without SPF + DKIM + DMARC your newsletters will mostly land in spam,
regardless of phpList configuration.

## 5. HTTPS

Terminate TLS with a reverse proxy in front of the `phplist` container. A
minimal [Caddy](https://caddyserver.com/) example (`Caddyfile`):

```
lists.yourdomain.com {
    reverse_proxy 127.0.0.1:8080
}
```

Caddy fetches and renews a Let's Encrypt certificate automatically. Then
restrict `/lists/admin/` to trusted IPs or behind basic auth.

## 6. Queue processing

The `cron` service already runs `processqueue` and `processbounces` every 5
minutes — you don't need a host crontab. Watch it work:

```bash
docker compose logs -f cron
```

`MANUALLY_PROCESS_QUEUE` is set to `1` in config, so campaigns are sent only by
this scheduler (not by leaving the browser open).

---

## Everyday operations

```bash
# Update .env and restart
docker compose up -d

# View logs
docker compose logs -f phplist

# Stop everything (data is preserved in named volumes)
docker compose down

# Back up the database
docker compose exec db \
  sh -c 'exec mariadb-dump -uroot -p"$MARIADB_ROOT_PASSWORD" '"$PHPLIST_DB_NAME"'' \
  > phplist-backup-$(date +%F).sql
```

Persistent data lives in two named volumes: `db_data` (database) and `uploads`
(uploaded images/attachments). They survive `docker compose down` and rebuilds.

## Upgrading phpList

Bump `PHPLIST_VERSION` in `.env` to a newer release, then:

```bash
docker compose up -d --build phplist cron
```

Log in to the admin UI afterwards — it will prompt to run any needed database
upgrade. **Back up the database first.**

## Notes / caveats

- The phpList release is pulled from SourceForge at build time; if a version is
  ever removed there, grab the matching release from the
  [phpList/phplist3 GitHub releases](https://github.com/phpList/phplist3/releases)
  and adjust the `Dockerfile` download URL.
- This setup is tuned for a small list. For very large volumes you'd add more
  aggressive throttling and possibly multiple queue workers.

# Run your own Dialog

For somebody comfortable with a Linux server. The result is the same setup dialogmsg.xyz uses: the app, MySQL, Redis, Caddy (HTTPS) and a call relay, each in its own container.

## What you need

- A server with Docker and the Compose plugin. dialogmsg.xyz runs on 1 CPU and 1 GB of memory, with swap.
- A domain that points to it.
- Open ports: **443** for the site and **80** for the call relay.

## Set it up

```bash
git clone https://github.com/VanylixCODER/Dialog.git dialog
cd dialog
cp .env.example .env
```

1. **`.env`**: fill in the values from the table below. The Compose file also needs `MYSQL_ROOT_PASSWORD` and `TURN_SECRET`. Make long random ones with `openssl rand -hex 32`.
2. **`Caddyfile`**: replace `dialogmsg.xyz` with your domain. Caddy gets the certificate by itself.
3. **`docker-compose.prod.yml`**: replace `dialogmsg.xyz` in the `coturn` part, and `/home/ubuntu` with your own paths. If you don't want automatic deploys, remove the three volume lines with `docker.sock`, `.ssh` and `/repo`. The first one gives the app control over Docker on the server.

```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml logs -f app
```

When the log says that the server has started, open your domain and create an account. Put that login in `ADMIN_LOGINS` and run the first command again to get the admin panel.

## Settings

Only the database is required. Leave the rest empty and that one feature stays off.

| Setting | What for |
|---|---|
| `DB_HOST` `DB_PORT` `DB_USER` `DB_PASS` `DB_NAME` | MySQL 8. In Compose the host is `mysql` |
| `DB_SSL` `DB_POOL` | Encrypted connection, number of connections |
| `MYSQL_ROOT_PASSWORD` | Only for the MySQL container |
| `APP_URL` | Your address, such as `https://chat.example.org`. Used in emails and links |
| `PORT` | 3000 unless you change it. Caddy expects 3000 |
| `REDIS_URL` | `redis://redis:6379` in Compose |
| `UPLOAD_DIR` | Where files are kept. Compose sets it |
| `ADMIN_LOGINS` | Logins with the admin panel, separated by commas |
| `TURN_SECRET` | Shared with the relay in Compose |
| `TURN_URL` `TURN_USER` `TURN_PASS` | Another relay instead |
| `CF_TURN_KEY_ID` `CF_TURN_API_TOKEN` | Cloudflare's relay instead |
| `METERED_API_KEY` | Metered's relay instead |
| `VAPID_PUBLIC` `VAPID_PRIVATE` `VAPID_SUBJECT` | Browser notifications. Make the keys with `npx web-push generate-vapid-keys` |
| `FCM_SA` or `FCM_SA_PATH` | Android notifications, see [fcm-setup.md](fcm-setup.md) |
| `RESEND_API_KEY` `MAIL_FROM` | Emails that confirm an address or reset a password |
| `GIPHY_KEY` | GIF search |
| `GITHUB_WEBHOOK_SECRET` | Automatic deploys, see below |

The apps on the download page open dialogmsg.xyz. For your own server, build them with your address: [desktop](../desktop/README.md), [Android](../android/README.md).

## Update

```bash
git pull
docker compose -f docker-compose.prod.yml up -d --build app
```

The database is brought up to date when the app starts.

**Automatic deploys.** Add a webhook on GitHub that sends push events as `application/json` to `https://your.domain/webhook`, with the same secret as `GITHUB_WEBHOOK_SECRET`. Each push to `main` resets the server's copy to that commit and rebuilds the app. Pushes that come close together wait for each other. The webhook lives in the app, so it can't repair an app that doesn't start. Use the command above for that.

## Back up

Two things matter: the database and the files people sent.

```bash
docker exec dialog-mysql sh -c 'mysqldump -u root -p"$MYSQL_ROOT_PASSWORD" --single-transaction "$MYSQL_DATABASE"' | gzip > dialog-$(date +%F).sql.gz
docker cp dialog-app:/data/uploads ./uploads-$(date +%F)
```

Keep a copy of `.env` as well, somewhere safe. It holds every password.

## When something is wrong

| You see | Look at |
|---|---|
| "Back in a moment" that stays | `docker ps -a`, then the app's log. Start it with the update command |
| Calls stay on "connecting" | The relay: is port 80 open, and is `TURN_SECRET` the same for the app and `coturn`? |
| No emails | `RESEND_API_KEY`, and whether the domain in `MAIL_FROM` is confirmed at Resend |
| No certificate | The domain must point to the server and port 443 must be open |

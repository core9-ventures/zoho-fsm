# Staging server (version2.0: FSM + ds-job merge)

Runs on the same VPS as production, fully separate: own folder, containers, database and uploads.

| | Production | Staging |
| --- | --- | --- |
| Folder | production checkout | `~/fieldserve-staging` |
| Compose file | `docker-compose.prod.yml` | `docker-compose.staging.yml` |
| Env file | `.env` | `.env.staging` |
| Database port (server only) | 5432 | **5433** |
| Web port (server only) | 3000 | **3001** |
| Address | fsm.core9ventures.com | fsm-staging.core9ventures.com |

Shortcut used below (run inside `~/fieldserve-staging`):

```bash
alias stg='docker compose -f docker-compose.staging.yml --env-file .env.staging'
```

## 1. Check the ports are free

```bash
sudo ss -ltnp | grep -E ':(5433|3001)\b'    # no output = free
```

If one is busy, pick other ports and set `STAGING_DB_PORT` / `STAGING_WEB_PORT` in `.env.staging` (and the nginx file's `proxy_pass`).

## 2. Get the code

```bash
git clone -b version2.0 https://github.com/core9-ventures/zoho-fsm.git ~/fieldserve-staging
cd ~/fieldserve-staging
cp .env.staging.example .env.staging
openssl rand -base64 32    # run twice: AUTH_SECRET and JWT_SECRET
nano .env.staging          # new passwords (not production's), secrets, BOOTSTRAP_ADMIN_*, DSJOB_SECRET
```

## 3. Start the database only

```bash
stg up -d db
stg ps
```

## 4. Load a copy of production FSM data (for the merge test)

In the **production** folder:

```bash
mkdir -p ~/backups
docker compose -f docker-compose.prod.yml exec -T db pg_dump -U fieldserve -Fc fieldserve > ~/backups/fsm-$(date +%F).dump
```

Back in `~/fieldserve-staging`:

```bash
stg exec -T db pg_restore -U fieldserve -d fieldserve --clean --if-exists --no-owner < ~/backups/fsm-$(date +%F).dump
```

Production uploads into the staging uploads volume:

```bash
docker run --rm -v fieldserve_uploads:/from:ro -v fieldserve-staging_uploads:/to alpine sh -c 'cp -a /from/. /to/'
```

(`docker volume ls` shows the exact production volume name if it is not `fieldserve_uploads`.)

## 5. Start the app

Migrations for version2.0 run on start, on top of the copied data.

```bash
stg up -d --build
stg logs -f web            # wait for "Ready", then Ctrl+C
curl -I http://127.0.0.1:3001/login    # 200 = up
```

## 6. Load ds-job data

Put ds-job's dump and uploads on the server first: `~/dsjob/dsjob.dump` (pg_dump `-Fc`) and `~/dsjob/uploads/`.

```bash
stg exec -T db createdb -U fieldserve dsjob_import
stg exec -T db pg_restore -U fieldserve -d dsjob_import --no-owner < ~/dsjob/dsjob.dump
stg run --rm -v ~/dsjob:/dsjob:ro web pnpm dsjob:import              # dry run: counts only
stg run --rm -v ~/dsjob:/dsjob:ro web pnpm dsjob:import -- --write   # writes
stg run --rm -v ~/dsjob:/dsjob:ro web pnpm dsjob:import              # again: should show 0 create / 0 update
```

## 7. Domain and HTTPS

DNS: add an A record `fsm-staging` pointing to the server's IP. Then:

```bash
sudo cp deploy/nginx-fieldserve-staging.conf /etc/nginx/sites-available/fieldserve-staging
sudo ln -s /etc/nginx/sites-available/fieldserve-staging /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d fsm-staging.core9ventures.com
```

## Update staging after new code

```bash
cd ~/fieldserve-staging
git pull
stg up -d --build
stg logs --tail 50 web
```

## Stop or remove

```bash
stg down        # stops staging, keeps its data
stg down -v     # stops and DELETES staging's database and uploads (production is not touched)
```

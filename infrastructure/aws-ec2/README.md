# Deploy to AWS: single EC2 server

Everything runs on one EC2 instance with Docker Compose: Postgres, Redis, api, worker, web and
[Caddy](https://caddyserver.com) (HTTPS with automatic Let's Encrypt certificates). The database
is dumped to S3 every night and before every migration.

```
Internet ─▶ Caddy :443 ─┬─ /api/*  ─▶ api :4000 ─┬─▶ Postgres
  (browsers, Meta)      └─ else    ─▶ web :3000  ├─▶ Redis ◀── worker ──▶ Meta / SES
                                                 └─ (internal network only)
```

Images are built by GitHub Actions on every push to `main`, only after lint, typecheck and all
tests pass, and pulled by the server from GitHub Container Registry, so a deploy uploads only a few MB from your computer. About
$20–25/month in ap-south-1 (t3.small, 30 GB gp3, Elastic IP, S3); on the AWS Free plan it comes out
of the credits. There is no failover: if the instance fails, restore from the latest S3 dump onto a
new one (about 30 minutes).

| File                      | Runs on      | Purpose                                                  |
| ------------------------- | ------------ | -------------------------------------------------------- |
| `provision.sh`            | your machine | One-time: creates the AWS resources                      |
| `setup-server.sh`         | server       | First boot: Docker, AWS CLI, swap, nightly backup cron   |
| `deploy.sh`               | your machine | Every release: server pulls HEAD's images, gets settings |
| `server-deploy.sh`        | server       | Back up, migrate, restart                                |
| `backup.sh`               | server       | `pg_dump` to S3                                          |
| `restore-check.sh`        | server       | Restore the newest dump into a throwaway database, check |
| `docker-compose.prod.yml` | server       | The production stack                                     |
| `production.env.example`  | —            | Template for `.env.production`                           |

## Before you start

- AWS CLI v2 logged in (`aws login`), with permission to create EC2, IAM, and S3 resources.
- Docker running on your computer (it builds the images).
- A domain you control, e.g. `app.example.com`.
- A Meta app with WhatsApp (app id, app secret). Production refuses the mock provider.
- Amazon SES in ap-south-1: verify your sending domain, request production access (1–2 days),
  and create SMTP credentials.

## First deploy

1. **Create the server** (once):
   ```sh
   infrastructure/aws-ec2/provision.sh
   ```
   It prints the public IP and the backup bucket name, and saves the SSH key to `~/.ssh/reachu.pem`.
   It is not re-runnable: if it stops halfway, delete what it created before retrying.
2. **DNS:** add `A` records for the app domain and the bare domain pointing at the public IP
   (`www` can be a CNAME to the bare domain). Wait until
   `dig +short app.example.com` returns it (Caddy needs it to get the certificate).
3. **Settings:**
   ```sh
   cp infrastructure/aws-ec2/production.env.example .env.production   # git-ignored
   ```
   Fill in every value (the file explains how to generate each one). Save a copy in a password
   manager.
4. **Commit and push** to `main`: `deploy.sh` deploys the pushed `HEAD`, using the images that the
   _Docker images_ workflow builds for it. After the first run, open the repository's **Packages**
   (`reachu-api`, `reachu-worker`, `reachu-web`) → Package settings → Change visibility → **Public**,
   so the server can pull them without a token. They contain no secrets.
5. **Deploy:**
   ```sh
   infrastructure/aws-ec2/deploy.sh <public-ip>
   ```
   It waits for the image build on GitHub (about 5–10 minutes), then the server pulls the images.
   Without GitHub: `BUILD_LOCAL=1 infrastructure/aws-ec2/deploy.sh <public-ip>` builds here and
   uploads about 450 MB instead.
6. **Meta:** in the Meta app → WhatsApp → Configuration, set the callback URL to
   `https://<your domain>/api/v1/webhooks/whatsapp` and the verify token to
   `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, then subscribe to `messages` and
   `message_template_status_update`. Add the domain to the app's
   allowed domains for Embedded Signup.
7. Open `https://<your domain>`, register, and check the verification email arrives.

## Day to day

```sh
# Release: commit and push, then
git push origin main && infrastructure/aws-ec2/deploy.sh <public-ip>

# On the server (ssh -i ~/.ssh/reachu.pem ubuntu@<public-ip>)
cd /opt/reachu/app
alias dc='docker compose -f infrastructure/aws-ec2/docker-compose.prod.yml --env-file /opt/reachu/.env.production'
dc ps                       # status
dc logs -f --tail=100 api   # logs (api, worker, web, caddy, postgres, redis)
dc restart worker           # restart one service
bash infrastructure/aws-ec2/backup.sh   # backup now
```

Changing a setting or the Caddyfile only: edit it, commit (for the Caddyfile), then
`SKIP_IMAGES=1 infrastructure/aws-ec2/deploy.sh <public-ip>`. It keeps the images on the server, so
nothing large is uploaded.

The public website (`SITE_DOMAIN`, e.g. `example.com`) serves only the homepage, `/privacy` and
`/terms`; every other path redirects to the app (`DOMAIN`), and `www.` redirects to the bare domain.

## Restore a backup

```sh
aws s3 ls s3://<bucket>/postgres/                     # pick a dump
dc stop api worker
aws s3 cp s3://<bucket>/postgres/<file>.dump - \
  | dc exec -T postgres pg_restore -U reachu -d reachu --clean --if-exists --no-owner
dc start api worker
```

**Check the backups restore** (safe at any time; run it every month or after schema changes):

```sh
bash infrastructure/aws-ec2/restore-check.sh                    # the newest dump
bash infrastructure/aws-ec2/restore-check.sh postgres/<file>.dump
```

It restores the dump into a throwaway Postgres container (no port, removed afterwards), then prints
row counts per table next to the live database's. The live database is only read. Counts differ
only by what changed since the backup; the first run (17 Dec 2026) took 8 seconds.

## Uptime alerts

`.github/workflows/uptime.yml` checks the API health endpoint, the app's login page and the website
every 10 minutes from GitHub, free. When a check fails three times a minute apart, the run fails
and GitHub emails whoever last changed that schedule, if failed-workflow emails are on (GitHub →
Settings → Notifications → Actions). Run it by hand from the Actions tab to test.

## Server & AWS page

The app's **Server & AWS** page (`/platform`, shown only to `PLATFORM_ADMIN_EMAILS`) shows the
Free plan's credits and end date, this month's estimated AWS charges, free tier usage, the backup
bucket's size, and the server's disk and memory. `collect-status.py` gathers them every hour on
the server (cron installed by `server-deploy.sh`) with the server's IAM role, using only free APIs:
Cost Explorer is not used because it costs $0.01 per request.

One-time setup:

1. **IAM:** add this inline policy, named `platform-status`, to the `reachu-server` role (IAM →
   Roles → reachu-server → Add permissions → Create inline policy → JSON). New servers get it from
   `provision.sh`.

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": [
           "freetier:GetAccountPlanState",
           "freetier:GetFreeTierUsage",
           "cloudwatch:GetMetricStatistics"
         ],
         "Resource": "*"
       }
     ]
   }
   ```

2. **Billing estimate:** Billing and Cost Management → Billing preferences → Alert preferences →
   turn on **Receive CloudWatch billing alerts**. AWS publishes the first figure within a day.
3. **Who sees it:** set `PLATFORM_ADMIN_EMAILS=<your login email>` in `.env.production`, then
   deploy.

Run it by hand with `python3 /opt/reachu/app/infrastructure/aws-ec2/collect-status.py`; its log is
`/opt/reachu/status.log`.

## Never

- Change `ENCRYPTION_KEY` after launch: stored WhatsApp tokens become unreadable.
- Run `dc down -v`: it deletes the database volume.
- Open port 5432 or 6379 in the security group.

## When to move on

Move to ECS Fargate + RDS + ElastiCache when you need zero-downtime deploys, failover, or more
than one server's capacity. The images and settings carry over unchanged.

# Hosting BuildPulse on Oracle Cloud (Always Free)

The whole app runs on one free Oracle Cloud ARM server, reachable at a public
HTTPS address through a Cloudflare tunnel:

- **Terraform** (`terraform/`) creates the network, the firewall rules (SSH only, from your IP) and the server. It also writes `ansible/inventory.ini`.
- **Ansible** (`ansible/`) installs Docker, swap and nightly database backups, then deploys the app. It uploads a commit from this repo, builds the images on the server and starts [`docker-compose.prod.yml`](../../docker-compose.prod.yml).

No web ports are opened on the server. `cloudflared` connects outwards to Cloudflare, and the browser reaches the API through the web app's `/api` proxy, so there is only one public address.

```
browser ──HTTPS──▶ Cloudflare ◀── tunnel ── server: frontend ─▶ api ─▶ db / redis / minio
                                                      worker, beat ─┘
```

## What's where

| Path | Guide | Purpose |
| --- | --- | --- |
| `deploy/oracle/terraform/` | [terraform/README.md](terraform/README.md) | Creates the network, firewall and server, and writes the Ansible inventory. |
| `deploy/oracle/ansible/` | [ansible/README.md](ansible/README.md) | Sets up the server (Docker, swap, backups) and deploys releases. |
| `deploy/oracle/.env.prod.example` | [below](#settings-for-the-server) | Template for the server's settings. Copy it to `.env.prod`, which is gitignored. |
| `docker-compose.prod.yml` | [below](#the-production-stack) | The containers that run on the server. |
| `frontend/Dockerfile` | [below](#the-production-stack) | Production build of the web app. |
| `.github/workflows/` | [.github/DEPLOY.md](../../.github/DEPLOY.md) | CI on every push and pull request; automatic deploys of `main` over Tailscale. |

## The production stack

[`docker-compose.prod.yml`](../../docker-compose.prod.yml) runs the same services as development, with these differences:

| | Development (`docker-compose.yml`) | Production (`docker-compose.prod.yml`) |
| --- | --- | --- |
| Web app | `npm run dev`, with your folder mounted | [`frontend/Dockerfile`](../../frontend/Dockerfile): `next build`, then a small `node server.js` image |
| API | `uvicorn --reload`, with your folder mounted | The code is baked into the image; no reload |
| Browser → API | `http://localhost:8000` directly | The same address as the app; the web app's `/api` proxy passes requests to the API |
| Open ports | Every service | Only the web app, on `127.0.0.1:3200` (the server itself), and Mailpit on `127.0.0.1:8025` |
| Passwords | Fixed development values | `POSTGRES_PASSWORD` and `MINIO_ROOT_PASSWORD` are required from `.env` |
| Restarts | Manual | `restart: unless-stopped`, so containers come back after a reboot |
| Public access | None | The `tunnel` or `quick-tunnel` profile (Cloudflare) |

To try the production stack on your own PC (Docker Desktop):

```bash
# needs POSTGRES_PASSWORD and MINIO_ROOT_PASSWORD in .env; stop the dev stack first
docker compose -f docker-compose.prod.yml -p buildpulse-prod up -d --build
# open http://localhost:3200 (sign-in works over http only with AUTH_COOKIE_SECURE=false)
```

## Cost

Everything here fits in Oracle's Always Free allowance: up to 4 ARM CPUs, 24 GB of memory and 200 GB of disk. The defaults use 2 CPUs, 12 GB and 100 GB. Cloudflare Tunnel is free.

- **Card check:** sign-up asks for a card to verify you. Use only shapes marked *Always Free eligible*.
- **Idle reclaim:** Oracle may reclaim an Always Free server that sits almost idle for 7 days. Upgrading the account to Pay As You Go prevents that, and free resources stay free.

## One-time setup

You run Terraform from Windows and Ansible from WSL (Ubuntu). Ansible does not run natively on Windows.

### 1. Oracle API key for Terraform

1. Sign up at cloud.oracle.com. Pick your **home region** carefully, because free ARM servers only run there and you can't change it later.
2. Go to **Profile (top right) → My profile → API keys → Add API key → Generate API key pair**. Download the private key.
3. Paste the configuration snippet it shows into `C:\Users\<you>\.oci\config`. Change `key_file=` to where you saved the private key.

### 2. SSH key

Terraform puts your *public* key on the server; Ansible signs in with the *private* key from WSL.

```bash
# In WSL. Skip ssh-keygen if you already have ~/.ssh/id_ed25519.
ssh-keygen -t ed25519
cp ~/.ssh/id_ed25519.pub /mnt/c/Users/<you>/.ssh/   # so Terraform (Windows) can read it
```

SSH refuses private keys stored under `/mnt/c`, so keep the private key in the WSL home folder.

### 3. Ansible in WSL

```bash
sudo apt update && sudo apt install -y ansible git
```

### 4. Public address (Cloudflare tunnel)

Choose one:

- **Fixed address** (`tunnel`, the default). This needs a free Cloudflare account and a domain whose DNS Cloudflare manages.
  1. In Cloudflare, go to **Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared**, give it a name, and copy the **token**.
  2. Under **Public hostname**, add e.g. `buildpulse.yourdomain.com` with **Service** `http://frontend:3000`.
- **Quick tunnel** (`quick-tunnel`). This needs no account. You get a random `https://<words>.trycloudflare.com` address, which changes whenever the server or the container restarts. Deploy with `-e tunnel_profile=quick-tunnel`; the address is printed at the end.

## Create the server (Terraform, on Windows)

```powershell
cd deploy\oracle\terraform
copy terraform.tfvars.example terraform.tfvars   # then fill it in
terraform init
terraform apply
```

`terraform.tfvars` needs:
- `region`
- `tenancy_ocid` (the `tenancy=` line from `~/.oci/config`)
- `ssh_allowed_cidr` (your IP from `curl -4 ifconfig.me`, plus `/32`)

The rest have defaults.

If you see **"Out of host capacity"**, free ARM capacity in that availability domain is used up. Set `availability_domain_index = 1` (or `2`) and apply again, or retry later.

When it finishes, it prints the server's address and writes `../ansible/inventory.ini`.

## Settings for the server

```bash
cp deploy/oracle/.env.prod.example deploy/oracle/.env.prod
```

Fill in `deploy/oracle/.env.prod`. It is gitignored; Ansible uploads it as the server's `.env`. Use new random passwords rather than the development ones:

```bash
openssl rand -base64 36 | tr -d '/+='
```

Set `APP_BASE_URL` and `CORS_ORIGINS` to the public address. With a quick tunnel, deploy once, read the printed address, put it in, and deploy again.

## Deploy (Ansible, in WSL)

Ansible uploads a **commit**, not your working folder, so commit first. Uncommitted changes are not deployed.

```bash
cd /mnt/d/b4a/BuildPulse/deploy/oracle/ansible
./deploy.sh                                   # first time: set up the server and deploy
./deploy.sh -e tunnel_profile=quick-tunnel    # the same, with a quick tunnel
```

The first run takes a while (10–20 minutes) because it builds the images on the server. Later runs only rebuild what changed.

## Everyday tasks

| Task | Command |
| --- | --- |
| Deploy the latest commit | `./deploy.sh --tags deploy` |
| Roll back to an earlier commit | `./deploy.sh --tags deploy -e deploy_ref=<commit>` |
| Re-run server setup only | `./deploy.sh --tags setup` |
| Sign in to the server | `ssh ubuntu@<ip>` (see `terraform output ssh`) |
| See logs | on the server: `cd /opt/buildpulse/current && docker compose -p buildpulse -f docker-compose.prod.yml logs -f api` |
| Read emails in Mailpit | `ssh -N -L 8025:localhost:8025 ubuntu@<ip>`, then open http://localhost:8025 |
| Migrations | They run when the API starts. See [backend/MIGRATIONS.md](../../backend/MIGRATIONS.md). |

On the server, each release is unpacked to `/opt/buildpulse/releases/<commit>`, and `/opt/buildpulse/current` points at the running one. The settings live in `/opt/buildpulse/shared/.env`. The database, uploads and Redis data are Docker volumes named `buildpulse_*`, so they survive redeploys.

### Backups

Every night at 03:00 UTC the database is dumped to `/opt/backups/db-YYYY-MM-DD.sql.gz`, and dumps are kept for 7 days. These backups stay on the same server, so copy important ones off it:

```bash
scp ubuntu@<ip>:/opt/backups/db-2026-12-14.sql.gz .
```

To restore a dump into an **empty** database (for example, on a new server):

```bash
cd /opt/buildpulse/current
gunzip -c /opt/backups/db-2026-12-14.sql.gz | docker compose -p buildpulse -f docker-compose.prod.yml exec -T db psql -U reporter construction_reporter
```

Uploaded photos and videos are in the `buildpulse_minio_data` volume and are not included in these backups.

### Tear down

```powershell
cd deploy\oracle\terraform
terraform destroy
```

This deletes the server and **all of its data**, including backups.

## Troubleshooting

- **Ansible ignores `ansible.cfg`** ("world writable directory"): run it through `./deploy.sh`, which sets `ANSIBLE_CONFIG` for you.
- **`Permission denied (publickey)`**: the private key must be in the WSL home folder (`~/.ssh`, mode 600), not under `/mnt/c`. The public key's path must be correct in `terraform.tfvars`.
- **Your IP changed and SSH times out**: update `ssh_allowed_cidr` and run `terraform apply`.
- **The site doesn't load but the deploy succeeded**: check the tunnel with `docker compose -p buildpulse -f docker-compose.prod.yml --profile tunnel logs tunnel`. With a fixed tunnel, the public hostname's service must be `http://frontend:3000`.
- **Signed out right after signing in**: `AUTH_COOKIE_SECURE=true` needs the HTTPS address. Open the site through the tunnel, not through `http://` or an SSH port forward.

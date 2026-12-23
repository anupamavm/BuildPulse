# Ansible: server setup and deploys

This folder sets up the server Terraform created and ships the app to it. Run it from **WSL** (Ubuntu), because Ansible does not run natively on Windows. For the full walkthrough, see [../README.md](../README.md).

```bash
cd /mnt/d/b4a/BuildPulse/deploy/oracle/ansible
./deploy.sh                    # setup + deploy
./deploy.sh --tags setup       # only prepare the server
./deploy.sh --tags deploy      # only ship the current commit
```

Every run is safe to repeat. Steps that are already done are skipped.

## Files

| File | What it does |
| --- | --- |
| `deploy.sh` | The way to run the playbook. It sets `ANSIBLE_CONFIG`, because Ansible otherwise ignores `ansible.cfg` on `/mnt/d` (Windows drives look world-writable in WSL). It passes any extra arguments on to `ansible-playbook`. |
| `ansible.cfg` | Uses `inventory.ini`, Python 3 on the server, and faster SSH. It trusts the server's SSH key on first contact and refuses if the key later changes. |
| `inventory.ini` | The server's address. Terraform writes it, and it is gitignored. `inventory.ini.example` shows the format if you made the server another way. |
| `group_vars/all.yml` | All settings (below). |
| `site.yml` | The playbook: two plays, described below. |
| `requirements.yml` | Extra collections (`ansible.posix`). Ubuntu's `ansible` package already has them; with plain `ansible-core`, run `ansible-galaxy collection install -r requirements.yml`. |

The production settings file is `../.env.prod`, which is gitignored. Copy it from `../.env.prod.example`.

## Play 1: "Prepare the server" (`--tags setup`)

Runs as root (`become: true`):

1. **Packages:** updates them, then installs `docker.io`, `docker-compose-v2` and `unattended-upgrades` from Ubuntu. Unattended upgrades installs security updates automatically.
2. **Docker:** enables Docker on boot and adds `ubuntu` to the `docker` group. It then reconnects so the group takes effect.
3. **GitHub Actions access:** adds `ci_ssh_public_key` to `ubuntu`'s authorized keys, then installs Tailscale and joins the tailnet as `buildpulse` with tag `tag:buildpulse`. Joining needs `TAILSCALE_AUTHKEY` the first time only (tag `tailscale`). See [.github/DEPLOY.md](../../../.github/DEPLOY.md).
4. **Swap:** creates a 4 GB swap file (`swap_size_mb`) so image builds don't run out of memory, and turns it on at boot.
5. **Folders:** creates `/opt/buildpulse/{releases,shared}` and `/opt/backups`, owned by `ubuntu`.
6. **Backups:** adds a cron job in `/etc/cron.d/buildpulse-backup` that runs `pg_dump` at 03:00 UTC into `/opt/backups`. Dumps are kept for `backup_keep_days` days.

## Play 2: "Deploy the app" (`--tags deploy`)

Runs as `ubuntu`:

1. **Check the settings** *(on your computer)*: fails early if `.env.prod` is missing any required value. It names the missing values, never their contents.
2. **Pack the commit** *(on your computer)*: `git archive` packs `deploy_ref` (default `HEAD`) into `/tmp/buildpulse-<commit>.tar.gz`. Only **committed** files are included.
3. **Upload:** unpacks the archive into `/opt/buildpulse/releases/<commit>/`. It then uploads `.env.prod` to `/opt/buildpulse/shared/.env` (mode 600, kept out of the log) and links it into the release.
4. **Start:** `docker compose -p buildpulse -f docker-compose.prod.yml --profile <tunnel_profile> up -d --build --remove-orphans`. Only services whose image or settings changed are restarted. Database migrations run when the API starts.
5. **Health check:** waits up to 2.5 minutes for the web app to answer on `127.0.0.1:3200`. If it never answers, the run fails here. The new containers are already running, but `current` still points at the previous release; roll back by deploying the previous commit.
6. **Switch:** points `/opt/buildpulse/current` at the new release.
7. **Clean up:** keeps the newest `keep_releases` release folders and removes unused Docker images.
8. **Quick tunnel only:** reads the `trycloudflare.com` address from the tunnel's log and prints it.

The Compose project name is fixed (`buildpulse`), so every release uses the same volumes (`buildpulse_postgres_data`, `buildpulse_minio_data`, `buildpulse_redis_data`). Data survives deploys and rollbacks.

## Settings (`group_vars/all.yml`)

Change them in the file, or for one run with `-e name=value`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `tunnel_profile` | `tunnel` | `tunnel` (fixed address, needs `CLOUDFLARE_TUNNEL_TOKEN`), `quick-tunnel` (random address), or `""` (no tunnel; reach it with `ssh -L 3200:localhost:3200`). |
| `deploy_ref` | `HEAD` | The commit, branch or tag to deploy. |
| `env_file` | `../.env.prod` | Production settings to upload. |
| `app_root` | `/opt/buildpulse` | Where releases live on the server. |
| `compose_project` | `buildpulse` | Don't change it after the first deploy, or the app starts with empty volumes. |
| `keep_releases` | `3` | Release folders kept for rollback. |
| `backup_dir` | `/opt/backups` | Where the nightly dumps go. |
| `backup_keep_days` | `7` | How long dumps are kept. |
| `swap_size_mb` | `4096` | Swap file size (only used when the file is first created). |
| `ci_ssh_public_key` | `""` | Public key GitHub Actions deploys with. |
| `use_tailscale` | `true` | Install Tailscale and join the tailnet. |
| `tailscale_authkey` | `$TAILSCALE_AUTHKEY` | Only needed the first time the server joins. |
| `tailscale_hostname` / `tailscale_tag` | `buildpulse` / `tag:buildpulse` | The server's name and tag on the tailnet. |

## Recipes

```bash
# Roll back: redeploy an older commit (it must exist in your local repo)
./deploy.sh --tags deploy -e deploy_ref=a1b2c3d

# Deploy a branch without checking it out
./deploy.sh --tags deploy -e deploy_ref=feature/new-report

# Run a one-off command on the server
ANSIBLE_CONFIG=$PWD/ansible.cfg ansible buildpulse -a "docker ps"

# Preview the setup play without changing anything.
# (Command steps are skipped in check mode, so this is only a rough preview.)
./deploy.sh --tags setup --check --diff

# See exactly what each step does
./deploy.sh -v
```

## Adding to the playbook

- **Server setup** (packages, system files, cron): add tasks to the first play, which runs as root.
- **App steps** (anything inside `docker compose`): add them to the second play, after "Build and start the containers".
- **Commands:** give `command`/`shell` tasks a `changed_when`, so re-runs report honestly.
- **Secrets:** put them in `.env.prod`, not in `group_vars`, and add `no_log: true` to any task that handles them.

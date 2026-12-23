# CI/CD with GitHub Actions

Three workflows:

| Workflow | Runs on | What it does |
| --- | --- | --- |
| [`ci.yml`](workflows/ci.yml) | Every pull request and every push to `main` (also by hand) | Three checks: **Frontend** type-checks and builds the production app. **Backend** imports the app, applies the migrations to an empty Postgres, runs `alembic check` (the models must match the migrations), undoes and re-applies the migrations, then runs the test suite (`backend/tests`). **Deploy files** runs `terraform fmt`/`validate`, the Ansible syntax check and `ansible-lint`, and validates `docker-compose.prod.yml`. |
| [`audit.yml`](workflows/audit.yml) | Every pull request and push to `main`, Mondays 03:00 UTC, and by hand | Checks frontend (`npm audit`, high and critical) and backend (`pip-audit`) packages for known vulnerabilities. **Doesn't block deploys**, so a newly published vulnerability can't stop unrelated releases; GitHub emails you when the weekly run fails. Reviewed exceptions are listed, with reasons, in the workflow. |
| [`deploy.yml`](workflows/deploy.yml) | After CI **passes** on a push to `main`, or by hand from **Actions → Deploy → Run workflow** | Joins your Tailscale network, then runs the same Ansible deploy as `./deploy.sh --tags deploy` for that exact commit. |

```
push to main ─▶ CI ──passes──▶ Deploy ─▶ runner joins the tailnet (tag:ci)
                                        └─▶ SSH over Tailscale ─▶ server (tag:buildpulse)
                                             └─▶ Ansible: upload commit, docker compose up, health check
```

Port 22 doesn't need to be open to the internet. GitHub's runners reach the server over Tailscale, a private WireGuard network that is free for personal use.

Pull requests never deploy and never see the production secrets.

## One-time setup

Do this after the server works with a manual deploy (see [deploy/oracle/README.md](../deploy/oracle/README.md)).

### 1. Tailscale

1. Create a free account at tailscale.com.
2. Go to **Access controls** and add the two tags to the policy file:

   ```jsonc
   "tagOwners": {
     "tag:buildpulse": ["autogroup:admin"],  // the server
     "tag:ci":         ["autogroup:admin"],  // GitHub Actions runners
   },
   ```

   The default policy lets every device reach every other device, which is enough to get going. To let CI reach *only* SSH on the server, replace the allow-all rule with something like:

   ```jsonc
   "grants": [
     { "src": ["autogroup:member"], "dst": ["*"],              "ip": ["*"] },   // you, everywhere
     { "src": ["tag:ci"],           "dst": ["tag:buildpulse"], "ip": ["tcp:22"] },
   ],
   ```

3. **Put the server on the tailnet.** Go to **Settings → Keys → Generate auth key**. Make it one-off, pre-approved, with the tag `tag:buildpulse`. Then, in WSL:

   ```bash
   cd /mnt/d/b4a/BuildPulse/deploy/oracle/ansible
   TAILSCALE_AUTHKEY=tskey-auth-... ./deploy.sh --tags setup
   ```

   The server appears in the Tailscale admin console as **buildpulse**. Tagged devices don't expire, so this is only done once.
4. **Let GitHub join the tailnet.** Go to **Settings → OAuth clients → Generate OAuth client**. Give it the **Auth Keys: Write** scope with tag `tag:ci`. Copy the client ID and secret for step 3.

### 2. A deploy key for GitHub Actions

Give GitHub its own SSH key rather than yours, so you can revoke it on its own.

```bash
# In WSL. No passphrase (Actions can't type one).
ssh-keygen -t ed25519 -N "" -C buildpulse-github-actions -f ~/.ssh/buildpulse_deploy
cat ~/.ssh/buildpulse_deploy.pub
```

1. Paste the **public** key into `ci_ssh_public_key` in [`deploy/oracle/ansible/group_vars/all.yml`](../deploy/oracle/ansible/group_vars/all.yml). A public key is safe to commit.
2. Run `./deploy.sh --tags setup` to add it to the server.
3. The **private** key (`~/.ssh/buildpulse_deploy`) becomes the `DEPLOY_SSH_KEY` secret in step 3. Then delete your local copy of the private key, or store it in a password manager.

### 3. GitHub environment and secrets

In the repo, go to **Settings → Environments → New environment** and create one named `production`. Add these to it:

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `TS_OAUTH_CLIENT_ID` | From step 1.4. |
| Secret | `TS_OAUTH_SECRET` | From step 1.4. |
| Secret | `DEPLOY_SSH_KEY` | The whole private key file from step 2, including the `-----BEGIN`/`END` lines. |
| Secret | `ENV_PROD` | The whole contents of `deploy/oracle/.env.prod`. |
| Secret *(optional)* | `SSH_KNOWN_HOSTS` | Pins the server's host key. Get it with `ssh-keyscan -t ed25519 buildpulse` from a device on your tailnet. |
| Variable *(optional)* | `DEPLOY_HOST` | How to reach the server. The default is `buildpulse` (its Tailscale name). Use its `100.x.y.z` Tailscale IP if name lookup fails. |
| Variable *(optional)* | `TUNNEL_PROFILE` | `tunnel` (default) or `quick-tunnel`, for automatic deploys. |

Optional protection:
- **Deployment protection rules → Required reviewers.** Each deploy then waits for someone to approve it.
- **Settings → Rules → Rulesets** for `main`. Require a pull request, and require the status checks *Frontend*, *Backend* and *Deploy files*, so nothing reaches `main` (and the server) without passing CI.

### 4. Optional: close public SSH

Once deploys work over Tailscale, you can SSH in over Tailscale too. Install Tailscale on your PC and run `ssh ubuntu@buildpulse`. The public SSH rule is then only a fallback. Keep `ssh_allowed_cidr` set to just your IP, or set it to an address you never use, e.g. `192.0.2.1/32`. Apply with Terraform, and change the inventory to `ansible_host=buildpulse`.

## Everyday use

| Task | How |
| --- | --- |
| Deploy | Merge or push to `main`. CI runs, then Deploy runs automatically. |
| Deploy a branch or commit by hand | **Actions → Deploy → Run workflow**, then type the branch, tag or commit. |
| Roll back | The same, with an earlier commit's hash. |
| Settings changed (`.env.prod`) | Update the `ENV_PROD` secret, then run Deploy by hand with `main`. |
| See what happened | Open the run under **Actions**. The Ansible output shows each step. |
| Deploy without GitHub | `./deploy.sh --tags deploy` from WSL still works the same way. |

Deploys never run in parallel; a second one waits for the first. The server keeps the last 3 releases, and the database and uploads are untouched by deploys. Migrations run when the new API starts.

## Changing the workflows

- **CI checks** belong in `ci.yml`. Deploy only starts when the whole workflow named **CI** passes, so a new job there automatically gates deploys.
- **Deploy steps** belong in the Ansible playbook ([`deploy/oracle/ansible/site.yml`](../deploy/oracle/ansible/site.yml)), not the workflow, so manual and automatic deploys stay identical.
- **Renaming the CI workflow** (`name: CI`) means updating `workflows: [CI]` in `deploy.yml` too.

## Troubleshooting

| Error | Fix |
| --- | --- |
| *Missing secrets in the 'production' environment* | Add them under **Settings → Environments → production**, not as repository secrets. |
| *Can't reach buildpulse over Tailscale* | The server must show as online in the Tailscale admin console. The policy must let `tag:ci` reach `tag:buildpulse` on port 22. The OAuth client must have tag `tag:ci`. |
| `Permission denied (publickey)` | `ci_ssh_public_key` doesn't match `DEPLOY_SSH_KEY`, or the setup play wasn't re-run after you set it. |
| *Set these in .env.prod: ...* | The `ENV_PROD` secret is missing those values. |
| Deploy didn't start after a push | CI failed, or the change came from a pull request run. Deploy only follows a successful CI run of a **push** to `main`. |
| Health check fails (`Wait for the web app`) | SSH in and check `docker compose -p buildpulse -f docker-compose.prod.yml logs api frontend` in `/opt/buildpulse/releases/<commit>`. To get back to the last good version, run Deploy by hand with the previous commit. |

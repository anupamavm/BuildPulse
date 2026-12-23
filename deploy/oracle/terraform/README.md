# Terraform: the Oracle Cloud server

This folder creates the infrastructure only: a network, a firewall and one ARM server. It also writes the inventory file Ansible uses (`../ansible/inventory.ini`). Nothing about the app is configured here; that is [Ansible's job](../ansible/README.md). For the full walkthrough, see [../README.md](../README.md).

Run these commands from **Windows** (PowerShell) in this folder.

## Files

| File | What it does |
| --- | --- |
| `versions.tf` | Terraform and provider versions. The Oracle provider signs in with the API key profile in `~/.oci/config`. |
| `variables.tf` | Every setting you can change, with checks that keep you inside the Always Free limits. |
| `main.tf` | The resources (below). |
| `outputs.tf` | What `apply` prints: the public IP, the SSH command, and the SSH tunnel command for the Mailpit inbox. |
| `terraform.tfvars.example` | Copy to `terraform.tfvars` (gitignored) and fill in your values. |

## What `main.tf` creates

| Resource | Purpose |
| --- | --- |
| `oci_core_vcn.main` | Private network `10.0.0.0/16`. |
| `oci_core_internet_gateway.main` and `oci_core_route_table.public` | Internet access in and out. |
| `oci_core_security_list.public` | The firewall. It lets in only SSH (port 22) from `ssh_allowed_cidr`, plus "packet too big" ICMP. All outbound traffic is allowed, which the Cloudflare tunnel needs. |
| `oci_core_subnet.public` | Subnet `10.0.1.0/24`, where the server gets its public IP. |
| `oci_core_instance.app` | The server: `VM.Standard.A1.Flex` (ARM), with the newest Ubuntu 24.04 image and your SSH public key. |
| `local_file.ansible_inventory` | Writes `../ansible/inventory.ini` with the server's IP. |

The Ubuntu image is looked up when you apply. The image is listed under `ignore_changes`, so a newer image later never rebuilds the server or wipes its data.

## Settings (`terraform.tfvars`)

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `region` | yes | | Your home region; free ARM servers only run there. |
| `tenancy_ocid` | yes | | The `tenancy=` line in `~/.oci/config`. |
| `ssh_allowed_cidr` | yes | | Your IP plus `/32`. Find it with `curl -4 ifconfig.me`. |
| `ssh_public_key_path` | | `~/.ssh/id_ed25519.pub` | Public key for the `ubuntu` user. |
| `oci_profile` | | `DEFAULT` | Profile name in `~/.oci/config`. |
| `compartment_ocid` | | root compartment | To keep the resources in their own compartment. |
| `name` | | `buildpulse` | Prefix for resource names, and the hostname. |
| `ocpus` | | `2` | 1–4. The free limit is 4 in total across all ARM servers. |
| `memory_in_gbs` | | `12` | 6–24. The free limit is 24 GB in total. |
| `boot_volume_size_in_gbs` | | `100` | 50–200. The free limit is 200 GB in total. |
| `availability_domain_index` | | `0` | Try `1` or `2` on "Out of host capacity". |

## Commands

```powershell
terraform init        # first time, or after changing versions.tf
terraform plan        # preview changes; nothing is changed
terraform apply       # create or update (asks before changing anything)
terraform output      # print the IP and commands again
terraform destroy     # delete everything, including all app data
```

## Common changes

- **Your home IP changed** (SSH times out): update `ssh_allowed_cidr` and run `terraform apply`. Only the firewall rule changes.
- **More CPU or memory**: change `ocpus` and `memory_in_gbs`, then apply. Oracle resizes the server in place, which restarts it, and the data stays. The containers come back by themselves because they use `restart: unless-stopped`.
- **Bigger disk**: raising `boot_volume_size_in_gbs` grows the volume. Afterwards, on the server, run `sudo growpart /dev/sda 1 && sudo resize2fs /dev/sda1` (check the device names with `lsblk`). The disk can't be shrunk.
- **Check before applying**: if `terraform plan` ever says the instance "must be replaced", stop. Replacing the server deletes the database. Take a backup first (see [../README.md](../README.md#backups)).

## Terraform state

`terraform apply` records what it made in `terraform.tfstate` in this folder. The file is gitignored because it contains your account IDs and the server's IP.

- **Keep the file safe.** If you lose it, Terraform forgets the server. You would then have to delete the server in the Oracle console, or bring it back under Terraform with `terraform import`.
- **Copy it somewhere safe** after each apply, for example a private cloud drive.
- If more than one person manages the server, move the state to a shared backend, such as an Oracle Object Storage bucket.

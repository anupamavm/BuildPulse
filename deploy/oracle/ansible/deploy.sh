#!/usr/bin/env bash
# Runs site.yml from WSL (or Linux/macOS). Extra arguments go to
# ansible-playbook, e.g. ./deploy.sh --tags deploy
set -euo pipefail
cd "$(dirname "$0")"

# Ansible ignores an ansible.cfg in a world-writable folder, and Windows
# drives mounted in WSL (/mnt/d/...) always look world-writable. Naming the
# file explicitly makes Ansible use it anyway.
export ANSIBLE_CONFIG="$PWD/ansible.cfg"

if [ ! -f inventory.ini ]; then
  echo "inventory.ini is missing: run 'terraform apply' in ../terraform first," >&2
  echo "or copy inventory.ini.example and fill in the server's address." >&2
  exit 1
fi

exec ansible-playbook site.yml "$@"

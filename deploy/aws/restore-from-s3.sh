#!/bin/bash
# Puts a backup (from Admin → Team → Backups, or a daily one in S3) into the
# AWS database and photos folder. Run on the server through Session Manager:
#
#   sudo bash /opt/website/current/deploy/aws/restore-from-s3.sh s3://BUCKET/restore/backup.tar.gz
#
# It REPLACES everything in the database with the backup's contents. The site
# is stopped while it runs (a minute or two) and started again afterwards.
set -euo pipefail
SRC="${1:?Usage: restore-from-s3.sh s3://BUCKET/path/backup.tar.gz}"
[ "$(id -u)" = 0 ] || { echo "Run as root (sudo)."; exit 1; }
dir="$(mktemp -d)"
trap 'rm -rf "$dir"; systemctl start website' EXIT
aws s3 cp "$SRC" "$dir/backup.tar.gz" --only-show-errors
chown -R website:website "$dir"
systemctl stop website
# Same settings file as the site, read the same way.
systemd-run --quiet --wait --pipe --collect \
  --uid=website --gid=website \
  -p EnvironmentFile=/etc/website.env \
  -p WorkingDirectory=/opt/website/current \
  /usr/local/bin/node scripts/restore.js "$dir/backup.tar.gz" --replace-existing-data
echo "Restored. Starting the site again."

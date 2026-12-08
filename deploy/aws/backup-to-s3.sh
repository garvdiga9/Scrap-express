#!/bin/bash
# Daily backup (data + photos) to S3. Run by website-backup.timer at 02:30
# India time, as the "website" user. Old copies are deleted by the bucket's
# lifecycle rule (docs/AWS-MOVE.md step 2).
set -euo pipefail
: "${BACKUP_BUCKET:?BACKUP_BUCKET is not set in /etc/website.env}"
day="$(TZ=Asia/Kolkata date +%F)"
dir="$(mktemp -d)"
file="$dir/site-backup-$day-with-photos.tar.gz"
trap 'rm -rf "$dir"' EXIT
cd /opt/website/current
/usr/local/bin/node scripts/backup.js "$file" --with-files
aws s3 cp "$file" "s3://$BACKUP_BUCKET/backups/$(basename "$file")" --only-show-errors
echo "Backup sent to s3://$BACKUP_BUCKET/backups/$(basename "$file")"

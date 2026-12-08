#!/bin/bash
# One-time setup of the AWS server (Amazon Linux 2023, ARM / t4g).
# There is no need to run it by hand: deploy/aws/update.sh runs it on the
# first deploy, and again whenever INSTALL_VERSION below goes up.
# Safe to run twice: it never overwrites /etc/website.env or /etc/caddy/caddy.env.
#
# What it sets up:
#   Node.js 22 (official build, checksum checked)  /usr/local/bin/node
#   a "website" system user that runs the site       /opt/website/current
#   the photos folder                                /var/data/uploads
#   the settings file (filled in by me)              /etc/website.env
#   Caddy for HTTPS (free certificate, renewed by itself)
#   the Amazon RDS certificate bundle, for verified database encryption
#   daily backup to S3 (02:30 India time), logs to CloudWatch (kept 180 days)
set -euo pipefail
INSTALL_VERSION=1
HERE="$(cd "$(dirname "$0")" && pwd)"
[ "$(id -u)" = 0 ] || { echo "Run as root (sudo)."; exit 1; }

case "$(uname -m)" in
  aarch64) NODE_ARCH=arm64; CADDY_ARCH=arm64 ;;
  x86_64) NODE_ARCH=x64; CADDY_ARCH=amd64 ;;
  *) echo "Unsupported CPU: $(uname -m)"; exit 1 ;;
esac

echo "== Packages"
dnf install -y -q tar gzip xz logrotate amazon-cloudwatch-agent
timedatectl set-timezone Asia/Kolkata

echo "== Node.js 22"
NODE_DIST=https://nodejs.org/dist/latest-v22.x
NODE_FILE="$(curl -fsSL "$NODE_DIST/SHASUMS256.txt" | awk -v a="linux-$NODE_ARCH.tar.xz" '$2 ~ a"$" {print $2; exit}')"
NODE_SUM="$(curl -fsSL "$NODE_DIST/SHASUMS256.txt" | awk -v f="$NODE_FILE" '$2 == f {print $1}')"
[ -n "$NODE_FILE" ] && [ -n "$NODE_SUM" ] || { echo "Could not find the Node.js download."; exit 1; }
tmp="$(mktemp -d)"
curl -fsSL "$NODE_DIST/$NODE_FILE" -o "$tmp/$NODE_FILE"
echo "$NODE_SUM  $tmp/$NODE_FILE" | sha256sum -c -
rm -rf /opt/node && mkdir -p /opt/node
tar xJf "$tmp/$NODE_FILE" -C /opt/node --strip-components=1
for bin in node npm npx; do ln -sfn "/opt/node/bin/$bin" "/usr/local/bin/$bin"; done
rm -rf "$tmp"
/usr/local/bin/node --version

echo "== User and folders"
id website >/dev/null 2>&1 || useradd --system --home-dir /opt/website --shell /sbin/nologin website
mkdir -p /opt/website/releases /var/data/uploads /var/log/website
chown website:website /opt/website /opt/website/releases /var/data/uploads /var/log/website
chmod 750 /var/data/uploads

echo "== Settings file"
if [ ! -f /etc/website.env ]; then
  install -m 640 -o root -g website "$HERE/website.env.example" /etc/website.env
  echo "Created /etc/website.env: fill it in (docs/AWS-MOVE.md step 5)."
fi

echo "== Database certificate (Amazon RDS)"
curl -fsSL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o /etc/ssl/rds-global-bundle.pem
chmod 644 /etc/ssl/rds-global-bundle.pem

echo "== Caddy (HTTPS)"
id caddy >/dev/null 2>&1 || useradd --system --home-dir /var/lib/caddy --create-home --shell /sbin/nologin caddy
curl -fsSL "https://caddyserver.com/api/download?os=linux&arch=$CADDY_ARCH" -o /usr/local/bin/caddy.new
chmod 755 /usr/local/bin/caddy.new && mv -f /usr/local/bin/caddy.new /usr/local/bin/caddy
/usr/local/bin/caddy version
mkdir -p /etc/caddy /var/log/caddy
chown caddy:caddy /var/log/caddy
install -m 644 "$HERE/Caddyfile" /etc/caddy/Caddyfile
[ -f /etc/caddy/caddy.env ] || install -m 644 "$HERE/caddy.env.example" /etc/caddy/caddy.env

echo "== Services"
install -m 644 "$HERE/website.service" /etc/systemd/system/website.service
install -m 644 "$HERE/caddy.service" /etc/systemd/system/caddy.service
install -m 644 "$HERE/website-backup.service" /etc/systemd/system/website-backup.service
install -m 644 "$HERE/website-backup.timer" /etc/systemd/system/website-backup.timer
install -m 755 "$HERE/backup-to-s3.sh" /usr/local/bin/website-backup
cat > /etc/logrotate.d/website <<'EOF'
/var/log/website/*.log {
  daily
  rotate 14
  compress
  missingok
  notifempty
  copytruncate
}
EOF
systemctl daemon-reload
systemctl enable website.service caddy.service website-backup.timer
systemctl restart caddy.service || echo "Caddy did not start yet: set SITE_DOMAIN in /etc/caddy/caddy.env, then: sudo systemctl restart caddy"
systemctl start website-backup.timer

echo "== Logs to CloudWatch (kept 180 days)"
install -m 644 "$HERE/cloudwatch-agent.json" /opt/aws/amazon-cloudwatch-agent/etc/website.json
/opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s \
  -c file:/opt/aws/amazon-cloudwatch-agent/etc/website.json

echo "$INSTALL_VERSION" > /etc/website-install-version
echo "== Server setup done (version $INSTALL_VERSION)"

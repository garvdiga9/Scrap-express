#!/bin/bash
# Puts a new version of the site live on the AWS server. Started by GitHub
# (Actions → "Deploy to AWS"), which sends it through AWS Systems Manager, so
# no SSH port is open. Runs as root:
#
#   bash deploy/aws/update.sh <release.tgz> <git-commit>
#
# Unpacks the release next to the old ones, installs the packages, switches
# /opt/website/current to it and restarts. If the new version doesn't answer
# /healthz within a minute, it switches back to the previous one.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
TGZ="$1"
COMMIT="${2:-unknown}"
APP=/opt/website
[ "$(id -u)" = 0 ] || { echo "Run as root (sudo)."; exit 1; }

want="$(grep -m1 '^INSTALL_VERSION=' "$HERE/install.sh" | cut -d= -f2)"
have="$(cat /etc/website-install-version 2>/dev/null || true)"
if [ "$want" != "$have" ]; then bash "$HERE/install.sh"; fi

if ! grep -Eq '^DATABASE_URL=.+' /etc/website.env; then
  echo "The settings file /etc/website.env isn't filled in yet (docs/AWS-MOVE.md step 5)."
  echo "Fill it in, then run the deploy again."
  exit 1
fi

DEST="$APP/releases/$(date +%Y%m%d-%H%M%S)-${COMMIT:0:7}"
mkdir -p "$DEST"
tar xzf "$TGZ" -C "$DEST"
echo "$COMMIT" > "$DEST/RELEASE"
chown -R website:website "$DEST"
echo "== Installing packages"
runuser -u website -- env HOME="$APP" PATH=/usr/local/bin:/usr/bin:/bin \
  npm ci --omit=dev --no-audit --no-fund --prefix "$DEST"

PREV="$(readlink -f "$APP/current" 2>/dev/null || true)"
switch_to() { ln -sfn "$1" "$APP/current.new" && mv -T "$APP/current.new" "$APP/current"; }

echo "== Starting $DEST"
switch_to "$DEST"
systemctl restart website

healthy() {
  for _ in $(seq 1 30); do
    curl -fsS -o /dev/null http://127.0.0.1:3000/healthz && return 0
    sleep 2
  done
  return 1
}

if ! healthy; then
  echo "!! The new version did not start. Last log lines:"
  tail -n 40 /var/log/website/app.log || true
  if [ -n "$PREV" ] && [ -d "$PREV" ] && [ "$PREV" != "$DEST" ]; then
    echo "== Going back to $PREV"
    switch_to "$PREV"
    systemctl restart website
  fi
  exit 1
fi

# Keep the 5 newest releases (for going back by hand), delete older ones.
ls -1dt "$APP"/releases/*/ | tail -n +6 | xargs -r rm -rf
echo "== Live: $COMMIT"

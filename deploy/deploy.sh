#!/usr/bin/env bash
# Run on your laptop after committing on main:
#
#     deploy/deploy.sh
#
# Pushes main to GitHub, then has the server pull it and run deploy/remote.sh,
# which rebuilds whatever changed and restarts the app.
set -euo pipefail

HOST="${SPEAKSURE_HOST:-oracle-speaksure}"  # SSH alias in ~/.ssh/config
APP_DIR=/opt/speaksure/app

cd "$(git rev-parse --show-toplevel)"

if [ "$(git branch --show-current)" != main ]; then
    echo "Deploys go out from main. Switch to main first." >&2
    exit 1
fi
if ! git diff --quiet HEAD; then
    echo "You have uncommitted changes. Commit or stash them first." >&2
    exit 1
fi

echo "==> Pushing main to GitHub"
git push origin main

# Pull first, then run remote.sh from the pulled code, so changes to remote.sh
# itself take effect in this deploy. The pull runs as speaksure, whose umask
# can leave a new file unreadable by the SSH user, so remote.sh runs via sudo.
echo "==> Deploying $(git rev-parse --short HEAD) on $HOST"
ssh "$HOST" "sudo -u speaksure git -C $APP_DIR pull --ff-only && sudo bash $APP_DIR/deploy/remote.sh"

#!/usr/bin/env bash
# Runs on the server, called by deploy/deploy.sh after `git pull`. Rebuilds only
# what changed since the last successful deploy, then restarts the backend.
# The last successful commit is kept in the server repo as refs/deploy/last, so
# a failed deploy is redone in full by the next one.
set -euo pipefail

APP_DIR=/opt/speaksure/app
VENV=/opt/speaksure/venv
WEB_ROOT=/var/www/speaksure
# Tailwind CSS v4 needs Node 20+; Ubuntu 24.04's nodejs package is older.
NODE_VERSION=v22.23.3

as_app() { sudo -u speaksure -H "$@"; }

# True when any of the given paths changed since the last successful deploy,
# or when nothing has been deployed with this script yet.
changed() {
    local last
    last="$(as_app git -C "$APP_DIR" rev-parse -q --verify refs/deploy/last)" || return 0
    ! as_app git -C "$APP_DIR" diff --quiet "$last" HEAD -- "$@"
}

install_node() {
    local arch file tmp
    case "$(uname -m)" in
        x86_64) arch=x64 ;;
        aarch64) arch=arm64 ;;
        *) echo "Unsupported architecture $(uname -m)" >&2; exit 1 ;;
    esac
    file="node-$NODE_VERSION-linux-$arch.tar.xz"
    tmp="$(mktemp -d)"
    curl -fsSLo "$tmp/$file" "https://nodejs.org/dist/$NODE_VERSION/$file"
    curl -fsSLo "$tmp/SHASUMS256.txt" "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt"
    (cd "$tmp" && grep " $file\$" SHASUMS256.txt | sha256sum -c --quiet -)
    sudo tar -xJf "$tmp/$file" -C /usr/local --strip-components=1 --no-same-owner \
        --wildcards "node-*/bin" "node-*/lib" "node-*/include" "node-*/share"
    rm -rf "$tmp"
}

if [ "$(node -v 2>/dev/null)" != "$NODE_VERSION" ]; then
    echo "==> Installing Node $NODE_VERSION"
    install_node
fi

if changed server/requirements.txt; then
    echo "==> Installing Python dependencies"
    as_app "$VENV/bin/pip" install --quiet --requirement "$APP_DIR/server/requirements.txt"
fi

# The wav2vec2 model lives on Hugging Face (private repo); fetch-model downloads
# it only when the uploaded file changed. The read token goes through the
# environment, never argv.
echo "==> Checking the model on Hugging Face"
HF_TOKEN="$(sudo sed -n 's/^HF_TOKEN=//p' /etc/speaksure.env | tr -d "\"'")"
if [ -z "$HF_TOKEN" ]; then
    echo "HF_TOKEN is missing from /etc/speaksure.env. Add a Hugging Face read token" >&2
    echo "with access to the model repo (see server/.env.example)." >&2
    exit 1
fi
export HF_TOKEN
sudo -u speaksure -H --preserve-env=HF_TOKEN \
    bash -c "cd '$APP_DIR/server' && '$VENV/bin/python' -m app.manage fetch-model"
unset HF_TOKEN

# npm ci peaks near the machine's whole RAM (about 880 MB), so skip it unless
# the dependencies changed.
if changed client/package.json client/package-lock.json || [ ! -d "$APP_DIR/client/node_modules" ]; then
    echo "==> Installing frontend dependencies (slow on this machine)"
    as_app bash -c "cd '$APP_DIR/client' && npm ci --no-audit --no-fund --loglevel=error"
fi

if changed client || [ ! -f "$WEB_ROOT/index.html" ]; then
    echo "==> Building the frontend"
    as_app bash -c "cd '$APP_DIR/client' && npm run build"
    sudo mkdir -p "$WEB_ROOT"
    sudo rsync -a --delete "$APP_DIR/client/dist/" "$WEB_ROOT/"
    sudo chown -R www-data:www-data "$WEB_ROOT"
fi

if changed deploy/speaksure.service; then
    echo "==> Installing the systemd unit"
    sudo cp "$APP_DIR/deploy/speaksure.service" /etc/systemd/system/speaksure.service
    sudo systemctl daemon-reload
fi

echo "==> Restarting the backend"
sudo systemctl restart speaksure

echo "==> Waiting for health"
for _ in $(seq 1 60); do
    if health="$(curl -fsS http://127.0.0.1:5000/api/health 2>/dev/null)"; then
        echo "Healthy: $health"
        case "$health" in
            *'"database":"down"'*) echo "Warning: the app is up but cannot reach MongoDB." >&2 ;;
        esac
        as_app git -C "$APP_DIR" update-ref refs/deploy/last HEAD
        echo "Deployed $(as_app git -C "$APP_DIR" log --oneline -1)"
        exit 0
    fi
    sleep 5
done

echo "The backend did not become healthy in 5 minutes. Recent logs:" >&2
sudo journalctl -u speaksure -n 50 --no-pager >&2
exit 1

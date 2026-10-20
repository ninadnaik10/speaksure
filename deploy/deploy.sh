#!/usr/bin/env bash
# Server-side deploy. Run as a sudo-capable user on the instance.
# Frontend is built on your laptop and rsynced separately (see DEPLOYMENT.md).
set -euo pipefail

APP_DIR=/opt/speaksure/app
VENV=/opt/speaksure/venv

echo "==> Pulling latest code"
sudo -u speaksure git -C "$APP_DIR" pull --ff-only

echo "==> Syncing Python dependencies"
sudo -u speaksure "$VENV/bin/pip" install --upgrade --requirement "$APP_DIR/server/requirements.txt"

# The wav2vec2 ONNX model is too large for git; it comes from a private Hugging
# Face repo at the revision pinned in app/core/config.py. Skipped when already
# current. The read token is passed through the environment, never argv.
echo "==> Fetching model"
HF_TOKEN="$(sudo sed -n 's/^HF_TOKEN=//p' /etc/speaksure.env | tr -d "\"'")"
if [ -z "$HF_TOKEN" ]; then
    echo "HF_TOKEN is missing from /etc/speaksure.env. Add a Hugging Face read token" >&2
    echo "with access to the model repo (see server/.env.example)." >&2
    exit 1
fi
export HF_TOKEN
sudo -u speaksure --preserve-env=HF_TOKEN \
    bash -c "cd '$APP_DIR/server' && '$VENV/bin/python' -m app.manage fetch-model"
unset HF_TOKEN

echo "==> Restarting service"
sudo systemctl restart speaksure

echo "==> Waiting for health"
for _ in $(seq 1 60); do
    if curl -fsS http://127.0.0.1:5000/api/health >/dev/null 2>&1; then
        echo "Healthy:"
        curl -s http://127.0.0.1:5000/api/health
        echo
        exit 0
    fi
    sleep 5
done

echo "Service did not become healthy in 5 minutes. Recent logs:" >&2
sudo journalctl -u speaksure -n 50 --no-pager >&2
exit 1

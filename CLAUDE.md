# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

SpeakSure is a behavioral-interview practice app: users record spoken answers, and the server scores confidence per 10 s chunk (wav2vec2 embeddings + an MLP), transcribes them (AssemblyAI) and writes feedback (Gemini). `client/` is a React 19 + Vite SPA, `server/` is FastAPI + MongoDB.

The README's API list, dev port (5000) and yarn instructions are out of date; trust this file and the code.

## Commands

Client (`client/`, npm; yarn.lock was removed):
- `npm run dev`: Vite on port 6173 (`strictPort`; the server's CORS is pinned to it)
- `npm run build`, `npm run lint`
- Type check: `npx tsc --noEmit -p .` (`src/reportWebVitals.ts` has pre-existing errors; ignore them)
- There is no working test runner: `App.test.tsx` exists but no jest/vitest is configured.

Server (`server/`, venv at `server/.venv`):
- `pip install -r requirements.txt` (runtime: onnxruntime, no torch/TF)
- `python -m app.manage fetch-model`: download the wav2vec2 ONNX model (needs `hf auth login` or `HF_TOKEN`; the HF repo is private)
- `python run.py`: dev server on 127.0.0.1:8000 with reload; docs at `/docs`. Needs `server/.env` (see `.env.example`) with `CORS_ORIGINS=http://localhost:6173`.
- `python -m app.manage set-role <email> superuser|user`
- No automated test suite exists.

## Architecture

### Interview lifecycle (server)
Analysis is deferred until an interview is submitted, then done by a background worker using MongoDB as the queue:
1. `POST /api/interviews/{uuid}/answers`: the upload is converted by ffmpeg to 16 kHz mono wav (`core/audio.py`) and stored in GridFS (`answer_audio`); the `results` document is upserted with `status: "recording"`. Interview-count quota is enforced here, before any audio work, only when the interview is new.
2. `POST /api/interviews/{uuid}/submit`: `recording` becomes `queued`.
3. `api/worker.py` (`InterviewWorker`, started in `main.py` lifespan, one per gunicorn worker) atomically claims jobs with `find_one_and_update` (`DatabaseService.claim_next_job`), runs ML + transcription concurrently per answer, then Gemini feedback, writes `responses`, sets `completed`, and deletes the audio. Failures retry up to `MAX_JOB_ATTEMPTS`; a `processing` claim older than `STALE_CLAIM_AFTER` is reclaimed.

Statuses: `recording | queued | processing | completed | failed`. Documents created before this flow have no `status` (the client treats them as completed). The `results.name` field is the interview's title (user-entered), not the user's name.

Gemini feedback is deliberately non-fatal: `FeedbackService` retries 429/5xx, and the worker stores `feedback_unavailable: true` instead of failing the job.

### Auth and roles
`api/auth.py` + `core/security.py`: scrypt password hashes (stdlib), HS256 JWTs signed with `SECRET_KEY`. Routes take `user: CurrentUser`. All results queries are scoped by `user_id`. `role` is absent for normal users; `superuser` bypasses `MAX_INTERVIEWS_PER_USER` (quota endpoint returns `limit: null`). Role constants live in `core/security.py` so `app/manage.py` can import them without loading the app.

Client: `src/lib/auth.tsx` keeps `{token, user}` in localStorage and exposes `authFetch` (adds the bearer token, signs out on 401). `RequireAuth` in `src/layout/Structure.tsx` guards `/interview` and `/interview-result`.

### Models (ONNX)
- `core/inference.py` (`ConfidenceModel`) is the only inference code; `MLService` wraps it. It needs only onnxruntime, numpy and soundfile.
- `wav2vec2_embedder.onnx` takes raw audio and has wav2vec2's input normalisation and mean pooling built into the graph. `confidence_classifier.onnx` has the StandardScaler built in. Do not re-add normalisation or scaling in Python.
- Both were exported from the original PyTorch wav2vec2 and Keras MLP and checked against them (fp32 matched 136/136 chunks; dynamic int8 changed a quarter of predictions and was rejected). The conversion notebook was removed: the model is not expected to change, and if it does the user uploads a new file to Hugging Face by hand.
- The 378 MB embedder is gitignored and hosted at the private HF repo `thedetonator/speaksure-wav2vec2-onnx`. `fetch-model` follows the latest file on its `main` branch (`EMBEDDER_HF_BRANCH`), downloading only when it changed, so a manual upload reaches the server on the next deploy.

### Configuration
`core/config.py` uses pydantic-settings (env vars, `.env` in dev). Production refuses to start with the default `SECRET_KEY` or a `*` CORS origin. Values describing artifacts (HF repo/branch, `MODELS_DIR`) are module constants, not settings, because `deploy/remote.sh` runs `fetch-model` without the service's env file. `INFERENCE_THREADS` also accepts the old name `TORCH_NUM_THREADS`.

### Frontend
HeroUI v3 (React Aria, compound components like `Card.Header`, no provider, Tailwind v4). Use the `heroui-react` MCP server for component docs; v2 APIs do not apply. HeroUI owns the design tokens (`--background`, `--accent`, `--surface`, `--muted` ...) in `src/index.css`; dark mode is the `.dark` class on `<html>` set by `components/theme-provider.tsx`. Inputs and checkboxes placed inside a `Card`/`Surface` need `variant="secondary"`, otherwise they are invisible in dark mode. Shared page building blocks (`PageContainer`, `PageHeader`, `StatCard`, `IconTile`) are in `components/shared.tsx`; keep pages consistent with them. `VITE_API_BASE` is `http://127.0.0.1:8000/api` in dev and `/api` in production.

## Deployment
Production is https://speaksure.ninadnaik.me on an Oracle `VM.Standard.E2.1.Micro` (x86, 954 MB RAM, 4 GB swap), with `/etc/speaksure.env` holding secrets and `WEB_CONCURRENCY=1`, `INFERENCE_MEMORY_ARENA=false` (one app worker peaks around 850 MB). nginx serves `/var/www/speaksure` and proxies `/api` to gunicorn on 127.0.0.1:5000; TLS via certbot.
- Deploy with `deploy/deploy.sh` from the laptop after committing on `main`: it pushes to GitHub, then over SSH the server pulls and runs `deploy/remote.sh`.
- `remote.sh` builds everything on the server. It compares against `refs/deploy/last` (the last successful deploy, in the server repo) and only reinstalls Python deps, runs `npm ci`, rebuilds the frontend or reinstalls the systemd unit when those paths changed. It always runs `fetch-model` (reading `HF_TOKEN` from `/etc/speaksure.env`), restarts the backend, polls `/api/health`, and records the new commit only on success.
- Node v22.23.3 is installed into `/usr/local` by `remote.sh` if missing (Tailwind v4 needs Node 20+; Ubuntu's package is older). `npm ci` peaked at about 880 MB when measured locally, so on the server it relies on swap; it only runs when `client/package*.json` changed.
- The nginx site file on the server has certbot's TLS edits and is not managed by the deploy scripts.
- Oracle images have an iptables REJECT rule; new ACCEPT rules must be inserted above it.
- Logs: `sudo journalctl -u speaksure -f`.

## Conventions
- Do not use em dashes anywhere (code, UI copy, docs, notebooks, commit messages).
- The user commits, then pushes by running `deploy/deploy.sh`. Do not commit, push or run the deploy script unless asked.

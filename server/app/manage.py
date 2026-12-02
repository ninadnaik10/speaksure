"""Admin commands, run from the server directory.

    python -m app.manage set-role ninad@example.com superuser
    python -m app.manage set-role ninad@example.com user
    python -m app.manage fetch-model
"""

import argparse
import sys
from typing import get_args

from pymongo import MongoClient

from app.core.config import (
    EMBEDDER_HF_BRANCH,
    EMBEDDER_HF_FILE,
    EMBEDDER_HF_REPO,
    MODELS_DIR,
    get_settings,
)
from app.core.security import Role


def set_role(email: str, role: str) -> int:
    settings = get_settings()
    client = MongoClient(settings.mongo_uri, serverSelectionTimeoutMS=10000)
    try:
        users = client[settings.database_name].users
        result = users.update_one({"email": email.strip().lower()}, {"$set": {"role": role}})
    finally:
        client.close()
    if result.matched_count == 0:
        print(f"No user with email {email}", file=sys.stderr)
        return 1
    print(f"{email} is now {role}")
    return 0


def fetch_model() -> int:
    """Download the wav2vec2 ONNX export if the Hugging Face copy changed."""
    from huggingface_hub import hf_hub_download

    local = MODELS_DIR / EMBEDDER_HF_FILE
    before = local.stat().st_mtime_ns if local.exists() else None
    hf_hub_download(
        repo_id=EMBEDDER_HF_REPO,
        filename=EMBEDDER_HF_FILE,
        revision=EMBEDDER_HF_BRANCH,
        local_dir=MODELS_DIR,
    )
    changed = before is None or local.stat().st_mtime_ns != before
    print(f"{EMBEDDER_HF_FILE}: {'downloaded new version' if changed else 'already up to date'}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(prog="python -m app.manage")
    commands = parser.add_subparsers(dest="command", required=True)
    set_role_parser = commands.add_parser("set-role", help="Change a user's role")
    set_role_parser.add_argument("email")
    set_role_parser.add_argument("role", choices=get_args(Role))
    commands.add_parser("fetch-model", help="Download the wav2vec2 ONNX model")
    args = parser.parse_args()
    if args.command == "fetch-model":
        return fetch_model()
    return set_role(args.email, args.role)


if __name__ == "__main__":
    sys.exit(main())

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import AliasChoices, Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

APP_DIR = Path(__file__).resolve().parent.parent
MODELS_DIR = APP_DIR / "models"

# The wav2vec2 ONNX export is over GitHub's file size limit, so it is hosted on
# the Hugging Face Hub, pinned to a commit so every deploy gets the same bytes.
# `python -m app.manage fetch-model` downloads it into MODELS_DIR.
EMBEDDER_HF_REPO = "thedetonator/speaksure-wav2vec2-onnx"
EMBEDDER_HF_REVISION = "331afca704830c445b34e6195675bb01fe6b30a5"
EMBEDDER_HF_FILE = "wav2vec2_embedder.onnx"

DEV_SECRET = "dev-insecure-change-me"


class Settings(BaseSettings):
    """Application settings, read from the environment (and .env in development)."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
        protected_namespaces=(),
    )

    app_env: Literal["development", "production"] = "production"
    secret_key: str = DEV_SECRET
    access_token_expire_minutes: int = 60 * 24 * 7
    max_interviews_per_user: int = 5

    # How often an idle background worker checks for submitted interviews.
    worker_poll_seconds: float = 3.0

    mongo_uri: str
    database_name: str = "Speaksure2"

    assemblyai_api_key: str
    gemini_api_key: str
    gemini_model: str = "gemini-2.5-flash"

    # ONNX exports from notebooks/onnx_conversion.ipynb, in app/models/.
    embedder_model_file: str = "wav2vec2_embedder.onnx"
    classifier_model_file: str = "confidence_classifier.onnx"
    sample_rate: int = 16000

    # Uploads larger than this are rejected before anything is written to disk.
    max_upload_bytes: int = 100 * 1024 * 1024

    # Comma-separated. Leave empty when the API is served same-origin behind nginx.
    cors_origins: str = ""

    # Tuned for a 4 OCPU box shared by 2 workers: keep inference from
    # oversubscribing every core and thrashing. TORCH_NUM_THREADS is the
    # name from before the ONNX switch.
    inference_threads: int = Field(
        default=2, validation_alias=AliasChoices("inference_threads", "torch_num_threads")
    )
    thread_pool_size: int = 8
    # Turn off on ~1 GB machines: ~10% slower inference, ~100 MB lower peak.
    inference_memory_arena: bool = True

    @property
    def embedder_path(self) -> Path:
        return MODELS_DIR / self.embedder_model_file

    @property
    def classifier_path(self) -> Path:
        return MODELS_DIR / self.classifier_model_file

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @model_validator(mode="after")
    def _guard_production(self) -> "Settings":
        if not self.is_production:
            return self
        if self.secret_key == DEV_SECRET:
            raise ValueError("SECRET_KEY must be set to a real value when APP_ENV=production")
        if "*" in self.cors_origin_list:
            raise ValueError("CORS_ORIGINS must not be '*' when APP_ENV=production")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()

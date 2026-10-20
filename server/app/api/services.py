import logging
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import assemblyai as aai
import soundfile as sf
from google import genai
from google.genai import errors as genai_errors
import gridfs
from bson import ObjectId
from pymongo import MongoClient, ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.core.config import Settings
from app.core.inference import ConfidenceModel

logger = logging.getLogger(__name__)

# Gemini often answers 503 ("high demand") or 429 for a short while; wait and
# retry those rather than giving up on the first one.
FEEDBACK_RETRY_DELAYS = (2, 5, 10)
TRANSIENT_GEMINI_CODES = {429, 500, 502, 503, 504}

# Interview lifecycle: answers are stored while "recording"; submitting moves it
# to "queued", and the worker takes it through "processing" to "completed" or
# "failed".
RECORDING, QUEUED, PROCESSING, COMPLETED, FAILED = (
    "recording", "queued", "processing", "completed", "failed",
)
MAX_JOB_ATTEMPTS = 3
# A job still "processing" after this long belongs to a worker that died.
STALE_CLAIM_AFTER = timedelta(minutes=15)


class MLService:
    """Confidence scoring: ONNX wav2vec2 embeddings fed to the MLP classifier."""

    def __init__(self, settings: Settings) -> None:
        logger.info(
            "Loading %s and %s", settings.embedder_model_file, settings.classifier_model_file
        )
        self._model = ConfidenceModel(
            settings.embedder_path,
            settings.classifier_path,
            settings.sample_rate,
            settings.inference_threads,
            settings.inference_memory_arena,
        )

    def predict(self, audio_path: Path) -> tuple[list[int], float]:
        """Return a per-10s-chunk confidence sequence (1-5) and its average."""
        return self._model.predict(audio_path)


class TranscriptionService:
    """AssemblyAI transcription plus the speech-rate metrics derived from it."""

    def __init__(self, settings: Settings) -> None:
        aai.settings.api_key = settings.assemblyai_api_key
        self.sample_rate = settings.sample_rate

    def transcribe(self, audio_path: Path) -> tuple[str, int, float, float]:
        # soundfile reads the wav header only, so this costs nothing next to
        # decoding the whole file just to measure it.
        duration = sf.info(str(audio_path)).duration

        transcript = aai.Transcriber().transcribe(str(audio_path))
        if transcript.error:
            raise RuntimeError(f"Transcription failed: {transcript.error}")

        text = transcript.text or ""
        num_words = len(text.split())
        speech_rate_wpm = round((num_words / duration) * 60, 2) if duration > 0 else 0.0
        return text, num_words, duration, speech_rate_wpm


class FeedbackService:
    """Gemini-generated hiring-manager feedback."""

    def __init__(self, settings: Settings) -> None:
        self._client = genai.Client(api_key=settings.gemini_api_key)
        self._model = settings.gemini_model

    def generate(
        self,
        question: str,
        transcript: str,
        avg_prediction: float,
        speech_rate_wpm: float,
    ) -> str:
        prompt = f"""
        You are an assistant to a hiring manager who is conducting a behavioral interview. You are given a question, a transcript of the answer, an average confidence prediction (range 1-5 where 1 is not confident and 5 is very confident), and a speech rate in words per minute.
        You need to analyze the question, relevancy of the answer to the question, other parameters provided to you.
        You need to provide helpful feedback to the hiring manager who is tasked to make the decision to hire the candidate.
        The feedback should be critical, short, and to the point.
        The feedback should be in the bullet points and can be 2-4 points.
        The feedback will only contain bullet points and no other text like headings or paragraphs or conclusions.
        Do not mention the question, answer, average prediction, or speech rate in the feedback. Just write your insights in the feedback.
        The feedback should not contain tips or suggestions for the candidate.
        The question is: {question}
        The transcript of the answer is: {transcript}
        The average prediction is: {avg_prediction}
        The speech rate is: {speech_rate_wpm}
        """

        for delay in FEEDBACK_RETRY_DELAYS:
            try:
                return self._request(prompt)
            except genai_errors.APIError as exc:
                if exc.code not in TRANSIENT_GEMINI_CODES:
                    raise
                logger.warning("Gemini returned %s; retrying in %ss", exc.code, delay)
                time.sleep(delay)
        return self._request(prompt)

    def _request(self, prompt: str) -> str:
        response = self._client.models.generate_content(model=self._model, contents=prompt)
        return response.text or ""


class DatabaseService:
    def __init__(self, settings: Settings) -> None:
        # connect=False defers DNS/SRV resolution to the first operation. Without
        # it an unreachable cluster raises here, the app fails to boot, and
        # systemd restart-loops -- reloading ~640 MB of models every few seconds.
        # Instead we start, and /api/health reports the database as down.
        self.client = MongoClient(
            settings.mongo_uri, serverSelectionTimeoutMS=5000, connect=False
        )
        self.db = self.client[settings.database_name]
        self.audio = gridfs.GridFS(self.db, collection="answer_audio")

    def ping(self) -> None:
        self.client.admin.command("ping")

    def close(self) -> None:
        self.client.close()

    def create_user(self, name: str, email: str, password_hash: str) -> dict[str, Any] | None:
        """Insert a user; returns None when the email is already registered."""
        self.db.users.create_index("email", unique=True)
        user = {"name": name, "email": email, "password_hash": password_hash}
        try:
            result = self.db.users.insert_one(user)
        except DuplicateKeyError:
            return None
        return {**user, "_id": result.inserted_id}

    def find_user_by_email(self, email: str) -> dict[str, Any] | None:
        return self.db.users.find_one({"email": email})

    def find_user_by_id(self, user_id: str) -> dict[str, Any] | None:
        if not ObjectId.is_valid(user_id):
            return None
        return self.db.users.find_one({"_id": ObjectId(user_id)})

    def count_interviews(self, user_id: str) -> int:
        return self.db.results.count_documents({"user_id": user_id})

    def find_interview(self, interview_id: str, user_id: str) -> dict[str, Any] | None:
        return self.db.results.find_one({"interview_id": interview_id, "user_id": user_id})

    def add_answer(
        self, interview_id: str, user_id: str, name: str, question: str, wav: bytes
    ) -> bool:
        """Store an answer's audio on a recording interview, creating it if new.

        `name` is the interview's title, recorded only when the interview is created.

        Returns False when the interview is no longer recording or the id
        belongs to another user.
        """
        # interview_id is unique, so the upsert below can never create a second
        # document for an interview that has already been submitted.
        self.db.results.create_index("interview_id", unique=True)
        file_id = self.audio.put(wav, filename=f"{interview_id}.wav")
        try:
            # The filter's equality fields (ids, status) seed an inserted document.
            self.db.results.update_one(
                {"interview_id": interview_id, "user_id": user_id, "status": RECORDING},
                {
                    "$setOnInsert": {"name": name, "created_at": _now(), "responses": []},
                    "$push": {"answers": {"question": question, "audio_file_id": file_id}},
                },
                upsert=True,
            )
        except DuplicateKeyError:
            self.audio.delete(file_id)
            return False
        return True

    def submit_interview(self, interview_id: str, user_id: str) -> bool:
        """Queue a recording interview that has at least one answer."""
        result = self.db.results.update_one(
            {
                "interview_id": interview_id,
                "user_id": user_id,
                "status": RECORDING,
                "answers.0": {"$exists": True},
            },
            {"$set": {"status": QUEUED, "submitted_at": _now(), "attempts": 0}},
        )
        return result.modified_count == 1

    def claim_next_job(self) -> dict[str, Any] | None:
        """Atomically take the oldest queued (or abandoned) interview to process."""
        stale = _now() - STALE_CLAIM_AFTER
        self.db.results.update_many(
            {
                "status": PROCESSING,
                "claimed_at": {"$lt": stale},
                "attempts": {"$gte": MAX_JOB_ATTEMPTS},
            },
            {"$set": {"status": FAILED, "error": "Processing timed out"}},
        )
        return self.db.results.find_one_and_update(
            {
                "$or": [
                    {"status": QUEUED},
                    {"status": PROCESSING, "claimed_at": {"$lt": stale}},
                ],
                "attempts": {"$lt": MAX_JOB_ATTEMPTS},
            },
            {"$set": {"status": PROCESSING, "claimed_at": _now()}, "$inc": {"attempts": 1}},
            sort=[("submitted_at", 1)],
            return_document=ReturnDocument.AFTER,
        )

    def read_audio(self, file_id: ObjectId) -> bytes:
        return self.audio.get(file_id).read()

    def complete_job(self, job: dict[str, Any], responses: list[dict[str, Any]]) -> None:
        self.db.results.update_one(
            {"_id": job["_id"]},
            {
                "$set": {"status": COMPLETED, "responses": responses, "completed_at": _now()},
                "$unset": {"answers": "", "claimed_at": "", "error": ""},
            },
        )
        # The analysis is all that is kept; the recordings are not needed again.
        for answer in job["answers"]:
            self.audio.delete(answer["audio_file_id"])

    def fail_job(self, job: dict[str, Any], error: str) -> None:
        """Requeue for another attempt, or mark failed once attempts run out."""
        retry = job["attempts"] < MAX_JOB_ATTEMPTS
        self.db.results.update_one(
            {"_id": job["_id"]},
            {
                "$set": {"status": QUEUED if retry else FAILED, "error": error[:500]},
                "$unset": {"claimed_at": ""},
            },
        )

    def get_results(self, user_id: str) -> list[dict[str, Any]]:
        return list(
            self.db.results.find(
                {"user_id": user_id},
                {"_id": 0, "answers": 0, "claimed_at": 0, "error": 0},
                sort=[("created_at", -1)],
            )
        )

    def find_results_by_interview_id(self, interview_id: str) -> dict[str, Any] | None:
        return self.db.results.find_one({"interview_id": interview_id}, {"_id": 0})


def _now() -> datetime:
    return datetime.now(timezone.utc)

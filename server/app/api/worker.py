import asyncio
import logging
import tempfile
from pathlib import Path
from typing import Any

from app.api.services import DatabaseService, FeedbackService, MLService, TranscriptionService

logger = logging.getLogger(__name__)


class InterviewWorker:
    """Analyzes submitted interviews in the background, one at a time.

    Interviews are queued in MongoDB, and claiming one is atomic, so each
    gunicorn worker can run its own InterviewWorker without double-processing.
    """

    def __init__(
        self,
        db: DatabaseService,
        ml: MLService,
        transcription: TranscriptionService,
        feedback: FeedbackService,
        poll_seconds: float,
    ) -> None:
        self.db = db
        self.ml = ml
        self.transcription = transcription
        self.feedback = feedback
        self.poll_seconds = poll_seconds

    async def run(self) -> None:
        while True:
            try:
                job = await asyncio.to_thread(self.db.claim_next_job)
            except Exception:
                logger.exception("Could not claim an interview to process")
                job = None
            if job is None:
                await asyncio.sleep(self.poll_seconds)
                continue
            await self._process(job)

    async def _process(self, job: dict[str, Any]) -> None:
        interview_id = job["interview_id"]
        logger.info("Processing interview %s (attempt %s)", interview_id, job["attempts"])
        try:
            responses = await self._analyze(job["answers"])
        except Exception as exc:
            logger.exception("Processing failed for interview %s", interview_id)
            await asyncio.to_thread(self.db.fail_job, job, str(exc))
            return
        await asyncio.to_thread(self.db.complete_job, job, responses)
        logger.info("Completed interview %s", interview_id)

    async def _analyze(self, answers: list[dict[str, Any]]) -> list[dict[str, Any]]:
        responses = []
        with tempfile.TemporaryDirectory(prefix="speaksure-") as workdir:
            for index, answer in enumerate(answers):
                wav_path = Path(workdir) / f"answer_{index}.wav"
                wav_path.write_bytes(
                    await asyncio.to_thread(self.db.read_audio, answer["audio_file_id"])
                )
                responses.append(await self._analyze_answer(answer["question"], wav_path))
        return responses

    async def _analyze_answer(self, question: str, wav_path: Path) -> dict[str, Any]:
        # Inference is CPU-bound and transcription is a network round-trip,
        # so overlap them; both run off the event loop.
        (prediction_sequence, avg_prediction), transcript_result = await asyncio.gather(
            asyncio.to_thread(self.ml.predict, wav_path),
            asyncio.to_thread(self.transcription.transcribe, wav_path),
        )
        transcript, num_words, duration, speech_rate_wpm = transcript_result

        # Feedback is extra: when Gemini stays unavailable, keep the scores and
        # transcript and record the answer without it rather than failing the job.
        feedback_unavailable = False
        try:
            feedback = await asyncio.to_thread(
                self.feedback.generate, question, transcript, avg_prediction, speech_rate_wpm
            )
        except Exception:
            logger.warning("Feedback generation failed; saving the answer without it", exc_info=True)
            feedback = ""
            feedback_unavailable = True

        return {
            "question": question,
            "prediction": prediction_sequence,
            "avg_prediction": avg_prediction,
            "transcript": transcript,
            "numofwords": num_words,
            "duration": round(duration, 2),
            "speech_rate_wpm": speech_rate_wpm,
            "feedback": feedback,
            "feedback_unavailable": feedback_unavailable,
        }

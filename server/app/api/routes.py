import asyncio
import logging
import tempfile
from pathlib import Path
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile, status

from app.core.audio import AudioError, UploadTooLarge, convert_to_wav, save_upload
from app.api.auth import CurrentUser
from app.api.auth import router as auth_router
from app.api.services import QUEUED, RECORDING, DatabaseService

logger = logging.getLogger(__name__)

MAX_ANSWERS_PER_INTERVIEW = 20

router = APIRouter()
router.include_router(auth_router)


def _db(request: Request) -> DatabaseService:
    return request.app.state.db_service


@router.get("/health")
async def health(request: Request) -> dict:
    """Liveness plus a cheap database round-trip, for nginx and systemd probes."""
    database_ok = True
    try:
        await asyncio.to_thread(_db(request).ping)
    except Exception:
        logger.warning("Health check could not reach MongoDB", exc_info=True)
        database_ok = False

    return {
        "status": "ok" if database_ok else "degraded",
        "models_loaded": hasattr(request.app.state, "ml_service"),
        "database": "up" if database_ok else "down",
    }


@router.get("/interviews/quota")
async def interview_quota(request: Request, user: CurrentUser) -> dict:
    used = await asyncio.to_thread(_db(request).count_interviews, user.id)
    # A null limit means unlimited.
    limit = None if user.is_superuser else request.app.state.settings.max_interviews_per_user
    return {"used": used, "limit": limit}


@router.post("/interviews/{interview_id}/answers", status_code=status.HTTP_201_CREATED)
async def upload_answer(
    request: Request,
    user: CurrentUser,
    interview_id: UUID,
    audio: Annotated[UploadFile, File()],
    question: Annotated[str, Form(max_length=1000)],
    # Only used when this answer starts the interview; sent with every answer
    # so the client need not track which upload creates it.
    interview_name: Annotated[str, Form(min_length=1, max_length=100)],
) -> dict:
    """Store one recorded answer; analysis waits until the interview is submitted."""
    settings = request.app.state.settings
    db = _db(request)
    interview_key = str(interview_id)
    interview_name = interview_name.strip()
    if not interview_name:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Enter a name for the interview",
        )

    # Checked before any audio work. Only a new interview counts against the
    # limit, and superusers have none.
    interview = await asyncio.to_thread(db.find_interview, interview_key, user.id)
    if interview is None:
        if not user.is_superuser:
            used = await asyncio.to_thread(db.count_interviews, user.id)
            if used >= settings.max_interviews_per_user:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"You have used all {settings.max_interviews_per_user} interviews on your account.",
                )
    elif interview.get("status") != RECORDING:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This interview has already been submitted",
        )
    elif len(interview.get("answers", [])) >= MAX_ANSWERS_PER_INTERVIEW:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This interview already has the maximum number of answers",
        )

    with tempfile.TemporaryDirectory(prefix="speaksure-") as workdir:
        raw_path = Path(workdir) / "upload"
        wav_path = Path(workdir) / "audio.wav"
        try:
            await save_upload(audio, raw_path, settings.max_upload_bytes)
            # Convert now: it rejects undecodable uploads immediately, and the
            # mono 16 kHz wav is far smaller to store than the browser's video.
            await convert_to_wav(raw_path, wav_path, settings.sample_rate)
        except UploadTooLarge as exc:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail=str(exc)
            ) from exc
        except AudioError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
            ) from exc
        wav = wav_path.read_bytes()

    stored = await asyncio.to_thread(
        db.add_answer, interview_key, user.id, interview_name, question, wav
    )
    if not stored:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This interview has already been submitted",
        )
    return {"message": "Answer saved"}


@router.post("/interviews/{interview_id}/submit", status_code=status.HTTP_202_ACCEPTED)
async def submit_interview(request: Request, user: CurrentUser, interview_id: UUID) -> dict:
    """Queue every stored answer of the interview for analysis."""
    queued = await asyncio.to_thread(_db(request).submit_interview, str(interview_id), user.id)
    if not queued:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Interview not found, already submitted, or has no answers",
        )
    return {"status": QUEUED}


@router.get("/get_results")
async def get_results(request: Request, user: CurrentUser) -> dict:
    results = await asyncio.to_thread(_db(request).get_results, user.id)
    return {"results": results}

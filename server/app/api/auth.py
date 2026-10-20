import asyncio
import re
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, field_validator

from app.api.services import DatabaseService
from app.core.security import (
    SUPERUSER,
    Role,
    create_access_token,
    decode_access_token,
    hash_password,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])

EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

bearer_scheme = HTTPBearer(auto_error=False)


def _db(request: Request) -> DatabaseService:
    return request.app.state.db_service


class Credentials(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        value = value.strip().lower()
        if not EMAIL_PATTERN.match(value):
            raise ValueError("Enter a valid email address")
        return value


class SignupRequest(Credentials):
    name: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=8, max_length=128)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Enter your name")
        return value


class UserOut(BaseModel):
    id: str
    name: str
    email: str
    role: Role = "user"

    @property
    def is_superuser(self) -> bool:
        return self.role == SUPERUSER


class AuthResponse(BaseModel):
    token: str
    user: UserOut


def _user_out(user: dict[str, Any]) -> UserOut:
    return UserOut(
        id=str(user["_id"]),
        name=user["name"],
        email=user["email"],
        role=user.get("role", "user"),
    )


async def get_current_user(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> UserOut:
    unauthorized = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Not authenticated",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if credentials is None:
        raise unauthorized
    user_id = decode_access_token(credentials.credentials, request.app.state.settings)
    if user_id is None:
        raise unauthorized
    user = await asyncio.to_thread(_db(request).find_user_by_id, user_id)
    if user is None:
        raise unauthorized
    return _user_out(user)


CurrentUser = Annotated[UserOut, Depends(get_current_user)]


@router.post("/signup", status_code=status.HTTP_201_CREATED)
async def signup(request: Request, body: SignupRequest) -> AuthResponse:
    password_hash = await asyncio.to_thread(hash_password, body.password)
    user = await asyncio.to_thread(
        _db(request).create_user, body.name, body.email, password_hash
    )
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists",
        )
    token = create_access_token(str(user["_id"]), request.app.state.settings)
    return AuthResponse(token=token, user=_user_out(user))


@router.post("/login")
async def login(request: Request, body: Credentials) -> AuthResponse:
    user = await asyncio.to_thread(_db(request).find_user_by_email, body.email)
    valid = user is not None and await asyncio.to_thread(
        verify_password, body.password, user["password_hash"]
    )
    if not valid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
        )
    token = create_access_token(str(user["_id"]), request.app.state.settings)
    return AuthResponse(token=token, user=_user_out(user))


@router.get("/me")
async def me(user: CurrentUser) -> UserOut:
    return user

"""Sign-up and sign-in."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status

from app.authz import TENANT, PermitDep
from app.config import Settings, get_settings
from app.database import SessionDep
from app.models import User
from app.schemas import ErrorOut, SignInRequest, SignUpRequest, TokenResponse, UserOut
from app.security import create_token, hash_password, verify_password

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post(
    "/signup",
    status_code=status.HTTP_201_CREATED,
    responses={
        status.HTTP_409_CONFLICT: {"model": ErrorOut, "description": "The email has signed up"},
        status.HTTP_502_BAD_GATEWAY: {"model": ErrorOut, "description": "A Permit write failed"},
    },
)
async def sign_up(body: SignUpRequest, session: SessionDep, permit: PermitDep) -> UserOut:
    """Creates the user here and in Permit, with the chosen role in the default tenant."""
    if await session.get(User, body.email) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=f"{body.email} has already signed up")
    session.add(User(email=body.email, name=body.name, password_hash=hash_password(body.password)))
    await session.flush()

    # Permit write: the user, then their role. Permit decides with both.
    try:
        await permit.api.users.sync(
            {"key": body.email, "email": body.email, "first_name": body.name}
        )
    except ValueError as error:
        # The SDK refuses a key that can't go in a URL path, such as an email with a `/`.
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"{body.email} can't be used as a Permit user key",
        ) from error
    await permit.api.users.assign_role({"user": body.email, "role": body.role, "tenant": TENANT})

    await session.commit()
    return UserOut(email=body.email, name=body.name, role=body.role)


@router.post(
    "/signin",
    responses={status.HTTP_401_UNAUTHORIZED: {"model": ErrorOut, "description": "Wrong password"}},
)
async def sign_in(
    body: SignInRequest,
    session: SessionDep,
    settings: Annotated[Settings, Depends(get_settings)],
) -> TokenResponse:
    """Returns a token to send as a Bearer token, or to paste in Swagger's Authorize."""
    user = await session.get(User, body.email)
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Wrong email or password")
    return TokenResponse(
        access_token=create_token(user.email, settings.token_secret.get_secret_value())
    )

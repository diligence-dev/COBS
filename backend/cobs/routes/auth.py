import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from cobs.auth.dependencies import get_current_user, require_sysadmin
from cobs.auth.permissions import describe_access
from cobs.auth.jwt import create_access_token, hash_password, verify_password
from cobs.database import get_db
from cobs.models.user import User
from cobs.schemas.auth import (
    AdminSetupRequest,
    AreaRoleInfo,
    ChangePasswordRequest,
    ImpersonateRequest,
    LoginRequest,
    ProfileUpdate,
    RegisterRequest,
    TokenResponse,
    UserResponse,
)

router = APIRouter(prefix="/auth", tags=["auth"])


async def find_user_by_login_name(db: AsyncSession, username: str) -> User | None:
    """Look up a user by the name typed at login or when joining.

    1. The name exactly as typed, so every login that worked before trimming
       was introduced still reaches the same account (e.g. legacy "Max ").
    2. The trimmed name.
    3. A stored name that equals the typed name once both are trimmed, if
       exactly one such account exists (legacy "Max " typing "Max").
    """
    result = await db.execute(
        select(User).where(User.username == username, User.is_guest.is_(False))
    )
    user = result.scalar_one_or_none()
    if user is not None:
        return user

    trimmed = username.strip()
    if trimmed != username:
        result = await db.execute(
            select(User).where(User.username == trimmed, User.is_guest.is_(False))
        )
        user = result.scalar_one_or_none()
        if user is not None:
            return user

    result = await db.execute(
        select(User).where(
            func.trim(User.username) == trimmed, User.is_guest.is_(False)
        )
    )
    matches = result.scalars().all()
    return matches[0] if len(matches) == 1 else None


async def username_taken(db: AsyncSession, username: str) -> bool:
    """True if any account's name equals `username` once both are trimmed."""
    result = await db.execute(
        select(User.id)
        .where(func.trim(User.username) == username.strip(), User.is_guest.is_(False))
        .limit(1)
    )
    return result.first() is not None


async def validate_new_account(
    db: AsyncSession,
    username: str,
    password: str,
    first_name: str | None,
    last_name: str | None,
) -> None:
    """Validate that a new account can be created with the given data.

    Raises the same 422/401 errors as the new-account branch of
    /auth/register and the join path."""
    username = username.strip()
    if not 1 <= len(username) <= 50:
        raise HTTPException(status_code=422, detail="username: 1 bis 50 Zeichen")
    if len(password) < 8:
        raise HTTPException(status_code=422, detail="password: mindestens 8 Zeichen")
    missing = [
        field
        for field, value in (("first_name", first_name), ("last_name", last_name))
        if value is None
    ]
    if missing:
        raise HTTPException(
            status_code=422, detail="; ".join(f"{f}: Field required" for f in missing)
        )
    # The name belongs to an account we could not pick unambiguously
    # (e.g. legacy "Max " and " Max"): never create a second one.
    if await username_taken(db, username):
        raise HTTPException(status_code=401, detail="Invalid password")


@router.post("/register", response_model=TokenResponse, status_code=201)
async def register(body: RegisterRequest, db: AsyncSession = Depends(get_db)):
    if await username_taken(db, body.username):
        raise HTTPException(status_code=409, detail="Username already taken")

    user = User(
        username=body.username,
        password_hash=hash_password(body.password),
        first_name=body.first_name,
        last_name=body.last_name,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)

    token = create_access_token(str(user.id))
    return TokenResponse(access_token=token, user_id=user.id)


@router.post("/login", response_model=TokenResponse)
async def login(body: LoginRequest, db: AsyncSession = Depends(get_db)):
    user = await find_user_by_login_name(db, body.username)

    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid credentials")

    token = create_access_token(str(user.id))
    return TokenResponse(access_token=token, user_id=user.id)


async def build_user_response(db: AsyncSession, user: User) -> UserResponse:
    """The user's account data plus their rights, read from the database."""
    access = await describe_access(db, user)
    return UserResponse(
        id=user.id,
        username=user.username,
        first_name=user.first_name,
        last_name=user.last_name,
        email=user.email,
        is_sysadmin=access.is_sysadmin,
        is_guest=user.is_guest,
        guest_tournament_id=user.guest_tournament_id,
        profile_complete=user.is_guest or bool(user.first_name and user.last_name),
        is_staff=access.is_staff,
        can_create_tournaments=access.can_create_tournaments,
        area_roles=[
            AreaRoleInfo(area_id=area_id, area_name=name, role=role)
            for area_id, name, role in access.area_roles
        ],
    )


@router.get("/me", response_model=UserResponse)
async def me(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await build_user_response(db, user)


@router.put("/profile", response_model=UserResponse)
async def update_profile(
    body: ProfileUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Set the own first and last name. Guests are refused by the guest scope."""
    user.first_name = body.first_name
    user.last_name = body.last_name
    await db.commit()
    return await build_user_response(db, user)


@router.post("/admin/setup", response_model=TokenResponse, status_code=201)
async def setup_admin(
    body: AdminSetupRequest,
    db: AsyncSession = Depends(get_db),
):
    """Create the first admin account. Only works if no admin exists yet."""
    result = await db.execute(select(User.id).where(User.is_sysadmin.is_(True)).limit(1))
    if result.first() is not None:
        raise HTTPException(status_code=409, detail="Admin already exists")
    if await username_taken(db, body.username):
        raise HTTPException(status_code=409, detail="Username already taken")

    user = User(
        username=body.username,
        password_hash=hash_password(body.password),
        first_name=body.first_name,
        last_name=body.last_name,
        is_sysadmin=True,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)

    token = create_access_token(str(user.id))
    return TokenResponse(access_token=token, user_id=user.id)


@router.post("/impersonate", response_model=TokenResponse)
async def impersonate(
    body: ImpersonateRequest,
    admin: User = Depends(require_sysadmin),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(User).where(User.id == body.user_id))
    target = result.scalar_one_or_none()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")

    imp_token = create_access_token(
        str(admin.id),
        impersonating=str(target.id),
        expire_minutes=240,  # 4 hours
    )

    return TokenResponse(access_token=imp_token, user_id=target.id)


@router.post("/change-password")
async def change_password(
    body: ChangePasswordRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Change the password. The current password is required, except when an
    admin is impersonating the user."""
    if not hasattr(user, "_real_admin_id"):
        if body.current_password is None or not verify_password(
            body.current_password, user.password_hash
        ):
            raise HTTPException(status_code=400, detail="Aktuelles Passwort ist falsch")
    user.password_hash = hash_password(body.new_password)
    await db.commit()
    return {"ok": True}

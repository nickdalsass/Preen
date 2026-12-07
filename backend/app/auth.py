import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Cookie, Depends, HTTPException, Response
from pymysql.connections import Connection

from app.database import get_db

ph = PasswordHasher()
COOKIE = "session"
SESSION_DAYS = 3


def hash_password(password: str) -> str:
    return ph.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return ph.verify(password_hash, password)
    except VerifyMismatchError:
        return False


def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_session(conn: Connection, user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    expires = datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)
    with conn.cursor() as cur:
        cur.execute(
            "INSERT INTO sessions (user_id, session_hash, expires_at) VALUES (%s, %s, %s)",
            (user_id, hash_session_token(token), expires.replace(tzinfo=None)),
        )
    return token


def revoke_session(conn: Connection, token: str) -> None:
    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE sessions
            SET revoked_at = UTC_TIMESTAMP()
            WHERE session_hash = %s AND revoked_at IS NULL
            """,
            (hash_session_token(token),),
        )


def set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        COOKIE,
        token,
        httponly=True,
        samesite="lax",
        max_age=SESSION_DAYS * 24 * 3600,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(COOKIE, path="/")


def current_user(
    conn: Annotated[Connection, Depends(get_db)],
    session: Annotated[str | None, Cookie(alias=COOKIE)] = None,
) -> dict:
    if not session:
        raise HTTPException(401, "not logged in")
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT u.id, u.email, u.role
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.session_hash = %s
              AND s.expires_at > UTC_TIMESTAMP()
              AND s.revoked_at IS NULL
            """,
            (hash_session_token(session),),
        )
        user = cur.fetchone()
    if not user:
        raise HTTPException(401, "not logged in")
    return user


def require_admin(user: Annotated[dict, Depends(current_user)]) -> dict:
    if user["role"] != "admin":
        raise HTTPException(403, "admin only")
    return user

import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import Cookie, Depends, Header, HTTPException, Request, Response
from sqlalchemy.orm import Session

from app.config import settings
from app.db import SessionLocal
from app.models import User, UserSession, utcnow


def db_session():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def refresh_session_cookies(response: Response, sid: str, csrf_cookie: str | None, csrf_hash: str) -> None:
    cookie_options = {
        "secure": settings.cookie_secure,
        "samesite": "lax",
        "max_age": settings.session_days * 86400,
        "path": "/",
    }
    response.set_cookie("cdf_session", sid, httponly=True, **cookie_options)
    if csrf_cookie and secrets.compare_digest(digest(csrf_cookie), csrf_hash):
        response.set_cookie("csrf_token", csrf_cookie, httponly=False, **cookie_options)


def create_session(db: Session, user: User, request: Request) -> tuple[UserSession, str, str]:
    sid, csrf = secrets.token_urlsafe(48), secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    row = UserSession(id=sid, public_id=str(__import__("uuid").uuid4()), user_id=user.id, csrf_hash=digest(csrf), user_agent=request.headers.get("user-agent", "")[:512], created_at=now, last_seen_at=now, expires_at=now + timedelta(days=settings.session_days))
    db.add(row)
    return row, sid, csrf


def current_session(
    request: Request,
    response: Response,
    db: Session = Depends(db_session),
    sid: str | None = Cookie(default=None, alias="cdf_session"),
    csrf_cookie: str | None = Cookie(default=None, alias="csrf_token"),
) -> tuple[User, UserSession]:
    if not sid:
        raise HTTPException(401, detail={"code": "AUTH_REQUIRED", "message": "Authentication required"})
    row = db.get(UserSession, sid)
    now = datetime.now(timezone.utc)
    if not row or row.expires_at <= now:
        if row:
            db.delete(row)
            db.commit()
        raise HTTPException(401, detail={"code": "SESSION_EXPIRED", "message": "Session expired"})
    user = db.get(User, row.user_id)
    if not user or not user.active:
        db.delete(row)
        db.commit()
        raise HTTPException(401, detail={"code": "ACCOUNT_DISABLED", "message": "Account unavailable"})
    row.last_seen_at = now
    row.expires_at = now + timedelta(days=settings.session_days)
    db.commit()
    refresh_session_cookies(response, sid, csrf_cookie, row.csrf_hash)
    return user, row


def optional_session(
    request: Request,
    response: Response,
    db: Session = Depends(db_session),
    sid: str | None = Cookie(default=None, alias="cdf_session"),
    csrf_cookie: str | None = Cookie(default=None, alias="csrf_token"),
):
    if not sid:
        return None
    row = db.get(UserSession, sid)
    now = datetime.now(timezone.utc)
    if not row or row.expires_at <= now:
        return None
    user = db.get(User, row.user_id)
    if not user or not user.active:
        return None
    row.last_seen_at = now
    row.expires_at = now + timedelta(days=settings.session_days)
    db.commit()
    refresh_session_cookies(response, sid, csrf_cookie, row.csrf_hash)
    return user, row


def require_csrf(
    session: tuple[User, UserSession] = Depends(current_session),
    header: str | None = Header(default=None, alias="X-CSRF-Token"),
) -> tuple[User, UserSession]:
    user, row = session
    if not header or not secrets.compare_digest(digest(header), row.csrf_hash):
        raise HTTPException(403, detail={"code": "CSRF_INVALID", "message": "CSRF token is missing or invalid"})
    return user, row

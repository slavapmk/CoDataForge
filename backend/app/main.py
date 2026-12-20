from datetime import datetime, timedelta, timezone
import secrets
import os
import json
import re
from pathlib import Path

from fastapi import Cookie, Depends, FastAPI, Header, HTTPException, Request, Response, UploadFile, File, Form
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.encoders import jsonable_encoder
from sqlalchemy import func, select, update, delete, cast, String, insert, literal
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy import text
from pwdlib import PasswordHash

from app.auth import create_session, current_session, optional_session, db_session, digest, require_csrf
from app.config import settings
from app.db import engine, SessionLocal
from app.exporters import validate as validate_export_format
from app.import_errors import public_import_error
from app.models import BackgroundJob, JobSnapshotItem, JobUpload, JobReportError, Conversation, ConversationLease, ConversationVersion, Project, ProjectMember, ProjectShare, ProjectPresence, ServerSetting, User, UserSession
from app.schemas import BootstrapCredentials, ConversationCreate, ConversationOut, ConversationPage, ConversationSummary, ConversationWrite, HistoryEntry, LeaseOut, LeaseRequest, LeaseRelease, RestoreRequest, BulkConversationsRequest, BulkConversationsOut, ExportJobOptions, JobCreate, JobOut, JobReportPage, UploadOut, Credentials, MemberInput, MemberOut, OwnerTransfer, ProjectOwnerTransfer, PasswordChange, LoginChange, SessionInfo, AdminUserOut, BlockRequest, RegistrationSetting, PreferencesUpdate, PresenceOut, PresenceUpdate, ProjectCreate, ProjectOut, ProjectPage, ProjectPatch, ProjectAnalytics, SessionOut, ShareCreate, ShareOut, UserOut, validate_conversation_data

password_hash = PasswordHash.recommended()
app = FastAPI(title="CoDataForge API", version="1.0.0", openapi_url="/api/v1/openapi.json", docs_url="/api/v1/docs")
_login_failures: dict[str, list[float]] = {}


@app.middleware("http")
async def restrict_temporary_admin(request: Request, call_next):
    allowed = {
        ("GET", "/api/v1/auth/me"),
        ("POST", "/api/v1/auth/logout"),
        ("PATCH", "/api/v1/auth/credentials/bootstrap"),
    }
    sid = request.cookies.get("cdf_session")
    if sid and request.url.path.startswith("/api/v1/") and (request.method, request.url.path) not in allowed:
        with SessionLocal() as db:
            session = db.get(UserSession, sid)
            user = db.get(User, session.user_id) if session else None
            if session and session.expires_at > datetime.now(timezone.utc) and user and user.must_change_credentials:
                return error_response(403, "CREDENTIAL_CHANGE_REQUIRED", "Change the temporary administrator login and password first")
    return await call_next(request)


def check_request_origin(request: Request) -> None:
    origin = request.headers.get("origin") or request.headers.get("referer")
    if not origin:
        raise HTTPException(403, detail={"code": "ORIGIN_REQUIRED", "message": "Origin or Referer is required"})
    from urllib.parse import urlsplit
    supplied = urlsplit(origin)
    # Uvicorn's ProxyHeadersMiddleware has already rewritten the client address
    # by the time this endpoint runs. Use the request Host, which the frontend
    # proxy preserves, and the request scheme, which Uvicorn only forwards from
    # CDF_TRUSTED_PROXY_IPS.
    host = request.headers.get("host", "")
    scheme = request.url.scheme
    if supplied.netloc.lower() != host.lower() or supplied.scheme.lower() != scheme.lower():
        raise HTTPException(403, detail={"code": "ORIGIN_INVALID", "message": "Cross-origin request rejected"})


def check_login_rate(request: Request) -> None:
    import time
    key = request.client.host if request.client else "unknown"
    now = time.monotonic()
    attempts = [item for item in _login_failures.get(key, []) if now - item < 900]
    if len(attempts) >= 10:
        raise HTTPException(429, detail={"code": "LOGIN_RATE_LIMIT", "message": "Too many login attempts"})
    _login_failures[key] = attempts


def error_response(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message, "details": None, "request_id": None}})


def session_payload(user: User, csrf: str, session: UserSession) -> dict:
    return {"user": UserOut.model_validate(user, from_attributes=True).model_dump(), "authenticated": True, "csrf_token": csrf, "session_id": session.public_id}


def set_session_cookies(response: Response, sid: str, csrf: str) -> None:
    response.set_cookie("cdf_session", sid, httponly=True, secure=settings.cookie_secure, samesite="lax", max_age=settings.session_days * 86400, path="/")
    response.set_cookie("csrf_token", csrf, httponly=False, secure=settings.cookie_secure, samesite="lax", max_age=settings.session_days * 86400, path="/")


@app.exception_handler(HTTPException)
async def http_error_handler(request: Request, exc: HTTPException):
    detail = exc.detail if isinstance(exc.detail, dict) else {"code": "HTTP_ERROR", "message": str(exc.detail)}
    return JSONResponse(status_code=exc.status_code, content={"error": {"code": detail.get("code", "HTTP_ERROR"), "message": detail.get("message", "Request failed"), "details": detail.get("details"), "request_id": request.headers.get("x-request-id")}})


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    return JSONResponse(status_code=422, content=jsonable_encoder({"error": {"code": "VALIDATION_ERROR", "message": "Request validation failed", "details": exc.errors(), "request_id": request.headers.get("x-request-id")}}))


@app.get("/health", tags=["system"])
def health() -> dict[str, str]:
    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))
    return {"status": "ok"}


@app.get("/api/v1/health", tags=["system"])
def api_health() -> dict[str, str]:
    return {"status": "ok", "api": "v1"}


@app.post("/api/v1/auth/register", response_model=SessionOut, status_code=201, tags=["accounts"])
def register(data: Credentials, request: Request, response: Response, db: Session = Depends(db_session)):
    check_request_origin(request)
    registration = db.get(ServerSetting, "registration_enabled")
    if not (registration.value == "true" if registration else settings.registration_enabled):
        raise HTTPException(403, detail={"code": "REGISTRATION_DISABLED", "message": "Registration is disabled"})
    user = User(login=data.login.strip(), password_hash=password_hash.hash(data.password))
    if data.locale is not None:
        user.locale = data.locale
    db.add(user)
    try:
        db.flush()
        row, sid, csrf = create_session(db, user, request)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, detail={"code": "LOGIN_TAKEN", "message": "Login is already in use"})
    db.refresh(user)
    set_session_cookies(response, sid, csrf)
    return session_payload(user, csrf, row)


@app.on_event("startup")
def initialize_bootstrap_admin():
    if not settings.bootstrap_admin_enabled:
        return
    from app.db import SessionLocal

    db = SessionLocal()
    try:
        admin = db.scalar(select(User).where(User.role == "admin").limit(1))
        if admin is None and db.scalar(select(func.count()).select_from(User)) == 0:
            db.add(User(login="admin", password_hash=password_hash.hash("admin"), role="admin", must_change_credentials=True))
            db.commit()
    finally:
        db.close()


@app.post("/api/v1/auth/login", response_model=SessionOut, tags=["accounts"])
def login(data: Credentials, request: Request, response: Response, db: Session = Depends(db_session)):
    check_request_origin(request)
    check_login_rate(request)
    user = db.scalar(select(User).where(func.lower(User.login) == data.login.strip().lower()))
    if not user or not user.active or not password_hash.verify(data.password, user.password_hash):
        import time
        key = request.client.host if request.client else "unknown"
        _login_failures.setdefault(key, []).append(time.monotonic())
        raise HTTPException(401, detail={"code": "INVALID_CREDENTIALS", "message": "Invalid login or password"})
    _login_failures.pop(request.client.host if request.client else "unknown", None)
    row, sid, csrf = create_session(db, user, request)
    db.commit()
    set_session_cookies(response, sid, csrf)
    return session_payload(user, csrf, row)


@app.post("/api/v1/auth/logout", status_code=204, tags=["accounts"])
def logout(response: Response, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    _, row = auth
    db.delete(row)
    db.commit()
    response.delete_cookie("cdf_session", path="/")
    response.delete_cookie("csrf_token", path="/")


@app.get("/api/v1/auth/me", response_model=SessionOut, tags=["accounts"])
def me(response: Response, csrf_cookie: str | None = Cookie(default=None, alias="csrf_token"), auth=Depends(current_session), db: Session = Depends(db_session)):
    user, row = auth
    if csrf_cookie and secrets.compare_digest(digest(csrf_cookie), row.csrf_hash):
        csrf = csrf_cookie
    else:
        csrf = secrets.token_urlsafe(32)
        row.csrf_hash = digest(csrf)
        db.commit()
    response.set_cookie("csrf_token", csrf, httponly=False, secure=settings.cookie_secure, samesite="lax", max_age=settings.session_days * 86400, path="/")
    return session_payload(user, csrf, row)


@app.patch(
    "/api/v1/auth/preferences", response_model=UserOut, tags=["accounts"],
    responses={409: {"description": "Session changed (SESSION_CHANGED)", "content": {"application/json": {
        "schema": {"type": "object", "required": ["error"], "properties": {"error": {
            "type": "object", "required": ["code", "message", "details", "request_id"], "properties": {
                "code": {"type": "string", "const": "SESSION_CHANGED"}, "message": {"type": "string"},
                "details": {}, "request_id": {"type": ["string", "null"]},
            },
        }}},
    }}}},
)
def update_preferences(data: PreferencesUpdate, expected_session: str | None = Header(default=None, alias="X-Expected-Session"), auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, session = auth
    if expected_session is not None and expected_session != session.public_id:
        raise HTTPException(409, detail={"code": "SESSION_CHANGED", "message": "Session changed"})
    if data.locale is not None:
        user.locale = data.locale
    if data.theme is not None:
        user.theme = data.theme
    db.commit()
    db.refresh(user)
    return user


@app.get("/api/v1/auth/sessions", response_model=list[SessionInfo], tags=["accounts"])
def list_sessions(auth=Depends(current_session), db: Session = Depends(db_session)):
    user, current = auth
    rows = db.scalars(select(UserSession).where(UserSession.user_id == user.id, UserSession.expires_at > datetime.now(timezone.utc)).order_by(UserSession.created_at.desc())).all()
    return [SessionInfo(id=row.public_id, user_agent=row.user_agent, created_at=row.created_at.isoformat(), last_seen_at=row.last_seen_at.isoformat(), expires_at=row.expires_at.isoformat(), current=row.id == current.id) for row in rows]


@app.delete("/api/v1/auth/sessions/{session_id}", status_code=204, tags=["accounts"])
def revoke_session(session_id: str, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, current = auth
    row = db.scalar(select(UserSession).where(UserSession.public_id == session_id, UserSession.user_id == user.id))
    if not row or row.user_id != user.id:
        raise HTTPException(404, detail={"code": "SESSION_NOT_FOUND", "message": "Session not found"})
    db.delete(row)
    db.commit()


@app.post("/api/v1/auth/password", response_model=SessionOut, tags=["accounts"])
def change_password(data: PasswordChange, request: Request, response: Response, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, current = auth
    if not password_hash.verify(data.current_password, user.password_hash):
        raise HTTPException(401, detail={"code": "INVALID_CREDENTIALS", "message": "Current password is invalid"})
    user.password_hash = password_hash.hash(data.new_password)
    csrf = secrets.token_urlsafe(32)
    current.csrf_hash = digest(csrf)
    current.last_seen_at = datetime.now(timezone.utc)
    db.execute(delete(UserSession).where(UserSession.user_id == user.id, UserSession.id != current.id))
    db.commit()
    response.set_cookie("csrf_token", csrf, httponly=False, secure=settings.cookie_secure, samesite="lax", max_age=settings.session_days * 86400, path="/")
    return session_payload(user, csrf, current)


@app.patch("/api/v1/auth/login", response_model=SessionOut, tags=["accounts"])
def change_login(data: LoginChange, response: Response, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, current = auth
    if not password_hash.verify(data.current_password, user.password_hash):
        raise HTTPException(401, detail={"code": "INVALID_CREDENTIALS", "message": "Current password is invalid"})
    user.login = data.login.strip()
    csrf = secrets.token_urlsafe(32)
    current.csrf_hash = digest(csrf)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, detail={"code": "LOGIN_TAKEN", "message": "Login is already in use"})
    response.set_cookie("csrf_token", csrf, httponly=False, secure=settings.cookie_secure, samesite="lax", max_age=settings.session_days * 86400, path="/")
    db.refresh(user)
    return session_payload(user, csrf, current)


def require_admin(user: User):
    if user.role != "admin" or not user.active:
        raise HTTPException(403, detail={"code": "ADMIN_REQUIRED", "message": "Administrator access required"})


def ensure_another_admin(db: Session, user: User):
    if user.role == "admin" and user.active:
        admins = db.scalars(select(User).where(User.role == "admin", User.active.is_(True)).order_by(User.id).with_for_update()).all()
        if len(admins) <= 1:
            raise HTTPException(409, detail={"code": "LAST_ADMIN", "message": "Cannot disable or delete the last active administrator"})


@app.get("/api/v1/admin/users", response_model=list[AdminUserOut], tags=["admin"])
def admin_users(auth=Depends(current_session), db: Session = Depends(db_session)):
    user, _ = auth
    require_admin(user)
    rows = db.scalars(select(User).order_by(User.login)).all()
    return [AdminUserOut(id=row.id, login=row.login, role=row.role, active=row.active, created_at=row.created_at.isoformat()) for row in rows]


@app.get("/api/v1/admin/settings/registration", tags=["admin"])
def get_registration_setting(auth=Depends(current_session), db: Session = Depends(db_session)):
    admin, _ = auth
    require_admin(admin)
    value = db.get(ServerSetting, "registration_enabled")
    return {"enabled": value.value == "true" if value else settings.registration_enabled}


@app.put("/api/v1/admin/settings/registration", tags=["admin"])
def set_registration_setting(data: RegistrationSetting, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    admin, _ = auth
    require_admin(admin)
    value = db.get(ServerSetting, "registration_enabled")
    if value:
        value.value = "true" if data.enabled else "false"
        value.updated_at = datetime.now(timezone.utc)
    else:
        db.add(ServerSetting(key="registration_enabled", value="true" if data.enabled else "false"))
    db.commit()
    return {"enabled": data.enabled}


@app.get("/api/v1/admin/users/{user_id}/sessions", response_model=list[SessionInfo], tags=["admin"])
def admin_user_sessions(user_id: str, auth=Depends(current_session), db: Session = Depends(db_session)):
    admin, _ = auth
    require_admin(admin)
    if not db.get(User, user_id):
        raise HTTPException(404, detail={"code": "USER_NOT_FOUND", "message": "Account not found"})
    rows = db.scalars(select(UserSession).where(UserSession.user_id == user_id, UserSession.expires_at > datetime.now(timezone.utc)).order_by(UserSession.created_at.desc())).all()
    return [SessionInfo(id=row.public_id, user_agent=row.user_agent, created_at=row.created_at.isoformat(), last_seen_at=row.last_seen_at.isoformat(), expires_at=row.expires_at.isoformat(), current=False) for row in rows]


@app.delete("/api/v1/admin/users/{user_id}/sessions/{session_id}", status_code=204, tags=["admin"])
def admin_revoke_user_session(user_id: str, session_id: str, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    admin, _ = auth
    require_admin(admin)
    row = db.scalar(select(UserSession).where(UserSession.public_id == session_id, UserSession.user_id == user_id))
    if not row:
        raise HTTPException(404, detail={"code": "SESSION_NOT_FOUND", "message": "Session not found"})
    db.delete(row)
    db.commit()


@app.patch("/api/v1/admin/users/{user_id}/block", response_model=AdminUserOut, tags=["admin"])
def admin_block_user(user_id: str, data: BlockRequest, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    admin, _ = auth
    require_admin(admin)
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(404, detail={"code": "USER_NOT_FOUND", "message": "Account not found"})
    if data.blocked:
        ensure_another_admin(db, user)
        user.active = False
        db.execute(delete(UserSession).where(UserSession.user_id == user.id))
    else:
        user.active = True
    db.commit()
    return AdminUserOut(id=user.id, login=user.login, role=user.role, active=user.active, created_at=user.created_at.isoformat())


def delete_account(db: Session, user: User) -> None:
    ensure_another_admin(db, user)
    owned = db.scalars(select(Project).where(Project.owner_id == user.id).with_for_update()).all()
    now = datetime.now(timezone.utc)
    for project in owned:
        candidates = db.execute(select(ProjectMember).join(User, ProjectMember.user_id == User.id).where(ProjectMember.project_id == project.id, User.active.is_(True), ProjectMember.role == "coowner").order_by(ProjectMember.created_at, ProjectMember.user_id).with_for_update()).scalars().all()
        if not candidates:
            candidates = db.execute(select(ProjectMember).join(User, ProjectMember.user_id == User.id).where(ProjectMember.project_id == project.id, User.active.is_(True), ProjectMember.role == "editor").order_by(ProjectMember.created_at, ProjectMember.user_id).with_for_update()).scalars().all()
        successor = candidates[0] if candidates else None
        if successor:
            old_member = db.get(ProjectMember, (project.id, user.id))
            if old_member:
                old_member.role = "coowner"
            else:
                db.add(ProjectMember(project_id=project.id, user_id=user.id, role="coowner"))
            project.owner_id = successor.user_id
            db.delete(successor)
        else:
            project.owner_id = None
            project.deleted_at = now
        project.version += 1
    db.execute(delete(UserSession).where(UserSession.user_id == user.id))
    db.delete(user)
    db.commit()


@app.delete("/api/v1/admin/users/{user_id}", status_code=204, tags=["admin"])
def admin_delete_user(user_id: str, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    admin, _ = auth
    require_admin(admin)
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(404, detail={"code": "USER_NOT_FOUND", "message": "Account not found"})
    delete_account(db, user)


@app.get("/api/v1/admin/trash/projects", response_model=list[ProjectOut], tags=["admin"])
def admin_orphan_projects(auth=Depends(current_session), db: Session = Depends(db_session)):
    user, _ = auth
    require_admin(user)
    rows = db.scalars(select(Project).where(Project.deleted_at.is_not(None), Project.owner_id.is_(None)).order_by(Project.deleted_at, Project.id)).all()
    return [project_result(row, project_role(db, row, user) or "reader") for row in rows]


@app.post("/api/v1/admin/trash/projects/{project_id}/restore", response_model=ProjectOut, tags=["admin"])
def admin_restore_orphan_project(project_id: str, data: OwnerTransfer, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    require_admin(user)
    project = db.scalar(select(Project).where(Project.id == project_id).with_for_update())
    if not project or project.owner_id is not None or not project.deleted_at:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Orphaned server-trash project not found"})
    successor = db.scalar(select(User).where(func.lower(User.login) == data.login.lower(), User.active.is_(True)))
    if not successor:
        raise HTTPException(404, detail={"code": "USER_NOT_FOUND", "message": "Active account not found"})
    db.execute(delete(ProjectMember).where(ProjectMember.project_id == project.id, ProjectMember.user_id == successor.id))
    project.owner_id = successor.id
    project.deleted_at = None
    project.version += 1
    db.commit()
    db.refresh(project)
    return project_result(project, project_role(db, project, user) or "reader")


@app.delete("/api/v1/admin/trash/projects/{project_id}", status_code=204, tags=["admin"])
def admin_delete_orphan_project(project_id: str, confirm: bool = False, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    admin, _ = auth
    require_admin(admin)
    project = db.get(Project, project_id)
    if not project or project.owner_id is not None or not project.deleted_at:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Orphaned server-trash project not found"})
    raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Only the project owner can permanently delete this project"})


@app.get("/api/v1/admin/trash/projects/{project_id}/conversations", response_model=ConversationPage, tags=["admin"])
def admin_orphan_project_conversations(project_id: str, cursor: str | None = None, limit: int = 50, auth=Depends(current_session), db: Session = Depends(db_session)):
    admin, _ = auth
    require_admin(admin)
    project = db.get(Project, project_id)
    if not project or project.owner_id is not None or not project.deleted_at:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Orphaned server-trash project not found"})
    limit = max(1, min(limit, 100))
    statement = select(Conversation).where(Conversation.project_id == project_id)
    if cursor:
        statement = statement.where(Conversation.id > cursor)
    rows = db.scalars(statement.order_by(Conversation.id).limit(limit + 1)).all()
    page = rows[:limit]
    items = [ConversationSummary(id=row.id, project_id=project_id, status=row.status, version=row.version, type=row.data.get("type", "sft"), preview=conversation_preview(row.data), created_at=row.created_at.isoformat(), updated_at=row.updated_at.isoformat()) for row in page]
    return ConversationPage(items=items, next_cursor=page[-1].id if len(rows) > limit and page else None)


@app.get("/api/v1/admin/trash/projects/{project_id}/conversations/{conversation_id}", response_model=ConversationOut, tags=["admin"])
def admin_orphan_conversation(project_id: str, conversation_id: str, auth=Depends(current_session), db: Session = Depends(db_session)):
    admin, _ = auth
    require_admin(admin)
    project = db.get(Project, project_id)
    conversation = db.get(Conversation, conversation_id)
    if not project or project.owner_id is not None or not project.deleted_at or not conversation or conversation.project_id != project_id:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Orphaned conversation not found"})
    return conversation_out(conversation)


@app.delete("/api/v1/auth/account", status_code=204, tags=["accounts"])
def self_delete_account(response: Response, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    delete_account(db, user)
    response.delete_cookie("cdf_session", path="/")
    response.delete_cookie("csrf_token", path="/")


@app.patch("/api/v1/auth/credentials/bootstrap", response_model=SessionOut, tags=["accounts"])
def bootstrap_credentials(data: BootstrapCredentials, request: Request, response: Response, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, old_session = auth
    if not user.must_change_credentials or user.role != "admin":
        raise HTTPException(403, detail={"code": "BOOTSTRAP_NOT_REQUIRED", "message": "Credential bootstrap is not available"})
    if user.login != data.current_login or not password_hash.verify(data.current_password, user.password_hash):
        raise HTTPException(401, detail={"code": "INVALID_CREDENTIALS", "message": "Current credentials are invalid"})
    user.login = data.login.strip()
    user.password_hash = password_hash.hash(data.password)
    user.must_change_credentials = False
    new_sid, csrf = secrets.token_urlsafe(48), secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    replacement = UserSession(id=new_sid, user_id=user.id, csrf_hash=digest(csrf), user_agent=request.headers.get("user-agent", "")[:512], created_at=now, last_seen_at=now, expires_at=now + timedelta(days=settings.session_days))
    db.add(replacement)
    db.delete(old_session)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, detail={"code": "LOGIN_TAKEN", "message": "Login is already in use"})
    set_session_cookies(response, new_sid, csrf)
    return session_payload(user, csrf, replacement)


def project_role(db: Session, project: Project, user: User) -> str | None:
    if project.owner_id == user.id:
        return "owner"
    member = db.get(ProjectMember, (project.id, user.id))
    return ("co_owner" if member.role == "coowner" else member.role) if member else None


def can_permanently_delete_project(project: Project, role: str | None) -> bool:
    return role == "owner"


def resolve_share(db: Session, project_id: str, token: str | None) -> ProjectShare | None:
    if not token:
        return None
    share = db.scalar(select(ProjectShare).where(ProjectShare.secret_hash == digest(token), ProjectShare.project_id == project_id))
    if not share or share.revoked_at or share.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(403, detail={"code": "SHARE_INVALID", "message": "Share link is expired or revoked"})
    return share


def project_result(project: Project, role: str) -> ProjectOut:
    return ProjectOut(id=project.id, name=project.name, description=project.description, dataset_type=project.dataset_type, target_model_id=project.target_model_id, authoring_presets=getattr(project, "authoring_presets", None) or {}, owner_id=project.owner_id, created_at=project.created_at.isoformat(), updated_at=project.updated_at.isoformat(), my_role=role, version=project.version)


def conversation_preview(data: dict) -> str:
    messages = data.get("messages", []) if isinstance(data, dict) else []
    if not isinstance(messages, list):
        return ""
    return next((str(message.get("content", "")) for message in messages if isinstance(message, dict) and message.get("role") == "user"), "")[:240]


@app.get("/api/v1/projects", response_model=ProjectPage, tags=["projects"])
def list_projects(cursor: str | None = None, limit: int = 50, auth=Depends(current_session), db: Session = Depends(db_session)):
    user, _ = auth
    limit = max(1, min(limit, 100))
    statement = select(Project).where(Project.deleted_at.is_(None))
    if user.role != "admin":
        statement = statement.where(
            (Project.owner_id == user.id) | Project.id.in_(select(ProjectMember.project_id).where(ProjectMember.user_id == user.id))
        )
    if cursor:
        statement = statement.where(Project.id > cursor)
    rows = db.scalars(statement.order_by(Project.id).limit(limit + 1)).all()
    page = rows[:limit]
    return ProjectPage(items=[project_result(project, project_role(db, project, user) or "reader") for project in page], next_cursor=page[-1].id if len(rows) > limit and page else None)


@app.post("/api/v1/projects", response_model=ProjectOut, status_code=201, tags=["projects"])
def create_project(data: ProjectCreate, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    project = Project(name=data.name.strip(), description=data.description, dataset_type=data.dataset_type, target_model_id=data.target_model_id, owner_id=user.id)
    db.add(project)
    db.commit()
    db.refresh(project)
    return project_result(project, "owner")


@app.get("/api/v1/projects/{project_id}", response_model=ProjectOut, tags=["projects"])
def get_project(project_id: str, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(optional_session), db: Session = Depends(db_session)):
    user = auth[0] if auth else None
    project = db.get(Project, project_id)
    if not project or project.deleted_at:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Project not found"})
    _, role = require_project_access(db, project_id, user, share_token=share_token)
    return project_result(project, role)


@app.patch("/api/v1/projects/{project_id}", response_model=ProjectOut, tags=["projects"])
def update_project(project_id: str, data: ProjectPatch, if_match: str = Header(alias="If-Match"), auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    project = db.get(Project, project_id)
    if not project or project.deleted_at:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Project not found"})
    role = project_role(db, project, user)
    if role not in {"owner", "co_owner"}:
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Project settings require owner or co-owner"})
    try:
        expected = int(if_match.strip('"'))
    except ValueError:
        raise HTTPException(400, detail={"code": "VERSION_INVALID", "message": "If-Match must contain a decimal version"})
    if expected != project.version:
        raise HTTPException(409, detail={"code": "VERSION_CONFLICT", "message": "Project version changed"})
    from sqlalchemy import update
    values = {"version": Project.version + 1, "updated_at": datetime.now(timezone.utc)}
    if data.name is not None:
        values["name"] = data.name.strip()
    if data.description is not None:
        values["description"] = data.description
    if data.dataset_type is not None:
        values["dataset_type"] = data.dataset_type
    if data.target_model_id is not None:
        values["target_model_id"] = data.target_model_id
    if data.authoring_presets is not None:
        values["authoring_presets"] = data.authoring_presets.model_dump(mode="json")
    result = db.execute(update(Project).where(Project.id == project_id, Project.version == project.version, Project.deleted_at.is_(None)).values(**values))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, detail={"code": "VERSION_CONFLICT", "message": "Project version changed"})
    db.commit()
    project = db.get(Project, project_id)
    db.refresh(project)
    return project_result(project, role)


@app.delete("/api/v1/projects/{project_id}", status_code=204, tags=["projects"])
def delete_project(project_id: str, if_match: str = Header(alias="If-Match"), auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    project = db.get(Project, project_id)
    if not project or project.deleted_at:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Project not found"})
    if project.owner_id != user.id:
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Only the owner can move a project to trash"})
    try:
        expected = int(if_match.strip('"'))
    except ValueError:
        raise HTTPException(400, detail={"code": "VERSION_INVALID", "message": "If-Match must contain a decimal version"})
    result = db.execute(update(Project).where(Project.id == project_id, Project.version == expected, Project.deleted_at.is_(None)).values(deleted_at=datetime.now(timezone.utc), version=Project.version + 1))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, detail={"code": "VERSION_CONFLICT", "message": "Project version changed"})
    db.commit()


@app.get("/api/v1/project-trash", response_model=list[ProjectOut], tags=["projects"])
def list_project_trash(auth=Depends(current_session), db: Session = Depends(db_session)):
    user, _ = auth
    rows = db.scalars(select(Project).where(Project.deleted_at.is_not(None), ((Project.owner_id == user.id) | Project.id.in_(select(ProjectMember.project_id).where(ProjectMember.user_id == user.id)))).order_by(Project.deleted_at.desc(), Project.id)).all()
    return [project_result(row, project_role(db, row, user) or "reader") for row in rows]


@app.post("/api/v1/project-trash/{project_id}/restore", response_model=ProjectOut, tags=["projects"])
def restore_project(project_id: str, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    project = db.get(Project, project_id)
    if not project or not project.deleted_at or project.owner_id is None:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Owned trashed project not found"})
    if project_role(db, project, user) not in {"owner", "co_owner"}:
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Only owner or co-owner can restore this project"})
    project.deleted_at = None
    project.version += 1
    project.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(project)
    return project_result(project, project_role(db, project, user) or "reader")


@app.delete("/api/v1/projects/{project_id}/permanent", status_code=204, tags=["projects"])
def permanently_delete_project(project_id: str, confirm: bool = False, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    project = db.get(Project, project_id)
    if not project or not project.deleted_at:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Trashed project not found"})
    if not can_permanently_delete_project(project, project_role(db, project, user)):
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Only the project owner can permanently delete this project"})
    if not confirm:
        raise HTTPException(400, detail={"code": "CONFIRMATION_REQUIRED", "message": "Explicit confirmation is required"})
    db.delete(project)
    db.commit()


@app.get("/api/v1/projects/{project_id}/members", response_model=list[MemberOut], tags=["projects"])
def list_members(project_id: str, auth=Depends(current_session), db: Session = Depends(db_session)):
    user, _ = auth
    project = db.get(Project, project_id)
    if not project or project.deleted_at:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Project not found"})
    if project_role(db, project, user) is None:
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Project access denied"})
    members = db.scalars(select(ProjectMember).where(ProjectMember.project_id == project_id).order_by(ProjectMember.created_at, ProjectMember.user_id)).all()
    result = [MemberOut(user_id=project.owner_id, login=db.get(User, project.owner_id).login, role="owner")]
    for member in members:
        member_user = db.get(User, member.user_id)
        if member_user:
            role = "co_owner" if member.role == "coowner" else member.role
            result.append(MemberOut(user_id=member.user_id, login=member_user.login, role=role))
    return result


@app.post("/api/v1/projects/{project_id}/members", response_model=MemberOut, status_code=201, tags=["projects"])
def add_member(project_id: str, data: MemberInput, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    project = db.get(Project, project_id)
    if not project or project.deleted_at:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Project not found"})
    if project_role(db, project, user) not in {"owner", "co_owner"}:
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Only owner or co-owner can manage members"})
    member_user = db.scalar(select(User).where(func.lower(User.login) == data.login.lower()))
    if not member_user or not member_user.active:
        raise HTTPException(404, detail={"code": "USER_NOT_FOUND", "message": "Active account not found"})
    if member_user.id == project.owner_id:
        raise HTTPException(409, detail={"code": "OWNER_ROLE_FIXED", "message": "Owner role cannot be changed here"})
    role = "coowner" if data.role == "co_owner" else data.role
    membership = db.get(ProjectMember, (project_id, member_user.id))
    if membership:
        membership.role = role
    else:
        membership = ProjectMember(project_id=project_id, user_id=member_user.id, role=role)
        db.add(membership)
    db.commit()
    return MemberOut(user_id=member_user.id, login=member_user.login, role=data.role)


@app.delete("/api/v1/projects/{project_id}/members/{member_user_id}", status_code=204, tags=["projects"])
def remove_member(project_id: str, member_user_id: str, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    project = db.get(Project, project_id)
    if not project or project.deleted_at:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Project not found"})
    if project_role(db, project, user) not in {"owner", "co_owner"}:
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Only owner or co-owner can manage members"})
    if member_user_id == project.owner_id:
        raise HTTPException(409, detail={"code": "OWNER_ROLE_FIXED", "message": "Owner role cannot be changed here"})
    membership = db.get(ProjectMember, (project_id, member_user_id))
    if not membership:
        raise HTTPException(404, detail={"code": "MEMBER_NOT_FOUND", "message": "Project member not found"})
    db.delete(membership)
    db.commit()


@app.post("/api/v1/projects/{project_id}/owner", response_model=ProjectOut, tags=["projects"])
def transfer_project_owner(project_id: str, data: ProjectOwnerTransfer, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    project = db.scalar(select(Project).where(Project.id == project_id).with_for_update())
    if not project or project.deleted_at:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Project not found"})
    if project.owner_id != user.id:
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Only the owner can transfer ownership"})
    successor_membership = db.scalar(select(ProjectMember).where(ProjectMember.project_id == project.id, ProjectMember.user_id == data.user_id).with_for_update())
    successor = db.get(User, data.user_id)
    if not successor or not successor.active or not successor_membership:
        raise HTTPException(404, detail={"code": "MEMBER_NOT_FOUND", "message": "Active project member not found"})
    result = db.execute(update(Project).where(Project.id == project.id, Project.owner_id == user.id, Project.version == project.version).values(owner_id=successor.id, version=Project.version + 1, updated_at=datetime.now(timezone.utc)))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, detail={"code": "VERSION_CONFLICT", "message": "Project changed during ownership transfer"})
    current_membership = db.get(ProjectMember, (project.id, user.id))
    if current_membership:
        current_membership.role = "coowner"
    else:
        db.add(ProjectMember(project_id=project.id, user_id=user.id, role="coowner"))
    db.delete(successor_membership)
    db.commit()
    db.refresh(project)
    return project_result(project, "co_owner")


def share_result(row: ProjectShare, token: str | None = None) -> ShareOut:
    return ShareOut(id=row.id, project_id=row.project_id, label=row.label, role=row.role, allow_export=row.allow_export, expires_at=row.expires_at.isoformat(), revoked_at=row.revoked_at.isoformat() if row.revoked_at else None, token=token)


@app.get("/api/v1/projects/{project_id}/shares", response_model=list[ShareOut], tags=["projects"])
def list_project_shares(project_id: str, auth=Depends(current_session), db: Session = Depends(db_session)):
    user, _ = auth
    project, role = require_project_access(db, project_id, user)
    if role not in {"owner", "co_owner"}:
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Only owners can manage share links"})
    rows = db.scalars(select(ProjectShare).where(ProjectShare.project_id == project_id).order_by(ProjectShare.created_at.desc())).all()
    return [share_result(row) for row in rows]


@app.post("/api/v1/projects/{project_id}/shares", response_model=ShareOut, status_code=201, tags=["projects"])
def create_project_share(project_id: str, data: ShareCreate, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    _, role = require_project_access(db, project_id, user)
    if role not in {"owner", "co_owner"}:
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Only owners can manage share links"})
    token = secrets.token_urlsafe(32)
    row = ProjectShare(project_id=project_id, secret_hash=digest(token), label=data.label, role=data.role, allow_export=data.allow_export, created_by=user.id, expires_at=datetime.now(timezone.utc) + timedelta(days=data.expires_days))
    db.add(row)
    db.commit()
    db.refresh(row)
    return share_result(row, token)


@app.delete("/api/v1/projects/{project_id}/shares/{share_id}", status_code=204, tags=["projects"])
def revoke_project_share(project_id: str, share_id: str, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    _, role = require_project_access(db, project_id, user)
    if role not in {"owner", "co_owner"}:
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Only owners can manage share links"})
    row = db.get(ProjectShare, share_id)
    if not row or row.project_id != project_id:
        raise HTTPException(404, detail={"code": "SHARE_NOT_FOUND", "message": "Share link not found"})
    row.revoked_at = datetime.now(timezone.utc)
    db.commit()


@app.post("/api/v1/projects/{project_id}/presence", response_model=PresenceOut, tags=["projects"])
def heartbeat_presence(project_id: str, data: PresenceUpdate, share_token: str | None = Header(default=None, alias="X-Share-Token"), csrf_header: str | None = Header(default=None, alias="X-CSRF-Token"), auth=Depends(optional_session), db: Session = Depends(db_session)):
    user = auth[0] if auth else None
    share_context = resolve_share(db, project_id, share_token)
    if user and (not csrf_header or not secrets.compare_digest(digest(csrf_header), auth[1].csrf_hash)):
        raise HTTPException(403, detail={"code": "CSRF_INVALID", "message": "CSRF token is missing or invalid"})
    project, role = require_project_access(db, project_id, user, write=data.mode == "edit", share_token=share_token)
    if not user and not data.guest_id:
        raise HTTPException(422, detail={"code": "GUEST_ID_REQUIRED", "message": "Anonymous presence needs a tab-scoped guest id"})
    if data.conversation_id:
        conversation = db.get(Conversation, data.conversation_id)
        if not conversation or conversation.project_id != project_id or conversation.deleted_at:
            raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Conversation not found"})
    if data.mode == "edit" and not user:
        raise HTTPException(401, detail={"code": "AUTH_REQUIRED", "message": "Sign in to edit"})
    existing = db.scalar(select(ProjectPresence).where(ProjectPresence.project_id == project_id, ProjectPresence.tab_id == data.tab_id, ProjectPresence.share_id == (share_context.id if share_context else None), ProjectPresence.user_id == (user.id if user else None), ProjectPresence.guest_id == (None if user else data.guest_id)))
    if not existing:
        existing = ProjectPresence(project_id=project_id, share_id=share_context.id if share_context else None, user_id=user.id if user else None, session_id=auth[1].id if user else None, tab_id=data.tab_id, guest_id=None if user else data.guest_id, display_name=user.login if user else data.display_name)
        db.add(existing)
    existing.mode = data.mode
    existing.share_id = share_context.id if share_context else None
    existing.conversation_id = data.conversation_id
    existing.last_seen_at = datetime.now(timezone.utc)
    if user:
        existing.session_id = auth[1].id
        existing.display_name = user.login
    db.commit()
    db.refresh(existing)
    return PresenceOut(id=existing.id, user_id=existing.user_id, guest_id=existing.guest_id, display_name=existing.display_name, mode=existing.mode, conversation_id=existing.conversation_id, last_seen_at=existing.last_seen_at.isoformat())


@app.get("/api/v1/projects/{project_id}/presence", response_model=list[PresenceOut], tags=["projects"])
def list_presence(project_id: str, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(optional_session), db: Session = Depends(db_session)):
    user = auth[0] if auth else None
    project, _ = require_project_access(db, project_id, user, share_token=share_token)
    share_context = resolve_share(db, project_id, share_token)
    now = datetime.now(timezone.utc)
    db.execute(delete(ProjectPresence).where(ProjectPresence.project_id == project_id, ProjectPresence.last_seen_at < now - timedelta(minutes=2)))
    db.commit()
    context_filter = ProjectPresence.share_id == (share_context.id if share_context else None)
    rows = db.scalars(select(ProjectPresence).where(ProjectPresence.project_id == project_id, context_filter).order_by(ProjectPresence.last_seen_at.desc())).all()
    visible = []
    for row in rows:
        if row.user_id:
            session = db.get(UserSession, row.session_id) if row.session_id else None
            account = db.get(User, row.user_id)
            if not session or session.expires_at <= now or not account or not account.active:
                continue
        if row.share_id:
            share = db.get(ProjectShare, row.share_id)
            if not share or share.revoked_at or share.expires_at <= now:
                continue
        visible.append(PresenceOut(id=row.id, user_id=row.user_id, guest_id=row.guest_id, display_name=row.display_name, mode=row.mode, conversation_id=row.conversation_id, last_seen_at=row.last_seen_at.isoformat()))
    return visible


def require_project_access(db: Session, project_id: str, user: User | None, write: bool = False, share_token: str | None = None, export: bool = False) -> tuple[Project, str]:
    project = db.get(Project, project_id)
    if not project or project.deleted_at:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Project not found"})
    share = resolve_share(db, project_id, share_token)
    role = project_role(db, project, user) if user else None
    if role is None and user and user.role == "admin":
        role = "reader"
    if share:
        role = ("editor" if share.role == "edit" else "reader")
        if export and not share.allow_export:
            raise HTTPException(403, detail={"code": "EXPORT_FORBIDDEN", "message": "Share link does not allow export"})
        if share.role == "edit" and user is None:
            raise HTTPException(401, detail={"code": "AUTH_REQUIRED", "message": "Sign in to edit through this link"})
    if role is None or (write and role not in {"owner", "co_owner", "editor"}):
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Project access denied"})
    return project, role


def conversation_out(row: Conversation, token: str | None = None) -> ConversationOut:
    return ConversationOut(id=row.id, project_id=row.project_id, status=row.status, version=row.version, data=row.data, created_at=row.created_at.isoformat(), updated_at=row.updated_at.isoformat(), lease_token=token)


def check_lease(db: Session, row: Conversation, token: str, auth: tuple[User, UserSession], tab_id: str) -> ConversationLease:
    user, session = auth
    lease = db.scalar(select(ConversationLease).where(ConversationLease.conversation_id == row.id).with_for_update())
    now = datetime.now(timezone.utc)
    if not lease or lease.expires_at <= now or lease.session_id != session.id or lease.tab_id != tab_id or not secrets.compare_digest(lease.token_hash, digest(token)):
        raise HTTPException(423, detail={"code": "LEASE_INVALID", "message": "Editing lease is missing, expired, or belongs to another tab"})
    return lease


def audit_version(db: Session, row: Conversation, user: User) -> None:
    db.add(ConversationVersion(conversation_id=row.id, version=row.version, status=row.status, data=row.data, author_user_id=user.id, author_label=user.login))


@app.post("/api/v1/projects/{project_id}/conversations/bulk", response_model=BulkConversationsOut, tags=["conversations"])
def bulk_conversations(project_id: str, request_data: BulkConversationsRequest, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    if request_data.operation == "trash" and not request_data.confirm:
        raise HTTPException(422, detail={"code": "CONFIRMATION_REQUIRED", "message": "Bulk trash requires explicit confirmation"})
    if request_data.operation == "split" and request_data.split is None:
        raise HTTPException(422, detail={"code": "SPLIT_REQUIRED", "message": "A train, validation, or test split is required"})
    if request_data.operation == "tags" and not request_data.add_tags and not request_data.remove_tags:
        raise HTTPException(422, detail={"code": "TAGS_REQUIRED", "message": "Provide tags to add or remove"})
    if len({item.id for item in request_data.items}) != len(request_data.items):
        raise HTTPException(422, detail={"code": "DUPLICATE_IDS", "message": "Each conversation may appear only once"})
    results = []
    updated = 0
    for item in request_data.items:
        reason = None
        current_version = None
        try:
            with db.begin_nested():
                project = db.get(Project, project_id)
                if request_data.operation == "restore" and project and project.deleted_at:
                    role = project_role(db, project, user)
                    if role not in {"owner", "co_owner"}:
                        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Deleted project management requires owner or co-owner"})
                else:
                    project, role = require_project_access(db, project_id, user, write=True, share_token=share_token)
                row = db.scalar(select(Conversation).where(Conversation.id == item.id, Conversation.project_id == project.id).with_for_update())
                if row is None:
                    reason = "NOT_FOUND"
                elif (request_data.operation == "restore" and not row.deleted_at) or (request_data.operation != "restore" and row.deleted_at):
                    reason, current_version = ("NOT_IN_TRASH" if request_data.operation == "restore" else "IN_TRASH"), row.version
                elif row.version != item.expected_version:
                    reason, current_version = "VERSION_CONFLICT", row.version
                else:
                    lease = db.scalar(select(ConversationLease).where(ConversationLease.conversation_id == row.id).with_for_update())
                    if lease and lease.expires_at > datetime.now(timezone.utc):
                        reason, current_version = "LEASE_BUSY", row.version
                    elif role not in {"owner", "co_owner", "editor"}:
                        reason, current_version = "PROJECT_FORBIDDEN", row.version
                    else:
                        now = datetime.now(timezone.utc)
                        if request_data.operation == "trash":
                            row.deleted_at = now
                            if lease:
                                db.delete(lease)
                        elif request_data.operation == "restore":
                            row.deleted_at = None
                            row.version += 1
                            row.updated_at = now
                            audit_version(db, row, user)
                        else:
                            updated_data = dict(row.data or {})
                            if request_data.operation == "split":
                                updated_data["split"] = request_data.split
                            else:
                                tags = list(updated_data.get("tags") or [])
                                tags = [tag for tag in tags if tag not in set(request_data.remove_tags)]
                                for tag in request_data.add_tags:
                                    normalized = tag.strip()
                                    if normalized and normalized not in tags:
                                        tags.append(normalized)
                                updated_data["tags"] = tags
                            row.data = updated_data
                            row.version += 1
                            row.updated_at = now
                            audit_version(db, row, user)
                        current_version = row.version
        except HTTPException as error:
            status = error.detail.get("code") if isinstance(error.detail, dict) else "PROJECT_FORBIDDEN"
            raise HTTPException(error.status_code, detail=error.detail)
        if reason:
            results.append({"id": item.id, "state": "skipped", "reason_code": reason, "current_version": current_version})
        else:
            updated += 1
            results.append({"id": item.id, "state": "updated", "reason_code": None, "current_version": current_version})
    db.commit()
    return BulkConversationsOut(results=results, updated=updated, skipped=len(results) - updated)


@app.get("/api/v1/projects/{project_id}/conversations", response_model=ConversationPage, tags=["conversations"])
def list_conversations(project_id: str, cursor: str | None = None, limit: int = 50, status: str | None = None, q: str | None = None, include_trash: bool = False, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(optional_session), db: Session = Depends(db_session)):
    user = auth[0] if auth else None
    project = db.get(Project, project_id)
    if project and project.deleted_at and include_trash and user:
        access_role = project_role(db, project, user)
        if access_role not in {"owner", "co_owner"}:
            raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Deleted project access denied"})
    else:
        _, access_role = require_project_access(db, project_id, user, share_token=share_token)
    if include_trash and (not user or access_role not in {"owner", "co_owner", "editor"}):
        raise HTTPException(403, detail={"code": "TRASH_FORBIDDEN", "message": "Conversation trash requires a project editor"})
    limit = max(1, min(limit, 100))
    statement = select(Conversation).where(Conversation.project_id == project_id)
    statement = statement.where(Conversation.deleted_at.is_not(None) if include_trash else Conversation.deleted_at.is_(None))
    if cursor:
        statement = statement.where(Conversation.id > cursor)
    if status:
        statement = statement.where(Conversation.status == status)
    if q:
        statement = statement.where(cast(Conversation.data, String).ilike(f"%{q}%"))
    rows = db.scalars(statement.order_by(Conversation.id).limit(limit + 1)).all()
    def summary(row):
        preview = conversation_preview(row.data)
        return ConversationSummary(id=row.id, project_id=row.project_id, status=row.status, version=row.version, type=row.data.get("type", "sft"), preview=preview, created_at=row.created_at.isoformat(), updated_at=row.updated_at.isoformat())
    items = [item for row in rows[:limit] if (item := summary(row)) is not None]
    return ConversationPage(items=items, next_cursor=rows[limit-1].id if len(rows) > limit and rows else None)


@app.get("/api/v1/projects/{project_id}/analytics", response_model=ProjectAnalytics, tags=["projects"])
def project_analytics(project_id: str, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(optional_session), db: Session = Depends(db_session)):
    user = auth[0] if auth else None
    project, _ = require_project_access(db, project_id, user, share_token=share_token)
    active = (Conversation.project_id == project.id, Conversation.deleted_at.is_(None))
    total = db.scalar(select(func.count()).select_from(Conversation).where(*active)) or 0
    statuses = db.execute(
        select(Conversation.status, func.count()).where(*active).group_by(Conversation.status)
    ).all()
    type_expr = func.coalesce(Conversation.data["type"].as_string(), "sft")
    types = db.execute(
        select(type_expr, func.count()).where(*active).group_by(type_expr)
    ).all()
    return ProjectAnalytics(
        total=total,
        by_status={status: count for status, count in statuses},
        by_type={kind: count for kind, count in types},
    )


@app.post("/api/v1/projects/{project_id}/conversations", response_model=ConversationOut, status_code=201, tags=["conversations"])
def create_conversation(project_id: str, data: ConversationCreate, request: Request, response: Response, tab_id: str = Header(alias="X-Tab-ID"), share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, session = auth
    project, _ = require_project_access(db, project_id, user, write=True, share_token=share_token)
    if data.status != "draft":
        raise HTTPException(422, detail={"code": "STATUS_INVALID", "message": "New conversations must be draft"})
    initial_data = dict(data.data)
    initial_data["type"] = {"dpo": "preference"}.get(project.dataset_type, project.dataset_type)
    try:
        validate_conversation_data(initial_data)
    except ValueError as exc:
        raise HTTPException(422, detail={"code": "CONVERSATION_DATA_INVALID", "message": str(exc)}) from exc
    row = Conversation(project_id=project_id, status="draft", version=1, data=initial_data)
    token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    db.add(row)
    db.flush()
    db.add(ConversationLease(conversation_id=row.id, token_hash=digest(token), session_id=session.id, tab_id=tab_id, expires_at=now + timedelta(minutes=2)))
    audit_version(db, row, user)
    db.commit()
    db.refresh(row)
    return conversation_out(row, token)


@app.get("/api/v1/projects/{project_id}/conversations/{conversation_id}", response_model=ConversationOut, tags=["conversations"])
def get_conversation(project_id: str, conversation_id: str, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(optional_session), db: Session = Depends(db_session)):
    user = auth[0] if auth else None
    row = db.get(Conversation, conversation_id)
    if not row or row.deleted_at:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Conversation not found"})
    if row.project_id != project_id:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Conversation not found"})
    require_project_access(db, row.project_id, user, share_token=share_token)
    return conversation_out(row)


@app.patch("/api/v1/projects/{project_id}/conversations/{conversation_id}", response_model=ConversationOut, tags=["conversations"])
def save_conversation(project_id: str, conversation_id: str, data: ConversationWrite, tab_id: str = Header(alias="X-Tab-ID"), share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, session = auth
    row = db.scalar(select(Conversation).where(Conversation.id == conversation_id).with_for_update())
    if not row or row.deleted_at:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Conversation not found"})
    if row.project_id != project_id:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Conversation not found"})
    require_project_access(db, row.project_id, user, write=True, share_token=share_token)
    lease = check_lease(db, row, data.lease_token, auth, tab_id)
    if row.version != data.expected_version:
        raise HTTPException(409, detail={"code": "VERSION_CONFLICT", "message": "Conversation version changed"})
    if row.status != "draft" and data.data != row.data:
        raise HTTPException(409, detail={"code": "DRAFT_REQUIRED", "message": "Move conversation to draft before changing content"})
    if row.status != "draft" and data.status == row.status and data.data == row.data:
        raise HTTPException(409, detail={"code": "DRAFT_REQUIRED", "message": "Move conversation to draft before editing"})
    if data.status not in {"draft", "review", "ready"}:
        raise HTTPException(422, detail={"code": "STATUS_INVALID", "message": "Unknown conversation status"})
    project = db.get(Project, row.project_id)
    expected_type = {"dpo": "preference"}.get(project.dataset_type, project.dataset_type)
    if data.data.get("type", expected_type) != expected_type:
        raise HTTPException(422, detail={"code": "CONVERSATION_TYPE_MISMATCH", "message": "Conversation type must match its project dataset type"})
    if "type" not in data.data:
        data.data["type"] = expected_type
    try:
        validate_conversation_data(data.data)
    except ValueError as exc:
        raise HTTPException(422, detail={"code": "CONVERSATION_DATA_INVALID", "message": str(exc)}) from exc
    result = db.execute(update(Conversation).where(Conversation.id == row.id, Conversation.version == data.expected_version, ConversationLease.conversation_id == row.id, ConversationLease.token_hash == digest(data.lease_token), ConversationLease.session_id == session.id, ConversationLease.tab_id == tab_id, ConversationLease.expires_at > datetime.now(timezone.utc)).values(data=data.data, status=data.status, version=Conversation.version + 1, updated_at=datetime.now(timezone.utc)))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, detail={"code": "VERSION_CONFLICT", "message": "Conversation version changed"})
    row.data, row.status, row.version = data.data, data.status, data.expected_version + 1
    row.updated_at = datetime.now(timezone.utc)
    lease.expires_at = datetime.now(timezone.utc) + timedelta(minutes=2)
    audit_version(db, row, user)
    db.commit()
    db.refresh(row)
    return conversation_out(row)


@app.post("/api/v1/projects/{project_id}/conversations/{conversation_id}/lease", response_model=LeaseOut, tags=["conversations"])
def acquire_or_renew_lease(project_id: str, conversation_id: str, data: LeaseRequest, tab_id: str = Header(alias="X-Tab-ID"), share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, session = auth
    row = db.scalar(select(Conversation).where(Conversation.id == conversation_id).with_for_update())
    if not row or row.deleted_at:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Conversation not found"})
    if row.project_id != project_id:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Conversation not found"})
    require_project_access(db, row.project_id, user, write=True, share_token=share_token)
    now = datetime.now(timezone.utc)
    lease = db.scalar(select(ConversationLease).where(ConversationLease.conversation_id == row.id).with_for_update())
    if lease and lease.expires_at > now:
        if not data.lease_token or lease.session_id != session.id or lease.tab_id != tab_id or not secrets.compare_digest(lease.token_hash, digest(data.lease_token)):
            raise HTTPException(423, detail={"code": "LEASE_BUSY", "message": "Conversation is being edited"})
        lease.expires_at = now + timedelta(minutes=2)
        db.commit()
        return LeaseOut(lease_token=data.lease_token, expires_at=lease.expires_at.isoformat(), version=row.version)
    token = secrets.token_urlsafe(32)
    if lease:
        lease.token_hash, lease.session_id, lease.tab_id, lease.expires_at = digest(token), session.id, tab_id, now + timedelta(minutes=2)
    else:
        db.add(ConversationLease(conversation_id=row.id, token_hash=digest(token), session_id=session.id, tab_id=tab_id, expires_at=now + timedelta(minutes=2)))
    db.commit()
    return LeaseOut(lease_token=token, expires_at=(now + timedelta(minutes=2)).isoformat(), version=row.version)


@app.delete("/api/v1/projects/{project_id}/conversations/{conversation_id}/lease", status_code=204, tags=["conversations"])
def release_lease(project_id: str, conversation_id: str, data: LeaseRelease, tab_id: str = Header(alias="X-Tab-ID"), share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, session = auth
    row = db.get(Conversation, conversation_id)
    if not row:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Conversation not found"})
    if row.project_id != project_id:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Conversation not found"})
    require_project_access(db, project_id, user, write=True, share_token=share_token)
    lease = check_lease(db, row, data.lease_token, auth, tab_id)
    db.delete(lease)
    db.commit()


@app.get("/api/v1/projects/{project_id}/conversations/{conversation_id}/history", response_model=list[HistoryEntry], tags=["conversations"])
def conversation_history(project_id: str, conversation_id: str, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(optional_session), db: Session = Depends(db_session)):
    user = auth[0] if auth else None
    row = db.get(Conversation, conversation_id)
    if not row or row.deleted_at:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Conversation not found"})
    if row.project_id != project_id:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Conversation not found"})
    _, access_role = require_project_access(db, row.project_id, user, share_token=share_token)
    if access_role == "reader" and not (user and user.role == "admin" and not share_token):
        raise HTTPException(403, detail={"code": "HISTORY_FORBIDDEN", "message": "Reader access does not include conversation history"})
    versions = db.scalars(select(ConversationVersion).where(ConversationVersion.conversation_id == row.id).order_by(ConversationVersion.version.desc())).all()
    return [HistoryEntry(version=item.version, status=item.status, data=item.data, author_user_id=item.author_user_id, author_label=item.author_label, created_at=item.created_at.isoformat()) for item in versions]


@app.post("/api/v1/projects/{project_id}/conversations/{conversation_id}/restore", response_model=ConversationOut, tags=["conversations"])
def restore_conversation(project_id: str, conversation_id: str, data: RestoreRequest, tab_id: str = Header(alias="X-Tab-ID"), share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, session = auth
    row = db.scalar(select(Conversation).where(Conversation.id == conversation_id).with_for_update())
    if not row or row.deleted_at or row.project_id != project_id:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Conversation not found"})
    require_project_access(db, project_id, user, write=True, share_token=share_token)
    lease = check_lease(db, row, data.lease_token, auth, tab_id)
    if row.version != data.expected_version:
        raise HTTPException(409, detail={"code": "VERSION_CONFLICT", "message": "Conversation version changed"})
    historical = db.scalar(select(ConversationVersion).where(ConversationVersion.conversation_id == row.id, ConversationVersion.version == data.version))
    if not historical:
        raise HTTPException(404, detail={"code": "VERSION_NOT_FOUND", "message": "History version not found"})
    if row.status != "draft":
        raise HTTPException(409, detail={"code": "DRAFT_REQUIRED", "message": "Move conversation to draft before restoring"})
    new_version = data.expected_version + 1
    now = datetime.now(timezone.utc)
    result = db.execute(update(Conversation).where(Conversation.id == row.id, Conversation.version == data.expected_version, ConversationLease.conversation_id == row.id, ConversationLease.token_hash == digest(data.lease_token), ConversationLease.session_id == session.id, ConversationLease.tab_id == tab_id, ConversationLease.expires_at > now).values(data=historical.data, status="draft", version=new_version, updated_at=now))
    if result.rowcount != 1:
        db.rollback()
        raise HTTPException(409, detail={"code": "VERSION_CONFLICT", "message": "Conversation or lease changed"})
    row.data, row.status, row.version, row.updated_at = historical.data, "draft", new_version, now
    lease.expires_at = now + timedelta(minutes=2)
    audit_version(db, row, user)
    db.commit()
    db.refresh(row)
    return conversation_out(row)


@app.delete("/api/v1/projects/{project_id}/conversations/{conversation_id}", status_code=204, tags=["conversations"])
def trash_conversation(project_id: str, conversation_id: str, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    require_project_access(db, project_id, user, write=True, share_token=share_token)
    row = db.scalar(select(Conversation).where(Conversation.id == conversation_id).with_for_update())
    if not row or row.project_id != project_id or row.deleted_at:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Conversation not found"})
    lease = db.scalar(select(ConversationLease).where(ConversationLease.conversation_id == row.id).with_for_update())
    if lease and lease.expires_at > datetime.now(timezone.utc):
        raise HTTPException(423, detail={"code": "LEASE_BUSY", "message": "Conversation is being edited"})
    row.deleted_at = datetime.now(timezone.utc)
    if lease:
        db.delete(lease)
    db.commit()


@app.post("/api/v1/projects/{project_id}/conversations/{conversation_id}/untrash", response_model=ConversationOut, tags=["conversations"])
def restore_trashed_conversation(project_id: str, conversation_id: str, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Project not found"})
    if project.deleted_at:
        if project_role(db, project, user) not in {"owner", "co_owner"}:
            raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Deleted project management requires owner or co-owner"})
    else:
        require_project_access(db, project_id, user, write=True, share_token=share_token)
    row = db.get(Conversation, conversation_id)
    if not row or row.project_id != project_id or not row.deleted_at:
        raise HTTPException(404, detail={"code": "CONVERSATION_NOT_FOUND", "message": "Trashed conversation not found"})
    row.deleted_at = None
    row.version += 1
    row.updated_at = datetime.now(timezone.utc)
    audit_version(db, row, user)
    db.commit()
    db.refresh(row)
    return conversation_out(row)


@app.delete("/api/v1/projects/{project_id}/conversations/{conversation_id}/permanent", status_code=204, tags=["conversations"])
def permanently_delete_conversation(project_id: str, conversation_id: str, confirm: bool = False, auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    project = db.get(Project, project_id)
    if not project:
        raise HTTPException(404, detail={"code": "PROJECT_NOT_FOUND", "message": "Project not found"})
    if project_role(db, project, user) not in {"owner", "co_owner"}:
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Only owners or co-owners can permanently delete conversations"})
    if not confirm:
        raise HTTPException(400, detail={"code": "CONFIRMATION_REQUIRED", "message": "Explicit confirmation is required"})
    row = db.get(Conversation, conversation_id)
    if not row or row.project_id != project_id or not row.deleted_at:
        raise HTTPException(404, detail={"code": "TRASHED_CONVERSATION_NOT_FOUND", "message": "Trashed conversation not found"})
    db.delete(row)
    db.commit()


def job_out(row: BackgroundJob) -> JobOut:
    report = dict(row.report or {})
    errors = report.get("errors", [])
    report["error_count"] = report.get("error_count", len(errors))
    report["errors"] = [public_import_error(error.get("row"), error.get("code")) for error in errors[:100]] if row.kind == "import" else errors[:100]
    error_code = row.error_code
    if row.kind == "import" and error_code not in {None, "ACCESS_REVOKED", "JOB_FAILED"}:
        error_code = "JOB_FAILED"
    elif row.kind == "export" and error_code not in {None, "ACCESS_REVOKED", "FORMAT_UNSUPPORTED", "JOB_FAILED"}:
        # Older workers stored exception text here. Never expose that legacy value.
        error_code = "JOB_FAILED"
    return JobOut(id=row.id, project_id=row.project_id, kind=row.kind, state=row.state, progress=row.progress, report=report, error_code=error_code, created_at=row.created_at.isoformat(), updated_at=row.updated_at.isoformat(), finished_at=row.finished_at.isoformat() if row.finished_at else None)


def require_job_access(db: Session, row: BackgroundJob, user: User | None, share_token: str | None = None, artifact: bool = False) -> None:
    if row.access_context == "share":
        share = resolve_share(db, row.project_id, share_token)
        if not share or share.id != row.share_id or (artifact and not share.allow_export):
            raise HTTPException(403, detail={"code": "SHARE_INVALID", "message": "Share access is no longer valid"})
    else:
        if not user or row.user_id != user.id:
            raise HTTPException(403, detail={"code": "JOB_FORBIDDEN", "message": "Job access denied"})
        source_session = db.get(UserSession, row.session_id) if row.session_id else None
        if not source_session or source_session.user_id != row.user_id or source_session.expires_at <= datetime.now(timezone.utc):
            raise HTTPException(403, detail={"code": "JOB_SESSION_ENDED", "message": "The session that submitted this job is no longer active"})
        require_project_access(db, row.project_id, user)


def job_directory() -> Path:
    path = Path(os.environ.get("CDF_JOB_DIR", "/data/jobs"))
    path.mkdir(parents=True, exist_ok=True)
    return path


def is_job_idempotency_conflict(exc: IntegrityError) -> bool:
    """Recognize only the unique key that makes job creation idempotent."""
    original = exc.orig
    diagnostic = getattr(original, "diag", None)
    if diagnostic is not None:
        return (
            getattr(diagnostic, "table_name", None) == "background_jobs"
            and getattr(diagnostic, "constraint_name", None)
            == "background_jobs_session_id_idempotency_key_key"
        )
    return str(original) == (
        "UNIQUE constraint failed: background_jobs.session_id, "
        "background_jobs.idempotency_key"
    )


def normalized_job_intent(kind: str, options: dict, upload_id: str | None) -> tuple:
    if kind == "import":
        return (kind, {}, upload_id)

    # These values describe the server's snapshot, not the client's request.
    request_options = {key: value for key, value in options.items()
                       if key not in {"project_name", "snapshot_created_at"}}
    fields = ExportJobOptions.model_fields
    known = {key: value for key, value in request_options.items() if key in fields}
    extra = {key: value for key, value in request_options.items() if key not in fields}
    normalized = ExportJobOptions.model_validate(known).model_dump(exclude_none=True)
    # The optional style used to be omitted when the client did not send it.
    # Keep that distinction for old rows while treating all other schema
    # defaults as their actual effective values.
    if "reasoning_style" not in known:
        normalized.pop("reasoning_style", None)
    for key in ("statuses", "conversation_ids"):
        if normalized.get(key) is not None:
            normalized[key] = sorted(set(normalized[key]))
    return (kind, normalized, extra, None)


def existing_job_matches_intent(row: BackgroundJob, intent: tuple) -> bool:
    return normalized_job_intent(row.kind, row.options or {}, (row.options or {}).get("upload_id")) == intent


def existing_job_receipt(db: Session, session_key: str, idempotency_key: str,
                         project_id: str, kind: str, intent: tuple) -> JobOut | None:
    row = db.scalar(select(BackgroundJob).where(
        BackgroundJob.session_id == session_key,
        BackgroundJob.idempotency_key == idempotency_key,
    ))
    if row is None:
        return None
    if row.project_id != project_id or row.kind != kind or not existing_job_matches_intent(row, intent):
        raise HTTPException(409, detail={"code": "IDEMPOTENCY_KEY_REUSED", "message": "Idempotency key was used for another job"})
    return job_out(row)


@app.post("/api/v1/projects/{project_id}/jobs", response_model=JobOut, status_code=202, tags=["jobs"])
def create_job(project_id: str, data: JobCreate, share_token: str | None = Header(default=None, alias="X-Share-Token"), csrf_header: str | None = Header(default=None, alias="X-CSRF-Token"), auth=Depends(optional_session), db: Session = Depends(db_session)):
    user, session = auth if auth else (None, None)
    if user and (not csrf_header or not secrets.compare_digest(digest(csrf_header), session.csrf_hash)):
        raise HTTPException(403, detail={"code": "CSRF_INVALID", "message": "CSRF token is missing or invalid"})
    if not user and (data.kind != "export" or not share_token):
        raise HTTPException(401, detail={"code": "AUTH_REQUIRED", "message": "Sign in to create this job"})
    project, role = require_project_access(db, project_id, user, write=data.kind == "import", share_token=share_token, export=data.kind == "export")
    share_context = resolve_share(db, project_id, share_token)
    if data.kind == "import" and (not user or not session):
        raise HTTPException(401, detail={"code": "AUTH_REQUIRED", "message": "Sign in to import data"})
    if data.kind == "export" and role not in {"owner", "co_owner", "editor", "reader"}:
        raise HTTPException(403, detail={"code": "PROJECT_FORBIDDEN", "message": "Export access denied"})
    session_key = session.id if session else f"share:{share_context.id}"
    options = data.options.model_dump(exclude_none=True)
    if "reasoning_style" not in data.options.model_fields_set:
        options.pop("reasoning_style", None)
    intent = normalized_job_intent(data.kind, options, data.upload_id)
    receipt = existing_job_receipt(db, session_key, data.idempotency_key, project_id, data.kind, intent)
    if receipt:
        return receipt
    if data.kind == "export":
        output_format = options.get("format", "jsonl")
        dataset_type = options.get("dataset_type", "sft")
        try:
            validate_export_format(output_format, dataset_type)
        except ValueError:
            raise HTTPException(422, detail={"code": "FORMAT_UNSUPPORTED", "message": "This format and dataset type combination is unsupported"})
        options["format"] = output_format
        options["dataset_type"] = dataset_type
        options["project_name"] = project.name
        for key in ("split_files", "include_reasoning", "strip_prior_thinking", "include_system"):
            if key in options and not isinstance(options[key], bool):
                raise HTTPException(422, detail={"code": "JOB_OPTIONS_INVALID", "message": f"{key} must be a boolean"})
        repo_id_pattern = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)?$")
        for key in ("target_model_id", "target_model_hf_id"):
            if key in options and (not isinstance(options[key], str) or len(options[key]) > 256 or not repo_id_pattern.fullmatch(options[key])):
                raise HTTPException(422, detail={"code": "JOB_OPTIONS_INVALID", "message": f"{key} must be a valid model repository identifier"})
        template_families = {"chatml", "kimi-chatml", "llama3", "llama4", "gemma", "mistral-tekken", "deepseek", "harmony", "glm", "granite", "phi4", "phi4-mini"}
        if "template_family" in options and options["template_family"] not in template_families:
            raise HTTPException(422, detail={"code": "JOB_OPTIONS_INVALID", "message": "template_family is unsupported"})
        if "reasoning_style" in options and options["reasoning_style"] not in {"inline", "harmony"}:
            raise HTTPException(422, detail={"code": "JOB_OPTIONS_INVALID", "message": "reasoning_style must be inline or harmony"})
        if "think_delimiters" in options and (not isinstance(options["think_delimiters"], list) or len(options["think_delimiters"]) != 2 or any(not isinstance(value, str) or len(value) > 32 for value in options["think_delimiters"])):
            raise HTTPException(422, detail={"code": "JOB_OPTIONS_INVALID", "message": "think_delimiters must contain two strings of at most 32 characters"})
        if "max_length" in options and (not isinstance(options["max_length"], int) or isinstance(options["max_length"], bool) or not 128 <= options["max_length"] <= 32768):
            raise HTTPException(422, detail={"code": "JOB_OPTIONS_INVALID", "message": "max_length must be an integer from 128 to 32768"})
        statuses = options.get("statuses", ["ready"])
        valid_statuses = {"draft", "review", "ready"}
        if not isinstance(statuses, list) or any(item not in valid_statuses for item in statuses):
            raise HTTPException(422, detail={"code": "JOB_OPTIONS_INVALID", "message": "Export statuses are invalid"})
        requested_ids = options.get("conversation_ids")
        if requested_ids is not None and (not isinstance(requested_ids, list) or len(requested_ids) > 10000 or any(not isinstance(item, str) or len(item) > 36 for item in requested_ids)):
            raise HTTPException(422, detail={"code": "JOB_OPTIONS_INVALID", "message": "conversation_ids must be a list of at most 10000 identifiers"})
        canonical_type = "preference" if dataset_type == "dpo" else dataset_type
        query = select(Conversation).where(Conversation.project_id == project_id, Conversation.deleted_at.is_(None), Conversation.status.in_(statuses), func.coalesce(Conversation.data["type"].as_string(), "sft") == canonical_type).order_by(Conversation.id)
        if requested_ids is not None:
            query = query.where(Conversation.id.in_(requested_ids))
        options["snapshot_created_at"] = datetime.now(timezone.utc).isoformat()
    else:
        if not data.upload_id:
            raise HTTPException(422, detail={"code": "UPLOAD_REQUIRED", "message": "Import requires an accepted upload"})
        # Serialize acceptance with TTL cleanup. Cleanup changes expired rows
        # to "deleting" under the same row lock before unlinking their files.
        upload = db.scalar(select(JobUpload).where(JobUpload.id == data.upload_id).with_for_update())
        # Another matching request may have committed while this one waited on
        # the upload row lock. Resolve its idempotency key before checking the
        # now-accepted upload state.
        receipt = existing_job_receipt(db, session_key, data.idempotency_key, project_id, data.kind, intent)
        if receipt:
            return receipt
        if not upload or upload.project_id != project_id or upload.user_id != user.id or upload.session_id != session.id or upload.state != "staged":
            raise HTTPException(404, detail={"code": "UPLOAD_NOT_FOUND", "message": "Staged upload not found"})
        if Path(upload.filename).suffix.lower() not in {".jsonl", ".ndjson"}:
            raise HTTPException(422, detail={"code": "FORMAT_UNSUPPORTED", "message": "Server import currently supports JSONL only"})
    row = BackgroundJob(project_id=project_id, user_id=user.id if user else (share_context.created_by if share_context else None), session_id=session_key, access_context="share" if share_context else "member", share_id=share_context.id if share_context else None, kind=data.kind, state="queued", progress=0, options=options, report={"error_count": 0, "errors": []}, idempotency_key=data.idempotency_key)
    db.add(row)
    try:
        db.flush()
        if data.kind == "export":
            canonical_type = "preference" if options["dataset_type"] == "dpo" else options["dataset_type"]
            snapshot_select = select(
                literal(row.id),
                func.row_number().over(order_by=Conversation.id) - 1,
                Conversation.id,
                Conversation.version,
                Conversation.status,
                Conversation.data,
            ).where(Conversation.project_id == project_id, Conversation.deleted_at.is_(None), Conversation.status.in_(statuses), func.coalesce(Conversation.data["type"].as_string(), "sft") == canonical_type)
            if requested_ids is not None:
                snapshot_select = snapshot_select.where(Conversation.id.in_(requested_ids))
            db.execute(insert(JobSnapshotItem).from_select(["job_id", "ordinal", "conversation_id", "conversation_version", "status", "data"], snapshot_select))
        else:
            upload.state = "accepted"
            row.options = {**options, "upload_id": upload.id, "upload_path": upload.path, "upload_name": upload.filename}
        db.commit()
    except IntegrityError as exc:
        if not is_job_idempotency_conflict(exc):
            db.rollback()
            raise
        # Concurrent retries can both pass the initial lookup. Let the unique
        # constraint pick a winner, then return that persisted job to the loser.
        db.rollback()
        receipt = existing_job_receipt(db, session_key, data.idempotency_key, project_id, data.kind, intent)
        if receipt:
            return receipt
        raise
    db.refresh(row)
    return job_out(row)


@app.get("/api/v1/jobs/{job_id}", response_model=JobOut, tags=["jobs"])
def get_job(job_id: str, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(optional_session), db: Session = Depends(db_session)):
    user = auth[0] if auth else None
    row = db.get(BackgroundJob, job_id)
    if not row:
        raise HTTPException(404, detail={"code": "JOB_NOT_FOUND", "message": "Job not found"})
    require_job_access(db, row, user, share_token)
    return job_out(row)


@app.post("/api/v1/jobs/{job_id}/cancel", response_model=JobOut, tags=["jobs"])
def cancel_job(job_id: str, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, _ = auth
    # Serialize cancellation with import row commits so a row is either fully
    # committed before cancellation or the worker observes the cancelled state.
    row = db.scalar(select(BackgroundJob).where(BackgroundJob.id == job_id).with_for_update())
    if not row:
        raise HTTPException(404, detail={"code": "JOB_NOT_FOUND", "message": "Job not found"})
    require_job_access(db, row, user, share_token)
    if row.state in {"queued", "running"}:
        row.state = "cancelled"
        row.updated_at = datetime.now(timezone.utc)
        db.commit()
    return job_out(row)


@app.get("/api/v1/jobs/{job_id}/artifact", tags=["jobs"])
def download_job_artifact(job_id: str, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(optional_session), db: Session = Depends(db_session)):
    from fastapi.responses import FileResponse
    user = auth[0] if auth else None
    row = db.get(BackgroundJob, job_id)
    if not row:
        raise HTTPException(404, detail={"code": "JOB_NOT_FOUND", "message": "Job not found"})
    require_job_access(db, row, user, share_token, artifact=True)
    if row.state != "succeeded" or not row.artifact_path or not Path(row.artifact_path).is_file():
        raise HTTPException(404, detail={"code": "ARTIFACT_UNAVAILABLE", "message": "Artifact is unavailable"})
    if row.finished_at and row.finished_at < datetime.now(timezone.utc) - timedelta(hours=24):
        Path(row.artifact_path).unlink(missing_ok=True)
        row.artifact_path = None
        db.commit()
        raise HTTPException(404, detail={"code": "ARTIFACT_EXPIRED", "message": "Artifact expired"})
    return FileResponse(row.artifact_path, filename=f"{job_id}{Path(row.artifact_path).suffix}")


@app.post("/api/v1/projects/{project_id}/uploads", response_model=UploadOut, status_code=201, tags=["jobs"])
async def stage_upload(project_id: str, file: UploadFile = File(...), auth=Depends(require_csrf), db: Session = Depends(db_session)):
    user, session = auth
    require_project_access(db, project_id, user, write=True)
    filename = Path(file.filename or "upload.data").name[:255]
    max_bytes = int(os.environ.get("CDF_MAX_UPLOAD_BYTES", str(512 * 1024 * 1024)))
    upload_id = secrets.token_hex(16)
    path = job_directory() / f"upload-{upload_id}.part"
    size = 0
    try:
        with path.open("wb") as output:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > max_bytes:
                    raise HTTPException(413, detail={"code": "UPLOAD_TOO_LARGE", "message": "Upload exceeds configured limit"})
                output.write(chunk)
        row = JobUpload(id=upload_id, project_id=project_id, user_id=user.id, session_id=session.id, path=str(path), filename=filename, size_bytes=size, state="staged")
        db.add(row)
        db.commit()
        return UploadOut(id=row.id, filename=row.filename, size_bytes=row.size_bytes, state=row.state)
    except Exception:
        path.unlink(missing_ok=True)
        raise
    finally:
        await file.close()


@app.get("/api/v1/jobs/{job_id}/report", response_model=JobReportPage, tags=["jobs"])
def get_job_report(job_id: str, cursor: int = 0, limit: int = 50, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(optional_session), db: Session = Depends(db_session)):
    user = auth[0] if auth else None
    row = db.get(BackgroundJob, job_id)
    if not row:
        raise HTTPException(404, detail={"code": "JOB_NOT_FOUND", "message": "Job not found"})
    require_job_access(db, row, user, share_token)
    cursor = max(0, cursor)
    limit = max(1, min(limit, 100))
    error_count = db.query(JobReportError).filter(JobReportError.job_id == row.id).count()
    page = db.scalars(select(JobReportError).where(JobReportError.job_id == row.id).order_by(JobReportError.row_number).offset(cursor).limit(limit)).all()
    errors = [public_import_error(item.row_number, item.code) if row.kind == "import" else {"row": item.row_number, "code": item.code, "message": item.message} for item in page]
    next_cursor = cursor + len(page) if cursor + len(page) < error_count else None
    return JobReportPage(error_count=error_count, errors=errors, next_cursor=next_cursor)


@app.get("/api/v1/jobs/{job_id}/report/download", tags=["jobs"])
def download_job_report(job_id: str, share_token: str | None = Header(default=None, alias="X-Share-Token"), auth=Depends(optional_session), db: Session = Depends(db_session)):
    user = auth[0] if auth else None
    row = db.get(BackgroundJob, job_id)
    if not row:
        raise HTTPException(404, detail={"code": "JOB_NOT_FOUND", "message": "Job not found"})
    require_job_access(db, row, user, share_token)
    actor_id = user.id if user else None

    def report_stream():
        offset = 0
        first = True
        yield '{'
        while True:
            with SessionLocal() as stream_db:
                current_job = stream_db.get(BackgroundJob, job_id)
                if not current_job:
                    raise HTTPException(404, detail={"code": "JOB_NOT_FOUND", "message": "Job not found"})
                actor = stream_db.get(User, actor_id) if actor_id else None
                require_job_access(stream_db, current_job, actor, share_token)
                count = stream_db.query(JobReportError).filter(JobReportError.job_id == job_id).count()
                batch = stream_db.scalars(select(JobReportError).where(JobReportError.job_id == job_id).order_by(JobReportError.row_number).offset(offset).limit(500)).all()
                serialized = [public_import_error(item.row_number, item.code) if current_job.kind == "import" else {"row": item.row_number, "code": item.code, "message": item.message} for item in batch]
            if first:
                imported = (current_job.report or {}).get("imported")
                summary = (f'"imported":{int(imported)},' if isinstance(imported, int) and imported >= 0 else "")
                yield summary + '"error_count":' + str(count) + ',"errors":['
                first = False
            for item in serialized:
                if offset:
                    yield ","
                yield json.dumps(item, ensure_ascii=False, separators=(",", ":"))
                offset += 1
            if offset >= count or not serialized:
                break
        if first:
            current_job = None
            with SessionLocal() as stream_db:
                current_job = stream_db.get(BackgroundJob, job_id)
                imported = (current_job.report or {}).get("imported") if current_job else None
            summary = (f'"imported":{int(imported)},' if isinstance(imported, int) and imported >= 0 else "")
            yield summary + '"error_count":0,"errors":['
        yield "]}"

    return StreamingResponse(report_stream(), media_type="application/json", headers={"Content-Disposition": f'attachment; filename="{job_id}-report.json"'})

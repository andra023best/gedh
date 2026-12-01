"""Реєстрація, підтвердження e-mail, вхід, оновлення сесії (UC-01, UC-02 AC1, UC-03; FR-01, FR-02, FR-05)."""

import json
import re
import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, Request, Response, UploadFile
from pydantic import BaseModel
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.api import files, organizations
from app.api.serializers import user_brief
from app.core import antibot, audit, consent, device, mail, nickname, notifier, ratelimit, security
from app.core.config import get_settings
from app.core.deps import get_db, request_id
from app.core.errors import ApiError
from app.core.proxy_guard import client_ip
from app.models.enums import (
    AccountStatus,
    AccountType,
    AuditAction,
    AuditResult,
    ConsentAction,
    Priority,
    ReviewStatus,
    Role,
)
from app.models.identity import ConsentRecord, RegistrationRequest, User
from app.models.identity import Session as UserSession
from app.models.technical import ActionToken, StoredFile

router = APIRouter(prefix="/auth", tags=["auth"])

EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$")
ISO3_RE = re.compile(r"^[A-Z]{3}$")
VERIFY_TTL = timedelta(hours=24)
CLARIFY_TTL = timedelta(days=7)
REFRESH_COOKIE = "gedh_refresh"
CSRF_COOKIE = "gedh_csrf"
ACCEPTED = {"message": "Якщо дані коректні, на вказану адресу надіслано лист. Перевірте пошту."}


def now() -> datetime:
    return datetime.now(UTC)


def find_user_by_email(db: Session, email: str) -> User | None:
    return db.scalars(select(User).where(func.lower(User.email) == email.lower())).first()


def issue_token(db: Session, user: User, kind: str, ttl: timedelta, payload: str | None = None) -> str:
    token = security.new_token()
    db.add(
        ActionToken(
            user_id=user.id,
            kind=kind,
            token_hash=security.token_hash(token),
            payload=payload,
            expires_at=now() + ttl,
        )
    )
    return token


def take_token(db: Session, token: str, kind: str, *, consume: bool = True) -> ActionToken:
    row = db.scalars(
        select(ActionToken).where(
            ActionToken.token_hash == security.token_hash(token), ActionToken.kind == kind
        )
    ).first()
    if row is None or row.used_at is not None:
        raise ApiError(400, "TOKEN_INVALID")
    if row.expires_at <= now():
        raise ApiError(410, "TOKEN_EXPIRED")
    if consume:
        row.used_at = now()
    return row


def verification_mail(user: User, token: str) -> mail.Mail:
    return mail.Mail(
        to=user.email,
        subject="GEDH: підтвердіть e-mail",
        text=f"Вітаємо, {user.display_name}!\n\n"
        "Щоб завершити реєстрацію, перейдіть за посиланням (дійсне 24 год):\n"
        f"{mail.link('/verify-email', token)}\n\n"
        "Якщо ви не реєструвалися на GEDH, просто проігноруйте лист.",
    )


# ---------------------------------------------------------------------------- згода
@router.get("/consent")
def get_consent() -> dict:
    return {
        "text_version": consent.CURRENT_VERSION,
        "text": consent.current_text(),
        "text_en": consent.current_text_en(),
        "published_at": consent.PUBLISHED_AT.isoformat(),
    }


# ---------------------------------------------------------------------------- реєстрація
def send_public(db: Session, m: mail.Mail) -> None:
    """Лист людині, яка не ввійшла: з лімітом на адресу й на добу (S-59), щоб боти не вичерпали квоту."""
    if antibot.take(m.to):
        mail.send(m)
    elif not antibot.quota_left():
        alert_mail_quota(db)


def alert_mail_quota(db: Session) -> None:
    ref = now().date().isoformat()
    admins = db.scalars(select(User).where(User.role == Role.ADMIN, User.status == AccountStatus.ACTIVE))
    notifier.notify(
        db,
        [u for u in admins if not notifier.already_sent(db, u.id, "MAIL_QUOTA", ref)],
        "GEDH: вичерпано добову квоту листів реєстрації",
        "Реєстрацію призупинено до завтра (UTC). Можлива масова реєстрація ботами.",
        link="/admin/users",
        kind="MAIL_QUOTA",
        ref=ref,
        priority=Priority.CRITICAL,
    )


@router.post("/register", status_code=202)
async def register(
    request: Request,
    nick: Annotated[str, Form(alias="nickname", max_length=60)],
    email: Annotated[str, Form(max_length=254)],
    password: Annotated[str, Form(max_length=128)],
    country_code: Annotated[str, Form()],
    account_type: Annotated[AccountType, Form()],
    consent_accepted: Annotated[bool, Form()],
    consent_text_version: Annotated[str, Form()],
    full_name: Annotated[str | None, Form(max_length=200)] = None,
    purpose: Annotated[str | None, Form(max_length=2000)] = None,
    organization_id: Annotated[uuid.UUID | None, Form()] = None,
    organization_name: Annotated[str | None, Form(max_length=200)] = None,
    position: Annotated[str | None, Form(max_length=200)] = None,
    verification_document: Annotated[UploadFile | None, File()] = None,
    website: Annotated[str, Form(max_length=200)] = "",  # пастка для ботів: людина цього поля не бачить
    db: Session = Depends(get_db),
) -> dict:
    """UC-01 (S-59): особистий запис — без адміністратора; заявка організації розглядається окремо.

    До підтвердження e-mail нічого не пишеться в журнал і немає запису згоди: її версія, час і IP чекають
    у токені.
    Непідтверджену реєстрацію стирає щоденна задача (через 24 год).
    """
    ratelimit.check(request, "register")
    ratelimit.check(request, "register_day")
    if not consent_accepted:
        raise ApiError(400, "CONSENT_REQUIRED")  # UC-01 EX2
    if consent_text_version != consent.CURRENT_VERSION:
        raise ApiError(400, "CONSENT_VERSION_OUTDATED", current_version=consent.CURRENT_VERSION)
    email = email.strip()
    if not EMAIL_RE.match(email):
        raise ApiError(422, "INVALID_EMAIL")
    if antibot.is_disposable(email):
        raise ApiError(422, "EMAIL_DISPOSABLE")
    if not ISO3_RE.match(country_code):
        raise ApiError(422, "INVALID_COUNTRY_CODE")
    if problems := security.password_problems(password):
        raise ApiError(422, "WEAK_PASSWORD", problems=problems)
    if website:
        return ACCEPTED  # бот: та сама відповідь, але нічого не створено

    member = account_type == AccountType.ORGANIZATION_MEMBER
    document = await files.read_document(verification_document) if member and verification_document else None
    organization = (
        organizations.validate(
            db, email, full_name, organization_id, organization_name, purpose, document is not None
        )
        if member
        else None
    )
    if not antibot.quota_left():
        alert_mail_quota(db)
        raise ApiError(503, "REGISTRATION_PAUSED")

    nick = nickname.check(db, nick)
    existing = find_user_by_email(db, email)
    if existing is not None:  # UC-01 EX1: не розкриваємо, що адреса зайнята
        send_public(
            db,
            mail.Mail(
                to=existing.email,
                subject="GEDH: спроба повторної реєстрації",
                text="Хтось спробував зареєструватися на GEDH з вашою адресою. Якщо це ви й забули пароль, "
                "скористайтеся відновленням пароля на сторінці входу. Якщо ні — просто проігноруйте лист.",
            ),
        )
        return ACCEPTED

    user = User(
        nickname=nick,
        full_name=(full_name or "").strip() or None,
        email=email,
        password_hash=security.hash_password(password),
        country_code=country_code,
        role=Role.ANALYST,
        status=AccountStatus.PENDING_EMAIL,
    )
    db.add(user)
    db.flush()
    if member:
        organizations.save(
            db,
            user,
            organization,
            organization_name,
            position,
            purpose or "",
            document,
            delete_after=now() + VERIFY_TTL,
        )
    given = {"version": consent.CURRENT_VERSION, "at": now().isoformat(), "ip": client_ip(request)}
    token = issue_token(db, user, "VERIFY_EMAIL", VERIFY_TTL, payload=json.dumps(given))
    db.commit()
    send_public(db, verification_mail(user, token))
    return ACCEPTED


class TokenBody(BaseModel):
    token: str


@router.post("/verify-email")
def verify_email(body: TokenBody, request: Request, db: Session = Depends(get_db)) -> dict:
    """Пошту підтверджено — запис одразу чинний (S-59); заявка організації йде в чергу адміністратора."""
    row = take_token(db, body.token, "VERIFY_EMAIL")
    user = db.get(User, row.user_id)
    rr = db.scalar(select(RegistrationRequest).where(RegistrationRequest.user_id == user.id))
    activated = user.status == AccountStatus.PENDING_EMAIL
    if activated:
        user.status = AccountStatus.ACTIVE
        given = json.loads(row.payload) if row.payload else {}
        row.payload = None
        if given:  # DG-10: доказ згоди — час і IP, коли людина її дала
            db.add(
                ConsentRecord(
                    user_id=user.id,
                    text_version=given["version"],
                    action=ConsentAction.GIVEN,
                    ip_address=given["ip"],
                    recorded_at=datetime.fromisoformat(given["at"]),
                )
            )
            audit.append(
                db,
                action=AuditAction.CONSENT_CHANGE,
                object_type="user",
                object_id=user.id,
                request_id=request_id(request),
                actor_id=user.id,
                details={"consent": "GIVEN", "text_version": given["version"]},
            )
        if rr is not None and rr.verification_document_ref:  # тепер документ чекає рішення адміністратора
            doc = db.get(StoredFile, uuid.UUID(rr.verification_document_ref))
            if doc is not None:
                doc.delete_after = None
    db.commit()
    if activated and rr is not None:
        organizations.announce(db, user, rr)
        return {
            "message": "E-mail підтверджено. Можна входити: відкриті дані вже доступні, "
            "заявку організації розгляне адміністратор."
        }
    return {"message": "E-mail підтверджено. Можна входити."}


class EmailBody(BaseModel):
    email: str


@router.post("/resend-verification", status_code=202)
def resend_verification(body: EmailBody, request: Request, db: Session = Depends(get_db)) -> dict:
    ratelimit.check(request, "mail")
    user = find_user_by_email(db, body.email.strip())
    if user is not None and user.status == AccountStatus.PENDING_EMAIL:
        given = db.scalar(  # згода, дана у формі, переходить у новий токен
            select(ActionToken.payload)
            .where(ActionToken.user_id == user.id, ActionToken.kind == "VERIFY_EMAIL")
            .order_by(ActionToken.created_at.desc())
            .limit(1)
        )
        token = issue_token(db, user, "VERIFY_EMAIL", VERIFY_TTL, payload=given)
        db.commit()
        send_public(db, verification_mail(user, token))
    return ACCEPTED


# ---------------------------------------------------------------------------- відновлення пароля (FR-35)
RESET_TTL = timedelta(hours=1)  # FR-35: посилання дійсне 1 год


@router.post("/password-reset/request", status_code=202)
def password_reset_request(body: EmailBody, request: Request, db: Session = Depends(get_db)) -> dict:
    """Однакова відповідь для будь-якого e-mail — не розкриваємо, чи є обліковий запис (як UC-03 EX1)."""
    ratelimit.check(request, "mail")
    user = find_user_by_email(db, body.email.strip())
    if user is not None and user.status == AccountStatus.ACTIVE:
        token = issue_token(db, user, "RESET_PASSWORD", RESET_TTL)
        db.commit()
        send_public(
            db,
            mail.Mail(
                to=user.email,
                subject="GEDH: відновлення пароля",
                text="Хтось (можливо, ви) попросив відновити пароль до GEDH.\n\n"
                "Щоб задати новий пароль, перейдіть за посиланням (дійсне 1 год, одноразове):\n"
                f"{mail.link('/reset-password', token)}\n\n"
                "Якщо ви цього не робили, просто проігноруйте лист — пароль не зміниться.",
            ),
        )
    return ACCEPTED


class PasswordResetIn(BaseModel):
    token: str
    password: str


@router.post("/password-reset/confirm")
def password_reset_confirm(body: PasswordResetIn, request: Request, db: Session = Depends(get_db)) -> dict:
    """Новий пароль за одноразовим токеном; усі сесії відкликаються (вийти на всіх пристроях)."""
    ratelimit.check(request, "mail")
    if problems := security.password_problems(body.password):
        raise ApiError(422, "WEAK_PASSWORD", problems=problems)
    row = take_token(db, body.token, "RESET_PASSWORD")
    user = db.get(User, row.user_id)
    if user is None or user.status != AccountStatus.ACTIVE:
        raise ApiError(400, "TOKEN_INVALID")
    user.password_hash = security.hash_password(body.password)
    user.failed_login_count, user.locked_until = 0, None
    t = now()
    revoked = (
        db.execute(
            update(UserSession)
            .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
            .values(revoked_at=t)
        ).rowcount
        or 0
    )
    audit.append(
        db,
        action=AuditAction.CONFIG_CHANGE,
        object_type="user",
        object_id=user.id,
        request_id=request_id(request),
        actor_id=user.id,
        actor_role=user.role,
        details={"change": "PASSWORD_RESET", "sessions_revoked": revoked},
    )
    db.commit()
    return {"message": "Пароль змінено. Увійдіть з новим паролем."}


# ---------------------------------------------------------------------------- уточнення заявки (UC-02 AC1)
@router.get("/registration-clarification/{token}")
def get_clarification(token: str, db: Session = Depends(get_db)) -> dict:
    row = take_token(db, token, "REGISTRATION_CLARIFY", consume=False)
    rr = db.scalars(select(RegistrationRequest).where(RegistrationRequest.user_id == row.user_id)).one()
    return {"note": rr.clarification_note or "", "expires_at": row.expires_at.isoformat()}


@router.post("/registration-clarification/{token}")
async def answer_clarification(
    token: str,
    answer: Annotated[str, Form(min_length=1, max_length=2000)],
    verification_document: Annotated[UploadFile | None, File()] = None,
    db: Session = Depends(get_db),
) -> dict:
    row = take_token(db, token, "REGISTRATION_CLARIFY")
    rr = db.scalars(select(RegistrationRequest).where(RegistrationRequest.user_id == row.user_id)).one()
    if rr.status != ReviewStatus.NEEDS_CLARIFICATION:
        raise ApiError(409, "INVALID_STATE", status=rr.status.value)
    if verification_document is not None:
        document = await files.read_document(verification_document)
        rr.verification_document_ref = str(
            files.store(db, document, owner_id=rr.user_id, purpose="VERIFICATION_DOCUMENT")
        )
    rr.clarification_answer = answer
    rr.status = ReviewStatus.PENDING
    db.commit()
    return {"message": "Відповідь передано адміністратору."}


# ---------------------------------------------------------------------------- вхід і сесії
class LoginBody(BaseModel):
    email: str
    password: str
    device: str | None = None  # назва пристрою для списку входів (S-57)


def open_session(
    db: Session, user: User, response: Response, device: str | None, started_at: datetime | None = None
) -> dict:
    refresh = security.new_token()
    s = UserSession(
        user_id=user.id,
        refresh_token_hash=security.token_hash(refresh),
        expires_at=now() + security.REFRESH_TTL,
        device=device,
        started_at=started_at or now(),
    )
    db.add(s)
    db.flush()
    secure = get_settings().cookie_secure
    max_age = int(security.REFRESH_TTL.total_seconds())
    response.set_cookie(
        REFRESH_COOKIE,
        refresh,
        max_age=max_age,
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/api/auth",
    )
    response.set_cookie(
        CSRF_COOKIE,
        security.new_token(),
        max_age=max_age,
        httponly=False,
        secure=secure,
        samesite="lax",
        path="/",
    )
    accepted = db.scalars(
        select(ConsentRecord.text_version)
        .where(ConsentRecord.user_id == user.id, ConsentRecord.action == ConsentAction.GIVEN)
        .order_by(ConsentRecord.recorded_at.desc())
    ).first()
    return {
        "access_token": security.create_access_token(user.id, user.role.value, s.id),
        "token_type": "bearer",
        "expires_in": int(security.ACCESS_TTL.total_seconds()),
        "user": user_brief(db, user),
        "consent_update_required": accepted != consent.CURRENT_VERSION,  # UC-03 AC2
    }


@router.post("/login")
def login(body: LoginBody, request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    ratelimit.check(request, "login")
    rid = request_id(request)
    user = find_user_by_email(db, body.email.strip())
    t = now()
    if user is not None and user.locked_until and user.locked_until > t:
        raise ApiError(423, "ACCOUNT_LOCKED", retry_after=int((user.locked_until - t).total_seconds()) + 1)
    ok = security.verify_password(user.password_hash if user else None, body.password)
    if not ok:  # UC-03 EX1: однакова відповідь для невідомого e-mail і невірного пароля
        if user is not None:
            user.failed_login_count += 1
            if user.failed_login_count >= security.LOCK_AFTER_FAILURES:
                user.locked_until = t + security.LOCK_DURATION
                user.failed_login_count = 0
        audit.append(
            db,
            action=AuditAction.LOGIN_FAILED,
            result=AuditResult.DENIED,
            object_type="user",
            object_id=user.id if user else "unknown",
            request_id=rid,
            actor_id=user.id if user else None,
        )
        db.commit()
        raise ApiError(401, "INVALID_CREDENTIALS")
    if user.status != AccountStatus.ACTIVE:  # UC-03 EX2 — лише після правильного пароля
        raise ApiError(403, "ACCOUNT_NOT_ACTIVE", status=user.status.value)
    user.failed_login_count = 0
    user.locked_until = None
    result = open_session(db, user, response, device.label(body.device, request.headers.get("user-agent")))
    audit.append(
        db,
        action=AuditAction.LOGIN,
        object_type="user",
        object_id=user.id,
        request_id=rid,
        actor_id=user.id,
        actor_role=user.role,
        on_behalf_of_id=user.organization_id,
    )
    db.commit()
    return result


def check_csrf(request: Request) -> None:
    cookie = request.cookies.get(CSRF_COOKIE)
    header = request.headers.get("x-csrf-token")
    if not cookie or not header or cookie != header:
        raise ApiError(403, "CSRF_FAILED")
    origin = request.headers.get("origin")
    if origin and origin.rstrip("/") != get_settings().frontend_base_url.rstrip("/"):
        raise ApiError(403, "CSRF_FAILED")


def session_from_cookie(db: Session, request: Request) -> UserSession | None:
    token = request.cookies.get(REFRESH_COOKIE)
    if not token:
        return None
    return db.scalars(
        select(UserSession).where(UserSession.refresh_token_hash == security.token_hash(token))
    ).first()


@router.post("/refresh")
def refresh(request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    check_csrf(request)
    s = session_from_cookie(db, request)
    if s is None or s.expires_at <= now():
        raise ApiError(401, "SESSION_EXPIRED")
    if s.revoked_at is not None:
        raise ApiError(401, "SESSION_REVOKED")
    user = db.get(User, s.user_id)
    if user.status != AccountStatus.ACTIVE:
        raise ApiError(401, "ACCOUNT_NOT_ACTIVE", status=user.status.value)
    s.revoked_at = now()  # ротація: старий токен оновлення більше не діє
    result = open_session(
        db, user, response, s.device, s.started_at
    )  # той самий пристрій і час першого входу
    db.commit()
    return result


@router.post("/logout", status_code=204)
def logout(request: Request, db: Session = Depends(get_db)) -> Response:
    check_csrf(request)
    s = session_from_cookie(db, request)
    if s is not None and s.revoked_at is None:
        s.revoked_at = now()
        db.commit()
    response = Response(status_code=204)
    response.delete_cookie(REFRESH_COOKIE, path="/api/auth")
    response.delete_cookie(CSRF_COOKIE, path="/")
    return response


def new_clarification_token(db: Session, user: User) -> str:
    return issue_token(db, user, "REGISTRATION_CLARIFY", CLARIFY_TTL)

"""Безпека власного облікового запису й етапи персональних даних (UC-21; FR-34, FR-42; DG-24; S-56).

- Пароль і e-mail змінюються лише з поточним паролем. Неправильний пароль рахується як невдалий вхід: п'ять
  поспіль блокують обліковий запис на 15 хв (NFR-14), тож відкритою сесією пароль не підберуть.
- Новий e-mail діє лише після посилання з листа на нього; на старий іде попередження. Відповідь однакова, чи
  адреса вільна, чи зайнята (як у реєстрації) — чужих адрес сторінка не видає.
- У журнал аудиту — лише факт зміни, без самих адрес (табл. 3.26, прим. 1).
"""

import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.api.auth import EMAIL_RE, TokenBody, find_user_by_email, take_token
from app.core import audit, mail, ratelimit, security
from app.core.deps import current_user, get_db, request_id
from app.core.errors import ApiError
from app.core.notifier import notify
from app.models.audit import AuditEvent
from app.models.enums import AccountStatus, AuditAction, AuditResult, Priority, Role
from app.models.exchange import AccessGrant, AccessRequest, DataExport
from app.models.identity import ConsentRecord, Organization, RegistrationRequest, User
from app.models.identity import Session as UserSession
from app.models.technical import ActionToken, Notification, StoredFile

router = APIRouter(tags=["me"])
EMAIL_TTL = timedelta(hours=24)
ACCEPTED = {"message": "Якщо адреса підходить, на неї надіслано лист із посиланням. Воно діє 24 години."}


def now() -> datetime:
    return datetime.now(UTC)


def check_password(db: Session, request: Request, user: User, password: str) -> None:
    """Поточний пароль; помилка рахується як невдалий вхід (NFR-14) і записується в журнал."""
    ratelimit.check(request, "login")
    t = now()
    if user.locked_until and user.locked_until > t:
        raise ApiError(423, "ACCOUNT_LOCKED", retry_after=int((user.locked_until - t).total_seconds()) + 1)
    if security.verify_password(user.password_hash, password):
        user.failed_login_count = 0
        return
    user.failed_login_count += 1
    if user.failed_login_count >= security.LOCK_AFTER_FAILURES:
        user.locked_until, user.failed_login_count = t + security.LOCK_DURATION, 0
    audit.append(
        db,
        action=AuditAction.LOGIN_FAILED,
        result=AuditResult.DENIED,
        object_type="user",
        object_id=user.id,
        request_id=request_id(request),
        actor_id=user.id,
        actor_role=user.role,
        details={"where": "ACCOUNT"},
    )
    db.commit()
    request.state.denial_audited = True
    raise ApiError(403, "PASSWORD_INCORRECT")


def log_account(db: Session, request: Request, user: User, change: str, **details) -> None:
    audit.append(
        db,
        action=AuditAction.CONFIG_CHANGE,
        object_type="user",
        object_id=user.id,
        request_id=request_id(request),
        actor_id=user.id,
        actor_role=user.role,
        on_behalf_of_id=user.organization_id,
        details={"change": change, **details},
    )


def revoke_sessions(db: Session, user: User, keep: uuid.UUID | None) -> int:
    q = update(UserSession).where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
    if keep:
        q = q.where(UserSession.id != keep)
    return db.execute(q.values(revoked_at=now())).rowcount or 0


# ---------------------------------------------------------------------------- пароль
class PasswordChange(BaseModel):
    current_password: str
    new_password: str


@router.post("/me/password")
def change_password(
    body: PasswordChange, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> dict:
    """Новий пароль; усі інші входи завершуються, поточний лишається."""
    check_password(db, request, user, body.current_password)
    if problems := security.password_problems(body.new_password):
        raise ApiError(422, "WEAK_PASSWORD", problems=problems)
    if body.new_password == body.current_password:
        raise ApiError(422, "PASSWORD_SAME")
    user.password_hash = security.hash_password(body.new_password)
    revoked = revoke_sessions(db, user, request.state.session_id)
    log_account(db, request, user, "PASSWORD_CHANGED", sessions_revoked=revoked)
    db.commit()
    notify(
        db,
        [user],
        "GEDH: пароль змінено",
        "Пароль до облікового запису змінено, інші входи завершено. Якщо це були не ви, відновіть пароль "
        "на сторінці входу.",
        link="/profile",
        kind="SECURITY",
        priority=Priority.ATTENTION,
    )
    return {"message": "Пароль змінено.", "sessions_revoked": revoked}


# ---------------------------------------------------------------------------- e-mail
class EmailChange(BaseModel):
    password: str
    new_email: str = Field(max_length=254)


def pending_email(db: Session, user: User) -> str | None:
    return db.scalar(
        select(ActionToken.payload)
        .where(
            ActionToken.user_id == user.id,
            ActionToken.kind == "CHANGE_EMAIL",
            ActionToken.used_at.is_(None),
            ActionToken.expires_at > now(),
        )
        .order_by(ActionToken.created_at.desc())
        .limit(1)
    )


def drop_email_requests(db: Session, user: User) -> None:
    db.execute(
        update(ActionToken)
        .where(
            ActionToken.user_id == user.id, ActionToken.kind == "CHANGE_EMAIL", ActionToken.used_at.is_(None)
        )
        .values(used_at=now())
    )


@router.post("/me/email", status_code=202)
def request_email_change(
    body: EmailChange, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> dict:
    ratelimit.check(request, "mail")
    check_password(db, request, user, body.password)
    new = body.new_email.strip().lower()
    if not EMAIL_RE.match(new):
        raise ApiError(422, "INVALID_EMAIL")
    if new == user.email.lower():
        raise ApiError(422, "EMAIL_SAME")
    # FR-04: належність до організації підтверджено її доменом — інша адреса потребує нової верифікації
    org = db.get(Organization, user.organization_id) if user.organization_id else None
    domain = f"@{org.email_domain.lower()}" if org and org.email_domain else None
    if domain and user.email.lower().endswith(domain) and not new.endswith(domain):
        raise ApiError(422, "EMAIL_DOMAIN_REQUIRED", domain=org.email_domain)
    drop_email_requests(db, user)
    taken = find_user_by_email(db, new) is not None
    if not taken:
        token = security.new_token()
        db.add(
            ActionToken(
                user_id=user.id,
                kind="CHANGE_EMAIL",
                token_hash=security.token_hash(token),
                payload=new,
                expires_at=now() + EMAIL_TTL,
            )
        )
    log_account(db, request, user, "EMAIL_CHANGE_REQUESTED")
    db.commit()
    if not taken:
        mail.send(
            mail.Mail(
                to=new,
                subject="GEDH: підтвердіть нову адресу",
                text="Цю адресу вказали як нову для облікового запису GEDH.\n\n"
                "Щоб підтвердити, перейдіть за посиланням (дійсне 24 год, одноразове):\n"
                f"{mail.link('/confirm-email', token)}\n\n"
                "Якщо це були не ви, проігноруйте лист — нічого не зміниться.",
            )
        )
    notify(
        db,
        [user],
        "GEDH: запит на зміну e-mail",
        "Надійшов запит змінити адресу вашого облікового запису. Якщо це були не ви, змініть пароль.",
        link="/profile",
        kind="SECURITY",
        priority=Priority.ATTENTION,
    )
    return ACCEPTED


@router.post("/me/email/cancel")
def cancel_email_change(
    request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> dict:
    drop_email_requests(db, user)
    db.commit()
    return {"message": "Запит скасовано."}


@router.post("/auth/confirm-email")
def confirm_email_change(body: TokenBody, request: Request, db: Session = Depends(get_db)) -> dict:
    """Посилання з листа на нову адресу: адреса змінюється, усі входи завершуються, на стару йде лист."""
    ratelimit.check(request, "mail")
    row = take_token(db, body.token, "CHANGE_EMAIL")
    user = db.get(User, row.user_id)
    if user is None or user.status != AccountStatus.ACTIVE or not row.payload:
        raise ApiError(400, "TOKEN_INVALID")
    if find_user_by_email(db, row.payload) is not None:  # за добу адресу міг зайняти хтось інший
        raise ApiError(409, "EMAIL_TAKEN")
    old, user.email = user.email, row.payload
    row.payload = None  # адреса вже в обліковому записі, другої копії не тримаємо
    revoke_sessions(db, user, None)
    log_account(db, request, user, "EMAIL_CHANGED")
    db.commit()
    mail.send(
        mail.Mail(
            to=old,
            subject="GEDH: адресу облікового запису змінено",
            text="Адресу вашого облікового запису GEDH змінено, листи на цю адресу більше не надходитимуть.\n"
            "Якщо це були не ви, зверніться до адміністратора платформи.",
        )
    )
    return {"message": "Адресу змінено. Увійдіть із новою адресою."}


# ---------------------------------------------------------------------------- входи
@router.get("/me/security")
def account_security(
    request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> dict:
    """Відкриті входи за пристроями й останні спроби (без IP — DG-24)."""
    sessions = db.scalars(
        select(UserSession)
        .where(
            UserSession.user_id == user.id,
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now(),
        )
        .order_by(UserSession.issued_at.desc())
    )
    logins = db.scalars(
        select(AuditEvent)
        .where(
            AuditEvent.actor_id == user.id,
            AuditEvent.action.in_([AuditAction.LOGIN, AuditAction.LOGIN_FAILED]),
        )
        .order_by(AuditEvent.seq.desc())
        .limit(5)
    )
    return {
        "sessions": [
            {
                "id": s.id,
                "device": s.device,
                "started_at": s.started_at or s.issued_at,
                "last_active": s.issued_at,
                "current": s.id == request.state.session_id,
            }
            for s in sessions
        ],
        "pending_email": pending_email(db, user),
        "logins": [{"at": e.occurred_at, "result": e.result.value} for e in logins],
    }


@router.post("/me/sessions/{session_id}/revoke")
def revoke_session(
    session_id: uuid.UUID, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> dict:
    """Завершити один вхід; поточний завершує «Вийти»."""
    s = db.get(UserSession, session_id)
    if s is None or s.user_id != user.id:
        raise ApiError(404, "NOT_FOUND")
    if s.id == request.state.session_id:
        raise ApiError(409, "CURRENT_SESSION")
    if s.revoked_at is None:
        s.revoked_at = now()
        log_account(db, request, user, "SESSION_REVOKED", sessions_revoked=1)
        db.commit()
    return {"sessions_revoked": 1}


@router.post("/me/sessions/revoke-others")
def revoke_other_sessions(
    request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> dict:
    n = revoke_sessions(db, user, request.state.session_id)
    if n:
        log_account(db, request, user, "SESSIONS_REVOKED", sessions_revoked=n)
        db.commit()
    return {"sessions_revoked": n}


# ---------------------------------------------------------------------------- етапи персональних даних
CONSENT_KEEP = timedelta(days=3 * 365)
NOTIFICATION_KEEP = timedelta(days=180)


def stages(db: Session, user: User) -> list[dict]:
    """Що про користувача зберігається **зараз** і доки (табл. 3.26, DG-23): рахується з бази.

    state: STORED — зберігається, DELETED — уже видалено, NONE — не було. until — відома дата видалення.
    """

    def item(key: str, state: str, count: int | None = None, since=None, until=None) -> dict:
        return {"key": key, "state": state, "count": count, "since": since, "until": until}

    def total(model, *where) -> int:
        return db.scalar(select(func.count()).select_from(model).where(*where)) or 0

    rr = db.scalar(select(RegistrationRequest).where(RegistrationRequest.user_id == user.id))
    ref = rr.verification_document_ref if rr else None
    doc = db.get(StoredFile, uuid.UUID(ref)) if ref else None
    consents = total(ConsentRecord, ConsentRecord.user_id == user.id)
    exchange = (
        total(AccessRequest, AccessRequest.requester_id == user.id)
        + total(AccessGrant, AccessGrant.grantee_id == user.id)
        + total(DataExport, DataExport.exported_by_id == user.id)
    )
    sessions = total(UserSession, UserSession.user_id == user.id)
    first_notice = db.scalar(select(func.min(Notification.created_at)).where(Notification.user_id == user.id))
    events = total(AuditEvent, AuditEvent.actor_id == user.id)
    return [
        item("profile", "STORED", None, user.created_at),
        item("work", "STORED" if rr or user.position else "NONE"),
        item(
            "document",
            "STORED" if doc else "DELETED" if ref else "NONE",
            None,
            doc.created_at if doc else None,
            doc.delete_after if doc else None,
        ),
        item("consent", "STORED" if consents else "NONE", consents),
        item("exchange", "STORED" if exchange else "NONE", exchange),
        item("sessions", "STORED" if sessions else "NONE", sessions),
        item(
            "notifications",
            "STORED" if first_notice else "NONE",
            total(Notification, Notification.user_id == user.id),
            first_notice,
            first_notice + NOTIFICATION_KEEP if first_notice else None,
        ),
        item("audit", "STORED" if events else "NONE", events),
    ]


@router.get("/me/data-stages")
def data_stages(user: User = Depends(current_user), db: Session = Depends(get_db)) -> list[dict]:
    return stages(db, user)


def last_of_role(db: Session, user: User) -> bool:
    """Останній адміністратор чи DG-офіцер: без нього платформа лишиться без контролю."""
    if user.role not in (Role.ADMIN, Role.DG_OFFICER):
        return False
    return not db.scalar(
        select(User.id).where(User.role == user.role, User.status == AccountStatus.ACTIVE, User.id != user.id)
    )

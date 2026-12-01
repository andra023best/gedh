"""Користувачі платформи для адміністратора: пошук і блокування (S-59).

Реєстрація відкритих даних не потребує схвалення, тож потрібен спосіб зупинити зловживання. Блокування —
з причиною, яку отримує людина; запис у журналі бачить DG-офіцер (адміністратор журналу не бачить, D-38).
Заблокувати адміністратора чи DG-офіцера не можна: інакше адміністратор міг би прибрати свій контроль (DG-07).
"""

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from app.api.serializers import iso, org_public
from app.core import audit, mail
from app.core.deps import get_db, request_id, require
from app.core.errors import ApiError
from app.models.enums import AccountStatus, AuditAction, Role
from app.models.identity import Organization, User
from app.models.identity import Session as UserSession

router = APIRouter(prefix="/admin/users", tags=["admin-registrations"])
admin_only = require(Role.ADMIN)
STAFF = (Role.ADMIN, Role.DG_OFFICER)


def out(db: Session, u: User) -> dict:
    org = db.get(Organization, u.organization_id) if u.organization_id else None
    return {
        "id": str(u.id),
        "display_name": u.display_name,
        "nickname": u.nickname,
        "full_name": u.full_name,
        "email": u.email,
        "role": u.role.value,
        "status": u.status.value,
        "country_code": u.country_code,
        "organization": org_public(org),
        "created_at": iso(u.created_at),
        "blocked_at": iso(u.blocked_at),
        "blocked_reason": u.blocked_reason,
        "protected": u.role in STAFF,
    }


@router.get("")
def list_users(
    q: str | None = Query(None, max_length=200),
    status: AccountStatus | None = None,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    _: User = Depends(admin_only),
    db: Session = Depends(get_db),
) -> dict:
    """Чинні й заблоковані записи, новіші — спершу; непідтверджених і анонімізованих не показуємо."""
    query = select(User).where(
        User.status == status if status else User.status.in_([AccountStatus.ACTIVE, AccountStatus.BLOCKED])
    )
    if q and q.strip():
        like = f"%{q.strip().lower()}%"
        fields = (User.email, User.nickname, User.full_name)
        query = query.where(or_(*(func.lower(f).like(like) for f in fields)))
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    rows = db.scalars(query.order_by(User.created_at.desc()).limit(limit).offset(offset))
    return {"items": [out(db, u) for u in rows], "total": total}


class ReasonBody(BaseModel):
    reason: str = Field(min_length=5, max_length=500)


def get_target(db: Session, user_id: uuid.UUID, expected: AccountStatus) -> User:
    u = db.get(User, user_id)
    if u is None:
        raise ApiError(404, "NOT_FOUND")
    if u.role in STAFF:
        raise ApiError(409, "STAFF_PROTECTED")
    if u.status != expected:
        raise ApiError(409, "INVALID_STATE", status=u.status.value)
    return u


def log(db: Session, request: Request, admin: User, u: User, change: str, reason: str | None) -> None:
    audit.append(
        db,
        action=AuditAction.CONFIG_CHANGE,
        object_type="user_access",
        object_id=u.id,
        request_id=request_id(request),
        actor_id=admin.id,
        actor_role=admin.role,
        on_behalf_of_id=admin.organization_id,
        details={"change": change, **({"reason": reason} if reason else {})},
    )


@router.post("/{user_id}/block")
def block(
    user_id: uuid.UUID,
    body: ReasonBody,
    request: Request,
    admin: User = Depends(admin_only),
    db: Session = Depends(get_db),
) -> dict:
    """Доступ закривається одразу: входи завершено, API-ключі й дозволи не діють, поки запис заблоковано."""
    u = get_target(db, user_id, AccountStatus.ACTIVE)
    reason = body.reason.strip()
    u.status, u.blocked_at, u.blocked_reason = AccountStatus.BLOCKED, datetime.now(UTC), reason
    db.execute(
        update(UserSession)
        .where(UserSession.user_id == u.id, UserSession.revoked_at.is_(None))
        .values(revoked_at=datetime.now(UTC))
    )
    log(db, request, admin, u, "ACCOUNT_BLOCKED", reason)
    db.commit()
    mail.send(
        mail.Mail(
            to=u.email,
            subject="GEDH: обліковий запис заблоковано",
            text=f"Адміністратор заблокував ваш обліковий запис. Причина: {reason}\n"
            "Якщо це помилка, зверніться до адміністратора платформи.",
        )
    )
    return out(db, u)


@router.post("/{user_id}/unblock")
def unblock(
    user_id: uuid.UUID, request: Request, admin: User = Depends(admin_only), db: Session = Depends(get_db)
) -> dict:
    u = get_target(db, user_id, AccountStatus.BLOCKED)
    u.status, u.blocked_at, u.blocked_reason = AccountStatus.ACTIVE, None, None
    log(db, request, admin, u, "ACCOUNT_UNBLOCKED", None)
    db.commit()
    mail.send(
        mail.Mail(
            to=u.email,
            subject="GEDH: обліковий запис розблоковано",
            text=f"Доступ відновлено. Увійти: {mail.page('/login')}",
        )
    )
    return out(db, u)

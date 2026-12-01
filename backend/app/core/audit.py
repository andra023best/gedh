"""Запис подій у журнал аудиту з хеш-ланцюжком (UC-17, FR-30, DG-17 – DG-19, D-40).

append() викликається в тій самій транзакції, що й основна дія (NFR-12): якщо запис у журнал
не вдався, скасовується все (UC-17 EX1). Рядок AuditTrail (id = 1) блокується SELECT … FOR UPDATE
наприкінці операції, безпосередньо перед COMMIT, тож паралельні події не розгалужують ланцюжок,
а блокування триває мінімально (NFR-02).

S-52: перед записом звіряється остання ланка. Поки ланцюжок порушено, операції користувачів, що мають
потрапити в журнал, не виконуються (весь ланцюжок перевіряє `app/core/integrity.py`).
"""

import hashlib
import json
import threading
import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models.audit import GENESIS_HASH, AuditEvent, AuditIntegrity, AuditTrail
from app.models.enums import AuditAction, AuditResult, Role

A = AuditAction
# Не виконуються, поки ланцюжок порушено: усе, що дає доступ, змінює дані чи налаштування. Дозволено вхід,
# роботу DG-офіцера з журналом, закриття доступу (призупинення, завершення) і права людини на її дані (DG-24).
BLOCKED = frozenset(
    {
        A.REGISTRATION_DECISION,
        A.ROLE_CHANGE,
        A.REQUEST_SUBMIT,
        A.REQUEST_DECISION,
        A.AGREEMENT_ACCEPT,
        A.GRANT_ISSUE,
        A.DATASET_UPLOAD,
        A.DATASET_PUBLISH,
        A.DATASET_REJECT,
        A.DATA_VIEW,
        A.DATA_DOWNLOAD,
        A.CONFIG_CHANGE,
    }
)
# власний профіль, пароль і ключі; профіль країни — відкриті дані
FREE_OBJECTS = frozenset({"user", "api_key", "country"})

dirty = threading.Event()  # є записи, яких повна перевірка ще не бачила
dirty.set()  # після запуску сервера — одна перевірка
suspect = threading.Event()  # остання ланка не сходиться: перевірити негайно


def compute_hash(fields: dict, prev_hash: str) -> str:
    canonical = json.dumps(fields, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256((canonical + prev_hash).encode()).hexdigest()


def event_fields(e: AuditEvent) -> dict:
    return {
        "seq": e.seq,
        "occurred_at": e.occurred_at.isoformat(),
        "actor_id": str(e.actor_id) if e.actor_id else None,
        "actor_role": e.actor_role.value if e.actor_role else None,
        "on_behalf_of_id": str(e.on_behalf_of_id) if e.on_behalf_of_id else None,
        "action": e.action.value,
        "object_type": e.object_type,
        "object_id": e.object_id,
        "result": e.result.value,
        "request_id": e.request_id,
        "details": e.details,
    }


def append(
    db: Session,
    *,
    action: AuditAction,
    object_type: str,
    object_id: str | uuid.UUID,
    request_id: str,
    result: AuditResult = AuditResult.SUCCESS,
    actor_id: uuid.UUID | None = None,
    actor_role: Role | None = None,
    on_behalf_of_id: uuid.UUID | None = None,
    details: dict | None = None,
) -> AuditEvent:
    """Додає подію. Деталі — без ПІБ, e-mail, IP і значень закритих даних (табл. 3.26, прим. 1; DG-25)."""
    db.flush()  # спершу основні зміни, потім коротке блокування ланцюжка
    trail = db.scalars(
        select(AuditTrail)
        .where(AuditTrail.id == 1)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()
    if not last_link_ok(db, trail):
        suspect.set()
        dirty.set()
    if (
        actor_id is not None
        and result == AuditResult.SUCCESS
        and action in BLOCKED
        and object_type not in FREE_OBJECTS
        and (suspect.is_set() or not db.scalar(select(AuditIntegrity.ok)))
    ):
        db.rollback()  # операцію скасовано разом з усіма її змінами
        raise ApiError(503, "AUDIT_CHAIN_BROKEN")
    event = AuditEvent(
        seq=trail.last_seq + 1,
        occurred_at=datetime.now(UTC),
        actor_id=actor_id,
        actor_role=actor_role,
        on_behalf_of_id=on_behalf_of_id,
        action=action,
        object_type=object_type,
        object_id=str(object_id),
        result=result,
        request_id=request_id,
        details=json.dumps(details or {}, sort_keys=True, ensure_ascii=False),
        prev_hash=trail.last_hash,
    )
    event.hash = compute_hash(event_fields(event), trail.last_hash)
    db.add(event)
    db.flush()  # спершу запис, потім голова: тригер бази звіряє, що вона вказує на нього
    trail.last_seq, trail.last_hash = event.seq, event.hash
    db.flush()
    dirty.set()
    return event


def last_link_ok(db: Session, trail: AuditTrail) -> bool:
    """Голова вказує на останній запис, а його хеш відповідає вмісту."""
    if trail.last_seq == 0:
        return trail.last_hash == GENESIS_HASH
    e = db.scalar(
        select(AuditEvent).where(AuditEvent.seq == trail.last_seq).execution_options(populate_existing=True)
    )
    return (
        e is not None and e.hash == trail.last_hash and compute_hash(event_fields(e), e.prev_hash) == e.hash
    )


def verify_chain(db: Session) -> int | None:
    """Перераховує ланцюжок; повертає seq першого зламаного запису або None (FR-32, UC-15 AC1)."""
    prev, n = GENESIS_HASH, 0
    for e in db.scalars(select(AuditEvent).order_by(AuditEvent.seq)):
        n += 1
        if e.seq != n:
            return n  # запис вилучено
        if e.prev_hash != prev or compute_hash(event_fields(e), prev) != e.hash:
            return e.seq
        prev = e.hash
    trail = db.scalars(select(AuditTrail).where(AuditTrail.id == 1)).one()
    return n + 1 if (trail.last_seq, trail.last_hash) != (n, prev) else None  # зрізано хвіст

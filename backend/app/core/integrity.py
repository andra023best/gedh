"""Автоматична перевірка ланцюжка журналу аудиту (DG-17, DG-19, FR-32; S-52).

- **Кожна операція** перед записом звіряє останню ланку (`audit.append`), а база не приймає запис,
  що рве ланцюжок (міграція 0011).
- **Увесь ланцюжок** перераховує база одним запитом: у фоні після кожної нової операції (не частіше ніж раз
  на 30 с, ті, що прийшли за цей час, перевіряються разом), після запуску сервера й щодня.
- **Порушено** → операції, що мають потрапити в журнал, зупинено (`AUDIT_CHAIN_BROKEN`). DG-офіцер отримує
  номер запису, адміністратор — лише те, що потрібне відновлення (журналу він не бачить, D-38).
- **Відновлено** (наступна перевірка успішна) → операції дозволено, обидва дізнаються. Ручного «дозволити
  все одно» немає.
"""

import logging
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core import audit
from app.core.config import get_settings
from app.core.db import new_session
from app.core.errors import ApiError
from app.core.notifier import notify
from app.models.audit import GENESIS_HASH, AuditIntegrity
from app.models.enums import AccountStatus, AuditAction, AuditResult, Priority, Role
from app.models.identity import User

log = logging.getLogger("gedh.integrity")
MIN_GAP = 30.0  # с між повними перевірками

TRIGGERS = (
    "trg_audit_events_no_update_delete",
    "trg_audit_events_no_truncate",
    "trg_audit_events_next_only",
    "trg_audit_trail_forward_only",
    "trg_audit_trail_no_truncate",
)
CHECK = text(
    """
    WITH c AS (
        SELECT seq, hash, prev_hash, gedh_audit_hash(e) AS h,
               lag(hash, 1, CAST(:genesis AS varchar)) OVER w AS p, lag(seq, 1, 0::bigint) OVER w AS ps
        FROM audit_events e WINDOW w AS (ORDER BY seq)
    ), b AS (
        SELECT min(CASE WHEN seq <> ps + 1 THEN ps + 1 ELSE seq END)
                   FILTER (WHERE seq <> ps + 1 OR prev_hash <> p OR hash <> h) AS broken,
               count(*) AS checked, coalesce(max(seq), 0) AS max_seq
        FROM c
    )
    SELECT b.broken, b.checked, b.max_seq, t.last_seq,
           t.last_hash =
               coalesce((SELECT hash FROM audit_events WHERE seq = t.last_seq), :genesis) AS head_ok,
           (SELECT count(*) FROM pg_trigger
             WHERE tgname = ANY(:triggers) AND tgenabled IN ('O', 'A')) AS guards
    FROM b, audit_trail t WHERE t.id = 1
    """
)


@dataclass(frozen=True)
class Result:
    ok: bool
    problem: str | None  # CHAIN — запис змінено, вилучено чи вставлено; PROTECTION — вимкнено захист у базі
    first_broken_seq: int | None
    checked: int
    last_seq: int


def check(db: Session) -> Result:
    """Перераховує весь ланцюжок у базі (один знімок стану, записи на сервер не вивантажуються)."""
    r = db.execute(CHECK, {"genesis": GENESIS_HASH, "triggers": list(TRIGGERS)}).one()
    broken = r.broken
    if broken is None and (r.max_seq != r.last_seq or not r.head_ok):
        broken = min(r.max_seq, r.last_seq) + 1  # зрізано або дописано хвіст
    problem = "CHAIN" if broken is not None else "PROTECTION" if r.guards < len(TRIGGERS) else None
    return Result(problem is None, problem, broken, r.checked, r.last_seq)


def state(db: Session) -> AuditIntegrity:
    return db.scalars(select(AuditIntegrity).where(AuditIntegrity.id == 1)).one()


def require_ok(db: Session) -> None:
    """Для фонових задач, які не мають працювати без надійного журналу (імпорт, строки зберігання)."""
    if not state(db).ok:
        raise ApiError(503, "AUDIT_CHAIN_BROKEN")


def _staff(db: Session, role: Role) -> list[User]:
    return list(db.scalars(select(User).where(User.role == role, User.status == AccountStatus.ACTIVE)))


def run_check(trigger: str) -> Result:
    """Перевірка зі збереженням стану; у разі зміни стану — запис у журнал і сповіщення."""
    with new_session() as db:
        st = db.scalars(select(AuditIntegrity).where(AuditIntegrity.id == 1).with_for_update()).one()
        r = check(db)
        was_ok, now = st.ok, datetime.now(UTC)
        st.ok, st.problem, st.first_broken_seq = r.ok, r.problem, r.first_broken_seq
        st.checked, st.last_seq, st.checked_at = r.checked, r.last_seq, now
        if r.ok != was_ok:
            st.broken_since = None if r.ok else now
            audit.append(
                db,
                action=AuditAction.SECURITY_INCIDENT,
                result=AuditResult.SUCCESS if r.ok else AuditResult.ERROR,
                object_type="audit_log",
                object_id="integrity",
                request_id=f"{trigger}-{uuid.uuid4()}",
                details={
                    "event": "CHAIN_RESTORED" if r.ok else "CHAIN_BROKEN",
                    "problem": r.problem,
                    "first_broken_seq": r.first_broken_seq,
                },
            )
        db.commit()
        audit.suspect.clear()  # далі вирішує збережений стан
        if r.ok != was_ok:
            _announce(db, r)
    return r


def _announce(db: Session, r: Result) -> None:
    if r.ok:
        log.warning("audit chain restored")
        for role in (Role.DG_OFFICER, Role.ADMIN):
            notify(
                db,
                _staff(db, role),
                "GEDH: журнал аудиту відновлено",
                "Перевірка цілісності успішна; операції знову дозволено.",
                link="/audit" if role == Role.DG_OFFICER else None,
                kind="AUDIT_INTEGRITY",
            )
        return
    log.error("audit chain broken: %s, seq %s", r.problem, r.first_broken_seq)
    what = (
        f"Ланцюжок порушено із запису № {r.first_broken_seq}."
        if r.problem == "CHAIN"
        else "У базі вимкнено захист журналу від змін."
    )
    notify(
        db,
        _staff(db, Role.DG_OFFICER),
        "GEDH: порушено цілісність журналу аудиту",
        f"{what} Операції, що мають потрапити в журнал, зупинено до відновлення.",
        link="/audit",
        kind="AUDIT_INTEGRITY",
        priority=Priority.CRITICAL,
    )
    # D-38: адміністратор журналу не бачить, тож дізнається лише, що потрібне технічне відновлення
    notify(
        db,
        _staff(db, Role.ADMIN),
        "GEDH: потрібне відновлення журналу аудиту",
        "Перевірка цілісності неуспішна, операції зупинено. "
        "Відновіть базу з резервної копії за вказівкою DG-офіцера.",
        kind="AUDIT_INTEGRITY",
        priority=Priority.CRITICAL,
    )


def report_blocked_attempt(request_id: str, user: User | None, path: str) -> None:
    """База відхилила спробу змінити журнал, що йшла через застосунок: запис і сповіщення DG-офіцеру."""
    with new_session() as db:
        audit.append(
            db,
            action=AuditAction.SECURITY_INCIDENT,
            result=AuditResult.DENIED,
            object_type="audit_log",
            object_id=path[:64],
            request_id=request_id,
            actor_id=user.id if user else None,
            actor_role=user.role if user else None,
            on_behalf_of_id=user.organization_id if user else None,
            details={"reason": "AUDIT_TAMPER_BLOCKED"},
        )
        db.commit()
        notify(
            db,
            _staff(db, Role.DG_OFFICER),
            "GEDH: відхилено спробу змінити журнал аудиту",
            "База не дозволила змінити журнал. Записи цілі, операції тривають; деталі — у журналі.",
            link="/audit",
            kind="AUDIT_INTEGRITY",
            priority=Priority.CRITICAL,
        )


# ---------------------------------------------------------------------------- фонова перевірка після операцій
_lock = threading.Lock()
_last = float("-inf")
_pending = False


def kick() -> None:
    """З middleware після кожного запиту: якщо з'явилися нові записи — перевірити весь ланцюжок у фоні."""
    global _pending
    if not get_settings().scheduler_enabled or not audit.dirty.is_set():
        return
    with _lock:
        if _pending:
            return
        _pending = True
        wait = 0.0 if audit.suspect.is_set() else max(0.0, MIN_GAP - (time.monotonic() - _last))
    timer = threading.Timer(wait, _background)
    timer.daemon = True
    timer.start()


def _background() -> None:
    global _last, _pending
    with _lock:
        _pending, _last = False, time.monotonic()
    audit.dirty.clear()
    try:
        run_check("auto")
    except Exception:  # noqa: BLE001 — база недоступна: перевіримо після наступного запиту
        audit.dirty.set()
        log.exception("integrity check failed")

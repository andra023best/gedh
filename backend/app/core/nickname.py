"""Нікнейм — ім'я особистого запису на сайті (S-60): ПІБ для відкритих даних не потрібне."""

import re
import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models.identity import User

# літери будь-якої мови, цифри, крапка, дефіс, підкреслення; 3–30 знаків, по краях — літера або цифра
NICKNAME_RE = re.compile(r"^[^\W_][\w.-]{1,28}[^\W_]$")
# слова, за якими запис можна сприйняти за службовий
RESERVED = {
    "admin", "administrator", "dg-officer", "dgofficer", "officer", "moderator", "support", "system",
    "gedh", "datapale", "адмін", "адміністратор", "офіцер", "модератор", "підтримка", "система",
}  # fmt: skip


def check(db: Session, value: str, own_id: uuid.UUID | None = None) -> str:
    """Нікнейм без зайвих пробілів; зайнятий (без урахування регістру) чи неправильний — помилка."""
    value = value.strip()
    if not NICKNAME_RE.match(value) or value.lower() in RESERVED:
        raise ApiError(422, "NICKNAME_INVALID")
    taken = db.scalar(select(User.id).where(func.lower(User.nickname) == func.lower(value)))
    if taken is not None and taken != own_id:
        raise ApiError(409, "NICKNAME_TAKEN")
    return value

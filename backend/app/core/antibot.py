"""Захист відкритої реєстрації від ботів (S-59): без сторонніх сервісів і без нових даних про людину.

Перший рівень доступу більше не схвалює адміністратор, тож масові реєстрації стримують:
- поле-пастка, якого людина не бачить (заповнив — бот; відповідь та сама, але нічого не створюється);
- одноразові поштові домени не приймаються;
- ліміти: реєстрацій з однієї IP (`ratelimit`), листів на одну адресу й листів загалом за добу (квота Brevo);
- до підтвердження пошти немає ні записів у журналі, ні запису згоди — непідтверджене стирається без сліду.

Лічильники — у пам'яті процесу (на Render Free він один); після сну сервера вони починаються з нуля.
"""

import time
from collections import defaultdict, deque
from datetime import UTC, date, datetime

from app.core.config import get_settings

PER_ADDRESS = (3, 3600)  # листів без входу на одну адресу за годину
DAILY = 200  # листів без входу за добу: Brevo Free — 300, решта — для сповіщень користувачів

DISPOSABLE = frozenset(
    """10minutemail.com 10minutemail.net 20minutemail.com 33mail.com byom.de discard.email
    dispostable.com dropmail.me emailondeck.com fakeinbox.com fakemail.net getairmail.com getnada.com grr.la
    guerrillamail.biz guerrillamail.com guerrillamail.de guerrillamail.info guerrillamail.net
    guerrillamail.org harakirimail.com inboxbear.com incognitomail.org jetable.org mail-temp.com mailcatch.com
    maildrop.cc mailinator.com mailnesia.com mailsac.com minutemail.com mintemail.com moakt.com mohmal.com
    mytemp.email
    nada.email sharklasers.com spam4.me spamgourmet.com temp-mail.io temp-mail.org tempail.com tempinbox.com
    tempmail.com tempmail.dev tempmail.net tempmail.plus tempr.email throwawaymail.com trashmail.com
    trashmail.de trashmail.net yopmail.com yopmail.fr yopmail.net""".split()
)

_by_address: dict[str, deque] = defaultdict(deque)
_day: date | None = None
_sent_today = 0


def is_disposable(email: str) -> bool:
    return email.rsplit("@", 1)[-1].lower() in DISPOSABLE


def _today() -> date:
    global _day, _sent_today
    today = datetime.now(UTC).date()
    if today != _day:
        _day, _sent_today = today, 0
        _by_address.clear()
    return today


def quota_left() -> bool:
    _today()
    return not get_settings().rate_limit_enabled or _sent_today < DAILY


def take(address: str) -> bool:
    """Чи можна надіслати ще один лист без входу на цю адресу; True — лист враховано."""
    global _sent_today
    if not get_settings().rate_limit_enabled:
        return True
    if not quota_left():
        return False
    limit, window = PER_ADDRESS
    hits, now = _by_address[address.lower()], time.monotonic()
    while hits and now - hits[0] > window:
        hits.popleft()
    if len(hits) >= limit:
        return False
    hits.append(now)
    _sent_today += 1
    return True


def reset() -> None:
    global _day
    _day = None
    _today()

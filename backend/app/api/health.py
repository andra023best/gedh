"""GET /api/health — перевірка живості й «пробудження» сервера; GET /api/locale — країна для вибору мови."""

import re
from datetime import UTC, datetime

from fastapi import APIRouter, Request, Response

from app import __version__
from app.core.config import get_settings
from app.core.db import check_database
from app.core.security import jwt_secret_is_ephemeral

router = APIRouter(tags=["service"])

STARTED_AT = datetime.now(UTC)


@router.get("/health")
def health() -> dict:
    now = datetime.now(UTC)
    return {
        "status": "ok",
        "version": __version__,
        "env": get_settings().app_env,
        "started_at": STARTED_AT.isoformat(),
        # Мале значення uptime після паузи означає, що Render щойно «прокинувся» (холодний старт).
        "uptime_s": round((now - STARTED_AT).total_seconds()),
        "db": check_database(),
        # Попередження конфігурації (без значень секретів)
        "warnings": [
            w
            for w, bad in (
                ("JWT_SECRET_EPHEMERAL", jwt_secret_is_ephemeral()),
                ("MAIL_DISABLED", not get_settings().brevo_api_key),
            )
            if bad
        ],
    }


@router.get("/locale")
def locale(request: Request, response: Response) -> dict:
    """Країна відвідувача (ISO 3166-1 alpha-2) із заголовка Vercel — лише щоб обрати мову (FR-13, S-44).

    IP не читається й не зберігається; запис у БД не створюється. Локально заголовка немає — null.
    """
    response.headers["Cache-Control"] = "private, no-store"
    code = (request.headers.get("x-vercel-ip-country") or "").upper()
    return {"country": code if re.fullmatch(r"[A-Z]{2}", code) else None}

"""Коротка назва пристрою для списку входів (UC-21, S-57): «Windows 11 · Chrome».

Назву складає браузер (йому видно модель телефона й версію Windows); якщо її немає — грубо з User-Agent.
Сам User-Agent і IP не зберігаються (мінімізація даних, DG-24).
"""

import re

MAX = 60
SYSTEMS = (
    ("Windows", "Windows"),
    ("Android", "Android"),
    ("iPhone", "iPhone"),
    ("iPad", "iPad"),
    ("Mac OS X", "macOS"),
    ("CrOS", "ChromeOS"),
    ("Linux", "Linux"),
)
BROWSERS = (
    ("Edg/", "Edge"),
    ("OPR/", "Opera"),
    ("Firefox/", "Firefox"),
    ("Chrome/", "Chrome"),
    ("Safari/", "Safari"),
)


def label(given: str | None, user_agent: str | None) -> str | None:
    clean = re.sub(r"[^\w .,()+·-]", "", given or "").strip()[:MAX].strip()
    if clean:
        return clean
    ua = user_agent or ""
    found = [next((name for mark, name in table if mark in ua), None) for table in (SYSTEMS, BROWSERS)]
    return " · ".join(x for x in found if x) or None

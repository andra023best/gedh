"""S-53: підказки форми завантаження, пояснення до попереджень, кодування полів (UC-12, UC-13)."""

import os
import uuid

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.enums import Role
from app.seed.__main__ import sid
from tests.test_identity import auth, login, make_user
from tests.test_uploads import SOURCE, months_ago

pytestmark = pytest.mark.skipif(not os.getenv("DATABASE_URL"), reason="БД не налаштовано")
BOUNDARY = "gedh-s53"


@pytest.fixture
def c():
    return TestClient(app)


def provider(c, org="stat_ukr"):
    u = make_user(Role.DATA_PROVIDER, org_id=sid("org", org))
    return auth(login(c, u.email))


def multipart(fields: dict[str, bytes], file: bytes) -> bytes:
    parts = [
        f'--{BOUNDARY}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n'.encode() + v + b"\r\n"
        for k, v in fields.items()
    ]
    head = f'--{BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\n\r\n'
    return b"".join(parts) + head.encode() + file + f"\r\n--{BOUNDARY}--\r\n".encode()


def test_form_fields_must_be_utf8(c):
    """Windows-1251 раніше мовчки ставало «Äåìî» — тепер відмова й нічого не збережено."""
    h = provider(c) | {"Content-Type": f"multipart/form-data; boundary={BOUNDARY}"}
    fields = {"category_code": b"PRICES", "title_ua": "Демо".encode("cp1251"), "title_en": b"Demo"}
    r = c.post("/api/provider/uploads", headers=h, content=multipart(fields, b"x"))
    assert r.status_code == 400 and r.json()["detail"] == "INVALID_ENCODING"
    # той самий запит у UTF-8 доходить до перевірки першоджерела
    fields["title_ua"] = "Демо".encode()
    r = c.post("/api/provider/uploads", headers=h, content=multipart(fields, b"x"))
    assert r.status_code == 422 and r.json()["detail"] == "SOURCE_REQUIRED"


def test_hints_show_only_own_sources(c):
    h = provider(c)
    unique = "Документ для підказки S-53"
    r = c.post(
        "/api/provider/uploads",
        headers=h,
        data=SOURCE
        | {"source_document_title": unique, "category_code": "PRICES", "title_ua": "Т", "title_en": "T"},
        files={"file": ("a.csv", f"country,indicator\n{uuid.uuid4()}".encode(), "text/csv")},
    )
    assert r.status_code == 201, r.text
    hints = c.get("/api/provider/upload-hints", headers=h).json()
    assert hints["sources"][0] == {
        "document_title": unique,
        "methodology": SOURCE["source_methodology"],
        "responsible_person": SOURCE["source_responsible_person"],
    }
    assert len(hints["sources"]) <= 3 and hints["country"]["code"] == "UKR"
    cpi = next(i for i in hints["indicators"] if i["code"] == "R_CPI")
    assert cpi["category_code"] == "PRICES"
    other = c.get("/api/provider/upload-hints", headers=provider(c, "trade_pol")).json()
    assert unique not in [s["document_title"] for s in other["sources"]]
    analyst = make_user(Role.ANALYST)
    assert c.get("/api/provider/upload-hints", headers=auth(login(c, analyst.email))).status_code == 403


def test_reviewer_sees_why_warnings_were_confirmed(c):
    """T-17: пояснення постачальника — у звіті, який читає DG-офіцер."""
    h = provider(c)
    csv = f"country,indicator,breakdown,period,value,note\nUKR,R_CPI,S53,{months_ago(1)},250.5,\n"
    r = c.post(
        "/api/provider/uploads",
        headers=h,
        data=SOURCE | {"category_code": "PRICES", "title_ua": "S-53", "title_en": "S-53"},
        files={"file": ("a.csv", (csv + "\n" * os.getpid() if False else csv).encode(), "text/csv")},
    )
    if r.status_code == 409:  # повторний запуск на тій самій базі: файл уже є
        vid = r.json()["existing_id"]
    else:
        assert r.status_code == 201 and r.json()["status"] == "QUARANTINE", r.text
        vid = r.json()["id"]
        body = {"comment": "  Разове подорожчання, підтверджено документом  "}
        assert (
            c.post(f"/api/dataset-versions/{vid}/confirm-warnings", headers=h, json=body).status_code == 200
        )
    officer = make_user(Role.DG_OFFICER)
    v = c.get(f"/api/dataset-versions/{vid}", headers=auth(login(c, officer.email))).json()
    assert v["quality_report"]["warnings_comment"] == "Разове подорожчання, підтверджено документом"

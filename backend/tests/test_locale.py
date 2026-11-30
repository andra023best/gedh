"""S-44: мова за країною — лише код із заголовка Vercel, сміття відкидається."""

from fastapi.testclient import TestClient

from app.main import app


def test_locale_reads_country_header():
    c = TestClient(app)
    assert c.get("/api/locale").json() == {"country": None}
    r = c.get("/api/locale", headers={"x-vercel-ip-country": "ua"})
    assert r.json() == {"country": "UA"} and "no-store" in r.headers["cache-control"]
    assert c.get("/api/locale", headers={"x-vercel-ip-country": "<script>"}).json() == {"country": None}


def test_consent_has_reference_translation_with_same_sections():
    d = TestClient(app).get("/api/auth/consent").json()
    number = [line[:2] for line in d["text"].splitlines() if line[:1].isdigit()]
    assert number and number == [line[:2] for line in d["text_en"].splitlines() if line[:1].isdigit()]

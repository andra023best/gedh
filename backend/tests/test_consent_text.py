"""S-46: довідковий переклад згоди має ті самі розділи, що й чинний текст."""

from fastapi.testclient import TestClient

from app.main import app


def test_consent_has_reference_translation_with_same_sections():
    d = TestClient(app).get("/api/auth/consent").json()
    number = [line[:2] for line in d["text"].splitlines() if line[:1].isdigit()]
    assert number and number == [line[:2] for line in d["text_en"].splitlines() if line[:1].isdigit()]

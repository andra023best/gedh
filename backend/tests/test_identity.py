"""Етап Е2а: реєстрація, вхід, профіль, розгляд заявок (UC-01 – UC-03, UC-21; FR-01 – FR-05, FR-34, FR-42).

Потрібна БД з міграціями (як у CI). Кожен тест створює власних користувачів з унікальними e-mail.
"""

import os
import re
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core import audit, consent, mail, ratelimit, security
from app.core.config import get_settings
from app.core.db import new_session
from app.main import app
from app.models.audit import AuditEvent
from app.models.enums import AccountStatus, AuditAction, AuditResult, ConsentAction, Role
from app.models.identity import ConsentRecord, RegistrationRequest, User
from app.models.technical import ActionToken, Notification
from app.seed.__main__ import sid

pytestmark = pytest.mark.skipif(not os.getenv("DATABASE_URL"), reason="БД не налаштовано")

PASSWORD = "Strong-pass-2026"
PDF = b"%PDF-1.4\n% test document\n"


@pytest.fixture
def client():
    mail.OUTBOX.clear()
    ratelimit.reset()
    return TestClient(app)


def unique_email(prefix: str = "user") -> str:
    return f"{prefix}.{uuid.uuid4().hex[:10]}@example.org"


def make_user(role: Role = Role.ANALYST, status: AccountStatus = AccountStatus.ACTIVE, org_id=None) -> User:
    with new_session() as db:
        u = User(
            full_name=f"Тест {role.value}",
            email=unique_email(role.value.lower()),
            password_hash=security.hash_password(PASSWORD),
            country_code="UKR",
            role=role,
            status=status,
            organization_id=org_id,
        )
        db.add(u)
        db.flush()
        db.add(ConsentRecord(user_id=u.id, text_version=consent.CURRENT_VERSION, action=ConsentAction.GIVEN))
        db.commit()
        return u


def login(client: TestClient, email: str, password: str = PASSWORD) -> dict:
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()


def auth(token_response: dict) -> dict:
    return {"Authorization": f"Bearer {token_response['access_token']}"}


def last_token(kind_path: str) -> str:
    m = re.search(rf"{kind_path}\?token=([\w-]+)", mail.OUTBOX[-1].text)
    assert m, mail.OUTBOX[-1].text
    return m.group(1)


def form(**over) -> dict:
    data = {
        "nickname": f"olena-{uuid.uuid4().hex[:8]}",
        "email": unique_email(),
        "password": PASSWORD,
        "country_code": "UKR",
        "account_type": "INDIVIDUAL",
        "consent_accepted": "true",
        "consent_text_version": consent.CURRENT_VERSION,
    }
    data.update(over)
    return data


def audit_actions(user_id) -> list[tuple[str, str]]:
    with new_session() as db:
        rows = db.scalars(select(AuditEvent).where(AuditEvent.actor_id == user_id).order_by(AuditEvent.seq))
        return [(e.action.value, e.result.value) for e in rows]


# ---------------------------------------------------------------------------- UC-01 → UC-02 → UC-03
ORG = {
    "account_type": "ORGANIZATION_MEMBER",
    "full_name": "Олена Тестова",
    "organization_name": "Нова агенція",
    "position": "аналітик",
    "purpose": "Порівняння регіональних цін для щорічного звіту",
}


def register_org(client, data: dict) -> dict:
    """Реєстрація від організації з документом і підтвердженням пошти → заявка в черзі адміністратора."""
    doc = {"verification_document": ("doc.pdf", PDF, "application/pdf")}
    assert client.post("/api/auth/register", data=data, files=doc).status_code == 202
    r = client.post("/api/auth/verify-email", json={"token": last_token("/verify-email")})
    assert r.status_code == 200 and "заявку організації" in r.json()["message"]
    a = auth(login(client, make_user(Role.ADMIN).email))
    items = client.get("/api/admin/registrations", headers=a, params={"limit": 200}).json()["items"]
    return a, next(i for i in items if i["applicant"]["email"] == data["email"])


def test_personal_registration_needs_no_admin(client):
    """UC-01 (S-59): підтвердив пошту — відкриті дані доступні; посада й мета не зберігаються."""
    data = form(position="директор", purpose="що завгодно, понад десять символів")
    r = client.post("/api/auth/register", data=data)
    assert r.status_code == 202
    token = last_token("/verify-email")
    with new_session() as db:
        user = db.scalars(select(User).where(User.email == data["email"])).one()
        assert user.status == AccountStatus.PENDING_EMAIL and user.position is None
        assert user.password_hash.startswith("$argon2id$")  # NFR-14
        # до підтвердження — ані запису згоди, ані журналу, ані заявки
        assert db.scalar(select(ConsentRecord).where(ConsentRecord.user_id == user.id)) is None
        assert db.scalar(select(RegistrationRequest).where(RegistrationRequest.user_id == user.id)) is None
    assert audit_actions(user.id) == []
    r = client.post("/api/auth/login", json={"email": data["email"], "password": PASSWORD})
    assert r.status_code == 403 and r.json()["status"] == "PENDING_EMAIL"  # UC-03 EX2

    r = client.post("/api/auth/verify-email", json={"token": token})
    assert r.status_code == 200 and r.json()["message"] == "E-mail підтверджено. Можна входити."
    session = login(client, data["email"])
    assert session["user"]["role"] == "ANALYST" and session["consent_update_required"] is False
    h = auth(session)
    assert client.get("/api/countries/UKR/profile", headers=h).status_code == 200  # відкриті дані
    me = client.get("/api/me", headers=h).json()
    assert me["consent"]["accepted_version"] == consent.CURRENT_VERSION
    assert me["position"] is None and me["organization_request"] is None
    assert any("анонімізація" in r["retention"] for r in me["retention"])  # UC-21 крок 2
    with new_session() as db:
        rec = db.scalars(select(ConsentRecord).where(ConsentRecord.user_id == user.id)).one()
        token_row = db.scalars(select(ActionToken).where(ActionToken.user_id == user.id)).first()
    assert rec.recorded_at < datetime.now(UTC) and token_row.payload is None  # DG-10: час, коли дано згоду
    assert audit_actions(user.id)[:2] == [("CONSENT_CHANGE", "SUCCESS"), ("LOGIN", "SUCCESS")]
    # у черзі адміністратора особистих записів немає, закритих даних не видно
    a = auth(login(client, make_user(Role.ADMIN).email))
    queue = client.get("/api/admin/registrations", headers=a, params={"limit": 200}).json()["items"]
    assert all(i["applicant"]["email"] != data["email"] for i in queue)
    prices = sid("dataset", "ukr_prices")
    assert client.get(f"/api/datasets/{prices}/observations", headers=h).status_code == 403
    # посаду особистий запис не зберігає й через профіль
    body = {"full_name": "Нове Ім'я", "position": "директор", "country_code": "POL"}
    r = client.patch("/api/me", json=body, headers=h)
    assert r.json()["full_name"] == "Нове Ім'я" and r.json()["position"] is None
    assert r.json()["country_code"] == "POL"  # її ніхто не підтверджував, тож людина виправляє сама


def test_registered_email_is_not_disclosed(client):
    data = form()
    assert client.post("/api/auth/register", data=data).status_code == 202
    r = client.post("/api/auth/register", data=form(email=data["email"].upper()))
    assert r.status_code == 202  # UC-01 EX1: та сама відповідь
    assert "повторної реєстрації" in mail.OUTBOX[-1].subject
    with new_session() as db:
        assert len(db.scalars(select(User).where(User.email.ilike(data["email"]))).all()) == 1


@pytest.mark.parametrize(
    ("over", "status", "code"),
    [
        ({"consent_accepted": "false"}, 400, "CONSENT_REQUIRED"),
        ({"consent_text_version": "0.9"}, 400, "CONSENT_VERSION_OUTDATED"),
        ({"password": "short1"}, 422, "WEAK_PASSWORD"),
        ({"password": "onlyletterslong"}, 422, "WEAK_PASSWORD"),
        ({"email": "not-an-email"}, 422, "INVALID_EMAIL"),
        ({"country_code": "Ukraine"}, 422, "INVALID_COUNTRY_CODE"),
        ({"email": "bot@mailinator.com"}, 422, "EMAIL_DISPOSABLE"),
        ({**ORG, "purpose": "коротко"}, 422, "PURPOSE_REQUIRED"),
        ({"nickname": "ab"}, 422, "NICKNAME_INVALID"),
        ({"nickname": "Адміністратор"}, 422, "NICKNAME_INVALID"),
        ({"nickname": "дві частини"}, 422, "NICKNAME_INVALID"),
        ({**ORG, "full_name": ""}, 422, "FULL_NAME_REQUIRED"),
        ({**ORG, "organization_name": ""}, 422, "ORGANIZATION_REQUIRED"),
        (ORG, 422, "VERIFICATION_DOCUMENT_REQUIRED"),
    ],
)
def test_registration_validation(client, over, status, code):
    r = client.post("/api/auth/register", data=form(**over))
    assert r.status_code == status and r.json()["detail"] == code


def test_organization_member_with_document(client):
    data = form(**ORG)
    fake = client.post(
        "/api/auth/register",
        data=data,
        files={"verification_document": ("doc.pdf", b"<html>not a pdf</html>", "application/pdf")},
    )
    assert fake.status_code == 415  # NFR-19: тип за вмістом, а не за назвою
    big = client.post(
        "/api/auth/register",
        data=data,
        files={"verification_document": ("big.pdf", PDF + b"0" * (2 * 1024 * 1024), "application/pdf")},
    )
    assert big.status_code == 413
    a, rr = register_org(client, data)
    # до рішення — відкриті дані вже доступні (S-59)
    h = auth(login(client, data["email"]))
    assert client.get("/api/countries/UKR/profile", headers=h).status_code == 200
    mine = client.get("/api/me", headers=h).json()
    assert mine["role"] == "ANALYST" and mine["organization_request"]["status"] == "PENDING"
    assert rr["has_document"] and rr["organization_name"] == "Нова агенція"
    doc = client.get(f"/api/admin/registrations/{rr['id']}/document", headers=a)
    assert doc.content == PDF and doc.headers["x-content-type-options"] == "nosniff"
    assert "attachment" in doc.headers["content-disposition"]
    # представник організації — лише з верифікованою організацією (FR-04)
    r = client.post(
        f"/api/admin/registrations/{rr['id']}/approve", json={"role": "ORG_REPRESENTATIVE"}, headers=a
    )
    assert r.json()["detail"] == "ORGANIZATION_REQUIRED"
    org = client.post(
        "/api/admin/organizations",
        headers=a,
        json={"name": "Нова агенція (тест)", "type": "ANALYTICS_COMPANY", "country_code": "UKR"},
    ).json()
    r = client.post(
        f"/api/admin/registrations/{rr['id']}/approve",
        headers=a,
        json={"role": "ORG_REPRESENTATIVE", "organization_id": org["id"]},
    )
    assert r.status_code == 200
    me = client.get("/api/me", headers=auth(login(client, data["email"]))).json()
    assert me["role"] == "ORG_REPRESENTATIVE" and me["organization"]["id"] == org["id"]


def test_clarification_flow(client):
    data = form(**ORG)
    a, rr = register_org(client, data)
    r = client.post(f"/api/admin/registrations/{rr['id']}/clarify", json={"note": "Уточніть мету"}, headers=a)
    assert r.json()["status"] == "NEEDS_CLARIFICATION"
    token = last_token("/registration-clarification")
    assert client.get(f"/api/auth/registration-clarification/{token}").json()["note"] == "Уточніть мету"
    r = client.post(f"/api/auth/registration-clarification/{token}", data={"answer": "Щорічний звіт"})
    assert r.status_code == 200
    again = client.post(f"/api/auth/registration-clarification/{token}", data={"answer": "ще раз"})
    assert again.status_code == 400  # одноразове посилання
    assert client.get(f"/api/admin/registrations/{rr['id']}", headers=a).json()["status"] == "PENDING"


def test_expired_verification_link(client):
    data = form()
    client.post("/api/auth/register", data=data)
    token = last_token("/verify-email")
    with new_session() as db:
        row = db.scalars(
            select(ActionToken).where(ActionToken.token_hash == security.token_hash(token))
        ).one()
        row.expires_at = datetime.now(UTC) - timedelta(minutes=1)
        db.commit()
    r = client.post("/api/auth/verify-email", json={"token": token})
    assert r.status_code == 410 and r.json()["detail"] == "TOKEN_EXPIRED"  # UC-01 EX3


def test_rejected_organization_keeps_open_data_and_can_apply_again(client):
    data = form(**ORG)
    a, rr = register_org(client, data)
    url = f"/api/admin/registrations/{rr['id']}"
    assert client.post(f"{url}/reject", json={"reason": ""}, headers=a).status_code == 422
    r = client.post(f"{url}/reject", json={"reason": "Документ не підтверджує посаду"}, headers=a)
    assert r.json()["status"] == "REJECTED"
    h = auth(login(client, data["email"]))  # вхід і відкриті дані лишаються
    assert client.get("/api/countries/UKR/profile", headers=h).status_code == 200
    req = client.get("/api/me", headers=h).json()["organization_request"]
    assert req["status"] == "REJECTED" and "посаду" in req["decision_reason"]
    assert client.get("/api/me", headers=h).json()["position"] is None
    # нова заявка з профілю — та сама, знову на розгляді
    again = {"organization_name": "Нова агенція", "purpose": ORG["purpose"], "position": "керівник"}
    assert client.post("/api/me/organization-request", headers=h, data=again).status_code == 422
    doc = {"verification_document": ("doc.pdf", PDF, "application/pdf")}
    r = client.post("/api/me/organization-request", headers=h, data=again, files=doc)
    assert r.status_code == 201 and r.json()["status"] == "PENDING" and r.json()["decision_reason"] is None
    r = client.post("/api/me/organization-request", headers=h, data=again, files=doc)
    assert r.status_code == 409  # уже на розгляді


def test_personal_account_can_become_organization_member_later(client):
    u = make_user()
    h = auth(login(client, u.email))
    doc = {"verification_document": ("doc.pdf", PDF, "application/pdf")}
    body = {
        "organization_id": str(sid("org", "delta_ukr")),
        "purpose": ORG["purpose"],
        "position": "аналітик",
    }
    r = client.post("/api/me/organization-request", headers=h, data=body, files=doc)
    assert r.status_code == 201, r.text
    a = auth(login(client, make_user(Role.ADMIN).email))
    items = client.get("/api/admin/registrations", headers=a, params={"limit": 200}).json()["items"]
    rr = next(i for i in items if i["applicant"]["email"] == u.email)
    body = {"role": "ORG_REPRESENTATIVE", "organization_id": body["organization_id"]}
    assert (
        client.post(f"/api/admin/registrations/{rr['id']}/approve", headers=a, json=body).status_code == 200
    )
    me = client.get("/api/me", headers=h).json()
    assert me["role"] == "ORG_REPRESENTATIVE" and me["position"] == "аналітик"
    client.patch("/api/me", json={"country_code": "DEU", "full_name": "Нове"}, headers=h)
    assert client.get("/api/me", headers=h).json()["country_code"] == me["country_code"]
    # «аналітика» адміністратор більше не призначає: це рівень за замовчуванням
    body["role"] = "ANALYST"
    assert (
        client.post(f"/api/admin/registrations/{rr['id']}/approve", headers=a, json=body).status_code == 422
    )
    # представник не подає другої заявки
    assert (
        client.post("/api/me/organization-request", headers=h, data={"purpose": ORG["purpose"]}).status_code
        == 409
    )


# ---------------------------------------------------------------------------- нікнейм (S-60)
def test_nickname_is_unique_and_full_name_is_optional(client):
    data = form()
    client.post("/api/auth/register", data=data)
    client.post("/api/auth/verify-email", json={"token": last_token("/verify-email")})
    again = form(nickname=data["nickname"].upper())
    r = client.post("/api/auth/register", data=again)
    assert r.status_code == 409 and r.json()["detail"] == "NICKNAME_TAKEN"  # без урахування регістру
    h = auth(login(client, data["email"]))
    me = client.get("/api/me", headers=h).json()
    assert me["display_name"] == me["nickname"] == data["nickname"] and me["full_name"] is None
    patch = lambda **b: client.patch("/api/me", json=b, headers=h)  # noqa: E731
    r = patch(full_name="Олена Тестова")
    assert r.json()["full_name"] == "Олена Тестова" and r.json()["display_name"] == data["nickname"]
    assert patch(full_name="").json()["full_name"] is None  # прибрати можна будь-коли
    assert patch(nickname=data["nickname"].upper()).status_code == 200  # свій нікнейм не «зайнятий»
    assert patch(nickname=make_user().nickname).json()["detail"] == "NICKNAME_TAKEN"
    assert patch(nickname="_x_").json()["detail"] == "NICKNAME_INVALID"


def test_organization_needs_full_name(client):
    u = make_user(Role.ORG_REPRESENTATIVE, org_id=sid("org", "delta_ukr"))
    h = auth(login(client, u.email))
    assert client.get("/api/me", headers=h).json()["display_name"] == u.full_name
    assert client.patch("/api/me", json={"full_name": ""}, headers=h).json()["detail"] == "FULL_NAME_REQUIRED"


# ---------------------------------------------------------------------------- захист від ботів (S-59)
def test_honeypot_creates_nothing(client):
    data = form(website="https://spam.example")
    before = len(mail.OUTBOX)
    assert (
        client.post("/api/auth/register", data=data).status_code == 202
    )  # бот не дізнається, що його впізнано
    with new_session() as db:
        assert db.scalar(select(User).where(User.email == data["email"])) is None
    assert len(mail.OUTBOX) == before


def test_mail_limits(client, monkeypatch):
    from types import SimpleNamespace

    from app.core import antibot

    monkeypatch.setattr(antibot, "get_settings", lambda: SimpleNamespace(rate_limit_enabled=True))
    antibot.reset()
    admin = make_user(Role.ADMIN)
    try:
        u = make_user()
        before = len(mail.OUTBOX)
        for _ in range(6):  # на одну адресу — не більше трьох листів за годину
            r = client.post("/api/auth/password-reset/request", json={"email": u.email})
            assert r.status_code == 202
        assert len(mail.OUTBOX) - before == 3
        # добова квота вичерпана: реєстрацію призупинено, адміністратор знає (один раз на день)
        monkeypatch.setattr(antibot, "_sent_today", antibot.DAILY)
        for _ in range(2):
            r = client.post("/api/auth/register", data=form())
            assert r.status_code == 503 and r.json()["detail"] == "REGISTRATION_PAUSED"
        with new_session() as db:
            q = select(Notification).where(
                Notification.user_id == admin.id, Notification.kind == "MAIL_QUOTA"
            )
            rows = db.scalars(q).all()
        assert len(rows) == 1 and rows[0].priority == "CRITICAL"
    finally:
        monkeypatch.undo()
        antibot.reset()


def test_user_request_limit(monkeypatch):
    from types import SimpleNamespace

    from app.core import ratelimit
    from app.core.errors import ApiError

    monkeypatch.setattr(ratelimit, "get_settings", lambda: SimpleNamespace(rate_limit_enabled=True))
    uid = uuid.uuid4()
    for _ in range(ratelimit.USER_LIMIT[0]):
        ratelimit.check_user(uid)
    with pytest.raises(ApiError) as e:
        ratelimit.check_user(uid)
    assert e.value.status == 429
    ratelimit.check_user(uuid.uuid4())  # інший користувач не зачеплений


def test_unconfirmed_registration_leaves_no_trace(client):
    from app.api.jobs import apply_retention
    from app.models.technical import StoredFile

    data, touched = form(**ORG), form()
    doc = {"verification_document": ("doc.pdf", PDF, "application/pdf")}
    assert client.post("/api/auth/register", data=data, files=doc).status_code == 202
    assert client.post("/api/auth/register", data=touched).status_code == 202
    client.post(
        "/api/auth/login", json={"email": touched["email"], "password": "wrong-pass-1"}
    )  # слід у журналі
    with new_session() as db:
        ids = {}
        for d in (data, touched):
            u = db.scalars(select(User).where(User.email == d["email"])).one()
            u.created_at = datetime.now(UTC) - timedelta(hours=25)
            ids[d["email"]] = u.id
        fresh = db.scalars(select(User).where(User.status == AccountStatus.PENDING_EMAIL)).all()
        db.commit()
    assert fresh
    counts = apply_retention("test-unconfirmed")
    assert counts["unconfirmed_deleted"] >= 2
    with new_session() as db:
        uid = ids[data["email"]]
        assert db.get(User, uid) is None
        assert db.scalar(select(StoredFile).where(StoredFile.owner_id == uid)) is None
        assert db.scalar(select(RegistrationRequest).where(RegistrationRequest.user_id == uid)) is None
        assert db.get(User, ids[touched["email"]]).status == AccountStatus.ANONYMIZED


# ---------------------------------------------------------------------------- блокування (S-59)
def test_admin_blocks_and_unblocks(client):
    u = make_user()
    h = auth(login(client, u.email))
    admin = make_user(Role.ADMIN)
    a = auth(login(client, admin.email))
    found = client.get("/api/admin/users", headers=a, params={"q": u.email.upper()}).json()
    assert found["total"] == 1 and found["items"][0]["protected"] is False
    url = f"/api/admin/users/{u.id}"
    assert client.post(f"{url}/block", headers=a, json={"reason": "x"}).status_code == 422
    assert client.post(f"{url}/unblock", headers=a).status_code == 409
    r = client.post(f"{url}/block", headers=a, json={"reason": "Масові запити роботом"})
    assert r.status_code == 200 and r.json()["status"] == "BLOCKED"
    assert mail.OUTBOX[-1].to == u.email and "Масові запити" in mail.OUTBOX[-1].text
    assert client.get("/api/me", headers=h).status_code == 401  # вхід завершено одразу
    r = client.post("/api/auth/login", json={"email": u.email, "password": PASSWORD})
    assert r.status_code == 403 and r.json()["status"] == "BLOCKED"
    # DG-офіцер бачить дію й причину в журналі; адміністратор журналу не бачить
    dg = auth(login(client, make_user(Role.DG_OFFICER).email))
    rows = client.get("/api/audit/events", headers=dg, params={"actor_id": str(admin.id)}).json()["items"]
    assert any("ACCOUNT_BLOCKED" in e["details"] and "роботом" in e["details"] for e in rows)
    assert client.post(f"{url}/unblock", headers=a).status_code == 200
    assert login(client, u.email)


def test_admin_cannot_block_staff(client):
    """DG-07: адміністратор не може прибрати свій контроль."""
    a = auth(login(client, make_user(Role.ADMIN).email))
    for role in (Role.DG_OFFICER, Role.ADMIN):
        url = f"/api/admin/users/{make_user(role).id}/block"
        r = client.post(url, headers=a, json={"reason": "спроба"})
        assert r.status_code == 409 and r.json()["detail"] == "STAFF_PROTECTED"
    analyst = auth(login(client, make_user().email))
    assert client.get("/api/admin/users", headers=analyst).status_code == 403


def test_admin_cannot_review_own_registration(client):
    admin = make_user(Role.ADMIN)
    from app.models.enums import AccountType, ReviewStatus
    from app.models.identity import RegistrationRequest

    with new_session() as db:
        rr = RegistrationRequest(
            user_id=admin.id,
            account_type=AccountType.ORGANIZATION_MEMBER,
            purpose="власна заявка",
            status=ReviewStatus.PENDING,
        )
        db.add(rr)
        db.commit()
        rr_id = rr.id
    a = auth(login(client, admin.email))
    r = client.post(
        f"/api/admin/registrations/{rr_id}/approve", json={"role": "ORG_REPRESENTATIVE"}, headers=a
    )
    assert r.status_code == 403 and r.json()["detail"] == "SELF_REVIEW_FORBIDDEN"  # D-01


# ---------------------------------------------------------------------------- UC-03, NFR-15, NFR-16
def test_wrong_password_and_lockout(client):
    user = make_user()
    for _ in range(4):
        r = client.post("/api/auth/login", json={"email": user.email, "password": "wrong-pass-1"})
        assert r.status_code == 401 and r.json()["detail"] == "INVALID_CREDENTIALS"
    unknown = client.post("/api/auth/login", json={"email": unique_email(), "password": "wrong-pass-1"})
    assert unknown.json() == {"detail": "INVALID_CREDENTIALS"}  # не видає, чи існує e-mail
    client.post("/api/auth/login", json={"email": user.email, "password": "wrong-pass-1"})  # 5-та
    r = client.post("/api/auth/login", json={"email": user.email, "password": PASSWORD})
    assert r.status_code == 423 and r.json()["retry_after"] > 800  # блок 15 хв навіть із правильним паролем
    assert audit_actions(user.id).count(("LOGIN_FAILED", "DENIED")) == 5


def test_role_is_checked_on_server_and_denial_is_audited(client):
    analyst = make_user()
    r = client.get("/api/admin/registrations", headers=auth(login(client, analyst.email)))
    assert r.status_code == 403 and r.json()["detail"] == "FORBIDDEN_ROLE"
    assert ("SECURITY_INCIDENT", "DENIED") in audit_actions(analyst.id)
    assert client.get("/api/me").status_code == 401
    assert (
        client.get("/api/me", headers={"Authorization": "Bearer forged"}).json()["detail"] == "TOKEN_EXPIRED"
    )


def test_refresh_rotation_and_csrf(client):
    user = make_user()
    login(client, user.email)
    csrf = client.cookies.get("gedh_csrf")
    old_refresh = client.cookies.get("gedh_refresh")
    assert client.post("/api/auth/refresh").json()["detail"] == "CSRF_FAILED"
    bad_origin = client.post(
        "/api/auth/refresh", headers={"X-CSRF-Token": csrf, "Origin": "https://evil.example"}
    )
    assert bad_origin.json()["detail"] == "CSRF_FAILED"
    r = client.post("/api/auth/refresh", headers={"X-CSRF-Token": csrf})
    assert r.status_code == 200 and client.cookies.get("gedh_refresh") != old_refresh
    # старий токен оновлення після ротації не діє
    replay = TestClient(app, cookies={"gedh_refresh": old_refresh, "gedh_csrf": "x"})
    assert (
        replay.post("/api/auth/refresh", headers={"X-CSRF-Token": "x"}).json()["detail"] == "SESSION_REVOKED"
    )
    assert (
        client.post("/api/auth/logout", headers={"X-CSRF-Token": client.cookies.get("gedh_csrf")}).status_code
        == 204
    )
    assert client.get("/api/me", headers=auth(r.json())).json()["detail"] == "SESSION_REVOKED"


def test_login_rate_limit(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)
    ratelimit.reset()
    codes = [
        client.post("/api/auth/login", json={"email": unique_email(), "password": "x"}).status_code
        for _ in range(11)
    ]
    assert codes[:10] == [401] * 10 and codes[10] == 429  # NFR-18: 10 спроб/хв з IP


# ---------------------------------------------------------------------------- UC-21
def test_profile_update_and_consent(client):
    user = make_user()
    s = auth(login(client, user.email))
    r = client.patch("/api/me", json={"full_name": "Нове Ім'я", "position": "аналітик"}, headers=s)
    assert r.json()["full_name"] == "Нове Ім'я"
    with new_session() as db:
        e = db.scalars(
            select(AuditEvent).where(
                AuditEvent.actor_id == user.id, AuditEvent.action == AuditAction.CONFIG_CHANGE
            )
        ).one()
        assert "Нове" not in e.details  # у журналі лише назви полів, не ПД
    assert client.post("/api/me/consent", json={"text_version": "0.1"}, headers=s).status_code == 400
    assert (
        client.post("/api/me/consent", json={"text_version": consent.CURRENT_VERSION}, headers=s).status_code
        == 201
    )


def test_delete_account(client):
    user = make_user()
    s = auth(login(client, user.email))
    body = {"password": "wrong-pass-1", "reason": "WITHDRAW_CONSENT", "confirm_data_deletion": True}
    body["confirm_email"] = user.email
    assert client.post("/api/me/delete", json=body, headers=s).json()["detail"] == "PASSWORD_INCORRECT"
    r = client.post("/api/me/delete", json={**body, "password": PASSWORD}, headers=s)
    assert r.status_code == 202
    assert client.get("/api/me", headers=s).status_code == 401  # сесії відкликано одразу
    with new_session() as db:
        u = db.get(User, user.id)
        assert u.status == AccountStatus.DEACTIVATED and u.deactivated_at is not None
        actions = [
            r.action for r in db.scalars(select(ConsentRecord).where(ConsentRecord.user_id == user.id))
        ]
        assert ConsentAction.WITHDRAWN in actions
    assert ("ACCOUNT_DELETE", "SUCCESS") in audit_actions(user.id)
    r = client.post("/api/auth/login", json={"email": user.email, "password": PASSWORD})
    assert r.json()["status"] == "DEACTIVATED"


def test_reference_lists_are_public(client):
    from app.seed.reference_data import COUNTRIES

    # 25 країн платформи; адміністратор може додавати нові (UC-20 AC2) — перевіряємо входження
    assert {c[0] for c in COUNTRIES} <= {c["code"] for c in client.get("/api/countries").json()}
    assert {c["code"] for c in client.get("/api/categories").json()} >= {"PRICES", "TRADE"}
    assert all(o["name"] for o in client.get("/api/organizations").json())
    assert "email_domain" not in (client.get("/api/organizations").json() or [{}])[0]
    assert client.get("/api/auth/consent").json()["text_version"] == consent.CURRENT_VERSION


def test_audit_chain_is_intact(client):
    with new_session() as db:
        assert audit.verify_chain(db) is None  # DG-19: жоден запис не змінено
        assert db.scalar(select(AuditEvent.seq).where(AuditEvent.result == AuditResult.DENIED).limit(1))


def test_old_consent_suspends_access_until_new_version_accepted(client, monkeypatch):
    """DG-10 (S-39): зі старою версією згоди сервер пускає лише до профілю, згоди, копії даних і видалення.

    Записи згоди змінити не можна (тригер DG-10), тож «оновлюємо текст згоди» — підміною поточної версії.
    """
    u = make_user()
    h = auth(login(client, u.email))
    monkeypatch.setattr(consent, "CURRENT_VERSION", "9.9")
    r = client.get("/api/catalog/datasets", headers=h)
    assert r.status_code == 403 and r.json()["detail"] == "CONSENT_UPDATE_REQUIRED"
    assert client.get("/api/me", headers=h).status_code == 200
    assert client.get("/api/me/export", headers=h).status_code == 200
    ok = client.post("/api/me/consent", headers=h, json={"text_version": consent.CURRENT_VERSION})
    assert ok.status_code == 201
    assert client.get("/api/catalog/datasets", headers=h).status_code == 200

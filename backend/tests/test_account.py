"""S-56: пароль, e-mail, входи, етапи даних, видалення; категорії; запуск не скидає налаштувань (T-18)."""

import json
import os
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from app.api import account
from app.core import mail
from app.core.db import new_session
from app.main import app
from app.models.audit import AuditEvent
from app.models.enums import AccountStatus, AuditAction, Role, VerificationStatus
from app.models.identity import Organization, RegistrationRequest, User
from app.models.ingestion import Connector
from app.models.reference import Country, Indicator
from app.models.technical import ActionToken, Notification, StoredFile
from app.seed.__main__ import seed_reference, sid
from tests.test_identity import PASSWORD, auth, last_token, login, make_user, unique_email

pytestmark = pytest.mark.skipif(not os.getenv("DATABASE_URL"), reason="БД не налаштовано")
NEW = "another-Pass-77"


@pytest.fixture
def c():
    return TestClient(app)


def account_changes(user_id) -> list[dict]:
    with new_session() as db:
        q = select(AuditEvent).where(
            AuditEvent.actor_id == user_id, AuditEvent.action == AuditAction.CONFIG_CHANGE
        )
        return [json.loads(e.details) for e in db.scalars(q.order_by(AuditEvent.seq))]


def test_change_password_ends_other_sessions_only(c):
    u = make_user()
    here, other = auth(login(c, u.email)), auth(login(c, u.email))
    body = {"current_password": PASSWORD, "new_password": NEW}
    for bad, code in (
        ({"current_password": "wrong-Pass-11"}, "PASSWORD_INCORRECT"),
        ({"new_password": "short"}, "WEAK_PASSWORD"),
        ({"new_password": PASSWORD}, "PASSWORD_SAME"),
    ):
        assert c.post("/api/me/password", headers=here, json=body | bad).json()["detail"] == code
    assert len(c.get("/api/me/security", headers=here).json()["sessions"]) == 2
    r = c.post("/api/me/password", headers=here, json=body)
    assert r.status_code == 200 and r.json()["sessions_revoked"] == 1
    assert c.get("/api/me", headers=here).status_code == 200
    assert c.get("/api/me", headers=other).status_code == 401
    assert c.post("/api/auth/login", json={"email": u.email, "password": PASSWORD}).status_code == 401
    assert login(c, u.email, NEW)
    assert account_changes(u.id)[-1] == {"change": "PASSWORD_CHANGED", "sessions_revoked": 1}
    with new_session() as db:
        titles = db.scalars(select(Notification.title).where(Notification.user_id == u.id)).all()
    assert titles == ["пароль змінено"]


def test_password_cannot_be_guessed_from_an_open_session(c):
    """П'ять неправильних паролів поспіль блокують обліковий запис (NFR-14)."""
    u = make_user()
    h = auth(login(c, u.email))
    body = {"current_password": "wrong-Pass-11", "new_password": NEW}
    codes = [c.post("/api/me/password", headers=h, json=body).status_code for _ in range(6)]
    assert codes == [403] * 5 + [423]
    r = c.post("/api/me/password", headers=h, json=body | {"current_password": PASSWORD})
    assert r.status_code == 423 and r.json()["retry_after"] > 0


def test_email_changes_only_by_the_link_sent_to_the_new_address(c):
    u = make_user()
    h = auth(login(c, u.email))
    new = unique_email("new").upper()
    req = {"password": PASSWORD, "new_email": new}
    for bad, code in (
        ({"password": "wrong-Pass-11"}, "PASSWORD_INCORRECT"),
        ({"new_email": "not-an-email"}, "INVALID_EMAIL"),
        ({"new_email": u.email.upper()}, "EMAIL_SAME"),
    ):
        assert c.post("/api/me/email", headers=h, json=req | bad).json()["detail"] == code
    mail.OUTBOX.clear()
    assert c.post("/api/me/email", headers=h, json=req).status_code == 202
    # лист із посиланням — на нову адресу, попередження — на стару
    assert [m.to for m in mail.OUTBOX] == [new.lower(), u.email]
    assert c.get("/api/me/security", headers=h).json()["pending_email"] == new.lower()
    assert c.get("/api/me", headers=h).json()["email"] == u.email  # поки без змін
    mail.OUTBOX.pop()
    first = last_token("/confirm-email")
    # повторний запит скасовує попереднє посилання
    c.post("/api/me/email", headers=h, json=req)
    mail.OUTBOX.pop()
    token = last_token("/confirm-email")
    assert c.post("/api/auth/confirm-email", json={"token": first}).status_code == 400
    r = c.post("/api/auth/confirm-email", json={"token": token})
    assert r.status_code == 200, r.text
    assert mail.OUTBOX[-1].to == u.email
    assert c.get("/api/me", headers=h).status_code == 401  # усі входи завершено
    assert login(c, new.lower())
    assert c.post("/api/auth/confirm-email", json={"token": token}).status_code == 400  # одноразове
    details = json.dumps(account_changes(u.id))
    assert "EMAIL_CHANGED" in details and new.lower() not in details and u.email not in details
    with new_session() as db:
        rows = db.scalars(select(ActionToken).where(ActionToken.user_id == u.id)).all()
        assert not [x for x in rows if x.payload and x.used_at is None]


def test_email_of_another_account_is_not_revealed(c):
    u, other = make_user(), make_user()
    h = auth(login(c, u.email))
    mail.OUTBOX.clear()
    r = c.post("/api/me/email", headers=h, json={"password": PASSWORD, "new_email": other.email})
    assert r.status_code == 202 and r.json() == account.ACCEPTED
    assert other.email not in [m.to for m in mail.OUTBOX]
    assert c.get("/api/me/security", headers=h).json()["pending_email"] is None


def test_member_verified_by_domain_keeps_the_domain(c):
    with new_session() as db:
        org = Organization(
            name=f"Установа {uuid.uuid4().hex[:6]}",
            type="GOVERNMENT",
            country_code="UKR",
            email_domain="stat.example",
            status=VerificationStatus.VERIFIED,
        )
        db.add(org)
        db.commit()
        org_id = org.id
    u = make_user(Role.DATA_PROVIDER, org_id=org_id)
    with new_session() as db:
        db.get(User, u.id).email = mine = f"a{uuid.uuid4().hex[:8]}@stat.example"
        db.commit()
    h = auth(login(c, mine))
    body = {"password": PASSWORD, "new_email": unique_email("x")}
    r = c.post("/api/me/email", headers=h, json=body)
    assert r.status_code == 422 and r.json()["detail"] == "EMAIL_DOMAIN_REQUIRED"
    body["new_email"] = f"b{uuid.uuid4().hex[:8]}@stat.example"
    assert c.post("/api/me/email", headers=h, json=body).status_code == 202
    assert c.post("/api/me/email/cancel", headers=h).status_code == 200
    assert c.get("/api/me/security", headers=h).json()["pending_email"] is None


def test_other_sessions_can_be_closed(c):
    u = make_user()
    here, other = auth(login(c, u.email)), auth(login(c, u.email))
    assert c.post("/api/me/sessions/revoke-others", headers=here).json() == {"sessions_revoked": 1}
    assert c.get("/api/me", headers=other).status_code == 401
    s = c.get("/api/me/security", headers=here).json()
    assert len(s["sessions"]) == 1 and len(s["logins"]) == 2
    assert set(s["logins"][0]) == {"at", "result"}  # без IP


def test_sessions_by_device(c):
    u = make_user()
    ua = {"user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64) Chrome/142.0 Safari/537.36"}

    def enter(**extra):
        r = c.post("/api/auth/login", headers=ua, json={"email": u.email, "password": PASSWORD, **extra})
        return auth(r.json())

    here, phone = enter(), enter(device="Redmi Note 12 · Chrome<script>")
    s = c.get("/api/me/security", headers=here).json()["sessions"]
    assert {x["device"] for x in s} == {"Windows · Chrome", "Redmi Note 12 · Chromescript"}
    mine, other = (next(x for x in s if x["current"] is v) for v in (True, False))
    r = c.post(f"/api/me/sessions/{mine['id']}/revoke", headers=here)
    assert r.status_code == 409 and r.json()["detail"] == "CURRENT_SESSION"
    stranger = auth(login(c, make_user().email))
    assert c.post(f"/api/me/sessions/{other['id']}/revoke", headers=stranger).status_code == 404
    assert c.post(f"/api/me/sessions/{other['id']}/revoke", headers=here).status_code == 200
    assert c.get("/api/me", headers=phone).status_code == 401
    assert "Mozilla" not in c.get("/api/me/export", headers=here).text


def test_refresh_keeps_device_and_first_sign_in(c):
    u = make_user()
    body = {"email": u.email, "password": PASSWORD, "device": "Windows 11 · Edge"}
    h = auth(c.post("/api/auth/login", json=body).json())
    before = c.get("/api/me/security", headers=h).json()["sessions"][0]
    csrf = {"X-CSRF-Token": c.cookies.get("gedh_csrf")}
    r = c.post("/api/auth/refresh", headers=csrf)
    assert r.status_code == 200, r.text
    after = c.get("/api/me/security", headers=auth(r.json())).json()["sessions"]
    assert len(after) == 1 and after[0]["device"] == "Windows 11 · Edge"
    assert after[0]["started_at"] == before["started_at"] and after[0]["last_active"] > before["last_active"]


def test_notifications_have_priority(c):
    from app.core import scheduler
    from app.core.notifier import notify
    from app.models.enums import Priority

    u = make_user(Role.ADMIN)
    h = auth(login(c, u.email))
    with new_session() as db:
        me = db.get(User, u.id)
        for p in Priority:
            notify(db, [me], f"GEDH: {p.value}", "текст", priority=p)
    feed = c.get("/api/notifications", headers=h).json()
    assert feed["unread"] == 3 and feed["unread_by_priority"] == {"INFO": 1, "ATTENTION": 1, "CRITICAL": 1}
    only = c.get("/api/notifications", headers=h, params={"priority": "CRITICAL"}).json()["items"]
    assert [n["title"] for n in only] == ["CRITICAL"]
    # збій задачі — критичне, одне на день
    day = datetime.now(UTC).date()
    for _ in range(2):
        scheduler._alert("daily", "резервна копія: TimeoutError", day)
    titles = [
        n["title"]
        for n in c.get("/api/notifications", headers=h, params={"priority": "CRITICAL"}).json()["items"]
    ]
    assert titles.count("збій службової задачі") == 1
    assert scheduler._problem({"backup": {"status": "error", "error": "x"}}) and not scheduler._problem(
        {"backup": {"status": "ok"}}
    )


def test_stages_follow_the_database(c):
    """Файл і сторінка показують те, що справді є: видалений документ — «видалено», а не «30 днів»."""
    u = make_user()
    h = auth(login(c, u.email))
    until = datetime.now(UTC) + timedelta(days=30)
    with new_session() as db:
        f = StoredFile(
            purpose="VERIFICATION_DOCUMENT",
            content_type="application/pdf",
            size=1,
            sha256=uuid.uuid4().hex * 2,
            data=b"x",
            delete_after=until,
        )
        db.add(f)
        db.flush()
        rr = RegistrationRequest(
            user_id=u.id, account_type="INDIVIDUAL", purpose="тест", verification_document_ref=str(f.id)
        )
        db.add(rr)
        db.commit()
        fid = f.id

    def stage(key: str) -> dict:
        return next(s for s in c.get("/api/me/data-stages", headers=h).json() if s["key"] == key)

    assert stage("document")["state"] == "STORED" and stage("document")["until"]
    assert stage("consent")["count"] == 1 and stage("exchange")["state"] == "NONE"
    with new_session() as db:
        db.delete(db.get(StoredFile, fid))
        db.commit()
    assert stage("document")["state"] == "DELETED"
    exported = c.get("/api/me/export", headers=h).json()
    assert next(s for s in exported["data_stages"] if s["key"] == "document")["state"] == "DELETED"


def test_delete_needs_password_email_and_is_refused_to_the_last_admin(c, monkeypatch):
    u = make_user()
    h = auth(login(c, u.email))
    body = {
        "password": PASSWORD,
        "confirm_email": "other@example.org",
        "reason": "DELETE_ACCOUNT",
        "confirm_data_deletion": True,
    }
    assert c.post("/api/me/delete", headers=h, json=body).json()["detail"] == "EMAIL_MISMATCH"
    admin = make_user(Role.ADMIN)
    ha = auth(login(c, admin.email))
    with new_session() as db:  # тимчасово єдиний адміністратор
        others = db.scalars(
            select(User.id).where(
                User.role == Role.ADMIN, User.status == AccountStatus.ACTIVE, User.id != admin.id
            )
        ).all()
        db.execute(update(User).where(User.id.in_(others)).values(status=AccountStatus.DEACTIVATED))
        db.commit()
    try:
        r = c.post("/api/me/delete", headers=ha, json=body | {"confirm_email": admin.email})
        assert r.status_code == 409 and r.json()["detail"] == "LAST_OF_ROLE"
    finally:
        with new_session() as db:
            db.execute(update(User).where(User.id.in_(others)).values(status=AccountStatus.ACTIVE))
            db.commit()
    mail.OUTBOX.clear()
    r = c.post("/api/me/delete", headers=h, json=body | {"confirm_email": u.email.upper()})
    assert r.status_code == 202, r.text
    assert mail.OUTBOX[-1].to == u.email and "видалено" in mail.OUTBOX[-1].subject


def test_unused_category_can_be_deleted(c):
    h = auth(login(c, make_user(Role.ADMIN).email))
    code = f"X{uuid.uuid4().hex[:6].upper()}"
    body = {"code": code, "name_ua": "Помилкова", "name_en": "Mistake"}
    assert c.post("/api/admin/categories", headers=h, json=body).status_code == 201
    assert c.delete(f"/api/admin/categories/{code}", headers=h).status_code == 204
    assert code not in [x["code"] for x in c.get("/api/categories").json()]
    r = c.delete("/api/admin/categories/PRICES", headers=h)
    assert r.status_code == 409 and r.json()["detail"] == "CATEGORY_HAS_DATA"
    assert c.delete(f"/api/admin/categories/{code}", headers=h).status_code == 404


def test_server_start_keeps_admin_settings():
    """T-18: повторний seed (на Render — після кожного сну) не скидає змін адміністратора."""
    with new_session() as db:
        db.get(Country, "EGY").is_active = False
        db.get(Indicator, "UNEMP").typical_max = 33
        con = db.get(Connector, sid("connector", "UNEMP"))
        con.schedule, con.is_enabled = "0 3 5 * *", False
        db.commit()
    try:
        with new_session() as db, db.begin():
            seed_reference(db)
        with new_session() as db:
            con = db.get(Connector, sid("connector", "UNEMP"))
            assert (con.schedule, con.is_enabled) == ("0 3 5 * *", False)
            assert db.get(Country, "EGY").is_active is False
            assert float(db.get(Indicator, "UNEMP").typical_max) == 33
    finally:
        with new_session() as db:
            db.get(Country, "EGY").is_active = True
            db.get(Indicator, "UNEMP").typical_max = 35
            con = db.get(Connector, sid("connector", "UNEMP"))
            con.schedule, con.is_enabled = "0 3 * * 1", True
            db.commit()

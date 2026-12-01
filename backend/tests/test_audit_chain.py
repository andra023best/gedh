"""S-52: автоматична перевірка ланцюжка журналу, зупинка операцій і сповіщення (DG-17, DG-19, FR-32).

Втручання імітується від імені власника бази (застосунок такого зробити не може) і наприкінці скасовується.
"""

import os
import time
from contextlib import contextmanager
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.api.jobs import apply_retention
from app.core import audit, integrity, scheduler
from app.core.config import get_settings
from app.core.db import new_session
from app.core.errors import ApiError
from app.ingestion import service
from app.main import app
from app.models.audit import AuditEvent
from app.models.enums import AuditAction, AuditResult, Role, RunTrigger
from app.models.ingestion import Connector
from app.models.technical import Notification
from app.seed.__main__ import sid
from tests.test_identity import auth, login, make_user

pytestmark = pytest.mark.skipif(not os.getenv("DATABASE_URL"), reason="БД не налаштовано")
TRIGGER = "trg_audit_events_no_update_delete"


@pytest.fixture
def c():
    return TestClient(app)


def owner(*statements: str, **params) -> None:
    with create_engine(get_settings().sqlalchemy_url).begin() as conn:
        for s in statements:
            conn.execute(text(s), params)


@contextmanager
def forged(seq: int):
    """Власник бази вимкнув тригер і змінив запис; після блоку все повернуто."""
    with new_session() as db:
        original = db.get(AuditEvent, seq).details
    sql = "UPDATE audit_events SET details = :d WHERE seq = :s"
    off, on = (f"ALTER TABLE audit_events {w} TRIGGER {TRIGGER}" for w in ("DISABLE", "ENABLE"))
    owner(off, sql, on, s=seq, d='{"forged": true}')
    try:
        yield
    finally:
        owner(off, sql, on, s=seq, d=original)
        integrity.run_check("test")


def add_event() -> int:
    with new_session() as db:
        e = audit.append(
            db,
            action=AuditAction.SECURITY_INCIDENT,
            object_type="test",
            object_id='лапки " \\ таб\t й перенос\n',
            request_id="t",
            details={"текст": '«україна» \\ "   \u0007', "n": 1.5, "x": None},
        )
        db.commit()
        return e.seq


def notices(user_id) -> list[str]:
    with new_session() as db:
        return list(
            db.scalars(
                select(Notification.title)
                .where(Notification.user_id == user_id, Notification.kind == "AUDIT_INTEGRITY")
                .order_by(Notification.created_at)
            )
        )


def last_incident() -> AuditEvent:
    with new_session() as db:
        return db.scalars(
            select(AuditEvent).where(AuditEvent.object_id == "integrity").order_by(AuditEvent.seq.desc())
        ).first()


def test_database_computes_the_same_hash_as_the_application():
    add_event()
    with new_session() as db:
        diff = db.execute(
            text("SELECT seq FROM audit_events e WHERE gedh_audit_hash(e) <> hash LIMIT 1")
        ).first()
        assert diff is None
        r = integrity.check(db)
        assert r.ok and r.checked == r.last_seq and audit.verify_chain(db) is None


def test_database_rejects_a_record_that_breaks_the_chain():
    """Навіть власник бази не вставить запис, який не продовжує ланцюжок, і не пересуне голову."""
    copy = (
        "INSERT INTO audit_events SELECT (e).* FROM (SELECT jsonb_populate_record(a, "
        "jsonb_build_object('seq', t.last_seq + CAST(:n AS int), 'prev_hash', t.last_hash, "
        "'hash', CAST(:h AS text))) AS e "
        "FROM audit_events a, audit_trail t WHERE a.seq = t.last_seq) q"
    )
    for n in (1, 2):
        with pytest.raises(DBAPIError, match="не продовжує ланцюжок"):
            owner(copy, n=n, h="f" * 64)
    with pytest.raises(DBAPIError, match="голова ланцюжка"):
        owner("UPDATE audit_trail SET last_seq = last_seq + 1")


def test_broken_chain_stops_operations_and_tells_the_right_people(c):
    officer, admin, analyst = make_user(Role.DG_OFFICER), make_user(Role.ADMIN), make_user(Role.ANALYST)
    h_admin, h_officer = auth(login(c, admin.email)), auth(login(c, officer.email))
    provider = make_user(Role.DATA_PROVIDER, org_id=sid("org", "stat_ukr"))
    h_provider = auth(login(c, provider.email))
    prices = f"/api/datasets/{sid('dataset', 'ukr_prices')}/observations"
    org = {"name": "S-52", "type": "GOVERNMENT", "country_code": "UKR"}
    target = add_event()
    add_event()
    with forged(target):
        r = integrity.run_check("test")
        assert (r.ok, r.problem, r.first_broken_seq) == (False, "CHAIN", target)
        integrity.run_check("test")  # повторна перевірка не повторює сповіщень

        # DG-офіцер — номер запису; адміністратор — лише потреба відновлення (D-38)
        assert notices(officer.id) == ["порушено цілісність журналу аудиту"]
        assert notices(admin.id) == ["потрібне відновлення журналу аудиту"]
        assert notices(analyst.id) == []
        e = last_incident()
        assert e.action == AuditAction.SECURITY_INCIDENT and e.result == AuditResult.ERROR
        assert f'"first_broken_seq": {target}' in e.details

        # операції зупинено, змін у базі немає
        before = c.get("/api/organizations").json()
        for res in (
            c.post("/api/admin/organizations", headers=h_admin, json=org),
            c.get(prices, headers=h_provider),
        ):
            assert res.status_code == 503 and res.json()["detail"] == "AUDIT_CHAIN_BROKEN", res.text
        assert c.get("/api/organizations").json() == before
        with new_session() as db, pytest.raises(ApiError):
            service.run_connector(db, db.scalars(select(Connector)).first(), RunTrigger.MANUAL, "t")
        with pytest.raises(ApiError):
            apply_retention("t", datetime.now(UTC))
        daily = scheduler.run_job("daily", "test-broken")
        assert daily["backup"]["status"] == daily["retention"]["status"] == "skipped"
        assert "expired" in daily["grants"]  # закриття доступу не зупиняється

        # працюють вхід, журнал, відкриті дані й права людини на її дані
        assert login(c, analyst.email)
        page = c.get("/api/audit/events", headers=h_officer, params={"limit": 1}).json()
        assert page["integrity"]["ok"] is False and page["integrity"]["first_broken_seq"] == target
        assert c.get("/api/audit/integrity", headers=h_officer).json()["first_broken_seq"] == target
        assert c.get("/api/countries/UKR/profile", headers=h_provider).status_code in (200, 404)
        assert c.get("/api/me/export", headers=h_provider).status_code == 200

    assert notices(officer.id)[-1] == notices(admin.id)[-1] == "журнал аудиту відновлено"
    assert last_incident().result == AuditResult.SUCCESS
    assert c.get(prices, headers=h_provider).status_code == 200
    assert c.get("/api/audit/integrity", headers=h_officer).json()["ok"] is True


def test_forged_last_record_stops_the_next_operation_at_once(c):
    """Останню ланку звіряє сама операція — без очікування повної перевірки."""
    provider = make_user(Role.DATA_PROVIDER, org_id=sid("org", "stat_ukr"))
    h = auth(login(c, provider.email))
    target = add_event()
    with forged(target):
        r = c.get(f"/api/datasets/{sid('dataset', 'ukr_prices')}/observations", headers=h)
        assert r.status_code == 503 and audit.suspect.is_set()
    assert not audit.suspect.is_set()


def test_cut_tail_and_disabled_protection_are_found():
    add_event()
    engine = create_engine(get_settings().sqlalchemy_url)
    with engine.connect() as conn:
        trans = conn.begin()
        try:
            conn.execute(text(f"ALTER TABLE audit_events DISABLE TRIGGER {TRIGGER}"))
            r = integrity.check(Session(bind=conn))
            assert (r.ok, r.problem) == (False, "PROTECTION")
            last = conn.execute(text("SELECT max(seq) FROM audit_events")).scalar_one()
            conn.execute(text("DELETE FROM audit_events WHERE seq = :s"), {"s": last})
            r = integrity.check(Session(bind=conn))
            assert (r.problem, r.first_broken_seq) == ("CHAIN", last)
            assert audit.verify_chain(Session(bind=conn)) == last
            conn.execute(text("DELETE FROM audit_events WHERE seq = 2"))
            assert integrity.check(Session(bind=conn)).first_broken_seq == 2
            assert audit.verify_chain(Session(bind=conn)) == 2
        finally:
            trans.rollback()


def test_blocked_attempt_through_the_application_is_reported(c):
    """Якби зміна журналу прийшла через застосунок: база відмовляє, спроба — у журналі, DG-офіцер знає."""
    officer, attacker = make_user(Role.DG_OFFICER), make_user(Role.ANALYST)

    @app.get("/api/_test/tamper")
    def tamper() -> None:
        with new_session() as db:
            db.execute(text("UPDATE audit_events SET details = 'x' WHERE seq = 1"))

    r = c.get("/api/_test/tamper")
    app.router.routes.pop()
    assert r.status_code == 403 and r.json() == {"detail": "AUDIT_TAMPER_BLOCKED"}
    assert notices(officer.id) == ["відхилено спробу змінити журнал аудиту"]
    assert notices(attacker.id) == []
    with new_session() as db:
        e = db.scalars(
            select(AuditEvent)
            .where(AuditEvent.object_id == "GET /api/_test/tamper")
            .order_by(AuditEvent.seq.desc())
        ).first()
        assert e.result == AuditResult.DENIED and "AUDIT_TAMPER_BLOCKED" in e.details


def test_background_check_runs_after_operations(monkeypatch):
    """Після запису — одна повна перевірка у фоні; без нових записів — жодної."""
    ran = []
    monkeypatch.setattr(integrity, "run_check", lambda trigger: ran.append(trigger))
    monkeypatch.setattr(integrity, "get_settings", lambda: SimpleNamespace(scheduler_enabled=True))
    monkeypatch.setattr(integrity, "_last", float("-inf"))
    audit.dirty.set()
    for _ in range(5):
        integrity.kick()
    time.sleep(0.3)
    integrity.kick()
    assert ran == ["auto"] and not audit.dirty.is_set()

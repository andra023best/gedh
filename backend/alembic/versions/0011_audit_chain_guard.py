"""Охорона ланцюжка журналу аудиту (DG-17, DG-19; S-52): база сама не приймає запис, що рве ланцюжок.

1. `gedh_audit_hash(audit_events)` — той самий SHA-256, що `app.core.audit.compute_hash`, але в базі. Завдяки цьому
   весь журнал перевіряється одним запитом без вивантаження записів на сервер.
2. Тригер на INSERT: номер наступний, `prev_hash` — останній хеш, `hash` відповідає вмісту. Інакше вставку відхилено.
3. Голова ланцюжка `audit_trail` рухається рівно на один запис і лише на той, що справді є в журналі.
4. `audit_integrity` — результат останньої перевірки (один рядок). Поки `ok = false`, застосунок не виконує
   операцій, що мають потрапити в журнал (`app/core/audit.py`).

Revision ID: 0011
Revises: 0010
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0011"
down_revision: str | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

FORWARD_ONLY_0006 = """
        CREATE OR REPLACE FUNCTION gedh_audit_trail_forward_only() RETURNS trigger AS $$
        BEGIN
            IF TG_OP <> 'UPDATE' THEN
                RAISE EXCEPTION 'DG-19: голову ланцюжка журналу не можна видалити'
                    USING ERRCODE = 'insufficient_privilege';
            END IF;
            IF NEW.last_seq <= OLD.last_seq THEN
                RAISE EXCEPTION 'DG-19: номер ланцюжка журналу може лише зростати (% → %)', OLD.last_seq, NEW.last_seq
                    USING ERRCODE = 'check_violation';
            END IF;
            {extra}
            RETURN NEW;
        END $$ LANGUAGE plpgsql;
"""

NEXT_ONLY = """IF NEW.last_seq <> OLD.last_seq + 1 OR NOT EXISTS (
                SELECT 1 FROM audit_events e WHERE e.seq = NEW.last_seq AND e.hash = NEW.last_hash
            ) THEN
                RAISE EXCEPTION 'DG-19: голова ланцюжка має вказувати на щойно доданий запис (№ %)', NEW.last_seq
                    USING ERRCODE = 'insufficient_privilege';
            END IF;"""


def upgrade() -> None:
    op.create_table(
        "audit_integrity",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("ok", sa.Boolean(), nullable=False),
        sa.Column("problem", sa.String(length=20), nullable=True),
        sa.Column("first_broken_seq", sa.BigInteger(), nullable=True),
        sa.Column("checked", sa.BigInteger(), nullable=False),
        sa.Column("last_seq", sa.BigInteger(), nullable=False),
        sa.Column("checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("broken_since", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("id = 1", name=op.f("ck_audit_integrity_singleton")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_audit_integrity")),
    )
    op.execute("INSERT INTO audit_integrity (id, ok, checked, last_seq) VALUES (1, true, 0, 0)")
    # ключі — за абеткою, без пробілів: так само серіалізує json.dumps(sort_keys=True) у застосунку
    op.execute(
        """
        CREATE FUNCTION gedh_audit_hash(e audit_events) RETURNS text AS $$
            SELECT encode(sha256(convert_to(
                '{"action":' || to_json(e.action::text)::text
                || ',"actor_id":' || coalesce(to_json(e.actor_id::text)::text, 'null')
                || ',"actor_role":' || coalesce(to_json(e.actor_role::text)::text, 'null')
                || ',"details":' || to_json(e.details)::text
                || ',"object_id":' || to_json(e.object_id::text)::text
                || ',"object_type":' || to_json(e.object_type::text)::text
                || ',"occurred_at":"' || to_char(e.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS')
                || CASE WHEN date_part('microseconds', e.occurred_at)::bigint % 1000000 = 0 THEN ''
                        ELSE to_char(e.occurred_at AT TIME ZONE 'UTC', '.US') END || '+00:00"'
                || ',"on_behalf_of_id":' || coalesce(to_json(e.on_behalf_of_id::text)::text, 'null')
                || ',"request_id":' || to_json(e.request_id::text)::text
                || ',"result":' || to_json(e.result::text)::text
                || ',"seq":' || e.seq::text || '}' || e.prev_hash, 'UTF8')), 'hex')
        $$ LANGUAGE sql STABLE;

        CREATE FUNCTION gedh_audit_events_next_only() RETURNS trigger AS $$
        DECLARE t audit_trail;
        BEGIN
            SELECT * INTO t FROM audit_trail WHERE id = 1;
            IF NEW.seq <> t.last_seq + 1 OR NEW.prev_hash <> t.last_hash OR NEW.hash <> gedh_audit_hash(NEW) THEN
                RAISE EXCEPTION 'DG-19: запис № % не продовжує ланцюжок журналу аудиту', NEW.seq
                    USING ERRCODE = 'insufficient_privilege';
            END IF;
            RETURN NEW;
        END $$ LANGUAGE plpgsql;

        CREATE TRIGGER trg_audit_events_next_only
            BEFORE INSERT ON audit_events
            FOR EACH ROW EXECUTE FUNCTION gedh_audit_events_next_only();
        """
    )
    op.execute(FORWARD_ONLY_0006.replace("{extra}", NEXT_ONLY))


def downgrade() -> None:
    op.execute(FORWARD_ONLY_0006.replace("{extra}", ""))
    op.execute(
        """
        DROP TRIGGER trg_audit_events_next_only ON audit_events;
        DROP FUNCTION gedh_audit_events_next_only();
        DROP FUNCTION gedh_audit_hash(audit_events);
        """
    )
    op.drop_table("audit_integrity")

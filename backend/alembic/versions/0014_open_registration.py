"""Реєстрація без адміністратора для відкритих даних; блокування записів (FR-01 – FR-04, UC-01, UC-02; S-59).

- Записи, що чекали схвалення (PENDING_REVIEW), стають чинними; заявки організацій лишаються в черзі.
- Заявок «від себе» більше немає: мета й посада особистого запису не потрібні, тому їх стерто (мінімізація, DG-24).
  Це незворотно: downgrade повертає лише схему.
- Статус BLOCKED і причина блокування.

Revision ID: 0014
Revises: 0013
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD = "'PENDING_EMAIL', 'PENDING_REVIEW', 'ACTIVE', 'REJECTED', 'DEACTIVATED', 'ANONYMIZED'"


def status_check(values: str) -> None:
    op.drop_constraint(op.f("ck_users_accountstatus"), "users", type_="check")
    op.create_check_constraint(op.f("ck_users_accountstatus"), "users", f"status IN ({values})")


def upgrade() -> None:
    status_check(OLD + ", 'BLOCKED'")
    op.add_column("users", sa.Column("blocked_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("users", sa.Column("blocked_reason", sa.Text(), nullable=True))
    # раніше відхилені «від себе»: строк 30 днів до анонімізації рахувався від рішення — переносимо його
    op.execute(
        """
        UPDATE users SET status = 'DEACTIVATED', deactivated_at = COALESCE(r.decided_at, now())
        FROM registration_requests r
        WHERE r.user_id = users.id AND users.status = 'REJECTED' AND r.account_type = 'INDIVIDUAL'
        """
    )
    op.execute("DELETE FROM registration_requests WHERE account_type = 'INDIVIDUAL'")
    op.execute("UPDATE users SET status = 'ACTIVE' WHERE status = 'PENDING_REVIEW'")
    op.execute(
        """
        UPDATE users SET position = NULL
        WHERE role = 'ANALYST' AND organization_id IS NULL AND position IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM registration_requests r WHERE r.user_id = users.id)
        """
    )


def downgrade() -> None:
    op.execute("UPDATE users SET status = 'DEACTIVATED' WHERE status = 'BLOCKED'")
    op.drop_column("users", "blocked_reason")
    op.drop_column("users", "blocked_at")
    status_check(OLD)

"""Пріоритет сповіщень і назва пристрою входу (FR-29, UC-21; S-57).

- `notifications.priority`: INFO — до відома, ATTENTION — чекає дії людини, CRITICAL — збій чи загроза.
- `sessions.device` — коротка назва («Windows 11 · Chrome»), без IP і повного User-Agent (мінімізація, DG-24);
  `sessions.started_at` — перший вхід: під час оновлення токена створюється новий рядок, і час губився б.

Revision ID: 0013
Revises: 0012
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "notifications", sa.Column("priority", sa.String(length=10), server_default="INFO", nullable=False)
    )
    op.create_check_constraint(
        op.f("ck_notifications_priority"), "notifications", "priority IN ('INFO', 'ATTENTION', 'CRITICAL')"
    )
    op.add_column("sessions", sa.Column("device", sa.String(length=60), nullable=True))
    op.add_column("sessions", sa.Column("started_at", sa.DateTime(timezone=True), nullable=True))
    op.execute("UPDATE sessions SET started_at = issued_at")
    # наявні сповіщення — за видом і заголовком
    op.execute(
        """
        UPDATE notifications SET priority = CASE
            WHEN kind = 'AUDIT_INTEGRITY' AND title <> 'журнал аудиту відновлено' THEN 'CRITICAL'
            WHEN kind IN ('REVIEW_REMINDER', 'GRANT_EXPIRY_REMINDER', 'SECURITY') THEN 'ATTENTION'
            WHEN title ~ '(нова заявка|заявка на ваші дані|відповідь на уточнення|відхилено|потребує уточнення)'
              THEN 'ATTENTION'
            WHEN title ~ '(призупинено|новий набір на перевірку|строк дозволу завершився)' THEN 'ATTENTION'
            WHEN text LIKE '%прийміть угоду%' THEN 'ATTENTION'
            ELSE 'INFO' END
        """
    )


def downgrade() -> None:
    op.drop_column("sessions", "started_at")
    op.drop_column("sessions", "device")
    op.drop_constraint(op.f("ck_notifications_priority"), "notifications", type_="check")
    op.drop_column("notifications", "priority")

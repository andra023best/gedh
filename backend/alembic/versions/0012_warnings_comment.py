"""Пояснення постачальника до попереджень якості — поруч зі звітом (UC-12 AC1, UC-13; S-53, T-17).

Раніше воно лишалося тільки в журналі аудиту, якого на сторінці перевірки немає. Уже надані пояснення
переносяться з журналу (він не змінюється).

Revision ID: 0012
Revises: 0011
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0012"
down_revision: str | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("quality_reports", sa.Column("warnings_comment", sa.Text(), nullable=True))
    op.execute(
        """
        UPDATE quality_reports q SET warnings_comment = s.comment
        FROM (
            SELECT DISTINCT ON (object_id) object_id, (details::jsonb) ->> 'comment' AS comment
            FROM audit_events
            WHERE action = 'DATASET_UPLOAD' AND object_type = 'dataset_version'
              AND details LIKE '%"WARNINGS_CONFIRMED"%'
            ORDER BY object_id, seq DESC
        ) s
        WHERE s.object_id = q.version_id::text
        """
    )


def downgrade() -> None:
    op.drop_column("quality_reports", "warnings_comment")

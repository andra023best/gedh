"""Нікнейм замість обов'язкового ПІБ (FR-01, UC-01, UC-21; S-60).

Наявним користувачам — випадковий нікнейм «user-…» (змінюється в профілі); їхній ПІБ не змінюється.
Downgrade: порожній ПІБ замінюється нікнеймом, бо раніше поле було обов'язковим.

Revision ID: 0015
Revises: 0014
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("users", sa.Column("nickname", sa.String(30), nullable=True))
    op.execute("UPDATE users SET nickname = 'user-' || substr(md5(random()::text || id::text), 1, 12)")
    op.alter_column("users", "nickname", nullable=False)
    op.create_index("uq_users_nickname_lower", "users", [sa.text("lower(nickname)")], unique=True)
    op.alter_column("users", "full_name", existing_type=sa.String(200), nullable=True)


def downgrade() -> None:
    op.execute("UPDATE users SET full_name = nickname WHERE full_name IS NULL")
    op.alter_column("users", "full_name", existing_type=sa.String(200), nullable=False)
    op.drop_index("uq_users_nickname_lower", table_name="users")
    op.drop_column("users", "nickname")

"""IPAM: ip_reservation Server-Abgleich (fqdn + Querlink)

Revision ID: a3b4c5d6e7f8
Revises: f2a3b4c5d6e7
Create Date: 2026-11-30 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "a3b4c5d6e7f8"
down_revision: str | Sequence[str] | None = "f2a3b4c5d6e7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("ip_reservation", sa.Column("fqdn", sa.String(length=255), nullable=True))
    op.add_column(
        "ip_reservation",
        sa.Column("linked_server_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.add_column(
        "ip_reservation", sa.Column("linked_server_kind", sa.String(length=16), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("ip_reservation", "linked_server_kind")
    op.drop_column("ip_reservation", "linked_server_id")
    op.drop_column("ip_reservation", "fqdn")

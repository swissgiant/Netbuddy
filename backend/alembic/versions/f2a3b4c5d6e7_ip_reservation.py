"""IPAM: ip_reservation (feste IP-Liste)

Revision ID: f2a3b4c5d6e7
Revises: e1f2a3b4c5d6
Create Date: 2026-11-30 10:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "f2a3b4c5d6e7"
down_revision: str | Sequence[str] | None = "e1f2a3b4c5d6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ip_reservation_status = postgresql.ENUM(
    "active",
    "free",
    "reserved",
    "unknown",
    name="ip_reservation_status",
    create_type=False,
)


def upgrade() -> None:
    bind = op.get_bind()
    ip_reservation_status.create(bind, checkfirst=True)

    op.create_table(
        "ip_reservation",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("ip", postgresql.INET(), nullable=False),
        sa.Column("hostname", sa.String(length=255), nullable=True),
        sa.Column("site_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("zone", sa.String(length=32), nullable=True),
        sa.Column("status", ip_reservation_status, server_default="active", nullable=False),
        sa.Column("source", sa.String(length=64), server_default="manual-list", nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("last_verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("verified_result", sa.String(length=32), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["site_id"], ["site.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_ip_reservation_ip", "ip_reservation", ["ip"])
    op.create_index("ix_ip_reservation_site_id", "ip_reservation", ["site_id"])
    op.create_index(
        "uq_ip_reservation_ip_active",
        "ip_reservation",
        ["ip"],
        unique=True,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_ip_reservation_ip_active", table_name="ip_reservation")
    op.drop_index("ix_ip_reservation_site_id", table_name="ip_reservation")
    op.drop_index("ix_ip_reservation_ip", table_name="ip_reservation")
    op.drop_table("ip_reservation")
    ip_reservation_status.drop(op.get_bind(), checkfirst=True)

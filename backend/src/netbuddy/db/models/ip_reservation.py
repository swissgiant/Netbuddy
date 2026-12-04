"""Feste IP-Reservierung (IPAM-lite).

Die vom Admin manuell gepflegte Liste fest vergebener IPs (Server, Switches, OOB/DRAC, Storage,
DMZ, Gebäudetechnik, externe IPs) als DB-Kategorie. Basis für „nächste freie Adresse in diesem
Subnetz finden und eintragen" (:mod:`netbuddy.services.ipam`): „frei" = weder hier reserviert noch
im Inventar/ARP bekannt, beim Zuweisen zusätzlich live über die FortiGate-ARP-Tabelle verifiziert.
"""

import enum
import uuid
from datetime import datetime

from sqlalchemy import DateTime, Enum, ForeignKey, Index, String, Text, text
from sqlalchemy.dialects.postgresql import INET, UUID
from sqlalchemy.orm import Mapped, mapped_column

from netbuddy.db.base import Base, SoftDeleteMixin, TimestampMixin
from netbuddy.db.types import enum_values


class IpReservationStatus(enum.StrEnum):
    """Zustand einer Reservierung."""

    ACTIVE = "active"  # in Benutzung
    FREE = "free"  # stillgelegt, wieder vergebbar (z.B. in Betrieb genommene '--'-Zeile)
    RESERVED = "reserved"  # sichtbar geblockt, aber nie automatisch vergeben (namenlose Slots)
    UNKNOWN = "unknown"  # unklar ('???')


class IpReservation(TimestampMixin, SoftDeleteMixin, Base):
    __tablename__ = "ip_reservation"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    ip: Mapped[str] = mapped_column(INET(), nullable=False, index=True)
    hostname: Mapped[str | None] = mapped_column(String(255), nullable=True)
    site_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("site.id", ondelete="SET NULL"), nullable=True, index=True
    )
    # Kategorie: server | infra | oob | storage | dmz | machine | external | unknown
    zone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    status: Mapped[IpReservationStatus] = mapped_column(
        Enum(IpReservationStatus, name="ip_reservation_status", values_callable=enum_values),
        nullable=False,
        server_default=IpReservationStatus.ACTIVE.value,
    )
    source: Mapped[str | None] = mapped_column(
        String(64), nullable=True, server_default="manual-list"
    )
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Letzter Live-Check (FortiGate-ARP) beim Zuweisen
    last_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    verified_result: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # Abgleich gegen die Serverliste (physical/virtual): voller DNS-Name + Querlink
    fqdn: Mapped[str | None] = mapped_column(String(255), nullable=True)
    linked_server_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    linked_server_kind: Mapped[str | None] = mapped_column(String(16), nullable=True)

    __table_args__ = (
        Index(
            "uq_ip_reservation_ip_active",
            "ip",
            unique=True,
            postgresql_where=text("deleted_at IS NULL"),
        ),
    )

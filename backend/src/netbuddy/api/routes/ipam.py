"""IPAM — feste IP-Reservierungen: Liste/CRUD, freie-Adresse-Suche und Zuweisung.

Siehe :mod:`netbuddy.services.ipam` für die Parser-/Free-/Allocate-Logik.
"""

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy import select

from netbuddy.api.deps import CurrentUserDep, SessionDep
from netbuddy.db.models import IpReservation, IpReservationStatus, Site
from netbuddy.services import ipam
from netbuddy.services.audit import audit
from netbuddy.services.sites_net import site_for_ip

router = APIRouter(prefix="/ipam", tags=["ipam"])


class IpReservationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    @field_validator("ip", mode="before")
    @classmethod
    def _ip_str(cls, v: object) -> str:
        return str(v)

    id: uuid.UUID
    ip: str
    hostname: str | None
    site_id: uuid.UUID | None
    site_name: str | None = None
    zone: str | None
    status: IpReservationStatus
    source: str | None
    notes: str | None
    last_verified_at: datetime | None
    verified_result: str | None
    fqdn: str | None = None
    linked_server_id: uuid.UUID | None = None
    linked_server_kind: str | None = None
    created_at: datetime


class IpReservationCreate(BaseModel):
    ip: str
    hostname: str | None = None
    zone: str | None = None
    status: IpReservationStatus = IpReservationStatus.ACTIVE
    notes: str | None = None


class IpReservationUpdate(BaseModel):
    hostname: str | None = None
    zone: str | None = None
    status: IpReservationStatus | None = None
    notes: str | None = None
    site_id: uuid.UUID | None = None


class AllocateRequest(BaseModel):
    hostname: str
    site_id: uuid.UUID | None = None  # Standort -> Server-Subnetz automatisch
    cidr: str | None = None  # alternativ direktes Subnetz
    zone: str | None = None
    do_live_verify: bool = True
    do_ping: bool = True


class ImportRequest(BaseModel):
    text: str


async def _site_names(session: SessionDep) -> dict[uuid.UUID, str]:
    return {sid: name for sid, name in (await session.execute(select(Site.id, Site.name))).all()}


def _read(row: IpReservation, names: dict[uuid.UUID, str]) -> IpReservationRead:
    out = IpReservationRead.model_validate(row)
    out.ip = str(row.ip)
    out.site_name = names.get(row.site_id) if row.site_id else None
    return out


async def _get_or_404(session: SessionDep, row_id: uuid.UUID) -> IpReservation:
    row = await session.get(IpReservation, row_id)
    if row is None or row.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Reservierung nicht gefunden"
        )
    return row


@router.get("/reservations", response_model=list[IpReservationRead])
async def list_reservations(
    session: SessionDep,
    site_id: uuid.UUID | None = None,
    zone: str | None = None,
    status_filter: Annotated[IpReservationStatus | None, Query(alias="status")] = None,
    q: str | None = None,
) -> list[IpReservationRead]:
    stmt = select(IpReservation).where(IpReservation.deleted_at.is_(None))
    if site_id is not None:
        stmt = stmt.where(IpReservation.site_id == site_id)
    if zone:
        stmt = stmt.where(IpReservation.zone == zone)
    if status_filter is not None:
        stmt = stmt.where(IpReservation.status == status_filter)
    rows = (await session.execute(stmt)).scalars().all()
    if q:
        needle = q.lower()
        rows = [
            r for r in rows if needle in str(r.ip).lower() or needle in (r.hostname or "").lower()
        ]
    # natürliche Sortierung nach IP
    import ipaddress

    rows = sorted(rows, key=lambda r: ipaddress.ip_address(str(r.ip)))
    names = await _site_names(session)
    return [_read(r, names) for r in rows]


@router.post("/reservations", response_model=IpReservationRead, status_code=status.HTTP_201_CREATED)
async def create_reservation(
    body: IpReservationCreate, session: SessionDep, user: CurrentUserDep
) -> IpReservationRead:
    existing = (
        (
            await session.execute(
                select(IpReservation).where(
                    IpReservation.ip == body.ip, IpReservation.deleted_at.is_(None)
                )
            )
        )
        .scalars()
        .first()
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"{body.ip} ist bereits reserviert ({existing.hostname or '—'})",
        )
    row = IpReservation(
        ip=body.ip,
        hostname=body.hostname,
        zone=body.zone or ipam.zone_for_ip(body.ip),
        status=body.status,
        notes=body.notes,
        site_id=await site_for_ip(session, body.ip),
        source="manual",
    )
    session.add(row)
    await session.flush()
    await audit(session, user, "ip.reserve", body.ip, {"hostname": body.hostname})
    return _read(row, await _site_names(session))


@router.patch("/reservations/{row_id}", response_model=IpReservationRead)
async def update_reservation(
    row_id: uuid.UUID, body: IpReservationUpdate, session: SessionDep, user: CurrentUserDep
) -> IpReservationRead:
    row = await _get_or_404(session, row_id)
    for key, value in body.model_dump(exclude_unset=True).items():
        setattr(row, key, value)
    await session.flush()
    await audit(session, user, "ip.update", str(row.ip), body.model_dump(exclude_unset=True))
    return _read(row, await _site_names(session))


@router.delete("/reservations/{row_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_reservation(row_id: uuid.UUID, session: SessionDep, user: CurrentUserDep) -> None:
    row = await _get_or_404(session, row_id)
    row.deleted_at = datetime.now().astimezone()
    await audit(session, user, "ip.delete", str(row.ip), {})


@router.get("/free", response_model=list[str])
async def find_free(
    session: SessionDep, cidr: str, limit: int = 20, start: str | None = None
) -> list[str]:
    try:
        return await ipam.free_ips(session, cidr, limit=limit, start=start)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=f"Ungültiges CIDR: {exc}"
        ) from exc


@router.post("/allocate", response_model=IpReservationRead, status_code=status.HTTP_201_CREATED)
async def allocate_ip(
    body: AllocateRequest, session: SessionDep, user: CurrentUserDep
) -> IpReservationRead:
    cidr = body.cidr
    if cidr is None:
        if body.site_id is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="Standort oder Subnetz nötig"
            )
        cidr = await ipam.server_subnet_for_site(session, body.site_id)
        if cidr is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Kein Server-Subnetz für diesen Standort bekannt",
            )
    try:
        row = await ipam.allocate(
            session,
            cidr=cidr,
            hostname=body.hostname,
            zone=body.zone,
            actor=user,
            do_live_verify=body.do_live_verify,
            do_ping=body.do_ping,
        )
    except ipam.AllocationError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=f"Ungültiges CIDR: {exc}"
        ) from exc
    return _read(row, await _site_names(session))


@router.post("/match", response_model=ipam.MatchReport)
async def match_against_servers(session: SessionDep, user: CurrentUserDep) -> ipam.MatchReport:
    """Reservierungen gegen die Serverliste (physical/virtual) abgleichen: FQDN + Querlink setzen,
    verwaiste Einträge (Server gelöscht) und fehlende Server melden."""
    report = await ipam.match_servers(session)
    await audit(
        session,
        user,
        "ip.match",
        "servers",
        {
            "matched": report.matched,
            "unmatched": len(report.server_unmatched),
            "missing": len(report.servers_not_in_list),
        },
    )
    return report


@router.post("/import", response_model=ipam.ImportSummary)
async def import_list(
    body: ImportRequest,
    session: SessionDep,
    user: CurrentUserDep,
    dry_run: bool = True,
) -> ipam.ImportSummary:
    summary = await ipam.import_fixed_list(session, body.text, dry_run=dry_run)
    if not dry_run:
        await audit(
            session,
            user,
            "ip.import",
            "fixed-list",
            {"created": len(summary.created), "updated": len(summary.updated)},
        )
    return summary

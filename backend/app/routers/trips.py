from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Response
from sqlalchemy import delete, func, select, update

from ..db import Database
from ..models import Observation, Trip
from ..schemas import TripDetail, TripFields, TripListItem, TripPage, TripRead

router = APIRouter(prefix="/trips", tags=["trips"])


def get_trip(trip_id: int, db: Database) -> Trip:
    trip = db.get(Trip, trip_id)
    if trip is None:
        raise HTTPException(404, "未找到该出行")
    return trip


@router.get("", response_model=TripPage)
def list_trips(
    db: Database,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
):
    counts = (
        select(func.count(Observation.id))
        .where(Observation.trip_id == Trip.id)
        .scalar_subquery()
    )
    total = db.scalar(select(func.count()).select_from(Trip))
    rows = db.execute(
        select(Trip, counts)
        .order_by(Trip.date.desc(), Trip.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    items = [
        TripListItem(**TripRead.model_validate(trip).model_dump(), observation_count=count)
        for trip, count in rows
    ]
    return TripPage(items=items, total=total, page=page, page_size=page_size)


@router.post("", response_model=TripRead, status_code=201)
def create_trip(data: TripFields, db: Database):
    trip = Trip(**data.model_dump())
    db.add(trip)
    db.commit()
    return trip


@router.get("/{trip_id}", response_model=TripDetail)
def read_trip(trip_id: int, db: Database):
    trip = get_trip(trip_id, db)
    observations = db.scalars(
        select(Observation)
        .where(Observation.trip_id == trip_id)
        .order_by(Observation.observed_at, Observation.id)
    ).all()
    return TripDetail(**TripRead.model_validate(trip).model_dump(), observations=observations)


@router.put("/{trip_id}", response_model=TripRead)
def update_trip(trip_id: int, data: TripFields, db: Database):
    trip = get_trip(trip_id, db)
    for field, value in data.model_dump().items():
        setattr(trip, field, value)
    db.commit()
    return trip


@router.delete("/{trip_id}", status_code=204)
def delete_trip(trip_id: int, db: Database):
    # Clear the existing foreign key and delete the trip in the same transaction.
    db.execute(
        update(Observation).where(Observation.trip_id == trip_id)
        .values(trip_id=None, version=func.lower(func.hex(func.randomblob(16))))
    )
    deleted_id = db.scalar(delete(Trip).where(Trip.id == trip_id).returning(Trip.id))
    if deleted_id is None:
        raise HTTPException(404, "未找到该出行")
    db.commit()
    return Response(status_code=204)

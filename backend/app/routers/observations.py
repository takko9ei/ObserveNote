from datetime import UTC, date, datetime, time
from typing import Annotated
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Query, Request, Response
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import joinedload

from ..db import Database
from ..models import Observation, Photo, Species, Trip
from ..photo_storage import delete_photo_files
from ..schemas import ObservationFields, ObservationPage, ObservationRead, ObservationUpdate, SpeciesObservation
from .species import match_names

router = APIRouter(prefix="/observations", tags=["observations"])
TOKYO = ZoneInfo("Asia/Tokyo")


def get_observation(observation_id: int, db: Database) -> Observation:
    observation = db.get(Observation, observation_id)
    if observation is None:
        raise HTTPException(404, "未找到该观察")
    return observation


def validate_references(data: ObservationFields, db: Database):
    if db.get(Species, data.species_id) is None:
        raise HTTPException(422, "所选物种不存在")
    if data.trip_id is not None and db.get(Trip, data.trip_id) is None:
        raise HTTPException(422, "所属出行不存在")


@router.get("", response_model=ObservationPage)
def list_observations(
    db: Database,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
    q: str = "",
    location: str = "",
    group: str = "",
    date_from: date | None = None,
    date_to: date | None = None,
):
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, "结束日期不能早于开始日期")
    statement = select(Observation)
    if group := group.strip():
        statement = statement.where(Observation.species.has(Species.group == group))
    if query := q.strip():
        statement = statement.join(Observation.species).where(
            or_(
                match_names(query),
                Observation.location_name.icontains(query, autoescape=True),
                Observation.notes.icontains(query, autoescape=True),
            )
        )
    if location_query := location.strip():
        statement = statement.where(Observation.location_name.icontains(location_query, autoescape=True))
    # SQLite stores naive UTC timestamps. Both Tokyo calendar dates are inclusive.
    if date_from and date_from > date.min:
        start = datetime.combine(date_from, time.min, TOKYO).astimezone(UTC)
        statement = statement.where(Observation.observed_at >= start.replace(tzinfo=None))
    if date_to:
        end = datetime.combine(date_to, time.max, TOKYO).astimezone(UTC)
        statement = statement.where(Observation.observed_at <= end.replace(tzinfo=None))
    total = db.scalar(select(func.count()).select_from(statement.subquery()))
    ordered = statement.options(joinedload(Observation.species)).order_by(
        Observation.observed_at.desc(), Observation.id.desc()
    )
    items = db.scalars(ordered.offset((page - 1) * page_size).limit(page_size)).all()
    return ObservationPage(items=items, total=total, page=page, page_size=page_size)


@router.post("", response_model=ObservationRead, status_code=201)
def create_observation(data: ObservationFields, db: Database):
    validate_references(data, db)
    observation = Observation(**data.model_dump())
    db.add(observation)
    db.commit()
    return observation


@router.get("/duplicates", response_model=list[SpeciesObservation])
def find_duplicates(
    db: Database,
    species_id: Annotated[int, Query(gt=0)],
    observed_at: datetime,
    location_name: str,
    observation_id: Annotated[int, Query(gt=0)] | None = None,
):
    location = location_name.strip().casefold()
    if not location:
        return []
    try:
        day = ObservationFields.normalize_timestamp(observed_at).astimezone(TOKYO).date()
    except OverflowError as exc:
        raise HTTPException(422, "日期超出支持范围") from exc

    statement = select(Observation).where(Observation.species_id == species_id)
    if day > date.min:
        start = datetime.combine(day, time.min, TOKYO).astimezone(UTC)
        statement = statement.where(Observation.observed_at >= start.replace(tzinfo=None))
    end = datetime.combine(day, time.max, TOKYO).astimezone(UTC)
    statement = statement.where(Observation.observed_at <= end.replace(tzinfo=None))
    if observation_id is not None:
        statement = statement.where(Observation.id != observation_id)

    candidates = db.scalars(statement.order_by(Observation.observed_at.desc(), Observation.id.desc()))
    return [record for record in candidates if record.location_name.strip().casefold() == location]


@router.get("/{observation_id}", response_model=ObservationRead)
def read_observation(observation_id: int, db: Database):
    return get_observation(observation_id, db)


@router.put("/{observation_id}", response_model=ObservationRead)
def update_observation(observation_id: int, data: ObservationUpdate, db: Database):
    # Serialize the version check and write with other SQLite writers.
    db.execute(text("BEGIN IMMEDIATE"))
    observation = get_observation(observation_id, db)
    if observation.version != data.version:
        raise HTTPException(409, "这条观察已被其他编辑修改。请先复制未保存的内容，再刷新页面查看最新版本。")
    validate_references(data, db)
    for field, value in data.model_dump(exclude={"version"}).items():
        setattr(observation, field, value)
    observation.version = uuid4().hex
    db.flush()
    db.refresh(observation)
    saved = ObservationRead.model_validate(observation)
    db.commit()
    return saved


@router.delete("/{observation_id}", status_code=204)
def delete_observation(observation_id: int, request: Request, db: Database):
    # Hold the SQLite write lock while collecting paths for the cascading delete.
    db.execute(text("BEGIN IMMEDIATE"))
    observation = get_observation(observation_id, db)
    paths = db.execute(
        select(Photo.file_path, Photo.thumb_path).where(Photo.observation_id == observation_id)
    ).all()
    db.delete(observation)
    db.commit()
    for file_path, thumb_path in paths:
        delete_photo_files(request.app.state.upload_dir, file_path, thumb_path)
    return Response(status_code=204)

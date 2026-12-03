from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request, Response
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import joinedload

from ..db import Database
from ..models import Observation, Photo, Species, Trip
from ..photo_storage import delete_photo_files
from ..schemas import ObservationFields, ObservationPage, ObservationRead
from .species import match_names

router = APIRouter(prefix="/observations", tags=["observations"])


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
):
    statement = select(Observation)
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


@router.get("/{observation_id}", response_model=ObservationRead)
def read_observation(observation_id: int, db: Database):
    return get_observation(observation_id, db)


@router.put("/{observation_id}", response_model=ObservationRead)
def update_observation(observation_id: int, data: ObservationFields, db: Database):
    observation = get_observation(observation_id, db)
    validate_references(data, db)
    for field, value in data.model_dump().items():
        setattr(observation, field, value)
    db.commit()
    return observation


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

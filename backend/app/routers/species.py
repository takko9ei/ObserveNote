from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.sqlite import insert

from ..db import Database
from ..models import Observation, Species
from ..schemas import SpeciesCreate, SpeciesDetail, SpeciesListItem, SpeciesObservation, SpeciesRead

router = APIRouter(prefix="/species", tags=["species"])


def match_names(query: str):
    return or_(*(
        column.icontains(query, autoescape=True)
        for column in (Species.name_zh, Species.name_en, Species.scientific_name, Species.name_ja)
    ))


@router.get("", response_model=list[SpeciesListItem])
def list_species(
    db: Database, q: str = "", group: str = "", limit: Annotated[int | None, Query(ge=1)] = None
):
    counts = (
        select(func.count(Observation.id))
        .where(Observation.species_id == Species.id)
        .scalar_subquery()
    )
    statement = select(Species, counts).order_by(Species.name_zh, Species.id)
    if query := q.strip():
        statement = statement.where(match_names(query))
    if group := group.strip():
        statement = statement.where(Species.group == group)
    if limit is not None:
        statement = statement.limit(limit)
    return [
        SpeciesListItem(**SpeciesRead.model_validate(species).model_dump(), observation_count=count)
        for species, count in db.execute(statement)
    ]


@router.post("", response_model=SpeciesRead, status_code=201)
def create_species(data: SpeciesCreate, db: Database):
    statement = (
        insert(Species)
        .values(**data.model_dump(), is_custom=True)
        .on_conflict_do_nothing(index_elements=["scientific_name", "name_zh"])
        .returning(Species)
    )
    species = db.scalar(statement)
    if species is None:
        raise HTTPException(409, "学名和中文名相同的物种已存在")
    db.commit()
    return species


@router.get("/{species_id}", response_model=SpeciesDetail)
def read_species(species_id: int, db: Database):
    species = db.get(Species, species_id)
    if species is None:
        raise HTTPException(404, "未找到该物种")
    rows = db.execute(
        select(Observation.id, Observation.observed_at, Observation.location_name, Observation.count)
        .where(Observation.species_id == species_id)
        .order_by(Observation.observed_at.desc(), Observation.id.desc())
    )
    observations = [SpeciesObservation.model_validate(row) for row in rows]
    return SpeciesDetail(
        **SpeciesRead.model_validate(species).model_dump(),
        observations=observations,
        first_observed_at=observations[-1].observed_at if observations else None,
        last_observed_at=observations[0].observed_at if observations else None,
    )

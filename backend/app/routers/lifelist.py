from fastapi import APIRouter
from sqlalchemy import func, select

from ..db import Database
from ..models import Observation, Species
from ..schemas import LifeListItem, SpeciesSummary

router = APIRouter(tags=["lifelist"])


@router.get("/lifelist", response_model=list[LifeListItem])
def list_observed_species(db: Database):
    first = func.min(Observation.observed_at)
    rows = db.execute(
        select(Species, func.count(Observation.id), first, func.max(Observation.observed_at))
        .join(Observation, Observation.species_id == Species.id)
        .group_by(Species.id)
        .order_by(first, Species.name_zh, Species.id)
    )
    return [
        LifeListItem(
            **SpeciesSummary.model_validate(species).model_dump(),
            observation_count=count,
            first_observed_at=earliest,
            last_observed_at=latest,
        )
        for species, count, earliest, latest in rows
    ]

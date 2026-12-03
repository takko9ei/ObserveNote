from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import func, select

from ..db import Database
from ..models import Observation
from ..schemas import RankedLocation

router = APIRouter(tags=["locations"])


@router.get("/locations", response_model=list[RankedLocation])
def list_locations(db: Database, q: str = "", limit: Annotated[int, Query(ge=1)] = 10):
    name = func.trim(Observation.location_name, " \t\n\r\v\f\u3000")
    count = func.count(Observation.id)
    statement = (
        select(name.label("location_name"), count.label("observation_count"))
        .where(name != "")
        .group_by(name)
        .order_by(count.desc(), func.max(Observation.observed_at).desc(), name)
        .limit(limit)
    )
    if keyword := q.strip():
        statement = statement.where(name.icontains(keyword, autoescape=True))
    return db.execute(statement).mappings().all()

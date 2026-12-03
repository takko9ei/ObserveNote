from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import distinct, func, select

from ..db import Database
from ..models import Observation, Species
from ..schemas import SpeciesSummary, YearReport
from . import stats

router = APIRouter(prefix="/reports", tags=["reports"])
MIN_YEAR = 2000
MAX_YEAR = 2100


def tokyo_date(timestamp: datetime):
    return timestamp.replace(tzinfo=UTC).astimezone(stats.TOKYO).date()


@router.get("/years", response_model=list[int])
def get_report_years(db: Database):
    # Drop subsecond precision before shifting so SQLite cannot round up at midnight.
    tokyo_year = func.strftime("%Y", func.substr(Observation.observed_at, 1, 19), "+9 hours")
    years = {int(year) for year in db.scalars(select(tokyo_year).distinct()) if year is not None}
    return sorted(
        {year for year in years if MIN_YEAR <= year <= MAX_YEAR} | {stats.tokyo_now().year},
        reverse=True,
    )


@router.get("/year", response_model=YearReport)
def get_year_report(db: Database, year: Annotated[int | None, Query(ge=MIN_YEAR, le=MAX_YEAR)] = None):
    if year is None:
        year = stats.tokyo_now().year

    months = [stats.month_start(index) for index in range(year * 12, (year + 1) * 12 + 1)]
    start, end = (month.astimezone(UTC).replace(tzinfo=None) for month in (months[0], months[-1]))
    observed_at = Observation.observed_at
    in_year = (observed_at >= start, observed_at < end)
    total, locations, first, last = db.execute(
        select(func.count(Observation.id), func.count(distinct(Observation.location_name)),
               func.min(observed_at), func.max(observed_at)).where(*in_year)
    ).one()

    first_seen = func.min(observed_at)
    new_species = [
        {**SpeciesSummary.model_validate(species).model_dump(), "first_observed_date": tokyo_date(timestamp)}
        for species, timestamp in db.execute(
            select(Species, first_seen)
            .join(Observation, Observation.species_id == Species.id)
            .group_by(Species.id)
            .having(first_seen >= start, first_seen < end)
            .order_by(first_seen, Species.id)
        )
    ]

    return {
        "year": year,
        "total_observations": total,
        "species_count": len(new_species),
        "location_count": locations,
        "monthly": stats.monthly_stats(db, months),
        **stats.rankings(db, *in_year),
        "new_species": new_species,
        "first_observation_date": tokyo_date(first) if first is not None else None,
        "last_observation_date": tokyo_date(last) if last is not None else None,
    }

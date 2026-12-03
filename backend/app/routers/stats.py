from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter
from sqlalchemy import case, distinct, func, select

from ..db import Database
from ..models import Observation, Species
from ..schemas import DashboardStats, SpeciesSummary

router = APIRouter(tags=["stats"])
TOKYO = ZoneInfo("Asia/Tokyo")


def tokyo_now() -> datetime:
    return datetime.now(TOKYO)


def month_start(month_index: int) -> datetime:
    year, month = divmod(month_index, 12)
    return datetime(year, month + 1, 1, tzinfo=TOKYO)


def monthly_stats(db: Database, months: list[datetime]):
    labels = [month.strftime("%Y-%m") for month in months[:-1]]
    boundaries = [month.astimezone(UTC).replace(tzinfo=None) for month in months]
    observed_at = Observation.observed_at
    count = func.count(Observation.id)
    month_key = case(*[(observed_at < end, label) for label, end in zip(labels, boundaries[1:])])
    monthly_counts = dict(db.execute(
        select(month_key, count)
        .where(observed_at >= boundaries[0], observed_at < boundaries[-1])
        .group_by(month_key)
    ).all())
    return [{"month": label, "observation_count": monthly_counts.get(label, 0)} for label in labels]


def rankings(db: Database, *conditions):
    count = func.count(Observation.id)
    groups = db.execute(
        select(Species.group, count.label("observation_count"), func.count(distinct(Species.id)).label("species_count"))
        .join(Observation, Observation.species_id == Species.id)
        .where(*conditions)
        .group_by(Species.group)
        .order_by(count.desc(), Species.group)
    ).mappings().all()
    top_species = db.execute(
        select(Species, count)
        .join(Observation, Observation.species_id == Species.id)
        .where(*conditions)
        .group_by(Species.id)
        .order_by(count.desc(), Species.id)
        .limit(10)
    )
    top_locations = db.execute(
        select(Observation.location_name, count.label("observation_count"))
        .where(*conditions)
        .group_by(Observation.location_name)
        .order_by(count.desc(), Observation.location_name)
        .limit(10)
    ).mappings().all()
    return {
        "groups": groups,
        "top_species": [
            {**SpeciesSummary.model_validate(species).model_dump(), "observation_count": observations}
            for species, observations in top_species
        ],
        "top_locations": top_locations,
    }


@router.get("/stats", response_model=DashboardStats)
def get_stats(db: Database):
    now = tokyo_now()
    current_month = now.year * 12 + now.month - 1
    months = [month_start(index) for index in range(current_month - 11, current_month + 2)]
    # SQLite stores observed_at as naive UTC. Convert Tokyo boundaries before
    # comparing the original timestamps so fractional seconds stay intact.
    boundaries = [month.astimezone(UTC).replace(tzinfo=None) for month in months]
    year_start = month_start(now.year * 12).astimezone(UTC).replace(tzinfo=None)
    next_year = month_start((now.year + 1) * 12).astimezone(UTC).replace(tzinfo=None)
    observed_at = Observation.observed_at
    count = func.count(Observation.id)
    total, year_total, month_total, species_count, location_count = db.execute(
        select(
            count,
            count.filter(observed_at >= year_start, observed_at < next_year),
            count.filter(observed_at >= boundaries[-2], observed_at < boundaries[-1]),
            func.count(distinct(Observation.species_id)),
            func.count(distinct(Observation.location_name)),
        )
    ).one()

    recent = db.scalars(
        select(Observation).order_by(observed_at.desc(), Observation.id.desc()).limit(10)
    ).all()
    return {
        "total_observations": total,
        "year_observations": year_total,
        "month_observations": month_total,
        "species_count": species_count,
        "location_count": location_count,
        "monthly": monthly_stats(db, months),
        **rankings(db),
        "recent": recent,
    }

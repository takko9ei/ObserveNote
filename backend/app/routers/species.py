from fastapi import APIRouter, HTTPException
from sqlalchemy import or_, select

from ..db import Database
from ..models import Species
from ..schemas import SpeciesRead

router = APIRouter(prefix="/species", tags=["species"])


def match_names(query: str):
    return or_(
        Species.name_zh.icontains(query, autoescape=True),
        Species.name_en.icontains(query, autoescape=True),
        Species.scientific_name.icontains(query, autoescape=True),
    )


@router.get("", response_model=list[SpeciesRead])
def list_species(db: Database, q: str = ""):
    statement = select(Species).order_by(Species.name_zh, Species.id)
    if query := q.strip():
        statement = statement.where(match_names(query))
    return db.scalars(statement).all()


@router.get("/{species_id}", response_model=SpeciesRead)
def read_species(species_id: int, db: Database):
    species = db.get(Species, species_id)
    if species is None:
        raise HTTPException(404, "未找到该物种")
    return species

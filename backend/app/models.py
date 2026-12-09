from datetime import date as Date, datetime
from uuid import uuid4

from sqlalchemy import ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


class Species(Base):
    __tablename__ = "species"
    __table_args__ = (UniqueConstraint("scientific_name", "name_zh"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    group: Mapped[str]
    name_zh: Mapped[str]
    name_en: Mapped[str]
    scientific_name: Mapped[str]
    name_ja: Mapped[str | None]
    notes: Mapped[str | None]
    is_custom: Mapped[bool] = mapped_column(default=False)


class Trip(Base):
    __tablename__ = "trips"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str]
    date: Mapped[Date]
    location_name: Mapped[str]
    notes: Mapped[str | None]


class Observation(Base):
    __tablename__ = "observations"

    id: Mapped[int] = mapped_column(primary_key=True)
    species_id: Mapped[int] = mapped_column(ForeignKey("species.id"), index=True)
    observed_at: Mapped[datetime] = mapped_column(index=True)
    location_name: Mapped[str]
    latitude: Mapped[float | None]
    longitude: Mapped[float | None]
    count: Mapped[int] = mapped_column(default=1)
    notes: Mapped[str | None]
    trip_id: Mapped[int | None] = mapped_column(ForeignKey("trips.id"), index=True)
    version: Mapped[str] = mapped_column(default=lambda: uuid4().hex)
    species: Mapped[Species] = relationship(lazy="joined")


class Photo(Base):
    __tablename__ = "photos"

    id: Mapped[int] = mapped_column(primary_key=True)
    observation_id: Mapped[int] = mapped_column(
        ForeignKey("observations.id", ondelete="CASCADE"), index=True
    )
    file_path: Mapped[str]
    thumb_path: Mapped[str]
    caption: Mapped[str | None]

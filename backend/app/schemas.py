from datetime import UTC, datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

Location = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class SpeciesSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name_zh: str
    name_en: str
    scientific_name: str


class SpeciesRead(SpeciesSummary):
    group: str
    name_ja: str | None
    notes: str | None
    is_custom: bool


class ObservationFields(BaseModel):
    species_id: int = Field(gt=0)
    observed_at: datetime
    location_name: Location
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    count: int = Field(default=1, gt=0)
    notes: str | None = None
    trip_id: int | None = Field(default=None, gt=0)

    @field_validator("observed_at")
    @classmethod
    def normalize_timestamp(cls, value: datetime) -> datetime:
        return value.replace(tzinfo=value.tzinfo or UTC).astimezone(UTC)


class ObservationRead(ObservationFields):
    model_config = ConfigDict(from_attributes=True)

    id: int
    species: SpeciesSummary


class ObservationPage(BaseModel):
    items: list[ObservationRead]
    total: int
    page: int
    page_size: int


class SpeciesCreate(BaseModel):
    group: Location
    name_zh: Location
    name_en: Location
    scientific_name: Location
    name_ja: str | None = None
    notes: str | None = None


class SpeciesListItem(SpeciesRead):
    observation_count: int


class SpeciesObservation(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    observed_at: datetime
    location_name: str
    count: int

    @field_validator("observed_at")
    @classmethod
    def normalize_timestamp(cls, value: datetime) -> datetime:
        return ObservationFields.normalize_timestamp(value)


class SpeciesDetail(SpeciesRead):
    observations: list[SpeciesObservation]
    first_observed_at: datetime | None
    last_observed_at: datetime | None

from datetime import UTC, date as Date, datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

Location = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class SpeciesSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name_zh: str
    name_en: str
    scientific_name: str
    group: str


class SpeciesRead(SpeciesSummary):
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


class ObservationUpdate(ObservationFields):
    version: str = Field(min_length=1)


class ObservationRead(ObservationFields):
    model_config = ConfigDict(from_attributes=True)

    id: int
    version: str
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


class TripFields(BaseModel):
    title: Location
    date: Date
    location_name: Annotated[str, StringConstraints(strip_whitespace=True)] = ""
    notes: str | None = None


class TripRead(TripFields):
    model_config = ConfigDict(from_attributes=True)

    id: int


class TripListItem(TripRead):
    observation_count: int


class TripPage(BaseModel):
    items: list[TripListItem]
    total: int
    page: int
    page_size: int


class TripObservation(SpeciesObservation):
    species: SpeciesSummary


class TripDetail(TripRead):
    observations: list[TripObservation]


class LifeListItem(SpeciesSummary):
    observation_count: int
    first_observed_at: datetime
    last_observed_at: datetime

    @field_validator("first_observed_at", "last_observed_at")
    @classmethod
    def normalize_timestamp(cls, value: datetime) -> datetime:
        return ObservationFields.normalize_timestamp(value)


class MonthlyStats(BaseModel):
    month: str
    observation_count: int


class GroupStats(BaseModel):
    group: str
    observation_count: int
    species_count: int


class RankedSpecies(SpeciesSummary):
    observation_count: int


class RankedLocation(BaseModel):
    location_name: str
    observation_count: int


class DashboardStats(BaseModel):
    total_observations: int
    year_observations: int
    month_observations: int
    species_count: int
    location_count: int
    monthly: list[MonthlyStats]
    groups: list[GroupStats]
    top_species: list[RankedSpecies]
    top_locations: list[RankedLocation]
    recent: list[TripObservation]


class NewSpecies(SpeciesSummary):
    first_observed_date: Date


class YearReport(BaseModel):
    year: int
    total_observations: int
    species_count: int
    location_count: int
    monthly: list[MonthlyStats]
    groups: list[GroupStats]
    top_species: list[RankedSpecies]
    top_locations: list[RankedLocation]
    new_species: list[NewSpecies]
    first_observation_date: Date | None
    last_observation_date: Date | None


class PhotoCaption(BaseModel):
    caption: str | None


class PhotoRead(PhotoCaption):
    id: int
    observation_id: int
    file_url: str
    thumb_url: str


class PhotoWallItem(PhotoRead):
    observation: TripObservation


class PhotoPage(BaseModel):
    items: list[PhotoWallItem]
    total: int
    page: int
    page_size: int

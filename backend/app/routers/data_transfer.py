import csv
from collections import Counter
from datetime import datetime
from io import StringIO
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..db import Database
from ..models import Observation, Photo, Species, Trip
from ..schemas import ObservationFields, SpeciesRead, TripRead

router = APIRouter(tags=["data"])
CSV_COLUMNS = (
    "name_zh", "name_en", "scientific_name", "observed_at", "location_name",
    "latitude", "longitude", "count", "notes", "trip_title", "photo_count",
)


class BackupObservation(ObservationFields):
    model_config = ConfigDict(from_attributes=True)

    id: int


class BackupPhoto(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    observation_id: int
    file_path: str
    thumb_path: str
    caption: str | None


class Backup(BaseModel):
    species: list[SpeciesRead]
    trips: list[TripRead]
    observations: list[BackupObservation]
    photos: list[BackupPhoto]


class CsvFailure(BaseModel):
    row: int
    reason: str


class CsvReport(BaseModel):
    imported: int = 0
    failures: list[CsvFailure] = Field(default_factory=list)
    created_species: int = 0
    default_species_group: str = "bird"
    created_trips: int = 0


class RestoreCount(BaseModel):
    restored: int = 0
    duplicates: int = 0


class SkippedPhoto(BaseModel):
    id: int
    reason: str


class RestoreReport(BaseModel):
    species: RestoreCount
    trips: RestoreCount
    observations: RestoreCount
    photos: RestoreCount
    skipped_photos: list[SkippedPhoto]


def attachment(filename: str) -> dict[str, str]:
    return {"Content-Disposition": f'attachment; filename="{filename}"'}


def snapshot(db: Session) -> Backup:
    db.execute(text("BEGIN"))
    return Backup(
        species=[SpeciesRead.model_validate(item) for item in db.scalars(select(Species).order_by(Species.id))],
        trips=[TripRead.model_validate(item) for item in db.scalars(select(Trip).order_by(Trip.id))],
        observations=[
            BackupObservation.model_validate(item)
            for item in db.scalars(select(Observation).order_by(Observation.id))
        ],
        photos=[BackupPhoto.model_validate(item) for item in db.scalars(select(Photo).order_by(Photo.id))],
    )


@router.get("/export/observations.csv")
def export_csv(db: Database):
    data = snapshot(db)
    species = {item.id: item for item in data.species}
    trips = {item.id: item.title for item in data.trips}
    photos = Counter(item.observation_id for item in data.photos)
    output = StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(CSV_COLUMNS)
    for item in data.observations:
        names = species[item.species_id]
        writer.writerow([
            names.name_zh, names.name_en, names.scientific_name, item.observed_at.isoformat(),
            item.location_name, item.latitude, item.longitude, item.count, item.notes,
            trips.get(item.trip_id), photos[item.id],
        ])
    return Response(
        output.getvalue().encode("utf-8-sig"), media_type="text/csv",
        headers=attachment("observations.csv"),
    )


@router.get("/export/backup.json")
def export_backup(db: Database):
    return JSONResponse(
        snapshot(db).model_dump(mode="json"), headers=attachment("backup.json"),
    )


def csv_observation(row: dict[str, str]) -> ObservationFields:
    try:
        observed_at = datetime.fromisoformat(row["observed_at"].strip())
    except ValueError as error:
        raise ValueError("observed_at 必须是 ISO 8601 日期时间") from error
    try:
        count = int(row["count"].strip())
        if not 0 < count <= 2**63 - 1:
            raise ValueError
    except ValueError as error:
        raise ValueError("count 必须是 1 到 9223372036854775807 之间的整数") from error
    return ObservationFields(
        species_id=1, observed_at=observed_at, location_name=row["location_name"],
        latitude=row["latitude"].strip() or None, longitude=row["longitude"].strip() or None,
        count=count, notes=row["notes"] or None,
    )


@router.post("/import/observations.csv")
def import_csv(file: Annotated[UploadFile, File()], db: Database) -> CsvReport:
    try:
        content = file.file.read().decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise HTTPException(400, "CSV 文件必须使用 UTF-8 编码") from error

    reader = csv.reader(StringIO(content, newline=""), strict=True)
    try:
        header = next(reader, [])
    except csv.Error as error:
        raise HTTPException(400, "CSV 表头格式错误") from error
    if len(header) != len(CSV_COLUMNS) or set(header) != set(CSV_COLUMNS):
        raise HTTPException(400, "CSV 表头必须包含这些列：" + ", ".join(CSV_COLUMNS))

    db.execute(text("BEGIN IMMEDIATE"))
    names: dict[str, int] = {}
    scientific_names: dict[str, int] = {}
    trips: dict[str, int] = {}
    for item in db.scalars(select(Species).order_by(Species.id)):
        names.setdefault(item.name_zh, item.id)
        scientific_names.setdefault(item.scientific_name, item.id)
    for trip in db.scalars(select(Trip).order_by(Trip.id)):
        trips.setdefault(trip.title, trip.id)

    report = CsvReport()
    while True:
        line = reader.line_num + 1
        try:
            values = next(reader)
        except StopIteration:
            break
        except csv.Error as error:
            report.failures.append(CsvFailure(row=line, reason=f"CSV 格式错误：{error}"))
            continue
        if not values:
            continue
        row = dict(zip(header, values))
        try:
            if len(values) != len(header):
                raise ValueError("列数与表头不一致")
            name = row["name_zh"].strip()
            scientific = row["scientific_name"].strip()
            if not (name or scientific):
                raise ValueError("name_zh 和 scientific_name 至少填写一项")
            observation = csv_observation(row)
        except (ValueError, OverflowError) as error:
            reason = str(error)
            if isinstance(error, ValidationError):
                reason = "；".join(
                    f"{item['loc'][0]}：{item['msg']}" for item in error.errors()
                )
            report.failures.append(CsvFailure(row=line, reason=reason))
            continue

        species_id = scientific_names.get(scientific) or names.get(name)
        if species_id is None:
            species = Species(
                name_zh=name or scientific, name_en=row["name_en"].strip() or scientific or name,
                scientific_name=scientific or name, group=report.default_species_group, is_custom=True,
            )
            db.add(species)
            db.flush()
            species_id = species.id
            names.setdefault(species.name_zh, species.id)
            scientific_names.setdefault(species.scientific_name, species.id)
            report.created_species += 1

        title = row["trip_title"].strip()
        if title and title not in trips:
            trip = Trip(title=title, date=observation.observed_at.date(), location_name=observation.location_name)
            db.add(trip)
            db.flush()
            trips[title] = trip.id
            report.created_trips += 1
        observation.species_id = species_id
        observation.trip_id = trips.get(title)
        db.add(Observation(**observation.model_dump()))
        report.imported += 1
    db.commit()
    return report


def observation_key(item: Observation | BackupObservation):
    observed_at = ObservationFields.normalize_timestamp(item.observed_at)
    return item.species_id, observed_at, item.location_name, item.count


def trip_key(item: Trip | TripRead):
    return item.title, item.date, item.location_name, item.notes


def species_key(item: Species | SpeciesRead):
    return item.scientific_name, item.name_zh


def restore_records(db: Session, model, records, key, count: RestoreCount) -> dict[int, int]:
    existing = {}
    for item in db.scalars(select(model).order_by(model.id)):
        existing.setdefault(key(item), item)
    ids = {}
    for item in records:
        identity = key(item)
        if identity in existing:
            count.duplicates += 1
        else:
            record = model(**item.model_dump(exclude={"id"}))
            db.add(record)
            existing[identity] = record
            count.restored += 1
        ids[item.id] = existing[identity]
    db.flush()
    return {source: record.id for source, record in ids.items()}


def validate_backup(data: Backup):
    species, trips, observations, photos = [
        {record.id for record in records}
        for records in (data.species, data.trips, data.observations, data.photos)
    ]
    if (
        len(species) != len(data.species) or len(trips) != len(data.trips)
        or len(observations) != len(data.observations)
        or len(photos) != len(data.photos)
    ):
        raise HTTPException(400, "备份包含重复的记录编号")
    for item in data.observations:
        if item.species_id not in species or (item.trip_id is not None and item.trip_id not in trips):
            raise HTTPException(400, f"观察 #{item.id} 引用了备份中不存在的物种或出行")
        if item.count > 2**63 - 1:
            raise HTTPException(400, f"观察 #{item.id} 的数量超出整数范围")
    for photo in data.photos:
        if photo.observation_id not in observations:
            raise HTTPException(400, f"照片 #{photo.id} 引用了备份中不存在的观察")


def available_photo_path(root: Path, value: str) -> bool:
    path = Path(value)
    try:
        return (
            bool(path.parts) and not path.is_absolute() and ".." not in path.parts
            and path.as_posix() == value and (root / path).resolve() == root / path
            and (root / path).is_file()
        )
    except (OSError, ValueError, RuntimeError):
        return False


@router.post("/import/backup.json")
def import_backup(file: Annotated[UploadFile, File()], request: Request, db: Database) -> RestoreReport:
    try:
        data = Backup.model_validate_json(file.file.read())
    except ValidationError as error:
        field = ".".join(map(str, error.errors()[0]["loc"])) or "JSON"
        raise HTTPException(400, f"备份格式无效：{field}") from error
    validate_backup(data)

    db.execute(text("BEGIN IMMEDIATE"))
    report = RestoreReport(
        species=RestoreCount(), trips=RestoreCount(), observations=RestoreCount(),
        photos=RestoreCount(), skipped_photos=[],
    )
    species_ids = restore_records(db, Species, data.species, species_key, report.species)
    trip_ids = restore_records(db, Trip, data.trips, trip_key, report.trips)
    for observation in data.observations:
        observation.species_id = species_ids[observation.species_id]
        if observation.trip_id is not None:
            observation.trip_id = trip_ids[observation.trip_id]
    observation_ids = restore_records(
        db, Observation, data.observations, observation_key, report.observations,
    )

    root = request.app.state.upload_dir.resolve()
    existing = {
        (photo.file_path, photo.thumb_path): photo.observation_id
        for photo in db.scalars(select(Photo))
    }
    used_paths = {path for pair in existing for path in pair}
    for photo in data.photos:
        observation_id = observation_ids[photo.observation_id]
        values = photo.model_dump(exclude={"id", "observation_id"})
        if not all(available_photo_path(root, path) for path in (photo.file_path, photo.thumb_path)):
            report.skipped_photos.append(SkippedPhoto(id=photo.id, reason="原图或缩略图缺失，或路径无效"))
            continue
        paths = photo.file_path, photo.thumb_path
        if paths in existing:
            if existing[paths] == observation_id:
                report.photos.duplicates += 1
            else:
                report.skipped_photos.append(SkippedPhoto(id=photo.id, reason="照片文件已关联其他观察"))
            continue
        if used_paths.intersection(paths) or photo.file_path == photo.thumb_path:
            report.skipped_photos.append(SkippedPhoto(id=photo.id, reason="原图或缩略图路径冲突"))
            continue
        db.add(Photo(observation_id=observation_id, **values))
        used_paths.update(paths)
        existing[paths] = observation_id
        report.photos.restored += 1
    db.commit()
    return report

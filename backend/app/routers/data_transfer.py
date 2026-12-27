import csv
from collections import Counter, defaultdict
from contextlib import nullcontext
from datetime import datetime
from io import StringIO
from pathlib import Path
from shutil import copyfileobj
from tempfile import TemporaryFile
from zipfile import BadZipFile, ZipFile, is_zipfile
from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..db import Database
from ..models import Observation, Photo, Species, Trip
from ..schemas import ObservationFields, SpeciesRead, TripRead

router = APIRouter(tags=["data"])
MAX_CSV_BYTES = 10 * 1024 * 1024
MAX_BACKUP_JSON_BYTES = 50 * 1024 * 1024
# Aligns with the per-photo upload cap in photo_storage.MAX_PHOTO_BYTES.
MAX_BACKUP_PHOTO_BYTES = 10 * 1024 * 1024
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
    skipped_duplicates: int = 0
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


@router.get("/export/backup.zip")
def export_backup_zip(request: Request, db: Database):
    data = snapshot(db)
    root = request.app.state.upload_dir.resolve()

    def chunks():
        with TemporaryFile() as output:
            with ZipFile(output, "w") as archive:
                archive.writestr("backup.json", data.model_dump_json())
                paths = {path for photo in data.photos for path in (photo.file_path, photo.thumb_path)}
                for path in sorted(paths):
                    if available_photo_path(root, path):
                        try:
                            with (root / path).open("rb") as source:
                                with archive.open(f"uploads/{path}", "w", force_zip64=True) as entry:
                                    copyfileobj(source, entry)
                        except FileNotFoundError:
                            # A photo can be deleted after the metadata snapshot.
                            continue
            output.seek(0)
            while chunk := output.read(1024 * 1024):
                yield chunk

    return StreamingResponse(
        chunks(), media_type="application/zip", headers=attachment("backup.zip"),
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
def import_csv(
    file: Annotated[UploadFile, File()], db: Database,
    skip_duplicates: Annotated[bool, Form()] = False,
) -> CsvReport:
    raw = file.file.read(MAX_CSV_BYTES + 1)
    if len(raw) > MAX_CSV_BYTES:
        raise HTTPException(413, "CSV 文件不能超过 10 MB")
    try:
        content = raw.decode("utf-8-sig")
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

    existing_keys = set()
    if skip_duplicates:
        stored_photos = photo_keys(db.scalars(select(Photo)))
        existing_keys = {
            observation_key(item, stored_photos.get(item.id, frozenset()))
            for item in db.scalars(select(Observation))
        }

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
        if skip_duplicates:
            key = observation_key(observation, frozenset())
            if key in existing_keys:
                report.skipped_duplicates += 1
                continue
            existing_keys.add(key)
        db.add(Observation(**observation.model_dump()))
        report.imported += 1
    db.commit()
    return report


def observation_key(item: Observation | ObservationFields, photos):
    observed_at = ObservationFields.normalize_timestamp(item.observed_at)
    return (
        item.species_id, observed_at, item.location_name, item.count, item.notes,
        item.latitude, item.longitude, item.trip_id, photos,
    )


def photo_keys(photos):
    by_observation = defaultdict(Counter)
    for photo in photos:
        by_observation[photo.observation_id][(photo.file_path, photo.thumb_path, photo.caption)] += 1
    return {observation_id: frozenset(keys.items()) for observation_id, keys in by_observation.items()}


def trip_key(item: Trip | TripRead):
    return item.title, item.date, item.location_name, item.notes


def species_key(item: Species | SpeciesRead):
    return item.scientific_name, item.name_zh


def restore_records(db: Session, model, records, key, count: RestoreCount, *, source_key=None) -> dict[int, int]:
    existing = {}
    for item in db.scalars(select(model).order_by(model.id)):
        existing.setdefault(key(item), item)
    ids = {}
    source_key = source_key or key
    for item in records:
        identity = source_key(item)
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


def safe_photo_path(root: Path, value: str) -> bool:
    path = Path(value)
    try:
        return (
            bool(path.parts) and not path.is_absolute() and ".." not in path.parts
            and path.as_posix() == value and (root / path).resolve() == root / path
            and '\\' not in value
        )
    except (OSError, ValueError, RuntimeError):
        return False


def available_photo_path(root: Path, value: str) -> bool:
    return safe_photo_path(root, value) and (root / value).is_file()


class BackupTooLarge(ValueError):
    pass


def read_capped(stream, limit: int) -> bytes:
    chunks, total = [], 0
    while chunk := stream.read(min(1024 * 1024, limit + 1 - total)):
        chunks.append(chunk)
        total += len(chunk)
        if total > limit:
            raise BackupTooLarge
    return b"".join(chunks)


def restore_photo_files(archive: ZipFile, root: Path, paths: tuple[str, str]) -> list[Path]:
    if not all(safe_photo_path(root, path) for path in paths):
        raise ValueError("照片路径无效")
    if Path(paths[0]).suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"} or Path(paths[1]).suffix.lower() != ".webp":
        raise ValueError("照片文件扩展名无效")

    created = []
    try:
        for path in paths:
            destination = root / path
            with archive.open(f"uploads/{path}") as source:
                if destination.is_file():
                    total = 0
                    with destination.open("rb") as current:
                        for chunk in iter(lambda: source.read(1024 * 1024), b""):
                            total += len(chunk)
                            if total > MAX_BACKUP_PHOTO_BYTES:
                                raise ValueError("照片文件超过 10 MB 上限")
                            if current.read(len(chunk)) != chunk:
                                raise ValueError("照片文件与现有文件冲突")
                        if current.read(1):
                            raise ValueError("照片文件与现有文件冲突")
                else:
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    total = 0
                    with destination.open("xb") as output:
                        created.append(destination)
                        while chunk := source.read(1024 * 1024):
                            total += len(chunk)
                            if total > MAX_BACKUP_PHOTO_BYTES:
                                raise ValueError("照片文件超过 10 MB 上限")
                            output.write(chunk)
    except Exception:
        for path in created:
            path.unlink(missing_ok=True)
        raise
    return created


@router.post("/import/backup.zip")
@router.post("/import/backup.json")
def import_backup(file: Annotated[UploadFile, File()], request: Request, db: Database) -> RestoreReport:
    created_files: list[Path] = []
    try:
        package = ZipFile(file.file) if is_zipfile(file.file) else nullcontext()
        file.file.seek(0)
        with package as archive:
            if archive is not None:
                with archive.open("backup.json") as source:
                    content = read_capped(source, MAX_BACKUP_JSON_BYTES)
            else:
                content = read_capped(file.file, MAX_BACKUP_JSON_BYTES)
            data = Backup.model_validate_json(content)
            validate_backup(data)
            return restore_backup(db, data, request.app.state.upload_dir.resolve(), archive, created_files)
    except BackupTooLarge as error:
        raise HTTPException(413, "备份文件超过 50 MB 上限") from error
    except ValidationError as error:
        field = ".".join(map(str, error.errors()[0]["loc"])) or "JSON"
        raise HTTPException(400, f"备份格式无效：{field}") from error
    except (BadZipFile, KeyError, NotImplementedError, RuntimeError) as error:
        raise HTTPException(400, "ZIP 备份损坏或缺少 backup.json") from error
    finally:
        for path in created_files:
            path.unlink(missing_ok=True)


def restore_backup(
    db: Session, data: Backup, root: Path, archive: ZipFile | None, created_files: list[Path],
) -> RestoreReport:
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
    stored_photos = db.scalars(select(Photo)).all()
    # JSON imports can retry attachment recovery after the files are copied into place.
    stored_keys = photo_keys(stored_photos) if archive is not None else {}
    source_keys = photo_keys(data.photos) if archive is not None else {}
    observation_ids = restore_records(
        db, Observation, data.observations,
        lambda item: observation_key(item, stored_keys.get(item.id, frozenset())),
        report.observations,
        source_key=lambda item: observation_key(item, source_keys.get(item.id, frozenset())),
    )

    existing = {
        (photo.file_path, photo.thumb_path): photo.observation_id for photo in stored_photos
    }
    used_paths = {path for pair in existing for path in pair}
    for photo in data.photos:
        observation_id = observation_ids[photo.observation_id]
        values = photo.model_dump(exclude={"id", "observation_id"})
        paths = photo.file_path, photo.thumb_path
        if archive is None and not all(available_photo_path(root, path) for path in paths):
            report.skipped_photos.append(SkippedPhoto(id=photo.id, reason="原图或缩略图缺失，或路径无效"))
            continue
        duplicate = paths in existing and existing[paths] == observation_id
        if paths in existing and not duplicate:
            report.skipped_photos.append(SkippedPhoto(id=photo.id, reason="照片文件已关联其他观察"))
            continue
        if paths[0] == paths[1] or (not duplicate and used_paths.intersection(paths)):
            report.skipped_photos.append(SkippedPhoto(id=photo.id, reason="原图或缩略图路径冲突"))
            continue
        if archive is not None:
            try:
                created_files.extend(restore_photo_files(archive, root, paths))
            except KeyError:
                report.skipped_photos.append(SkippedPhoto(id=photo.id, reason="ZIP 中缺少原图或缩略图"))
                continue
            except ValueError as error:
                report.skipped_photos.append(SkippedPhoto(id=photo.id, reason=str(error)))
                continue
            except (FileExistsError, IsADirectoryError, NotADirectoryError):
                report.skipped_photos.append(SkippedPhoto(id=photo.id, reason="原图或缩略图路径冲突"))
                continue
        if duplicate:
            report.photos.duplicates += 1
            continue
        db.add(Photo(observation_id=observation_id, **values))
        used_paths.update(paths)
        existing[paths] = observation_id
        report.photos.restored += 1
    db.commit()
    created_files.clear()
    return report

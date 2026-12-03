"""Generate sample trips, observations and Pillow placeholder photos."""

import argparse
from datetime import date, datetime, time
from io import BytesIO
from pathlib import Path
import sys

from fastapi import UploadFile
from PIL import Image, ImageDraw
from sqlalchemy import select, text
from sqlalchemy.orm import Session

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.db import Base, DATA_DIR, make_engine
from app.models import Observation, Photo, Species, Trip
from app.photo_storage import UPLOAD_DIR, prepare_photo
from app.seed import import_species

DEMO = "ObserveNote 演示数据"
TRIPS = (
    ("ueno", "上野池畔", date(2026, 7, 18), "上野公园", 35.712, 139.769,
     ("Passer montanus", "Ardea cinerea", "Anas platyrhynchos")),
    ("yoyogi", "代代木夏末", date(2026, 9, 6), "代代木公园", 35.672, 139.694,
     ("Papilio xuthus", "Ginkgo biloba", "Passer montanus")),
    ("takao", "高尾山秋色", date(2026, 11, 14), "高尾山", 35.625, 139.243,
     ("Acer palmatum", "Sciurus lis", "Passer montanus")),
)
PALETTES = (("#dee9d3", "#789b83"), ("#f2e4bd", "#9e8e4f"), ("#f2ded4", "#ab624d"))


def placeholder(index: int) -> tuple[bytes, bytes]:
    sky, hill = PALETTES[index]
    with Image.new("RGB", (800, 600), sky) as image, BytesIO() as stream:
        draw = ImageDraw.Draw(image)
        draw.ellipse((540, 65, 680, 205), fill="#fff8dd")
        draw.polygon([(0, 430), (230, 190), (470, 380), (650, 250), (800, 460),
                      (800, 600), (0, 600)], fill=hill)
        draw.text((40, 525), "ObserveNote demo", fill="white", font_size=30)
        image.save(stream, format="JPEG")
        stream.seek(0)
        _, original, thumbnail = prepare_photo(UploadFile(stream, filename="demo.jpg"))
    return original, thumbnail


def seed_demo(db: Session, uploads: Path) -> dict[str, int]:
    # Serialize lookup and insertion so simultaneous runs also skip existing rows.
    db.execute(text("BEGIN IMMEDIATE"))
    added = {"出行": 0, "观察": 0, "照片": 0}
    written = []
    try:
        (uploads / "thumbs").mkdir(parents=True, exist_ok=True)
        for index, (key, title, day, location, lat, lon, names) in enumerate(TRIPS):
            marker = f"{DEMO} · {key}"
            trip = db.scalar(select(Trip).where(Trip.notes == marker).order_by(Trip.id))
            if trip is None:
                trip = Trip(title=f"演示 · {title}", date=day, location_name=location, notes=marker)
                db.add(trip)
                db.flush()
                added["出行"] += 1

            for number, name in enumerate(names, start=1):
                note = f"{marker}/{name}"
                observation = db.scalar(
                    select(Observation).where(Observation.notes == note).order_by(Observation.id)
                )
                if observation is None:
                    species_id = db.scalar(
                        select(Species.id).where(Species.scientific_name == name)
                        .order_by(Species.is_custom, Species.id).limit(1)
                    )
                    if species_id is None:
                        raise ValueError(f"演示物种缺失：{name}")
                    observation = Observation(
                        species_id=species_id, observed_at=datetime.combine(day, time(0, number)),
                        location_name=location, latitude=lat + number * .002,
                        longitude=lon, count=number, notes=note, trip_id=trip.id,
                    )
                    db.add(observation)
                    db.flush()
                    added["观察"] += 1

                if number != 1:
                    continue
                original_path = f"demo-{key}.jpg"
                thumb_path = f"thumbs/demo-{key}.webp"
                photo = db.scalar(select(Photo).where(
                    Photo.observation_id == observation.id, Photo.file_path == original_path
                ))
                if photo is None:
                    db.add(Photo(observation_id=observation.id, file_path=original_path,
                                 thumb_path=thumb_path, caption=f"演示占位图 · {title}"))
                    added["照片"] += 1
                paths = [uploads / original_path, uploads / thumb_path]
                if any(not path.is_file() for path in paths):
                    for path, data in zip(paths, placeholder(index), strict=True):
                        if not path.exists():
                            with path.open("xb") as file:
                                written.append(path)
                                file.write(data)
        db.commit()
    except Exception:
        db.rollback()
        for path in written:
            path.unlink(missing_ok=True)
        raise
    return added


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, default=DATA_DIR / "observenote.db")
    parser.add_argument("--uploads", type=Path, default=UPLOAD_DIR)
    args = parser.parse_args()
    args.database.parent.mkdir(parents=True, exist_ok=True)
    engine = make_engine(f"sqlite:///{args.database.resolve()}")
    try:
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            import_species(db)
            added = seed_demo(db, args.uploads)
        print("，".join(f"新增{label} {count} 条" for label, count in added.items()))
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
